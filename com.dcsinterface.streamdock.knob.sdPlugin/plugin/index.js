// DCS Interface for StreamDock dials (Mirabox N4 Pro).
// Ported from enertial/streamdeck-dcs-interface (GPL-3.0): ExportScript protocol, Increment/Momentary/Switch
// actions and the image/title monitors, rebuilt on the StreamDock Node.js SDK for Knob controllers.
const { Plugins, Actions, log } = require('./utils/plugin');
const L = require('./logic');
const { DcsLink } = require('./dcs');
const { BiosLink } = require('./bios');
const { createBiosActions } = require('./bios-actions');
const biosDocs = require('./bios-docs');
const { createSelectorActions } = require('./selector-actions');
const { createConditions } = require('./conditions');
const { createCommands } = require('./commands');
const { createDetector } = require('./bios-detect');
const { createPiMessages } = require('./pi-messages');
const { renderKnob, renderSelector, renderLabel } = require('./render');
const { OPTIMISTIC_MS, MIN_RENDER_MS } = require('./timing');

const plugin = new Plugins();

// Default settings of every action and the key -> behaviour map are shared with the Property Inspector.
const { DEFAULTS, BEHAVIOR } = require('../shared/defaults');
const KEY_SIZE = { width: 112, height: 112 }; // N4 Pro LCD key, used until the host reports the real size

const runtime = new Map(); // context -> { kind, behavior, size, local, optimistic, lastImage, lastRenderAt, timers }

const dcs = new DcsLink({ onUpdate: () => refreshAll(), log });
const bios = new BiosLink({ onUpdate: () => refreshAll(), log });

let docDirCache = { at: 0, dir: '' };
function getDocDir() {
    const saved = Plugins.globalSettings?.bios?.docDir;
    if (biosDocs.isDocDir(saved)) return saved;
    if (Date.now() - docDirCache.at > 30000) docDirCache = { at: Date.now(), dir: biosDocs.detectDocDir() };
    return docDirCache.dir;
}

const hasId = (value) => L.isInteger(value);
const stateOf = (context) => {
    const rt = runtime.get(context);
    return rt ? plugin[rt.kind].data[context] : undefined;
};

function readRange(s) {
    const step = L.parseDecimal(s.increment_value);
    const min = L.parseDecimal(s.increment_min);
    const max = L.parseDecimal(s.increment_max);
    if (!step || !min || !max || L.compareDecimal(min, max) > 0) return null;
    return { step, min, max };
}

function currentValue(context, s, range) {
    const rt = runtime.get(context);
    if (rt.optimistic && Date.now() - rt.optimistic.at < OPTIMISTIC_MS) return rt.optimistic.value;
    const monitored = hasId(s.dcs_id_increment_monitor) ? L.parseDecimal(dcs.get(s.dcs_id_increment_monitor)) : null;
    return monitored || rt.local || range?.min || null;
}

function lampState(s) {
    if (!hasId(s.dcs_id_compare_monitor)) return null;
    return L.evaluateLamp(dcs.get(s.dcs_id_compare_monitor), s.dcs_id_compare_condition, s.dcs_id_comparison_value);
}

function translateValue(s, raw) {
    const scaled = L.scaleText(s, raw);
    if (scaled !== null) return scaled;
    if (s.string_monitor_passthrough_check !== false) return String(raw);
    return L.mapValue(L.parseMapping(s.string_monitor_mapping), raw) || String(raw);
}

function displayText(s, fallbackValue) {
    if (hasId(s.dcs_id_string_monitor)) {
        const raw = dcs.get(s.dcs_id_string_monitor);
        return raw === undefined || raw === '' ? '--' : translateValue(s, raw);
    }
    return fallbackValue === null ? null : translateValue(s, fallbackValue);
}

const biosActions = createBiosActions({ plugin, bios, runtime, scheduleRender, getDocDir, translateValue });
const selectorActions = createSelectorActions({ plugin, bios, runtime, scheduleRender, getDocDir, log });
const ES_SETTING_KEYS = ['device_id', 'button_id', 'push_device_id', 'push_button_id', 'dcs_id_increment_monitor',
    'dcs_id_string_monitor', 'dcs_id_compare_monitor'];
function resolveSource(s) {
    if (s.source === 'bios' || s.source === 'exportscript') return s.source;
    return ES_SETTING_KEYS.some((key) => String(s[key] ?? '').trim() !== '') ? 'exportscript' : 'bios';
}
const usesBios = (s) => resolveSource(s) === 'bios';

