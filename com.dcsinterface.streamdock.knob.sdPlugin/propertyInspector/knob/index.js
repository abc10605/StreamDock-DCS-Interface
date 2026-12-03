/// <reference path="../utils/common.js" />
/// <reference path="../utils/action.js" />

const $local = false, $back = false, $dom = {
    main: $('.sdpi-wrapper'),
    status: $('#status'),
    biosStatus: $('#biosStatus'),
    values: $('#values'),
    ip: $('#connIp'),
    rx: $('#connRx'),
    tx: $('#connTx'),
    biosGroup: $('#biosGroup'),
    biosRx: $('#biosRx'),
    biosTx: $('#biosTx'),
    applyConn: $('#applyConn'),
    resetDcs: $('#resetDcs'),
    showValues: $('#showValues'),
    mappingRow: $('#mappingRow'),
    commandTitle: $('#commandTitle'),
    pushTitle: $('#pushTitle'),
    passthrough: $('#passthrough'),
    connDetails: $('#connDetails'),
    connSummary: $('#connSummary'),
    formatDetails: $('#formatDetails')
};

// Mirrors the defaults in plugin/index.js
const DISPLAY_DEFAULTS = {
    label: '',
    dcs_id_string_monitor: '',
    string_monitor_passthrough_check: true,
    string_monitor_mapping: '',
    scale_enabled: false,
    scale_in_min: '0', scale_in_max: '65535', scale_out_min: '0', scale_out_max: '360',
    scale_decimals: '0', scale_suffix: '°', scale_wrap: false,
    substr_start: '', substr_length: '',
    dcs_id_compare_monitor: '',
    dcs_id_compare_condition: 'GREATER_THAN',
    dcs_id_comparison_value: '0',
    lamp_style: 'dot',
    lamp_color: 'green'
};
const PUSH_VALUES = { press_value: '1', release_value: '' };
const BIOS_COMMON = { bios_module: '', bios_control: '', bios_value_control: '', bios_state_control: '' };
const BIOS_PUSH = { bios_press_arg: '1', bios_release_arg: '' };
const SECOND_PRESS = {
    second_press_enabled: false, second_press_value: '0', second_release_value: '',
    bios_second_press_arg: '0', bios_second_release_arg: '', second_label: ''
};
const DEFAULTS = {
    rotary: {
        source: 'bios',
        ...DISPLAY_DEFAULTS, ...PUSH_VALUES,
        device_id: '', button_id: '', dcs_id_increment_monitor: '',
        increment_value: '0.1', increment_min: '0', increment_max: '1',
        increment_cycle_allowed_check: false, invert_direction: false,
        push_enabled: false, push_device_id: '', push_button_id: '',
        ...BIOS_COMMON, ...BIOS_PUSH, bios_step: '', bios_push_control: '', bios_spring: 'auto'
    },
    push: { source: 'bios', ...DISPLAY_DEFAULTS, label_only: false, ...PUSH_VALUES, device_id: '', button_id: '', ...BIOS_COMMON, ...BIOS_PUSH, ...SECOND_PRESS },
    toggle: {
        source: 'bios',
        ...DISPLAY_DEFAULTS, label_only: false, device_id: '', button_id: '',
        send_when_first_state_value: '1', send_when_second_state_value: '-1',
        ...BIOS_COMMON, bios_first_arg: '1', bios_second_arg: '0'
    }
};
// Key actions use the same settings as their knob counterpart: keypush = push, keyswitch = toggle, keyincrement = rotary.
const BEHAVIOR = { keypush: 'push', keyswitch: 'toggle', keyincrement: 'rotary', keyselector: 'selector', keylabel: 'label', keycondition: 'condition' };
const KEY_DEFAULTS = { lamp_style: 'fill' };
DEFAULTS.condition = { condition_name: 'MODE', condition_mode: 'set', condition_value: '', condition_values: '', label: '', lamp_style: 'fill', lamp_color: 'green' };
DEFAULTS.label = { label: '', label_font_size: '', label_color: '#ffffff', label_bg: '#181c26', label_align: 'center', label_bold: true };
DEFAULTS.selector = { label: '', bios_module: '', selector_wrap: true, selector_tap: false, invert_direction: false, lamp_color: 'green' };
const DEFAULT_CONNECTION = { ip: '127.0.0.1', rxPort: 1726, txPort: 26027 };
const DEFAULT_BIOS = { group: '239.255.50.10', rxPort: 5010, txPort: 7778 };

