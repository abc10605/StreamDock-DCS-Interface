// DCS Interface for StreamDock dials (Mirabox N4 Pro).
// Ported from enertial/streamdeck-dcs-interface (GPL-3.0): ExportScript protocol, Increment/Momentary/Switch
// actions and the image/title monitors, rebuilt on the StreamDock Node.js SDK for Knob controllers.
const { Plugins, Actions, log } = require('./utils/plugin');
const L = require('./logic');
const { DcsLink, normalizeConnection } = require('./dcs');
const { BiosLink, normalizeBios } = require('./bios');
const { createBiosActions } = require('./bios-actions');
const biosDocs = require('./bios-docs');
const { createSelectorActions } = require('./selector-actions');
const { renderKnob, renderSelector, renderLabel } = require('./render');
const lookup = require('./lookup');

const plugin = new Plugins();

// After a rotation, trust our own value over DCS for a moment: exported state lags behind fast turns.
const OPTIMISTIC_MS = 600;
const MIN_RENDER_MS = 60;
const PULSE_MS = 80;
const MAX_DEBUG_ENTRIES = 300;
const LOOKUP_CHUNK = 150;

const DISPLAY_DEFAULTS = {
    label: '',
    dcs_id_string_monitor: '',
    string_monitor_passthrough_check: true,
    string_monitor_mapping: '',
    scale_enabled: false, // show a number scaled, e.g. 0..65535 as 0..360 degrees (see logic.scaleText)
    scale_in_min: '0', scale_in_max: '65535', scale_out_min: '0', scale_out_max: '360',
    scale_decimals: '0', scale_suffix: '°', scale_wrap: false,
    substr_start: '', substr_length: '', // substring of the shown value, empty = off (see logic.substringText)
    dcs_id_compare_monitor: '',
    dcs_id_compare_condition: 'GREATER_THAN',
    dcs_id_comparison_value: '0',
    lamp_style: 'dot', // 'dot' (small indicator) or 'fill' (the whole screen lights up)
    lamp_color: 'green'
};
// An empty release value sends nothing on release. disable_release_check is the older way to say that; still honoured.
const PUSH_VALUES = { press_value: '1', release_value: '', disable_release_check: false };
// source: 'bios' (DCS-BIOS control names, the default) or 'exportscript' (Device/Button/DCS IDs). It has no stored
// default: settings saved before DCS-BIOS existed have no `source`, and those with ExportScript IDs stay ExportScript.
const BIOS_COMMON = { bios_module: '', bios_control: '', bios_value_control: '', bios_state_control: '' };
const BIOS_PUSH = { bios_press_arg: '1', bios_release_arg: '' };
// Push / key: every second press sends these instead (on / off). Empty release = nothing on the second release.
const SECOND_PRESS = {
    second_press_enabled: false, second_press_value: '0', second_release_value: '',
    bios_second_press_arg: '0', bios_second_release_arg: '', second_label: ''
};
const DEFAULTS = {
    rotary: {
        ...DISPLAY_DEFAULTS, ...PUSH_VALUES,
        device_id: '', button_id: '', dcs_id_increment_monitor: '',
        increment_value: '0.1', increment_min: '0', increment_max: '1',
        increment_cycle_allowed_check: false, invert_direction: false,
        push_enabled: false, push_device_id: '', push_button_id: '',
        ...BIOS_COMMON, ...BIOS_PUSH, bios_step: '', bios_push_control: '',
        bios_spring: 'auto' // 'auto' (DOWN/OFF/UP dials), 'on' or 'off': press and release per tick, see bios-actions.js
    },
    push: { ...DISPLAY_DEFAULTS, label_only: false, ...PUSH_VALUES, device_id: '', button_id: '', ...BIOS_COMMON, ...BIOS_PUSH, ...SECOND_PRESS },
    toggle: {
        ...DISPLAY_DEFAULTS, label_only: false, device_id: '', button_id: '',
        send_when_first_state_value: '1', send_when_second_state_value: '-1',
        ...BIOS_COMMON, bios_first_arg: '1', bios_second_arg: '0'
    }
};

