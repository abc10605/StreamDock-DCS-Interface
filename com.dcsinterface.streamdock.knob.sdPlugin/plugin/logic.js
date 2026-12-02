// Pure logic ported from enertial/streamdeck-dcs-interface (GPL-3.0):
// Decimal.cpp, IncrementMonitor.cpp, ImageStateMonitor.cpp, TitleMonitor.cpp.
// No StreamDock or network dependencies, so it can be unit-tested on its own.

const MAX_SCALE = 9;

function parseDecimal(input) {
    if (input === null || input === undefined) return null;
    let text = String(input).trim();
    if (!text) return null;
    let match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text);
    if (!match || (!match[2] && !match[3])) {
        const asNumber = Number(text);
        if (!Number.isFinite(asNumber)) return null;
        text = asNumber.toFixed(MAX_SCALE);
        match = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(text);
        if (!match) return null;
    }
    const fraction = (match[3] || '').replace(/0+$/, '');
    const sig = Number(`${match[1]}${match[2] || '0'}${fraction}`);
    if (!Number.isSafeInteger(sig)) return null;
    return { sig, exp: fraction.length };
}

function scaleTo(value, exp) {
    return value.sig * 10 ** (exp - value.exp);
}

function addDecimal(a, b) {
    const exp = Math.max(a.exp, b.exp);
    return { sig: scaleTo(a, exp) + scaleTo(b, exp), exp };
}

function compareDecimal(a, b) {
    const exp = Math.max(a.exp, b.exp);
    return Math.sign(scaleTo(a, exp) - scaleTo(b, exp));
}

function formatDecimal({ sig, exp }) {
    const negative = sig < 0;
    let digits = String(Math.abs(sig));
    if (exp > 0) {
        digits = digits.padStart(exp + 1, '0');
        digits = `${digits.slice(0, digits.length - exp)}.${digits.slice(digits.length - exp)}`;
    }
    return negative && /[1-9]/.test(digits) ? `-${digits}` : digits;
}

function toNumber(value) {
    return value.sig / 10 ** value.exp;
}

// One encoder step, applying the same range rule as IncrementMonitor::get_increment_after_command.
function stepWithinRange(current, delta, min, max, cycle) {
    let next = addDecimal(current, delta);
    if (compareDecimal(next, min) < 0) next = cycle ? max : min;
    else if (compareDecimal(next, max) > 0) next = cycle ? min : max;
    return next;
}

// Apply a multi-tick rotation. `ticks` is signed; `step` is the configured increment value.
function applyTicks(current, ticks, step, min, max, cycle) {
    const count = Math.abs(Math.trunc(ticks));
    const delta = ticks < 0 ? { sig: -step.sig, exp: step.exp } : step;
    let value = current;
    for (let i = 0; i < count; i++) value = stepWithinRange(value, delta, min, max, cycle);
    return value;
}

function fractionInRange(value, min, max) {
    const span = toNumber(max) - toNumber(min);
    if (!(span > 0)) return 0;
    return Math.min(1, Math.max(0, (toNumber(value) - toNumber(min)) / span));
}

// ImageStateMonitor: returns 1 when the comparison holds, otherwise 0.
function evaluateLamp(rawValue, condition, thresholdRaw) {
    const value = parseDecimal(rawValue);
    const threshold = parseDecimal(thresholdRaw);
    if (!value || !threshold) return 0;
    const cmp = compareDecimal(value, threshold);
    if (condition === 'EQUAL_TO') return cmp === 0 ? 1 : 0;
    if (condition === 'LESS_THAN') return cmp < 0 ? 1 : 0;
    return cmp > 0 ? 1 : 0;
}

// TitleMonitor mapping text: "0.0=OFF,0.1=ON".
function parseMapping(text) {
    const entries = [];
    for (const token of String(text || '').split(',')) {
        const at = token.indexOf('=');
        if (at <= 0) continue;
        entries.push([token.slice(0, at).trim(), token.slice(at + 1).trim()]);
    }
    return entries;
}

// Numeric keys match numerically ("0.10" equals "0.1"); others must match exactly.
function mapValue(entries, rawValue) {
    const raw = String(rawValue).trim();
    const numeric = parseDecimal(raw);
    for (const [key, label] of entries) {
        if (key === raw) return label;
        const keyNumeric = parseDecimal(key);
        if (numeric && keyNumeric && compareDecimal(numeric, keyNumeric) === 0) return label;
    }
    return '';
}

function isInteger(text) {
    return /^\s*[+-]?\d+\s*$/.test(String(text ?? ''));
}

// ExportScript datagram: "<header>*<id>=<value>:<id>=<value>:..."
function parseExportPacket(message) {
    const star = message.indexOf('*');
    if (star < 0) return [];
    const pairs = [];
    for (const token of message.slice(star + 1).split(':')) {
        const at = token.indexOf('=');
        if (at <= 0) continue;
        pairs.push([token.slice(0, at), token.slice(at + 1).replace(/\n+$/, '')]);
    }
    return pairs;
}

module.exports = {
    parseDecimal, addDecimal, compareDecimal, formatDecimal, toNumber,
    stepWithinRange, applyTicks, fractionInRange,
    evaluateLamp, parseMapping, mapValue, isInteger, parseExportPacket
};