const actionName = () => $action.split('.').pop();
const isKey = () => actionName() in BEHAVIOR;
const kind = () => BEHAVIOR[actionName()] || actionName();
const defaultsFor = () => ({
    ...(DEFAULTS[kind()] || {}),
    ...(isKey() && !['selector', 'condition'].includes(kind()) ? KEY_DEFAULTS : {}),
    ...(kind() === 'condition' ? {} : { condition_name: '' })
});

// Conditions: an action follows a named condition and carries a settings copy per value in `variants` (see
// plugin/logic.effectiveSettings). `editing` is the variant whose settings the form shows (null = the default settings).
// Every setting is written through writeSetting() so it lands in the variant being edited.
let editing = null;
const variantsOf = (base) => (base && typeof base.variants === 'object' && base.variants) || {};
// Settings of the action itself (the condition it follows), never part of a variant.
const isBaseField = (el) => 'base' in el.dataset || el.dataset.key === 'condition_name';
function writeSetting(key, value, baseOnly = false) {
    if (editing === null || baseOnly) {
        $settings[key] = value;
        return;
    }
    const variants = { ...variantsOf($settings) };
    variants[editing] = { ...(variants[editing] || {}), [key]: value };
    $settings.variants = variants;
}
const fields = () => $('[data-key]', true);
let pollTimer = null;
let currentSource = 'bios';
// Settings saved before DCS-BIOS existed have no source: keep ExportScript when they carry ExportScript IDs.
const ES_KEYS = ['device_id', 'button_id', 'push_device_id', 'push_button_id', 'dcs_id_increment_monitor', 'dcs_id_string_monitor', 'dcs_id_compare_monitor'];
const inferSource = (settings) => (ES_KEYS.some((key) => String(settings[key] ?? '').trim() !== '') ? 'exportscript' : 'bios');

const isEmptyOrNumber = (text) => text === '' || /^[+-]?(\d+\.?\d*|\.\d+)$/.test(text);
const isEmptyOrInteger = (text) => text === '' || /^\d+$/.test(text);
const isEmptyOrSigned = (text) => text === '' || /^[+-]?\d+$/.test(text);

const valueOf = (key) => (document.querySelector(`[data-key="${key}"]`)?.value ?? '').trim();
const scaleOn = () => [...document.querySelectorAll('[data-key="scale_enabled"]')].some((box) => box.checked);

// Rules that involve more than one field; a field is re-checked when one it depends on changes (RELATED).
const RELATED = { increment_min: ['increment_max'], increment_max: ['increment_min'], scale_in_min: ['scale_in_max'] };
function relationProblem(key, text) {
    if (text === '') return '';
    switch (key) {
        case 'increment_value': return Number(text) <= 0 ? t('Must be greater than 0.') : '';
        case 'increment_min': return valueOf('increment_max') !== '' && Number(text) > Number(valueOf('increment_max')) ? t('Must not be greater than Range max.') : '';
        case 'increment_max': return valueOf('increment_min') !== '' && Number(text) < Number(valueOf('increment_min')) ? t('Must not be smaller than Range min.') : '';
        case 'scale_in_max': return scaleOn() && valueOf('scale_in_min') !== '' && Number(text) === Number(valueOf('scale_in_min')) ? t('Must differ from Input min.') : '';
        case 'scale_decimals': return Number(text) > 4 ? t('Use 0 to 4 decimals.') : '';
        default: return '';
    }
}