// Key (Keypad) actions reuse the knob logic: keypush = push, keyswitch = toggle, keyincrement = rotary.
const BEHAVIOR = { keypush: 'push', keyswitch: 'toggle', keyincrement: 'rotary', keyselector: 'selector', keylabel: 'label', keycondition: 'condition' };
const KEY_SIZE = { width: 112, height: 112 }; // N4 Pro LCD key, used until the host reports the real size
DEFAULTS.keypush = { ...DEFAULTS.push, lamp_style: 'fill' };
DEFAULTS.keyswitch = { ...DEFAULTS.toggle, lamp_style: 'fill' };
DEFAULTS.keyincrement = { ...DEFAULTS.rotary, lamp_style: 'fill' };
// Mode selector (DCS-BIOS only): see selector-actions.js
DEFAULTS.selector = {
    label: '', bios_module: '', selector_items: [], selector_wrap: true, selector_tap: false,
    invert_direction: false, lamp_color: 'green'
};
DEFAULTS.keyselector = { ...DEFAULTS.selector };
// Label: static text, no DCS data and no commands (colours are '#rrggbb' from the colour inputs).
DEFAULTS.label = { label: '', label_font_size: '', label_color: '#ffffff', label_bg: '#181c26', label_align: 'center', label_bold: true };
DEFAULTS.keylabel = { ...DEFAULTS.label };
// Conditions (see logic.effectiveSettings): every action can follow a named condition and carry a settings copy
// per condition value; a condition button sets the value. The condition buttons themselves are not conditional.
for (const kind of Object.keys(DEFAULTS)) DEFAULTS[kind] = { ...DEFAULTS[kind], condition_name: '', variants: {} };
DEFAULTS.condition = {
    condition_name: 'MODE', condition_mode: 'set', condition_value: '', condition_values: '',
    label: '', lamp_style: 'fill', lamp_color: 'green'
};
DEFAULTS.keycondition = { ...DEFAULTS.condition };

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

const conditions = new Map(); // condition name -> current value ('' / missing = no value: the actions use their own settings)
const NO_LINKS = new Set(['label', 'condition']); // behaviours that never need a DCS connection
const conditionValue = (name) => conditions.get(String(name ?? '').trim()) ?? '';
const followedCondition = (raw) => String(raw?.condition_name ?? '').trim();

function loadConditions(saved) {
    conditions.clear();
    for (const [name, value] of Object.entries(saved && typeof saved === 'object' ? saved : {})) {
        if (typeof value === 'string' && value !== '') conditions.set(name, value);
    }
}

function saveConditions() {
    plugin.setGlobalSettings({ ...(Plugins.globalSettings || {}), conditions: Object.fromEntries(conditions) });
}

// The settings an action runs with (its own, or the variant of the condition it follows).
function applyEffective(context) {
    const rt = runtime.get(context);
    if (!rt?.raw) return;
    plugin[rt.kind].data[context] = L.effectiveSettings(DEFAULTS[rt.kind], rt.raw, conditionValue(followedCondition(rt.raw)));
}

function resetTransient(rt) {
    Object.assign(rt, {
        local: null, optimistic: null, latched: false, latchOptimistic: null, secondPhase: false,
        biosOptimistic: null, selectorOptimistic: null
    });
}

// A condition changed (name) or all were reloaded (undefined): re-resolve the followers and repaint them and the buttons.
function applyConditions(name) {
    for (const [context, rt] of runtime) {
        if (rt.behavior === 'condition') {
            scheduleRender(context, true);
        } else if (rt.raw && (name === undefined || followedCondition(rt.raw) === name)) {
            resetTransient(rt);
            applyEffective(context);
            if (!NO_LINKS.has(rt.behavior)) ensureLinks(plugin[rt.kind].data[context], rt.kind);
            scheduleRender(context, true);
        }
    }
}

function setCondition(name, value) {
    const key = String(name ?? '').trim();
    if (!key || conditionValue(key) === value) return false;
    if (value === '') conditions.delete(key);
    else conditions.set(key, value);
    saveConditions();
    applyConditions(key);
    return true;
}

function pressCondition(context, s) {
    if (!s || !runtime.has(context)) return;
    const name = followedCondition(s);
    if (!name) {
        plugin.showAlert(context);
        return;
    }
    setCondition(name, L.nextConditionValue(s, conditionValue(name)));
    scheduleRender(context, true);
}

function conditionView(s) {
    const name = followedCondition(s);
    const current = name ? conditionValue(name) : '';
    const value = String(s.condition_value ?? '').trim();
    const cycle = s.condition_mode === 'cycle';
    const base = { lampStyle: s.lamp_style, lampColor: s.lamp_color };
    if (!name) return { ...base, label: '', value: 'SET NAME', warn: true, lamp: null };
    const lit = cycle ? current !== '' : current === value;
    if (cycle) return { ...base, label: s.label || name, value: current || '--', lamp: lit ? 1 : 0 };
    return { ...base, label: s.label || value || 'DEFAULT', value: null, labelOnly: true, lamp: lit ? 1 : 0 };
}

