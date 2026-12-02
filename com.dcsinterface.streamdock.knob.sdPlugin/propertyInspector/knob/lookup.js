// ID Lookup panel: search a module's clickable elements and fill the settings of this action from a row.
// Relies on globals from index.js: $settings, DEFAULTS, kind(), validate(), updateMappingVisibility().

const LK = { modules: [], moduleId: '', rows: [], total: 0, selected: null, started: false };
const lk = {
    details: $('#lookupDetails'),
    path: $('#lkPath'),
    pathApply: $('#lkPathApply'),
    module: $('#lkModule'),
    reload: $('#lkReload'),
    info: $('#lkInfo'),
    search: $('#lkSearch'),
    list: $('#lkList'),
    count: $('#lkCount'),
    selected: $('#lkSelected'),
    actions: $('#lkActions'),
    result: $('#lkResult')
};
const MAX_LIST_ROWS = 120;

const isNum = (text) => text !== '' && text !== undefined && Number.isFinite(Number(text));
const isIntText = (text) => /^\d+$/.test(String(text));
const toRow = (r) => ({ device: r[0], deviceId: r[1], button: r[2], element: r[3], type: r[4], dcsId: r[5], value: r[6], min: r[7], max: r[8], hint: r[9], crew: r[10] || '' });
// Seats that can click an element. Heatblur's F-14 uses 0 = pilot, 1 = RIO.
const SEAT_NAMES = { F14: { 0: 'pilot', 1: 'RIO' } };
const crewLabel = (row) => {
    if (!row.crew) return '';
    const names = SEAT_NAMES[LK.moduleId.split('#')[0].replace(/BU$/, '')] || {};
    return row.crew.split('+').map((n) => names[n] || `crew ${n}`).join('+');
};
const deviceLabel = (row) => (row.device ? `${row.device}(${row.deviceId})` : `device ${row.deviceId}`);
const rowTitle = (row) => row.hint || row.element;

const sendLookup = (body) => $websocket.sendToPlugin(body);

function setInfo(text, isError = false) {
    lk.info.textContent = text;
    lk.info.style.color = isError ? '#ff8a8a' : '';
}

function fillModuleSelect(modules, selected) {
    LK.modules = modules;
    lk.module.innerHTML = '';
    for (const m of modules) {
        const option = document.createElement('option');
        option.value = m.id;
        option.textContent = m.label;
        lk.module.appendChild(option);
    }
    lk.module.value = modules.some((m) => m.id === selected) ? selected : (modules[0]?.id || '');
}

function loadModule(force = false) {
    LK.moduleId = lk.module.value;
    LK.rows = [];
    LK.total = 0;
    LK.selected = null;
    renderList();
    renderSelection();
    if (!LK.moduleId) return;
    setInfo(`Loading ${lk.module.selectedOptions[0].textContent}...`);
    sendLookup({ cmd: 'lookupData', path: lk.path.value.trim(), moduleId: LK.moduleId, force });
}

function handleLookupEvent(payload) {
    switch (payload.event) {
        case 'lookupInit':
            lk.path.value = payload.dcsPath || '';
            fillModuleSelect(payload.modules, payload.selected);
            if (!payload.dcsPath) setInfo('DCS install path not found. Enter the folder that contains Mods\\aircraft.', true);
            else if (!payload.modules.length) setInfo('No modules with a clickable cockpit found in this path.', true);
            else if (payload.liveMatch) setInfo(`DCS is running ${payload.liveModule}: module selected automatically.`);
            if (lk.module.value) loadModule();
            break;
        case 'lookupModules':
            if (!payload.valid) {
                setInfo(`Path not found: ${payload.dcsPath} (needs Mods\\aircraft inside)`, true);
                break;
            }
            fillModuleSelect(payload.modules, lk.module.value);
            setInfo(`${payload.modules.length} modules found.`);
            if (lk.module.value) loadModule();
            break;
        case 'lookupData':
            if (payload.moduleId !== LK.moduleId) break;
            if (payload.offset === 0) LK.rows = [];
            LK.rows.push(...payload.rows.map(toRow));
            LK.total = payload.total;
            if (LK.rows.length >= LK.total) setInfo(`${LK.total} clickable elements in ${lk.module.selectedOptions[0].textContent}.`);
            renderList();
            break;
        case 'lookupError':
            if (payload.moduleId === LK.moduleId) setInfo(payload.message, true);
            break;
        default:
    }
}