// The reason a value is not accepted, or '' when it is fine.
function fieldProblem(el) {
    const key = el.dataset.key;
    if (el.type === 'checkbox' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || key === 'label' || el.dataset.type === 'text') return '';
    const text = el.value.trim();
    if (el.dataset.type === 'number') {
        if (!isEmptyOrNumber(text)) return t('Enter a number (e.g. 0.1).');
    } else if (el.dataset.type === 'signed') {
        if (!isEmptyOrSigned(text)) return t('Enter a whole number (e.g. 3, or -3 from the end).');
    } else if (!isEmptyOrInteger(text)) {
        return t('Enter a whole number, 0 or more (e.g. 12).');
    }
    return relationProblem(key, text);
}

function validate(el) {
    const problem = fieldProblem(el);
    el.classList.toggle('is-invalid', !!problem);
    let note = el.nextElementSibling;
    if (!note?.classList.contains('invalid-feedback')) {
        if (!problem) return;
        note = document.createElement('div');
        note.className = 'invalid-feedback';
        el.after(note);
    }
    note.textContent = problem;
}

function validateRelated(key) {
    for (const other of RELATED[key] || []) for (const el of document.querySelectorAll(`[data-key="${other}"]`)) validate(el);
}

function applyKind() {
    const checked = (key) => [...document.querySelectorAll(`[data-key="${key}"]`)].some((box) => box.checked);
    // data-if="key=a,b" (the field's value is one of them) or "key:filled" (the field is not empty)
    const ifOk = (rule) => {
        const match = /^([a-z_]+)([=:])(.*)$/.exec(rule || '');
        if (!match) return true;
        const value = (document.querySelector(`[data-key="${match[1]}"]`)?.value ?? '').trim();
        return match[2] === ':' ? value !== '' : match[3].split(',').includes(value);
    };
    for (const el of $('[data-for], [data-src], [data-needs], [data-unless], [data-if]', true)) {
        const kindOk = !el.dataset.for || el.dataset.for.split(' ').includes(kind());
        const sourceOk = !el.dataset.src || el.dataset.src === currentSource;
        const keyHidden = isKey() && el.dataset.hideForKey === kind();
        const needsOk = (!el.dataset.needs || checked(el.dataset.needs)) && (!el.dataset.unless || !checked(el.dataset.unless));
        el.hidden = !(kindOk && sourceOk && needsOk && ifOk(el.dataset.if)) || keyHidden;
    }
    const rotary = kind() === 'rotary';
    $dom.commandTitle.textContent = rotary ? (isKey() ? t('Press command (each press sends the new value)') : t('Rotation command (each tick sends the new value)')) : t('DCS Command');
    for (const label of $('[data-invert-label]', true)) {
        label.textContent = !isKey() ? t('Invert rotation direction')
            : (kind() === 'selector' ? t('Go to the previous option instead of the next') : t('Decrease instead of increase'));
    }
    $dom.pushTitle.textContent = rotary ? t('Press command (optional)') : t('Press command');}

function updateMappingVisibility() {
    $dom.mappingRow.hidden = $dom.passthrough.checked;
}

// `base` is the action's saved settings; the form shows them, or the variant being edited.
function fillSettings(base) {
    const defaults = defaultsFor();
    if (editing !== null && !Object.prototype.hasOwnProperty.call(variantsOf(base), editing)) editing = null;
    const settings = editing === null ? base : variantsOf(base)[editing];
    if (settings.disable_release_check) { // the old checkbox: sending nothing on release is now an empty release value
        for (const key of ['release_value', 'bios_release_arg']) { settings[key] = ''; writeSetting(key, ''); }
        settings.disable_release_check = false;
        writeSetting('disable_release_check', false);
    }
    for (const el of fields()) {
        const key = el.dataset.key;
        if (!(key in defaults)) continue;
        const baseOnly = isBaseField(el);
        const source = baseOnly ? base : settings;
        let value = source[key];
        if (value === undefined) {
            value = key === 'source' ? inferSource(source) : defaults[key];
            writeSetting(key, value, baseOnly);
        }
        if (el.type === 'checkbox') el.checked = !!value;
        else el.value = value;
        validate(el);
    }
    currentSource = kind() === 'selector' ? 'bios' : (settings.source || inferSource(settings));
    applyKind();
    updateMappingVisibility();
    // the formatting options are tucked away; open them when one is in use so nothing active is hidden
    const formatting = !!settings.scale_enabled || settings.string_monitor_passthrough_check === false
        || String(settings.substr_start ?? '').trim() !== '' || String(settings.substr_length ?? '').trim() !== '';
    if (formatting) $dom.formatDetails.open = true;
    if (kind() === 'selector') renderSelectorItems(settings.selector_items);
    renderVariantUi(base);
}

