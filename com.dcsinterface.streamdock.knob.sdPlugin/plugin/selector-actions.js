// Mode selector (knob and key): lists every option of a multi-position switch or of a group of mode buttons and
// highlights the active one. DCS-BIOS only.
//
// Settings: bios_module, label (title), selector_items, selector_wrap, selector_tap, invert_direction, lamp_color.
// selector_items: [{ label, control, arg, release, state_control, state_value }]
//   control / arg      the DCS-BIOS command sent to select the option ("PLT_HSD_DIS_MODE 2")
//   release            optional argument sent shortly after, for momentary push buttons ("0")
//   state_control /
//   state_value        the option is active while this control's integer value equals state_value
const docs = require('./bios-docs');
const { OPTIMISTIC_MS } = require('./timing');
const { selectorHitTest } = require('./render');
const { identifierOk, argumentOk } = require('./bios-actions');

const RELEASE_DELAY_MS = 80; // momentary buttons: the release follows the press after a short moment

function createSelectorActions({ plugin, bios, runtime, scheduleRender, getDocDir, log }) {
    const itemsOf = (s) => (Array.isArray(s.selector_items) ? s.selector_items.filter((item) => item && typeof item === 'object') : []);

    function readState(s, item) {
        const control = docs.getControl(getDocDir(), s.bios_module, item.state_control || item.control);
        const output = control?.outputs.find((o) => o.type === 'integer');
        return output ? bios.stream.readInteger(output.address, output.mask, output.shift) : undefined;
    }

    // Index of the active option, -1 when none matches (or no data yet).
    function liveIndex(s) {
        const items = itemsOf(s);
        for (let i = 0; i < items.length; i++) {
            const value = readState(s, items[i]);
            if (value !== undefined && value === Number(items[i].state_value)) return i;
        }
        return -1;
    }

    function currentIndex(context, s) {
        const rt = runtime.get(context);
        if (rt?.selectorOptimistic && Date.now() - rt.selectorOptimistic.at < OPTIMISTIC_MS) return rt.selectorOptimistic.index;
        return liveIndex(s);
    }

    function buildView(context, s) {
        const active = currentIndex(context, s);
        return {
            title: s.label || '',
            lampColor: s.lamp_color,
            items: itemsOf(s).map((item, index) => ({ label: item.label || String(index + 1), active: index === active }))
        };
    }

    // Moves `ticks` options from `current` (-1: nothing active yet), wrapping or stopping at the ends.
    function targetIndex(current, ticks, count, wrap) {
        let index = current >= 0 ? current : (ticks > 0 ? -1 : count);
        const direction = Math.sign(ticks);
        for (let i = 0; i < Math.abs(ticks); i++) {
            index += direction;
            if (index >= count) index = wrap ? 0 : count - 1;
            else if (index < 0) index = wrap ? count - 1 : 0;
        }
        return index;
    }

    function select(context, s, index) {
        const item = itemsOf(s)[index];
        if (!item || !identifierOk(item.control) || !argumentOk(item.arg)) {
            plugin.showAlert(context);
            return;
        }
        if (!bios.sendLines([`${item.control} ${String(item.arg).trim()}`])) {
            plugin.showAlert(context);
            return;
        }
        const rt = runtime.get(context);
        const release = String(item.release ?? '').trim();
        if (release !== '' && argumentOk(release)) setTimeout(() => bios.sendLines([`${item.control} ${release}`]), RELEASE_DELAY_MS);
        rt.selectorOptimistic = { index, at: Date.now() };
        scheduleRender(context);
        clearTimeout(rt.expiryTimer);
        rt.expiryTimer = setTimeout(() => scheduleRender(context), OPTIMISTIC_MS + 30);
    }

    function step(context, s, ticks) {
        if (!s || !runtime.has(context)) return;
        const count = itemsOf(s).length;
        if (!count || !Number.isFinite(ticks) || ticks === 0) {
            if (!count) plugin.showAlert(context);
            return;
        }
        const current = currentIndex(context, s);
        const target = targetIndex(current, s.invert_direction ? -ticks : ticks, count, s.selector_wrap !== false);
        if (target !== current) select(context, s, target);
    }

    // Touch on the screen: choose the option under the finger (experimental, off unless selector_tap is set).
    function tap(context, s, payload = {}) {
        if (!s || !s.selector_tap) return;
        const [x, y] = Array.isArray(payload.tapPos) ? payload.tapPos : [NaN, NaN];
        const rt = runtime.get(context);
        const size = { width: payload.width || rt?.size?.width, height: payload.height || rt?.size?.height };
        const index = selectorHitTest(itemsOf(s).length, size, !!s.label, x, y);
        log.info('selector touchTap', JSON.stringify({ tapPos: payload.tapPos, width: payload.width, height: payload.height, hold: payload.hold, index }));
        if (index >= 0) select(context, s, index);
    }

    return { buildView, step, select, tap, currentIndex };
}

module.exports = { createSelectorActions };
