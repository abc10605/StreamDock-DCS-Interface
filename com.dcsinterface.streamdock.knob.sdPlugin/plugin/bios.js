// DCS-BIOS export stream (multicast UDP) and command channel.
// The stream parser follows DcsBiosStreamParser from enertial/streamdeck-dcs-interface (GPL-3.0), which in turn
// follows DCS-BIOS' ExportStreamParser. Unlike the original plugin's exe (1024-byte receive buffer), whole
// datagrams are processed, so DCS-BIOS 0.11's packets of up to 1460 bytes are not dropped.
const dgram = require('dgram');

const DEFAULT_BIOS = { host: '127.0.0.1', group: '239.255.50.10', rxPort: 5010, txPort: 7778 };
const RETRY_BIND_MS = 5000;
const ACFT_NAME_ADDRESS = 0x0000;
const ACFT_NAME_LENGTH = 24;
const END_OF_FRAME_ADDRESS = 0xfffe;
const MAX_FRAME_WRITES = 20000;

const State = { WAIT_FOR_SYNC: 0, ADDRESS_LOW: 1, ADDRESS_HIGH: 2, COUNT_LOW: 3, COUNT_HIGH: 4, DATA_LOW: 5, DATA_HIGH: 6 };

function normalizeBios(raw = {}) {
    const port = (value, fallback) => {
        const n = Number(value);
        return Number.isInteger(n) && n > 0 && n < 65536 ? n : fallback;
    };
    const text = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim() : fallback);
    return {
        host: text(raw.host, DEFAULT_BIOS.host),
        group: text(raw.group, DEFAULT_BIOS.group),
        rxPort: port(raw.rxPort, DEFAULT_BIOS.rxPort),
        txPort: port(raw.txPort, DEFAULT_BIOS.txPort)
    };
}

const isMulticast = (address) => {
    const first = Number(String(address).split('.')[0]);
    return first >= 224 && first <= 239;
};

class BiosStream {
    constructor() {
        this.words = new Int32Array(0x8000).fill(-1); // 16-bit words by (address / 2); -1 = never received
        this.state = State.WAIT_FOR_SYNC;
        this.syncCount = 0;
        this.address = 0;
        this.count = 0;
        this.data = 0;
        this.frame = new Map();
        this.aircraft = '';
        this.frames = 0;
        this.changed = false;
        this.onWordChange = null; // (address, oldWord, newWord) for a word that changes after it has been seen once (bios-detect.js)
        this.pendingChanges = []; // changed words of the frame being read: reported at its end, unless the frame is a new aircraft
    }

    // Feeds raw stream bytes; returns true when any stored word changed.
    push(buffer) {
        this.changed = false;
        for (let i = 0; i < buffer.length; i++) this.processByte(buffer[i]);
        return this.changed;
    }

    processByte(c) {
        switch (this.state) {
            case State.ADDRESS_LOW:
                this.address = c;
                this.state = State.ADDRESS_HIGH;
                break;
            case State.ADDRESS_HIGH:
                this.address = (c << 8) | this.address;
                this.state = this.address !== 0x5555 ? State.COUNT_LOW : State.WAIT_FOR_SYNC;
                break;
            case State.COUNT_LOW:
                this.count = c;
                this.state = State.COUNT_HIGH;
                break;
            case State.COUNT_HIGH:
                this.count = (c << 8) | this.count;
                this.state = this.count > 0 ? State.DATA_LOW : State.ADDRESS_LOW;
                break;
            case State.DATA_LOW:
                this.data = c;
                this.count--;
                this.state = State.DATA_HIGH;
                break;
            case State.DATA_HIGH:
                this.data = (c << 8) | this.data;
                this.count--;
                this.write(this.address, this.data);
                if (this.count <= 0) {
                    this.state = State.ADDRESS_LOW;
                    if (this.address === END_OF_FRAME_ADDRESS) this.endFrame();
                } else {
                    this.address += 2;
                    this.state = State.DATA_LOW;
                }
                break;
            default:
        }
        if (c === 0x55) {
            if (++this.syncCount === 4) {
                this.state = State.ADDRESS_LOW;
                this.syncCount = 0;
            }
        } else {
            this.syncCount = 0;
        }
    }

    write(address, word) {
        const index = (address & 0xfffe) >> 1;
        const previous = this.words[index];
        if (previous !== word) {
            this.words[index] = word;
            this.changed = true;
            if (this.onWordChange && previous >= 0 && this.pendingChanges.length < MAX_FRAME_WRITES) this.pendingChanges.push([index << 1, previous, word]);
        }
        if (this.frame.size < MAX_FRAME_WRITES) this.frame.set(index, word);
    }

    endFrame() {
        this.frames++;
        const name = this.readString(ACFT_NAME_ADDRESS, ACFT_NAME_LENGTH);
        const newAircraft = name !== undefined && name !== this.aircraft;
        const changes = this.pendingChanges;
        this.pendingChanges = [];
        if (this.onWordChange && !newAircraft) for (const [address, previous, word] of changes) this.onWordChange(address, previous, word);
        if (newAircraft) {
            // New aircraft: drop everything except what this frame carried.
            this.words.fill(-1);
            for (const [index, word] of this.frame) this.words[index] = word;
            this.aircraft = name;
            this.changed = true;
        }
        this.frame.clear();
    }

