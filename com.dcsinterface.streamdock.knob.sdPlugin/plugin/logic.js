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

// Display scaling: a number in [scale_in_min, scale_in_max] shown as [scale_out_min, scale_out_max] with a number of
// decimals and a unit, e.g. a DCS-BIOS analog value 0..65535 as degrees 0..360. Returns null when scaling is off, set
// up wrongly, or the value is not a number (the caller then falls back to the normal text).
function scaleText(s, raw) {
    if (!s || !s.scale_enabled) return null;
    const num = (input) => (String(input ?? '').trim() === '' ? NaN : Number(input));
    const [inMin, inMax, outMin, outMax, value] = [s.scale_in_min, s.scale_in_max, s.scale_out_min, s.scale_out_max, raw].map(num);
    if (![inMin, inMax, outMin, outMax, value].every(Number.isFinite) || inMin === inMax) return null;
    const decimals = Math.min(4, Math.max(0, Math.trunc(Number(s.scale_decimals)) || 0));
    const factor = 10 ** decimals;
    const round = (n) => Math.round(n * factor) / factor;
    let out = round(outMin + ((value - inMin) / (inMax - inMin)) * (outMax - outMin));
    if (s.scale_wrap && outMin !== outMax) {
        const low = Math.min(outMin, outMax);
        const span = Math.abs(outMax - outMin);
        out = round(low + ((((out - low) % span) + span) % span));
    }
    return `${(Object.is(out, -0) ? 0 : out).toFixed(decimals)}${String(s.scale_suffix ?? '').slice(0, 6)}`;
}

// Substring of the displayed value: substr_start is 1-based (negative counts from the end, -3 = third from the end),
// substr_length empty = to the end. Both empty = off. Invalid numbers leave the text unchanged. The result is trimmed
// (DCS-BIOS strings are padded with spaces). Counts characters, not UTF-16 units.
function substringText(s, text) {
    const startText = String(s?.substr_start ?? '').trim();
    const lengthText = String(s?.substr_length ?? '').trim();
    if (startText === '' && lengthText === '') return text;
    const start = startText === '' ? 1 : Number(startText);
    const length = lengthText === '' ? Infinity : Number(lengthText);
    if (!Number.isInteger(start) || start === 0) return text;
    if (length !== Infinity && (!Number.isInteger(length) || length < 0)) return text;
    const chars = [...String(text)];
    const from = start > 0 ? start - 1 : Math.max(0, chars.length + start);
    return chars.slice(from, length === Infinity ? undefined : from + length).join('').trim();
}

// ---- conditions ---------------------------------------------------------------------------------------------------
// A condition is a named value ("MODE" = "A") set by condition buttons. An action that follows a condition
// (condition_name) carries a full settings copy per value in `variants`; the matching copy replaces its own settings.

// The settings an action runs with: the variant for the condition's current value, else its own settings.
function effectiveSettings(defaults, raw, conditionValue) {
    if (!raw || !String(raw.condition_name ?? '').trim()) return raw;
    const variants = raw.variants;
    if (conditionValue === undefined || conditionValue === '' || !variants || typeof variants !== 'object'
        || !Object.prototype.hasOwnProperty.call(variants, conditionValue)) return raw;
    const variant = variants[conditionValue];
    if (!variant || typeof variant !== 'object' || Array.isArray(variant)) return raw;
    return { ...defaults, ...variant, condition_name: raw.condition_name, variants };
}

// What a condition button does to the condition: set a value ('' = back to the default), toggle it, or cycle a list.
function nextConditionValue(s, current) {
    const value = String(s.condition_value ?? '').trim();
    if (s.condition_mode === 'toggle') return current === value ? '' : value;
    if (s.condition_mode === 'cycle') {
        const list = String(s.condition_values ?? '').split(',').map((item) => item.trim()).filter(Boolean);
        return list.length ? list[(list.indexOf(current) + 1) % list.length] : current;
    }
    return value;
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
    evaluateLamp, parseMapping, mapValue, scaleText, substringText, effectiveSettings, nextConditionValue, isInteger, parseExportPacket
};