// ---- list ---------------------------------------------------------------------------------------------------

function filteredRows() {
    const tokens = lk.search.value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return LK.rows;
    return LK.rows.filter((row) => {
        const text = `${row.hint} ${row.element} ${row.device} ${row.deviceId} ${row.button} ${row.type} ${row.dcsId} ${crewLabel(row)}`.toLowerCase();
        return tokens.every((token) => text.includes(token));
    });
}

function renderList() {
    const matches = filteredRows();
    lk.list.textContent = '';
    for (const row of matches.slice(0, MAX_LIST_ROWS)) {
        const div = document.createElement('div');
        div.className = `lk-row${row === LK.selected ? ' selected' : ''}`;
        const title = document.createElement('div');
        title.className = 'lk-hint';
        title.textContent = rowTitle(row);
        const meta = document.createElement('div');
        meta.className = 'lk-meta';
        const crew = crewLabel(row);
        meta.textContent = `${deviceLabel(row)} - btn ${row.button} - ${row.type} - DCS ID ${row.dcsId || '-'} - click ${row.value || '-'} - ${row.min}..${row.max}${crew ? ` - ${crew}` : ''}`;
        div.append(title, meta);
        div.addEventListener('click', () => {
            LK.selected = row;
            renderList();
            renderSelection();
        });
        lk.list.appendChild(div);
    }
    lk.count.textContent = LK.rows.length
        ? `${Math.min(matches.length, MAX_LIST_ROWS)} of ${matches.length} matches shown`
        : '';
}

// ---- fill settings --------------------------------------------------------------------------------------------

function setValues(values) {
    const defaults = defaultsFor();
    const applied = [];
    for (const [key, value] of Object.entries(values)) {
        if (!(key in defaults) || value === undefined) continue;
        $settings[key] = value;
        // some keys have one input per data source
        for (const el of document.querySelectorAll(`[data-key="${key}"]`)) {
            if (el.type === 'checkbox') el.checked = !!value;
            else el.value = value;
            validate(el);
        }
        applied.push(`${key}=${value}`);
    }
    updateMappingVisibility();
    return applied;
}

const labelValues = (row) => {
    const current = document.querySelector('[data-key="label"]').value.trim();
    return current ? {} : { label: rowTitle(row).slice(0, 24) };
};
const idValue = (text) => (isIntText(text) ? text : undefined);
const numText = (text) => (isNum(text) ? String(Number(text)) : undefined);

// Release value: the other end of the element's range (a button pressed at 1 with range 0..1 releases to 0).
function releaseValue(row) {
    const value = Number(row.value);
    if (isNum(row.value) && isNum(row.min) && isNum(row.max)) {
        if (value === Number(row.max)) return String(Number(row.min));
        if (value === Number(row.min)) return String(Number(row.max));
    }
    return '0';
}

function fillRotation(row) {
    const step = Math.abs(Number(row.value));
    const values = {
        device_id: idValue(row.deviceId),
        button_id: idValue(row.button),
        dcs_id_increment_monitor: idValue(row.dcsId),
        increment_value: isNum(row.value) && step > 0 ? String(step) : undefined,
        increment_min: numText(row.min),
        increment_max: numText(row.max),
        ...labelValues(row)
    };
    const applied = setValues(values);
    const note = step > 0 ? '' : ' Click value is 0 (axis type): set "Increment per tick" yourself.';
    return `Rotation filled (${applied.length} fields).${note}`;
}

