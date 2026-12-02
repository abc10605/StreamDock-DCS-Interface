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
const { renderKnob, renderSelector } = require('./render');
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
    dcs_id_compare_monitor: '',
    dcs_id_compare_condition: 'GREATER_THAN',
    dcs_id_comparison_value: '0',
    lamp_style: 'dot', // 'dot' (small indicator) or 'fill' (the whole screen lights up)
    lamp_color: 'green'
};
const PUSH_VALUES = { press_value: '1', release_value: '0', disable_release_check: false };
// source: 'bios' (DCS-BIOS control names, the default) or 'exportscript' (Device/Button/DCS IDs). It has no stored
// default: settings saved before DCS-BIOS existed have no `source`, and those with ExportScript IDs stay ExportScript.
const BIOS_COMMON = { bios_module: '', bios_control: '', bios_value_control: '', bios_state_control: '' };
const BIOS_PUSH = { bios_press_arg: '1', bios_release_arg: '0' };
const DEFAULTS = {
    rotary: {
        ...DISPLAY_DEFAULTS, ...PUSH_VALUES,
        device_id: '', button_id: '', dcs_id_increment_monitor: '',
        increment_value: '0.1', increment_min: '0', increment_max: '1',
        increment_cycle_allowed_check: false, invert_direction: false,
        push_enabled: false, push_device_id: '', push_button_id: '',
        ...BIOS_COMMON, ...BIOS_PUSH, bios_step: '', bios_push_control: ''
    },
    push: { ...DISPLAY_DEFAULTS, ...PUSH_VALUES, device_id: '', button_id: '', ...BIOS_COMMON, ...BIOS_PUSH },
    toggle: {
        ...DISPLAY_DEFAULTS, device_id: '', button_id: '',
        send_when_first_state_value: '1', send_when_second_state_value: '-1',
        ...BIOS_COMMON, bios_first_arg: '1', bios_second_arg: '0'
    }
};

// Key (Keypad) actions reuse the knob logic: keypush = push, keyswitch = toggle, keyincrement = rotary.
const BEHAVIOR = { keypush: 'push', keyswitch: 'toggle', keyincrement: 'rotary', keyselector: 'selector' };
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
    const image = rt.behavior === 'selector'
        ? renderSelector(selectorActions.buildView(context, s), size)
        : renderKnob({ ...buildView(context, s), lampStyle: s.lamp_style, lampColor: s.lamp_color }, size);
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
        rt = { kind, behavior: BEHAVIOR[kind] || kind, size: null, local: null, optimistic: null, lastImage: '', lastRenderAt: 0, pendingForce: false };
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

function press(context, s) {
    if (usesBios(s)) return biosActions.press(context, s);
    const target = pressTarget(runtime.get(context).behavior, s);
    if (target.enabled) sendValue(context, target.device, target.button, s.press_value);
    return undefined;
}

function release(context, s) {
    if (usesBios(s)) return biosActions.release(context, s);
    const target = pressTarget(runtime.get(context).behavior, s);
    if (target.enabled && !s.disable_release_check && String(s.release_value ?? '') !== '') {
        sendValue(context, target.device, target.button, s.release_value);
    }
    return undefined;
}

function pulse(context, s) {
    const rt = runtime.get(context);
    clearTimeout(rt.pulseTimer);
    press(context, s);
    rt.pulseTimer = setTimeout(() => release(context, s), PULSE_MS);
}

function toggleSwitch(context, s) {
    if (usesBios(s)) {
        biosActions.toggle(context, s);
        return;
    }
    const lamp = lampState(s);
    const value = lamp ? s.send_when_second_state_value : s.send_when_first_state_value;
    sendValue(context, s.device_id, s.button_id, value);
}

function rotate(context, s, ticks) {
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
    const publishStatus = () => reply({ event: 'status', status: dcs.status(), bios: bios.status(), biosActive: bios.active });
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

const lifecycle = (kind) => ({
    default: DEFAULTS[kind],
    _willAppear({ context, payload }) {
        track(context, kind, payload);
        ensureLinks(this.data[context], kind);
        scheduleRender(context, true);
    },
    _didReceiveSettings({ context, payload }) {
        track(context, kind, payload);
        ensureLinks(this.data[context], kind);
        scheduleRender(context, true);
    },
    _willDisappear({ context }) {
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
};

process.on('exit', () => {
    dcs.close();
    bios.close();
});
