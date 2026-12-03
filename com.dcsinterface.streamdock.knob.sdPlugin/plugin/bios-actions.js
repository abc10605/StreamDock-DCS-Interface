// Runtime behaviour of the knob actions when their source is DCS-BIOS (settings.source === 'bios').
const L = require('./logic');
const docs = require('./bios-docs');
const { OPTIMISTIC_MS } = require('./timing');

const PULSE_STEP_LIMIT = 20;
const DEFAULT_VARIABLE_STEP = 3200;
const SPRING_HOLD_MS = 60; // how long a spring-return dial is held at its end
const SPRING_STEP_MS = 160; // from one click to the next
const SPRING_BACKLOG_MS = 2500;

const identifierOk = (id) => /^[A-Za-z0-9_]+$/.test(String(id ?? ''));
const argumentOk = (value) => /^[A-Za-z0-9_+-]+$/.test(String(value ?? '').trim());

function createBiosActions({ plugin, bios, runtime, scheduleRender, getDocDir, translateValue }) {
    const controlOf = (s, id) => docs.getControl(getDocDir(), s.bios_module, id);
    const integerOutput = (c) => c?.outputs.find((o) => o.type === 'integer');
    const stringOutput = (c) => c?.outputs.find((o) => o.type === 'string');
    const readInteger = (c) => {
        const o = integerOutput(c);
        return o ? bios.stream.readInteger(o.address, o.mask, o.shift) : undefined;
    };
    const readText = (c) => {
        const o = stringOutput(c);
        return o ? bios.stream.readString(o.address, o.maxLength || 16) : undefined;
    };

    // After our own command the exported value lags behind: show the value we expect for a moment.
    function currentInteger(context, c) {
        const rt = runtime.get(context);
        if (rt?.biosOptimistic && Date.now() - rt.biosOptimistic.at < OPTIMISTIC_MS) return rt.biosOptimistic.value;
        return readInteger(c);
    }

    function lampState(s) {
        if (!s.bios_state_control) return null;
        const c = controlOf(s, s.bios_state_control);
        const value = c ? readInteger(c) : undefined;
        if (value === undefined) return 0;
        return L.evaluateLamp(String(value), s.dcs_id_compare_condition, s.dcs_id_comparison_value);
    }

    function valueText(context, s, c) {
        if (!c) return null;
        if (stringOutput(c)) {
            const text = readText(c);
            return text === undefined ? '--' : text.trimEnd() || '--';
        }
        const value = currentInteger(context, c);
        if (value === undefined) return '--';
        const scaled = L.scaleText(s, value);
        if (scaled !== null) return scaled;
        if (s.string_monitor_passthrough_check === false) return translateValue(s, value);
        return c.positions && c.positions[value] !== undefined ? String(c.positions[value]) : String(value);
    }

    function buildView(context, s) {
        const kind = runtime.get(context).behavior;
        const command = controlOf(s, s.bios_control);
        const view = { label: s.label || '', value: null, fraction: null, lamp: lampState(s), warn: false };
        if (!command) {
            view.value = 'SETUP';
            view.warn = true;
            return view;
        }
        const valueControl = s.bios_value_control ? controlOf(s, s.bios_value_control) : (kind === 'rotary' ? command : null);
        view.value = valueText(context, s, valueControl);
        if (kind === 'rotary') {
            const out = integerOutput(command);
            const value = currentInteger(context, command);
            if (out?.max > 0 && value !== undefined) view.fraction = Math.min(1, Math.max(0, value / out.max));
        }
        if (kind === 'toggle' && view.lamp === null) {
            view.value = 'SET STATE';
            view.warn = true;
        }
        return view;
    }

    // ---- commands ---------------------------------------------------------------------------------------------

    const hasInterface = (c, name) => c.inputs.some((i) => i.interface === name);
    const inputOf = (c, name) => c.inputs.find((i) => i.interface === name);

    function pickRotateMode(c, cycle) {
        const maxKnown = Number.isFinite(inputOf(c, 'set_state')?.max ?? integerOutput(c)?.max);
        if (cycle && hasInterface(c, 'set_state') && maxKnown) return 'set_state';
        if (hasInterface(c, 'fixed_step')) return 'fixed_step';
        if (hasInterface(c, 'variable_step')) return 'variable_step';
        if (hasInterface(c, 'set_state')) return 'set_state';
        return null;
    }

    function stepInteger(value, ticks, max, cycle) {
        let next = value;
        const direction = Math.sign(ticks);
        for (let i = 0; i < Math.abs(ticks); i++) {
            next += direction;
            if (Number.isFinite(max)) {
                if (next < 0) next = cycle ? max : 0;
                else if (next > max) next = cycle ? 0 : max;
            }
        }
        return Number.isFinite(max) ? next : Math.max(0, next);
    }

    // Spring-return dials (the F-14 radio frequency thumbwheels, rocker switches): the cockpit control rests in the middle,
    // is pushed to one end and springs back. Left at an end it keeps stepping, so every tick is a press and a release.
    const isDownOffUp = (c) => inputOf(c, 'set_state')?.max === 2
        && Array.isArray(c.positions) && c.positions.map((p) => String(p).toUpperCase()).join('/') === 'DOWN/OFF/UP';

    function springMode(s, c) {
        if (!c || !hasInterface(c, 'set_state') || !Number.isFinite(inputOf(c, 'set_state').max) || inputOf(c, 'set_state').max < 2) return false;
        if (s.bios_spring === 'on') return true;
        return s.bios_spring !== 'off' && isDownOffUp(c);
    }

    function springRotate(context, s, c, ticks) {
        const rt = runtime.get(context);
        const max = inputOf(c, 'set_state').max;
        const direction = s.invert_direction ? -ticks : ticks;
        const count = Math.min(Math.abs(direction), PULSE_STEP_LIMIT);
        const now = Date.now();
        const start = Math.max(now, rt.springFreeAt || 0);
        if (start - now > SPRING_BACKLOG_MS) return; // a fast spin must not queue up minutes of clicks
        const toEnd = `${c.id} ${direction > 0 ? max : 0}`;
        const toMiddle = `${c.id} ${Math.floor(max / 2)}`;
        for (let i = 0; i < count; i++) {
            const at = start + i * SPRING_STEP_MS - now;
            if (i === 0 && at <= 0) {
                if (!bios.sendLines([toEnd])) {
                    plugin.showAlert(context);
                    return;
                }
            } else {
                setTimeout(() => bios.sendLines([toEnd]), at);
            }
            setTimeout(() => bios.sendLines([toMiddle]), at + SPRING_HOLD_MS);
        }
        rt.springFreeAt = start + count * SPRING_STEP_MS;
    }

    function rotate(context, s, ticks) {
        if (!Number.isFinite(ticks) || ticks === 0) return;
        const rt = runtime.get(context);
        const c = controlOf(s, s.bios_control);
        if (springMode(s, c)) {
            springRotate(context, s, c, ticks);
            return;
        }
        const cycle = !!s.increment_cycle_allowed_check;
        const mode = c && pickRotateMode(c, cycle);
        if (!mode) {
            plugin.showAlert(context);
            return;
        }
        const direction = s.invert_direction ? -ticks : ticks;
        const out = integerOutput(c);
        const max = inputOf(c, 'set_state')?.max ?? out?.max;
        const current = currentInteger(context, c) ?? 0;
        let lines;
        let expected;
        if (mode === 'fixed_step') {
            const count = Math.min(Math.abs(direction), PULSE_STEP_LIMIT);
            lines = Array(count).fill(`${c.id} ${direction > 0 ? 'INC' : 'DEC'}`);
            expected = stepInteger(current, Math.sign(direction) * count, max, false);
        } else if (mode === 'variable_step') {
            const size = (Number(s.bios_step) > 0 ? Number(s.bios_step) : inputOf(c, 'variable_step').step) || DEFAULT_VARIABLE_STEP;
            const amount = Math.round(size * Math.abs(direction));
            lines = [`${c.id} ${direction > 0 ? '+' : '-'}${amount}`];
            expected = Math.min(out?.max ?? 65535, Math.max(0, current + Math.sign(direction) * amount));
        } else {
            expected = stepInteger(current, direction, max, cycle);
            lines = [`${c.id} ${expected}`];
        }
        if (!bios.sendLines(lines)) {
            plugin.showAlert(context);
            return;
        }
        rt.biosOptimistic = { value: expected, at: Date.now() };
        scheduleRender(context);
        clearTimeout(rt.expiryTimer);
        rt.expiryTimer = setTimeout(() => scheduleRender(context), OPTIMISTIC_MS + 30);
    }

    function pressTarget(kind, s) {
        return kind === 'rotary'
            ? { enabled: !!s.push_enabled, id: s.bios_push_control }
            : { enabled: true, id: s.bios_control };
    }

    function sendArgument(context, id, argument) {
        if (!identifierOk(id) || !argumentOk(argument)) {
            plugin.showAlert(context);
            return false;
        }
        return bios.sendLines([`${id} ${String(argument).trim()}`]);
    }

    // second: the press / release of the second-press (off) command instead of the normal one
    function press(context, s, second = false) {
        const target = pressTarget(runtime.get(context).behavior, s);
        if (!target.enabled) return undefined;
        return sendArgument(context, target.id, second ? s.bios_second_press_arg : s.bios_press_arg);
    }

    function release(context, s, second = false) {
        const target = pressTarget(runtime.get(context).behavior, s);
        const argument = second ? s.bios_second_release_arg : s.bios_release_arg;
        if (target.enabled && !(s.disable_release_check && !second) && String(argument ?? '').trim() !== '') {
            sendArgument(context, target.id, argument);
        }
    }

    function toggle(context, s) {
        sendArgument(context, s.bios_control, lampState(s) ? s.bios_second_arg : s.bios_first_arg);
    }

    return { buildView, rotate, press, release, toggle, lampState };
}

module.exports = { createBiosActions, identifierOk, argumentOk };
