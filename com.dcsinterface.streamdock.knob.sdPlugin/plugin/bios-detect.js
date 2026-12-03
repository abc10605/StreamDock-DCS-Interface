// Find the DCS-BIOS control behind something the user does in the cockpit.
//
// While a session runs, the stream parser reports every 16-bit word that changes. The first moments are a baseline: words
// that change on their own (clocks, gauges, a moving aircraft) are remembered bit by bit and ignored afterwards. What changes
// after that is matched against the module's documentation: a control is a candidate when bits of its own output (address,
// mask) were touched. Controls that take commands come first, then those that only report a value (lamps, displays), which
// are good state / value controls.
const docs = require('./bios-docs');

const DEFAULT_BASELINE_MS = 1500;
const SESSION_MS = 120000; // a forgotten session stops listening by itself
const MAX_CANDIDATES = 12;

function createDetector({ bios, getDocDir, now = Date.now }) {
    let session = null;

    function onWordChange(address, previous, word) {
        if (!session) return;
        const bits = previous ^ word;
        const time = now();
        if (time < session.baselineEnd) {
            session.noise.set(address, (session.noise.get(address) || 0) | bits);
            return;
        }
        const entry = session.changes.get(address);
        if (entry) {
            entry.last = word;
            entry.touched |= bits;
            entry.at = time;
        } else {
            session.changes.set(address, { first: previous, last: word, touched: bits, at: time });
        }
    }

    function stop() {
        if (bios.stream.onWordChange === onWordChange) bios.stream.onWordChange = null;
        session = null;
    }

    // docDir: the documentation folder the Property Inspector shows (empty: the saved one)
    function start(moduleName, baselineMs = DEFAULT_BASELINE_MS, docDir = '') {
        stop();
        const time = now();
        session = { module: String(moduleName || ''), docDir: String(docDir || ''), startedAt: time, baselineEnd: time + baselineMs, noise: new Map(), changes: new Map() };
        bios.stream.onWordChange = onWordChange;
    }

    // A text display whose words changed during the baseline (a clock, a frequency counter in use) is not a candidate.
    function textMovedByItself(output) {
        const first = output.address & 0xfffe;
        for (let address = first; address < output.address + (output.maxLength || 0); address += 2) if (session.noise.get(address)) return true;
        return false;
    }

    function candidates() {
        const docDir = docs.isDocDir(session.docDir) ? session.docDir : getDocDir();
        if (!session.module || !docs.isDocDir(docDir)) return [];
        let index;
        try {
            index = docs.addressIndex(docDir, session.module);
        } catch {
            return [];
        }
        const found = new Map(); // control id -> candidate
        for (const [address, entry] of session.changes) {
            const bits = entry.touched & 0xffff;
            if (!bits) continue;
            for (const control of index.get(address) || []) {
                for (const output of control.outputs) {
                    let candidate = null;
                    // a control whose own bits moved during the baseline changes by itself (a gauge, a clock): never a candidate
                    if (output.type === 'integer' && (output.address & 0xfffe) === address && (bits & output.mask) && !((session.noise.get(address) || 0) & output.mask)) {
                        const from = (entry.first & output.mask) >> output.shift;
                        const to = (entry.last & output.mask) >> output.shift;
                        candidate = { kind: 'value', from, to, label: control.positions?.[to] ?? null };
                    } else if (output.type === 'string' && address >= (output.address & 0xfffe) && address < output.address + (output.maxLength || 0)
                        && !textMovedByItself(output)) {
                        candidate = { kind: 'text', text: bios.stream.readString(output.address, output.maxLength || 16) };
                    }
                    if (!candidate) continue;
                    found.set(control.id, { ...candidate, id: control.id, row: docs.rowOf(control), hasInputs: control.inputs.length > 0, at: entry.at });
                }
            }
        }
        return [...found.values()]
            .sort((a, b) => (b.hasInputs - a.hasInputs) || (b.at - a.at))
            .slice(0, MAX_CANDIDATES);
    }

    function state() {
        if (!session) return { active: false, phase: 'idle', candidates: [] };
        const time = now();
        if (time - session.startedAt > SESSION_MS) {
            stop();
            return { active: false, phase: 'idle', candidates: [], expired: true };
        }
        return { active: true, phase: time < session.baselineEnd ? 'baseline' : 'listening', candidates: candidates() };
    }

    return { start, stop, state };
}

module.exports = { createDetector, DEFAULT_BASELINE_MS };