const packetAge = (status) => (status.lastPacketAgeMs === null ? '' : t(', last packet {seconds} s ago', { seconds: (status.lastPacketAgeMs / 1000).toFixed(1) }));

function describeStatus(status) {
    const where = `${status.ip}:${status.rxPort}`;
    if (status.state === 'bind-error') {
        return t('ExportScript: cannot listen on {where} ({error}). Commands are still sent, but values are not read back, so the knob tracks its own value.', { where, error: status.error });
    }
    if (status.state !== 'listening') return t('ExportScript: not connected.');
    if (!status.packets) {
        return t('ExportScript: listening on {where}, no data yet. Start a DCS mission with DCS-ExportScript running (an aircraft without an ExportScript module exports nothing). If the original DCS Interface plugin is also running, it may be holding this port (see README).', { where });
    }
    return t('ExportScript: receiving on {where}: {module}, {count} values{age}.', {
        where, module: status.module || t('module unknown'), count: status.ids, age: packetAge(status)
    });
}

function describeBios(status, active) {
    if (!active) return t('DCS-BIOS: not used yet (select it as the data source of an action).');
    const where = `${status.group}:${status.rxPort}`;
    if (status.state === 'bind-error') return t('DCS-BIOS: cannot listen on {where} ({error}).', { where, error: status.error });
    if (status.state !== 'listening') return t('DCS-BIOS: not connected.');
    if (!status.packets) {
        return t('DCS-BIOS: listening on {where}, no data yet. Start a mission with DCS-BIOS installed (Export.lua loads Scripts\\DCS-BIOS\\BIOS.lua).', { where });
    }
    return t('DCS-BIOS: receiving {aircraft}, {packets} packets (largest {largest} B), {words} values{age}.', {
        aircraft: status.aircraft || t('aircraft unknown'), packets: status.packets, largest: status.largestPacket, words: status.words, age: packetAge(status)
    });
}

// One line for the collapsed connection panel; a bind error opens the panel (once) so the problem is not hidden.
function summarizeConnection(payload) {
    const es = payload.status || {};
    const bios = payload.bios || {};
    const part = (name, state, packets) => {
        if (state === 'bind-error') return [t('{name}: port busy', { name }), 2];
        if (state !== 'listening') return [t('{name}: off', { name }), 0];
        return packets ? [t('{name}: receiving', { name }), 3] : [t('{name}: no data', { name }), 1];
    };
    const parts = [part('ExportScript', es.state, es.packets)];
    if (payload.biosActive) parts.push(part('DCS-BIOS', bios.state, bios.packets));
    const worst = parts.some(([, level]) => level === 2) ? 'danger' : (parts.some(([, level]) => level < 2) ? 'warning' : 'success');
    $dom.connSummary.textContent = `- ${parts.map(([text]) => text).join(' / ')}`;
    $dom.connSummary.className = `fw-normal small text-${worst}`;
    if (worst === 'danger' && !summarizeConnection.opened) {
        summarizeConnection.opened = true;
        $dom.connDetails.open = true;
    }
}
function showConnection(connection) {
    const c = { ...DEFAULT_CONNECTION, ...(connection || {}) };
    if (document.activeElement !== $dom.ip) $dom.ip.value = c.ip;
    if (document.activeElement !== $dom.rx) $dom.rx.value = c.rxPort;
    if (document.activeElement !== $dom.tx) $dom.tx.value = c.txPort;
}

function showBiosConnection(bios) {
    const c = { ...DEFAULT_BIOS, ...(bios || {}) };
    if (document.activeElement !== $dom.biosGroup) $dom.biosGroup.value = c.group;
    if (document.activeElement !== $dom.biosRx) $dom.biosRx.value = c.rxPort;
    if (document.activeElement !== $dom.biosTx) $dom.biosTx.value = c.txPort;
}