// What the Property Inspector can suggest and show: names and values in use on the visible pages, and the live values.
function conditionCatalog() {
    const values = new Map();
    const add = (name, value) => {
        const key = String(name ?? '').trim();
        if (!key) return;
        if (!values.has(key)) values.set(key, new Set());
        if (value) values.get(key).add(String(value).trim());
    };
    for (const rt of runtime.values()) {
        const raw = rt.raw;
        if (!raw) continue;
        add(raw.condition_name);
        if (rt.behavior === 'condition') {
            add(raw.condition_name, raw.condition_value);
            for (const item of String(raw.condition_values ?? '').split(',')) add(raw.condition_name, item.trim());
        } else {
            for (const key of Object.keys(raw.variants && typeof raw.variants === 'object' ? raw.variants : {})) add(raw.condition_name, key);
        }
    }
    for (const [name, value] of conditions) add(name, value);
    return {
        current: Object.fromEntries(conditions),
        names: [...values.keys()].sort(),
        values: Object.fromEntries([...values].map(([name, set]) => [name, [...set].sort()]))
    };
}

// ExportScript always; DCS-BIOS only once an action (or the Property Inspector) needs it.
function ensureLinks(s, kind) {
    if (dcs.state === 'closed') dcs.connect(Plugins.globalSettings?.connection);
    if ((s && usesBios(s)) || (BEHAVIOR[kind] || kind) === 'selector') ensureBios();
}

function ensureBios() {
    if (!bios.active) bios.connect(Plugins.globalSettings?.bios);
}

// ---- commands -------------------------------------------------------------------------------------------------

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

// ---- Property Inspector messages --------------------------------------------------------------------------------

const lookupCache = new Map(); // "<dcs path>|<module id>" -> rows

function saveLookupSettings(patch) {
    const current = Plugins.globalSettings || {};
    plugin.setGlobalSettings({ ...current, lookup: { ...(current.lookup || {}), ...patch } });
}