    word(address) {
        return this.words[(address & 0xfffe) >> 1];
    }

    readInteger(address, mask, shift) {
        const word = this.word(address);
        return word < 0 ? undefined : (word & mask) >> shift;
    }

    readString(address, maxLength) {
        let text = '';
        for (let offset = 0; offset < maxLength; offset += 2) {
            const word = this.word(address + offset);
            if (word < 0) return offset === 0 ? undefined : text;
            for (const code of [word & 0xff, word >> 8]) {
                if (code === 0) return text;
                if (text.length < maxLength) text += String.fromCharCode(code);
            }
        }
        return text;
    }

    reset() {
        this.words.fill(-1);
        this.state = State.WAIT_FOR_SYNC;
        this.syncCount = 0;
        this.frame.clear();
        this.aircraft = '';
        this.frames = 0;
    }

    get storedWords() {
        let n = 0;
        for (let i = 0; i < this.words.length; i++) if (this.words[i] >= 0) n++;
        return n;
    }
}

class BiosLink {
    constructor({ onUpdate, log }) {
        this.onUpdate = onUpdate;
        this.log = log;
        this.stream = new BiosStream();
        this.config = null;
        this.rx = null;
        this.tx = null;
        this.retryTimer = null;
        this.state = 'closed';
        this.error = '';
        this.packets = 0;
        this.bytes = 0;
        this.largestPacket = 0;
        this.lastPacketAt = 0;
    }

    get active() {
        return this.state !== 'closed';
    }

    isSameConfig(next) {
        const c = this.config;
        return !!c && c.host === next.host && c.group === next.group && c.rxPort === next.rxPort && c.txPort === next.txPort;
    }

    connect(rawConfig) {
        const next = normalizeBios(rawConfig);
        if (this.isSameConfig(next) && this.state !== 'closed') return;
        this.close();
        this.config = next;
        this.tx = dgram.createSocket('udp4');
        this.tx.on('error', (e) => this.log.error('DCS-BIOS send socket error', e));
        this.openReceiver();
    }

    openReceiver() {
        const { group, rxPort } = this.config;
        const rx = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        this.rx = rx;
        rx.on('message', (buffer) => this.handleMessage(buffer));
        rx.on('error', (e) => {
            this.log.warn(`DCS-BIOS receive socket error on port ${rxPort}`, e);
            this.state = 'bind-error';
            this.error = e.code || e.message;
            try { rx.close(); } catch { /* already closed */ }
            if (this.rx === rx) this.rx = null;
            this.scheduleRetry();
        });
        rx.bind(rxPort, '0.0.0.0', () => {
            try {
                if (isMulticast(group)) rx.addMembership(group);
                this.state = 'listening';
                this.error = '';
                this.log.info(`Listening for DCS-BIOS on ${group}:${rxPort}`);
            } catch (e) {
                this.state = 'bind-error';
                this.error = e.code || e.message;
                this.log.warn(`DCS-BIOS could not join multicast group ${group}`, e);
            }
        });
    }

    scheduleRetry() {
        clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => {
            if (this.config && this.state === 'bind-error') this.openReceiver();
        }, RETRY_BIND_MS);
    }

    handleMessage(buffer) {
        this.packets++;
        this.bytes += buffer.length;
        this.largestPacket = Math.max(this.largestPacket, buffer.length);
        this.lastPacketAt = Date.now();
        if (this.stream.push(buffer)) this.onUpdate();
    }

    // Each line is one command, e.g. "PLT_LIGHT_INTENT_INSTRUMENT INC".
    sendLines(lines) {
        if (!this.tx || !this.config || !lines.length) return false;
        const message = Buffer.from(`${lines.join('\n')}\n`, 'latin1');
        this.tx.send(message, this.config.txPort, this.config.host, (e) => {
            if (e) this.log.error('DCS-BIOS send failed', e);
        });
        return true;
    }

    status() {
        return {
            state: this.state,
            error: this.error,
            ...(this.config || DEFAULT_BIOS),
            packets: this.packets,
            bytes: this.bytes,
            largestPacket: this.largestPacket,
            frames: this.stream.frames,
            lastPacketAgeMs: this.lastPacketAt ? Date.now() - this.lastPacketAt : null,
            aircraft: this.stream.aircraft,
            words: this.stream.storedWords
        };
    }

    close() {
        clearTimeout(this.retryTimer);
        for (const socket of [this.rx, this.tx]) {
            try { socket?.close(); } catch { /* already closed */ }
        }
        this.rx = null;
        this.tx = null;
        this.state = 'closed';
        this.config = null;
        this.stream.reset();
        this.packets = 0;
        this.bytes = 0;
        this.largestPacket = 0;
        this.lastPacketAt = 0;
    }
}

module.exports = { BiosStream, BiosLink, normalizeBios, DEFAULT_BIOS };