const $propEvent = {
    didReceiveSettings({ settings }) {
        applyKind();
        fillSettings(settings);
        if (!pollTimer) {
            $websocket.getGlobalSettings();
            $websocket.sendToPlugin({ cmd: 'status' });
            pollTimer = setInterval(() => $websocket.sendToPlugin({ cmd: 'status' }), 2000);
        }
    },
    didReceiveGlobalSettings({ settings }) {
        showConnection(settings?.connection);
        showBiosConnection(settings?.bios);
    },
    sendToPropertyInspector(payload) {
        const name = String(payload.event);
        if (name.startsWith('lookup')) {
            handleLookupEvent(payload);
        } else if (name.startsWith('bios')) {
            handleBiosLookupEvent(payload);
        } else if (name === 'status') {
            $dom.status.textContent = describeStatus(payload.status);
            $dom.biosStatus.textContent = describeBios(payload.bios || {}, payload.biosActive);
            showConnection(payload.status);
            if (payload.biosActive) showBiosConnection(payload.bios);
            summarizeConnection(payload);
            if (payload.conditions) updateConditionInfo(payload.conditions);
        } else if (name === 'values') {
            $dom.values.hidden = false;
            $dom.values.value = `${payload.module || t('module unknown')}\n${payload.text || t('(no values received yet)')}`;
        }
    }
};

for (const el of fields()) {
    el.on('change', () => {
        const key = el.dataset.key;
        writeSetting(key, el.type === 'checkbox' ? el.checked : el.value.trim(), isBaseField(el));
        validate(el);
        validateRelated(key);
        if (key === 'scale_enabled') validateRelated('scale_in_min');
        for (const other of document.querySelectorAll(`[data-key="${key}"]`)) { // one setting, one input per data source
            if (other === el) continue;
            if (other.type === 'checkbox') other.checked = el.checked;
            else other.value = el.value;
        }
        if (key === 'string_monitor_passthrough_check') updateMappingVisibility();
        if (['second_press_enabled', 'label_only', 'scale_enabled', 'condition_name', 'condition_mode'].includes(key)) applyKind();
        if (key === 'condition_name') renderVariantUi($settings);
        if (key === 'source') {
            currentSource = el.value;
            applyKind();
        }
    });
}

$dom.applyConn.on('click', () => {
    const rxPort = Number($dom.rx.value);
    const txPort = Number($dom.tx.value);
    const biosRx = Number($dom.biosRx.value);
    const biosTx = Number($dom.biosTx.value);
    const validPort = (n) => Number.isInteger(n) && n > 0 && n < 65536;
    if (![rxPort, txPort, biosRx, biosTx].every(validPort)) {
        $dom.status.textContent = t('Ports must be numbers between 1 and 65535.');
        return;
    }
    const ip = $dom.ip.value.trim() || DEFAULT_CONNECTION.ip;
    $websocket.sendToPlugin({
        cmd: 'setConnection',
        connection: { ip, rxPort, txPort },
        bios: { host: ip, group: $dom.biosGroup.value.trim() || DEFAULT_BIOS.group, rxPort: biosRx, txPort: biosTx }
    });
    $dom.status.textContent = t('Applying...');
});

const SCALE_PRESETS = {
    degrees: { scale_in_min: '0', scale_in_max: '65535', scale_out_min: '0', scale_out_max: '360', scale_decimals: '0', scale_suffix: '°', scale_wrap: true },
    percent: { scale_in_min: '0', scale_in_max: '65535', scale_out_min: '0', scale_out_max: '100', scale_decimals: '0', scale_suffix: '%', scale_wrap: false }
};
for (const button of $('[data-scale-preset]', true)) {
    button.addEventListener('click', () => setValues(SCALE_PRESETS[button.dataset.scalePreset]));
}

$dom.resetDcs.on('click', () => $websocket.sendToPlugin({ cmd: 'reset' }));
$dom.showValues.on('click', () => $websocket.sendToPlugin({ cmd: 'values' }));