function handleLookup(payload, reply) {
    switch (payload.cmd) {
        case 'lookupInit': {
            const saved = Plugins.globalSettings?.lookup || {};
            const dcsPath = lookup.isDcsPath(saved.dcsPath) ? saved.dcsPath : lookup.detectDcsPath();
            const modules = lookup.listModules(dcsPath);
            const live = lookup.matchLiveModule(modules, dcs.module);
            const selected = live?.id || modules.find((m) => m.id === saved.module)?.id || '';
            reply({ event: 'lookupInit', dcsPath, modules, selected, liveModule: dcs.module, liveMatch: live?.id || '' });
            break;
        }
        case 'lookupPath': {
            const dcsPath = String(payload.path || '').trim();
            const valid = lookup.isDcsPath(dcsPath);
            if (valid) saveLookupSettings({ dcsPath });
            reply({ event: 'lookupModules', dcsPath, valid, modules: valid ? lookup.listModules(dcsPath) : [] });
            break;
        }
        case 'lookupData': {
            const dcsPath = String(payload.path || '').trim();
            const entry = lookup.listModules(dcsPath).find((m) => m.id === payload.moduleId);
            const cacheKey = `${dcsPath}|${payload.moduleId}`;
            try {
                if (!entry) throw new Error('Module not found in this DCS installation');
                if (payload.force) lookupCache.delete(cacheKey);
                if (!lookupCache.has(cacheKey)) lookupCache.set(cacheKey, lookup.extractRows(dcsPath, entry));
                const rows = lookupCache.get(cacheKey);
                saveLookupSettings({ dcsPath, module: payload.moduleId });
                for (let offset = 0; offset === 0 || offset < rows.length; offset += LOOKUP_CHUNK) {
                    reply({ event: 'lookupData', moduleId: payload.moduleId, total: rows.length, offset,
                        rows: rows.slice(offset, offset + LOOKUP_CHUNK) });
                }
            } catch (error) {
                log.warn('ID lookup failed', payload.moduleId, error.message);
                reply({ event: 'lookupError', moduleId: payload.moduleId, message: String(error.message).replace(/^\[string "[^"]*"\]:\d+: /, '') });
            }
            break;
        }
        default:
    }
}

function saveBiosSettings(patch) {
    const current = Plugins.globalSettings || {};
    plugin.setGlobalSettings({ ...current, bios: { ...(current.bios || {}), ...patch } });
}

function handleBiosLookup(payload, reply) {
    switch (payload.cmd) {
        case 'biosInit': {
            ensureBios();
            const docDir = getDocDir();
            const modules = biosDocs.listModules(docDir);
            const live = biosDocs.matchAircraft(docDir, bios.stream.aircraft);
            const saved = Plugins.globalSettings?.bios?.module;
            const selected = (live && modules.includes(live) && live) || (modules.includes(saved) ? saved : '');
            reply({ event: 'biosInit', docDir, valid: biosDocs.isDocDir(docDir), modules, selected,
                aircraft: bios.stream.aircraft, liveMatch: live });
            break;
        }
        case 'biosPath': {
            const docDir = String(payload.path || '').trim();
            const valid = biosDocs.isDocDir(docDir);
            if (valid) saveBiosSettings({ docDir });
            reply({ event: 'biosModules', docDir, valid, modules: valid ? biosDocs.listModules(docDir) : [] });
            break;
        }
        case 'biosData': {
            const docDir = String(payload.path || '').trim();
            try {
                if (!biosDocs.listModules(docDir).includes(payload.module)) throw new Error('Module not found in the DCS-BIOS documentation');
                const rows = biosDocs.lookupRows(docDir, payload.module);
                saveBiosSettings({ docDir, module: payload.module });
                for (let offset = 0; offset === 0 || offset < rows.length; offset += LOOKUP_CHUNK) {
                    reply({ event: 'biosData', module: payload.module, total: rows.length, offset,
                        rows: rows.slice(offset, offset + LOOKUP_CHUNK) });
                }
            } catch (error) {
                log.warn('DCS-BIOS lookup failed', payload.module, error.message);
                reply({ event: 'biosError', module: payload.module, message: error.message });
            }
            break;
        }
        default:
    }
}

function handlePropertyInspector({ action, context, payload = {} }) {
    const reply = (body) => plugin.ws.send(JSON.stringify({
        event: 'sendToPropertyInspector', action, context, payload: body
    }));
    const publishStatus = () => reply({
        event: 'status', status: dcs.status(), bios: bios.status(), biosActive: bios.active, conditions: conditionCatalog()
    });
    if (String(payload.cmd).startsWith('lookup')) {
        handleLookup(payload, reply);
        return;
    }
    if (String(payload.cmd).startsWith('bios')) {
        handleBiosLookup(payload, reply);
        return;
    }
    switch (payload.cmd) {
        case 'status':
            publishStatus();
            break;
        case 'setConnection': {
            const connection = normalizeConnection(payload.connection);
            const settings = { ...Plugins.globalSettings, connection };
            if (payload.bios) settings.bios = { ...(Plugins.globalSettings?.bios || {}), ...normalizeBios(payload.bios) };
            plugin.setGlobalSettings(settings);
            dcs.connect(connection);
            if (payload.bios) bios.connect(settings.bios);
            setTimeout(publishStatus, 300);
            break;
        }
        case 'reset':
            dcs.sendReset();
            setTimeout(publishStatus, 500);
            break;
        case 'values': {
            const rows = [...dcs.values.entries()].sort((a, b) => a[0] - b[0]);
            const lines = rows.slice(0, MAX_DEBUG_ENTRIES).map(([id, value]) => `${id}=${value}`);
            if (rows.length > MAX_DEBUG_ENTRIES) lines.push(`... ${rows.length - MAX_DEBUG_ENTRIES} more`);
            reply({ event: 'values', module: dcs.module, text: lines.join('\n') });
            break;
        }
        default:
    }
}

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
    dialDown({ context }) { press(context, this.data[context]); },
    dialUp({ context }) { release(context, this.data[context]); },
    touchTap({ context, payload }) {
        if (payload.controller === 'Knob') pulse(context, this.data[context]);
    }
});

plugin.toggle = new Actions({
    ...lifecycle('toggle'),
    dialUp({ context }) { toggleSwitch(context, this.data[context]); },
    touchTap({ context, payload }) {
        if (payload.controller === 'Knob') toggleSwitch(context, this.data[context]);
    }
});

// Keypad actions (LCD keys): the same engine, driven by keyDown / keyUp.
plugin.keypush = new Actions({
    ...lifecycle('keypush'),
    keyDown({ context, payload }) {
        track(context, 'keypush', payload);
        press(context, this.data[context]);
    },
    keyUp({ context }) { release(context, this.data[context]); }
});

plugin.keyswitch = new Actions({
    ...lifecycle('keyswitch'),
    keyUp({ context, payload }) {
        track(context, 'keyswitch', payload);
        toggleSwitch(context, this.data[context]);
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