function fillPress(row) {
    const rotary = kind() === 'rotary';
    const values = {
        ...(rotary
            ? { push_enabled: true, push_device_id: idValue(row.deviceId), push_button_id: idValue(row.button) }
            : { device_id: idValue(row.deviceId), button_id: idValue(row.button) }),
        press_value: numText(row.value),
        release_value: releaseValue(row),
        disable_release_check: false,
        ...(rotary ? {} : labelValues(row))
    };
    return `Press command filled (${setValues(values).length} fields).`;
}

function siblings(row) {
    return LK.rows.filter((r) => r.deviceId === row.deviceId && r.button === row.button && r.element === row.element);
}

function fillToggle(row) {
    const group = siblings(row);
    const positive = group.find((r) => Number(r.value) > 0);
    const negative = group.find((r) => Number(r.value) < 0);
    const first = positive ? positive.value : row.value;
    const second = negative ? negative.value : (isNum(row.value) ? String(-Number(row.value)) : '');
    const values = {
        device_id: idValue(row.deviceId),
        button_id: idValue(row.button),
        send_when_first_state_value: numText(first),
        send_when_second_state_value: numText(second),
        dcs_id_compare_monitor: idValue(row.dcsId),
        dcs_id_compare_condition: 'GREATER_THAN',
        dcs_id_comparison_value: '0',
        ...labelValues(row)
    };
    return `Switch filled (${setValues(values).length} fields): sends ${first} when state is 0, ${second} when state is 1.`;
}

const actionsForKind = {
    rotary: [
        ['Auto fill rotation', fillRotation, true],
        ['Use as press command', fillPress],
        ['State / lamp ID', (row) => `State ID set (${setValues({ dcs_id_compare_monitor: idValue(row.dcsId) }).length} field).`],
        ['Value DCS ID', (row) => `Value ID set (${setValues({ dcs_id_string_monitor: idValue(row.dcsId) }).length} field).`]
    ],
    push: [
        ['Auto fill press command', fillPress, true],
        ['State / lamp ID', (row) => `State ID set (${setValues({ dcs_id_compare_monitor: idValue(row.dcsId) }).length} field).`],
        ['Value DCS ID', (row) => `Value ID set (${setValues({ dcs_id_string_monitor: idValue(row.dcsId) }).length} field).`]
    ],
    toggle: [
        ['Auto fill switch', fillToggle, true],
        ['Value DCS ID', (row) => `Value ID set (${setValues({ dcs_id_string_monitor: idValue(row.dcsId) }).length} field).`]
    ]
};

function renderSelection() {
    const row = LK.selected;
    lk.actions.textContent = '';
    lk.result.textContent = '';
    if (!row) {
        lk.selected.textContent = 'Select a row, then fill.';
        return;
    }
    const crew = crewLabel(row);
    lk.selected.textContent = `${rowTitle(row)} - ${deviceLabel(row)}, btn ${row.button}, DCS ID ${row.dcsId || '-'}, click ${row.value || '-'}${crew ? `, ${crew}` : ''}`;
    for (const [label, handler, primary] of actionsForKind[kind()] || []) {
        const button = document.createElement('button');
        button.className = `btn btn-sm ${primary ? 'btn-primary' : 'btn-secondary'}`;
        button.textContent = label;
        button.addEventListener('click', () => { lk.result.textContent = handler(row); });
        lk.actions.appendChild(button);
    }
}

// ---- events ---------------------------------------------------------------------------------------------------

lk.details.addEventListener('toggle', () => {
    if (lk.details.open && !LK.started) {
        LK.started = true;
        sendLookup({ cmd: 'lookupInit' });
    }
});
lk.pathApply.addEventListener('click', () => {
    setInfo('Checking path...');
    sendLookup({ cmd: 'lookupPath', path: lk.path.value.trim() });
});
lk.module.addEventListener('change', () => loadModule());
lk.reload.addEventListener('click', () => loadModule(true));
lk.search.addEventListener('input', renderList);
renderSelection();