function buildView(context, s) {
    if (usesBios(s)) return biosActions.buildView(context, s);
    const rt = runtime.get(context);
    const view = { label: s.label || '', value: null, fraction: null, lamp: lampState(s), warn: false };
    if (rt.behavior === 'rotary') {
        const range = readRange(s);
        const commandReady = hasId(s.device_id) && hasId(s.button_id);
        if (!range || !commandReady) {
            view.value = 'SETUP';
            view.warn = true;
            return view;
        }
        const current = currentValue(context, s, range);
        view.value = displayText(s, current ? L.formatDecimal(current) : null);
        if (current) view.fraction = L.fractionInRange(current, range.min, range.max);
        return view;
    }
    if (!(hasId(s.device_id) && hasId(s.button_id))) {
        view.value = 'SETUP';
        view.warn = true;
        return view;
    }
    view.value = displayText(s, null);
    if (rt.behavior === 'toggle' && view.lamp === null) {
        view.value = 'SET STATE ID';
        view.warn = true;
    }
    return view;
}

function renderNow(context, force) {
    const rt = runtime.get(context);
    const s = stateOf(context);
    if (!rt || !s) return;
    const size = rt.size || (BEHAVIOR[rt.kind] ? KEY_SIZE : null);
    let image;
    if (rt.behavior === 'condition') {
        image = renderKnob({ ...conditionView(s) }, size);
    } else if (rt.behavior === 'label') {
        image = renderLabel({
            text: s.label, fontSize: Number(s.label_font_size) || 0, color: s.label_color, background: s.label_bg,
            align: s.label_align, bold: s.label_bold
        }, size);
    } else if (rt.behavior === 'selector') {
        image = renderSelector(selectorActions.buildView(context, s), size);
    } else {
        const view = withLatch(context, s, buildView(context, s));
        if (rt.behavior === 'rotary' && s.show_bar === false) view.fraction = null; // the range bar is optional
        if (!view.warn && typeof view.value === 'string' && view.value !== '--') view.value = L.substringText(s, view.value);
        // label_only (push / switch): the label, big and centred, replaces the value text; set-up warnings still show
        if (s.label_only && !view.warn && (rt.behavior === 'push' || rt.behavior === 'toggle')) {
            view.value = null;
            view.labelOnly = true;
        }
        image = renderKnob({ ...view, lampStyle: s.lamp_style, lampColor: s.lamp_color }, size);
    }
    rt.lastRenderAt = Date.now();
    if (!force && image === rt.lastImage) return;
    rt.lastImage = image;
    plugin.setImage(context, image);
}

function scheduleRender(context, force = false) {
    const rt = runtime.get(context);
    if (!rt) return;
    const wait = rt.lastRenderAt + MIN_RENDER_MS - Date.now();
    if (wait <= 0) {
        renderNow(context, force);
        return;
    }
    rt.pendingForce = rt.pendingForce || force;
    if (rt.renderTimer) return;
    rt.renderTimer = setTimeout(() => {
        rt.renderTimer = null;
        const forced = rt.pendingForce;
        rt.pendingForce = false;
        renderNow(context, forced);
    }, wait);
}

function refreshAll() {
    for (const context of runtime.keys()) scheduleRender(context);
}

function track(context, kind, payload = {}) {
    let rt = runtime.get(context);
    if (!rt) {
        rt = { kind, behavior: BEHAVIOR[kind] || kind, raw: null, size: null, local: null, optimistic: null, latched: false, latchOptimistic: null, secondPhase: false, pressed: false, lastImage: '', lastRenderAt: 0, pendingForce: false };
        runtime.set(context, rt);
    }
    if (payload.width > 0 && payload.height > 0) rt.size = { width: payload.width, height: payload.height };
    return rt;
}

function untrack(context) {
    const rt = runtime.get(context);
    if (!rt) return;
    for (const key of ['renderTimer', 'expiryTimer', 'pulseTimer']) clearTimeout(rt[key]);
    runtime.delete(context);
}

// ---- conditions -------------------------------------------------------------------------------------------------

const { applyEffective, applyConditions, loadConditions, pressCondition, setOnPress, conditionView, conditionCatalog } = createConditions({
    plugin, Plugins, runtime, DEFAULTS, scheduleRender, ensureLinks
});


// ExportScript always; DCS-BIOS only once an action (or the Property Inspector) needs it.
function ensureLinks(s, kind) {
    if (dcs.state === 'closed') dcs.connect(Plugins.globalSettings?.connection);
    if ((s && usesBios(s)) || (BEHAVIOR[kind] || kind) === 'selector') ensureBios();
}

function ensureBios() {
    if (!bios.active) bios.connect(Plugins.globalSettings?.bios);
}

// ---- commands -------------------------------------------------------------------------------------------------

const { press, release, pulse, toggleSwitch, rotate, withLatch } = createCommands({
    plugin, runtime, dcs, biosActions, usesBios, lampState, hasId, readRange, currentValue, scheduleRender
});


// ---- Property Inspector messages --------------------------------------------------------------------------------

const detector = createDetector({ bios, getDocDir });
const { handlePropertyInspector } = createPiMessages({ plugin, Plugins, dcs, bios, log, getDocDir, ensureBios, conditionCatalog, detector });


