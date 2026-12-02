const dgram = require('dgram');
const { parseExportPacket, isInteger } = require('./logic');

const DEFAULT_CONNECTION = { ip: '127.0.0.1', rxPort: 1726, txPort: 26027 };
const RETRY_BIND_MS = 5000;

function normalizeConnection(raw = {}) {
    const port = (value, fallback) => {
        const n = Number(value);
        return Number.isInteger(n) && n > 0 && n < 65536 ? n : fallback;
    };
    return {
        ip: typeof raw.ip === 'string' && raw.ip.trim() ? raw.ip.trim() : DEFAULT_CONNECTION.ip,
        rxPort: port(raw.rxPort, DEFAULT_CONNECTION.rxPort),
        txPort: port(raw.txPort, DEFAULT_CONNECTION.txPort)
    };
}

// DCS-ExportScript link: receives "<header>*id=value:..." datagrams and sends "C<dev>,<btn>,<value>" commands.
// Sending uses its own socket so commands still work when the receive port cannot be bound.
class DcsLink {
    constructor({ onUpdate, log }) {
        this.onUpdate = onUpdate;
        this.log = log;
        this.values = new Map();
        this.connection = null;
        this.rx = null;
        this.tx = null;
        this.retryTimer = null;
        this.state = 'closed';
        this.error = '';
        this.packets = 0;
        this.lastPacketAt = 0;
        this.module = '';
    }

    isSameConnection(next) {
        const c = this.connection;
        return !!c && c.ip === next.ip && c.rxPort === next.rxPort && c.txPort === next.txPort;
    }

    connect(rawConnection) {
        const next = normalizeConnection(rawConnection);
        if (this.isSameConnection(next) && this.state !== 'closed') return;
        this.close();
        this.connection = next;
        this.tx = dgram.createSocket('udp4');
        this.tx.on('error', (e) => this.log.error('DCS send socket error', e));
        this.openReceiver();
    }

    openReceiver() {
        const { ip, rxPort } = this.connection;
        const rx = dgram.createSocket({ type: 'udp4', reuseAddr: true });
        this.rx = rx;
        rx.on('message', (buffer) => this.handleMessage(buffer.toString('latin1')));
        rx.on('error', (e) => {
            this.log.warn(`DCS receive socket error on ${ip}:${rxPort}`, e);
            this.state = 'bind-error';
            this.error = e.code || e.message;
            try { rx.close(); } catch { /* already closed */ }
            if (this.rx === rx) this.rx = null;
            this.scheduleRetry();
        });
        rx.bind(rxPort, ip, () => {
            this.state = 'listening';
            this.error = '';
            this.log.info(`Listening for DCS on ${ip}:${rxPort}`);
            this.sendReset();
        });
    }

    scheduleRetry() {
        clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => {
            if (this.connection && this.state === 'bind-error') this.openReceiver();
        }, RETRY_BIND_MS);
    }

    handleMessage(message) {
        this.packets++;
        this.lastPacketAt = Date.now();
        const changed = [];
        for (const [key, value] of parseExportPacket(message)) {
            if (isInteger(key)) {
                const id = Number(key);
                if (this.values.get(id) !== value) changed.push(id);
                this.values.set(id, value);
            } else if (key === 'File') {
                this.module = value;
            } else if ((key === 'Ikarus' || key === 'DAC' || key === 'DCS') && value === 'stop') {
                this.values.clear();
                this.module = '';
                changed.push(-1);
            }
        }
        if (changed.length) this.onUpdate(changed);
    }

    get(id) {
        return this.values.get(Number(id));
    }

    send(text) {
        if (!this.tx || !this.connection) return false;
        const { ip, txPort } = this.connection;
        this.tx.send(Buffer.from(text, 'latin1'), txPort, ip, (e) => {
            if (e) this.log.error('DCS send failed', e);
        });
        return true;
    }

    sendCommand(deviceId, buttonId, value) {
        if (!isInteger(deviceId) || !isInteger(buttonId)) return false;
        return this.send(`C${Number(deviceId)},${Number(buttonId)},${value}`);
    }

    // Asks ExportScript to resend every exported value.
    sendReset() {
        this.send('R');
    }

    status() {
        const age = this.lastPacketAt ? Date.now() - this.lastPacketAt : null;
        return {
            state: this.state,
            error: this.error,
            ...(this.connection || DEFAULT_CONNECTION),
            packets: this.packets,
            lastPacketAgeMs: age,
            ids: this.values.size,
            module: this.module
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
        this.connection = null;
        this.values.clear();
        this.packets = 0;
        this.lastPacketAt = 0;
        this.module = '';
    }
}

module.exports = { DcsLink, normalizeConnection, DEFAULT_CONNECTION };
