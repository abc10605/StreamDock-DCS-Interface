// What a press, a release, a tap, a switch flip or a rotation does for the ExportScript source (DCS-BIOS goes through
// bios-actions.js), including the second-press (on / off) latch of push buttons and keys.
const L = require('./logic');
const { OPTIMISTIC_MS, PULSE_MS } = require('./timing');

function createCommands({ plugin, runtime, dcs, biosActions, usesBios, lampState, hasId, readRange, currentValue, scheduleRender }) {
    function pressTarget(kind, s) {
        return kind === 'rotary'
            ? { enabled: !!s.push_enabled, device: s.push_device_id, button: s.push_button_id }
            : { enabled: true, device: s.device_id, button: s.button_id };
    }

    function sendValue(context, device, button, value) {
        if (!hasId(device) || !hasId(button) || !L.parseDecimal(value)) {
            plugin.showAlert(context);
            return false;
        }
        return dcs.sendCommand(device, button, String(value).trim());
    }

    // ---- second press (push / key): every second press sends the "off" command ---------------------------------------

    const latchEnabled = (rt, s) => rt.behavior === 'push' && !!s.second_press_enabled;
    const lampOf = (s) => (usesBios(s) ? biosActions.lampState(s) : lampState(s));

    // Is the button "on" (so the next press is the second one)? A state / lamp source wins; without one we count presses.
    function isLatched(context, s) {
        const rt = runtime.get(context);
        if (rt.latchOptimistic && Date.now() - rt.latchOptimistic.at < OPTIMISTIC_MS) return rt.latchOptimistic.value;
        const lamp = lampOf(s);
        return lamp === null ? rt.latched : !!lamp;
    }

    function withLatch(context, s, view) {
        const rt = runtime.get(context);
        if (!latchEnabled(rt, s)) return view;
        const on = isLatched(context, s);
        return {
            ...view,
            lamp: view.lamp === null || view.lamp === undefined ? (on ? 1 : 0) : view.lamp,
            label: on && s.second_label ? s.second_label : view.label
        };
    }

    function press(context, s) {
        const rt = runtime.get(context);
        if (!rt || !s) return;
        rt.pressed = true;
        rt.pressedWith = s; // a press that switches the condition this button follows must still be released with what it pressed
        const latch = latchEnabled(rt, s);
        rt.secondPhase = latch && isLatched(context, s);
        const sent = usesBios(s) ? biosActions.press(context, s, rt.secondPhase) : pressExportScript(context, s, rt.secondPhase);
        if (latch && sent !== false) {
            rt.latched = !rt.secondPhase;
            rt.latchOptimistic = { value: rt.latched, at: Date.now() };
            scheduleRender(context);
            clearTimeout(rt.expiryTimer);
            rt.expiryTimer = setTimeout(() => scheduleRender(context), OPTIMISTIC_MS + 30);
        }
    }

    function pressExportScript(context, s, second) {
        const target = pressTarget(runtime.get(context).behavior, s);
        if (!target.enabled) return undefined;
        return sendValue(context, target.device, target.button, second ? s.second_press_value : s.press_value);
    }

    function release(context, s) {
        const rt = runtime.get(context);
        if (!rt || !s) return undefined;
        rt.pressed = false;
        s = rt.pressedWith || s;
        rt.pressedWith = null;
        const second = rt.secondPhase;
        if (usesBios(s)) return biosActions.release(context, s, second);
        const target = pressTarget(runtime.get(context).behavior, s);
        const value = second ? s.second_release_value : s.release_value;
        if (target.enabled && !(s.disable_release_check && !second) && String(value ?? '').trim() !== '') {
            sendValue(context, target.device, target.button, value);
        }
        return undefined;
    }

    function pulse(context, s) {
        const rt = runtime.get(context);
        if (!rt || !s) return;
        clearTimeout(rt.pulseTimer);
        press(context, s);
        rt.pulseTimer = setTimeout(() => release(context, s), PULSE_MS);
    }

    function toggleSwitch(context, s) {
        if (!s || !runtime.has(context)) return;
        if (usesBios(s)) {
            biosActions.toggle(context, s);
            return;
        }
        const lamp = lampState(s);
        const value = lamp ? s.send_when_second_state_value : s.send_when_first_state_value;
        sendValue(context, s.device_id, s.button_id, value);
    }

    function rotate(context, s, ticks) {
        if (!s || !runtime.has(context)) return;
        if (usesBios(s)) {
            biosActions.rotate(context, s, ticks);
            return;
        }
        const rt = runtime.get(context);
        const range = readRange(s);
        if (!Number.isFinite(ticks) || ticks === 0) return;
        if (!range || !hasId(s.device_id) || !hasId(s.button_id)) {
            plugin.showAlert(context);
            return;
        }
        const current = currentValue(context, s, range);
        const next = L.applyTicks(current, s.invert_direction ? -ticks : ticks, range.step, range.min, range.max,
            !!s.increment_cycle_allowed_check);
        rt.local = next;
        rt.optimistic = { value: next, at: Date.now() };
        dcs.sendCommand(s.device_id, s.button_id, L.formatDecimal(next));
        scheduleRender(context);
        clearTimeout(rt.expiryTimer);
        rt.expiryTimer = setTimeout(() => scheduleRender(context), OPTIMISTIC_MS + 30);
    }

    return { press, release, pulse, toggleSwitch, rotate, withLatch };
}

module.exports = { createCommands };