// ---- actions --------------------------------------------------------------------------------------------------

const lifecycle = (kind, { links = true } = {}) => ({
    default: DEFAULTS[kind],
    _willAppear({ context, payload }) {
        track(context, kind, payload).raw = this.data[context];
        applyEffective(context);
        if (links) ensureLinks(this.data[context], kind);
        scheduleRender(context, true);
    },
    _didReceiveSettings({ context, payload }) {
        track(context, kind, payload).raw = this.data[context];
        applyEffective(context);
        if (links) ensureLinks(this.data[context], kind);
        scheduleRender(context, true);
    },
    _willDisappear({ context }) {
        if (runtime.get(context)?.pressed) release(context, this.data[context]);
        untrack(context);
    },
    sendToPlugin(data) {
        handlePropertyInspector(data);
    }
});

// UUID com.dcsinterface.streamdock.knob.rotary -> plugin.rotary (last segment must match)
plugin.rotary = new Actions({
    ...lifecycle('rotary'),
    dialRotate({ context, payload }) {
        rotate(context, this.data[context], Number(payload.ticks));
    },
    dialDown({ context }) { press(context, this.data[context]); },
    dialUp({ context }) { release(context, this.data[context]); },
    touchTap({ context, payload }) {
        if (payload.controller === 'Knob') pulse(context, this.data[context]);
    }
});

plugin.push = new Actions({
    ...lifecycle('push'),
    dialDown({ context }) {
        press(context, this.data[context]);
        setOnPress(context);
    },
    dialUp({ context }) { release(context, this.data[context]); },
    touchTap({ context, payload }) {
        if (payload.controller !== 'Knob') return;
        pulse(context, this.data[context]);
        setOnPress(context);
    }
});

plugin.toggle = new Actions({
    ...lifecycle('toggle'),
    dialUp({ context }) {
        toggleSwitch(context, this.data[context]);
        setOnPress(context);
    },
    touchTap({ context, payload }) {
        if (payload.controller !== 'Knob') return;
        toggleSwitch(context, this.data[context]);
        setOnPress(context);
    }
});

// Keypad actions (LCD keys): the same engine, driven by keyDown / keyUp.
plugin.keypush = new Actions({
    ...lifecycle('keypush'),
    keyDown({ context, payload }) {
        track(context, 'keypush', payload);
        press(context, this.data[context]);
        setOnPress(context);
    },
    keyUp({ context }) { release(context, this.data[context]); }
});

plugin.keyswitch = new Actions({
    ...lifecycle('keyswitch'),
    keyUp({ context, payload }) {
        track(context, 'keyswitch', payload);
        toggleSwitch(context, this.data[context]);
        setOnPress(context);
    }
});

// Mode selector: lists all options of a switch / mode group, the active one highlighted.
plugin.selector = new Actions({
    ...lifecycle('selector'),
    dialRotate({ context, payload }) {
        selectorActions.step(context, this.data[context], Number(payload.ticks));
    },
    touchTap({ context, payload }) {
        if (payload.controller === 'Knob') selectorActions.tap(context, this.data[context], payload);
    }
});

plugin.keyselector = new Actions({
    ...lifecycle('keyselector'),
    keyDown({ context, payload }) {
        track(context, 'keyselector', payload);
        selectorActions.step(context, this.data[context], 1);
    }
});

// Label: only draws its text; it never opens a connection and does nothing when pressed.
plugin.label = new Actions({ ...lifecycle('label', { links: false }) });
plugin.keylabel = new Actions({ ...lifecycle('keylabel', { links: false }) });

// Condition buttons: pressing one sets (or toggles / cycles) a named condition that other actions follow.
plugin.condition = new Actions({
    ...lifecycle('condition', { links: false }),
    dialDown({ context }) { pressCondition(context, this.data[context]); },
    touchTap({ context, payload }) {
        if (payload.controller === 'Knob') pressCondition(context, this.data[context]);
    }
});

plugin.keycondition = new Actions({
    ...lifecycle('keycondition', { links: false }),
    keyDown({ context, payload }) {
        track(context, 'keycondition', payload);
        pressCondition(context, this.data[context]);
    }
});

plugin.keyincrement = new Actions({
    ...lifecycle('keyincrement'),
    keyDown({ context, payload }) {
        track(context, 'keyincrement', payload);
        rotate(context, this.data[context], 1);
    }
});

plugin.didReceiveGlobalSettings = ({ payload: { settings } }) => {
    log.info('didReceiveGlobalSettings', settings);
    dcs.connect(settings?.connection);
    if (bios.active) bios.connect(settings?.bios);
    loadConditions(settings?.conditions);
    applyConditions();
};

process.on('exit', () => {
    dcs.close();
    bios.close();
});
