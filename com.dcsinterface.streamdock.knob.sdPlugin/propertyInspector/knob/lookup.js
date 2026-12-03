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
    return row.crew.split('+').map((n) => names[n] || t('crew {n}', { n })).join('+');
};
const deviceLabel = (row) => (row.device ? `${row.device}(${row.deviceId})` : t('device {id}', { id: row.deviceId }));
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
    setInfo(t('Loading {name}...', { name: lk.module.selectedOptions[0].textContent }));
    sendLookup({ cmd: 'lookupData', path: lk.path.value.trim(), moduleId: LK.moduleId, force });
}

function handleLookupEvent(payload) {
    switch (payload.event) {
        case 'lookupInit':
            lk.path.value = payload.dcsPath || '';
            fillModuleSelect(payload.modules, payload.selected);
            if (!payload.dcsPath) setInfo(t('DCS install path not found. Enter the folder that contains Mods\\aircraft.'), true);
            else if (!payload.modules.length) setInfo(t('No modules with a clickable cockpit found in this path.'), true);
            else if (payload.liveMatch) setInfo(t('DCS is running {module}: module selected automatically.', { module: payload.liveModule }));
            if (lk.module.value) loadModule();
            break;
        case 'lookupModules':
            if (!payload.valid) {
                setInfo(t('Path not found: {path} (needs Mods\\aircraft inside)', { path: payload.dcsPath }), true);
                break;
            }
            fillModuleSelect(payload.modules, lk.module.value);
            setInfo(t('{count} modules found.', { count: payload.modules.length }));
            if (lk.module.value) loadModule();
            break;
        case 'lookupData':
            if (payload.moduleId !== LK.moduleId) break;
            if (payload.offset === 0) LK.rows = [];
            LK.rows.push(...payload.rows.map(toRow));
            LK.total = payload.total;
            if (LK.rows.length >= LK.total) setInfo(t('{count} clickable elements in {name}.', { count: LK.total, name: lk.module.selectedOptions[0].textContent }));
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
        meta.textContent = t('{device} - btn {button} - {type} - DCS ID {id} - click {value} - {min}..{max}', {
            device: deviceLabel(row), button: row.button, type: row.type, id: row.dcsId || '-', value: row.value || '-', min: row.min, max: row.max
        }) + (crew ? ` - ${crew}` : '');
        div.append(title, meta);
        div.addEventListener('click', () => {
            LK.selected = row;
            renderList();
            renderSelection();
        });
        lk.list.appendChild(div);
    }
    lk.count.textContent = LK.rows.length
        ? t('{shown} of {total} matches shown', { shown: Math.min(matches.length, MAX_LIST_ROWS), total: matches.length })
        : '';
}

// ---- fill settings --------------------------------------------------------------------------------------------

// What the last fill changed, so the result can name the fields and the form can show them (see showChanges).
let lastApplied = [];

// Fields that have no label of their own in the form.
const FIELD_LABELS = { dcs_id_compare_monitor: tx('State / lamp'), bios_state_control: tx('State / lamp'), dcs_id_compare_condition: tx('State / lamp'), dcs_id_comparison_value: tx('State / lamp') };

function fieldLabel(key) {
    if (FIELD_LABELS[key]) return t(FIELD_LABELS[key]);
    const els = [...document.querySelectorAll(`[data-key="${key}"]`)];
    const el = els.find((e) => !e.closest('[hidden]')) || els[0];
    const label = el?.closest('div')?.querySelector('label');
    return (label ? label.textContent : key).trim();
}

function flashFields(keys) {
    let scrolled = false;
    for (const key of keys) {
        for (const el of document.querySelectorAll(`[data-key="${key}"]`)) {
            if (el.closest('[hidden]')) continue;
            el.classList.remove('flash');
            void el.offsetWidth; // restart the animation
            el.classList.add('flash');
            setTimeout(() => el.classList.remove('flash'), 1800);
            const box = el.getBoundingClientRect();
            if (!scrolled && (box.top < 0 || box.bottom > window.innerHeight)) {
                el.scrollIntoView({ block: 'center', behavior: 'smooth' });
                scrolled = true;
            }
        }
    }
}

// Shows the message of a fill and, under it, which fields it changed; those fields flash in the form.
function showChanges(resultEl, message) {
    const keys = [...new Set(lastApplied)];
    resultEl.textContent = message;
    if (keys.length) {
        const note = document.createElement('div');
        note.className = 'lk-changed';
        note.textContent = t('Changed: {fields}', { fields: keys.map(fieldLabel).join(t(', ')) });
        resultEl.appendChild(note);
        flashFields(keys);
    }
    if (kind() === 'selector') { // the options list is what a selector fill changes
        const list = document.getElementById('selItems');
        list.classList.remove('flash');
        void list.offsetWidth;
        list.classList.add('flash');
        setTimeout(() => list.classList.remove('flash'), 1800);
    }
    lastApplied = [];
}

function setValues(values) {
    const defaults = defaultsFor();
    const applied = [];
    for (const [key, value] of Object.entries(values)) {
        if (!(key in defaults) || value === undefined) continue;
        writeSetting(key, value);
        // some keys have one input per data source
        for (const el of document.querySelectorAll(`[data-key="${key}"]`)) {
            if (el.type === 'checkbox') el.checked = !!value;
            else el.value = value;
            validate(el);
        }
        applied.push(`${key}=${value}`);
        lastApplied.push(key);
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
    const note = step > 0 ? '' : ` ${t('Click value is 0 (axis type): set "Increment per tick" yourself.')}`;
    return t('Rotation filled ({count} fields).{note}', { count: applied.length, note });
}

function fillPress(row) {
    const rotary = kind() === 'rotary';
    const values = {
        ...(rotary
            ? { push_enabled: true, push_device_id: idValue(row.deviceId), push_button_id: idValue(row.button) }
            : { device_id: idValue(row.deviceId), button_id: idValue(row.button) }),
        press_value: numText(row.value),
        release_value: releaseValue(row),
        ...(rotary ? {} : labelValues(row))
    };
    return t('Press command filled ({count} fields).', { count: setValues(values).length });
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
    return t('Switch filled ({count} fields): sends {first} when state is 0, {second} when state is 1.', { count: setValues(values).length, first, second });
}

const actionsForKind = {
    rotary: [
        [tx('Auto fill rotation'), fillRotation, true],
        [tx('Use as press command'), fillPress],
        [tx('State / lamp ID'), (row) => t('State ID set ({count} field).', { count: setValues({ dcs_id_compare_monitor: idValue(row.dcsId) }).length })],
        [tx('Value DCS ID'), (row) => t('Value ID set ({count} field).', { count: setValues({ dcs_id_string_monitor: idValue(row.dcsId) }).length })]
    ],
    push: [
        [tx('Auto fill press command'), fillPress, true],
        [tx('State / lamp ID'), (row) => t('State ID set ({count} field).', { count: setValues({ dcs_id_compare_monitor: idValue(row.dcsId) }).length })],
        [tx('Value DCS ID'), (row) => t('Value ID set ({count} field).', { count: setValues({ dcs_id_string_monitor: idValue(row.dcsId) }).length })]
    ],
    toggle: [
        [tx('Auto fill switch'), fillToggle, true],
        [tx('Value DCS ID'), (row) => t('Value ID set ({count} field).', { count: setValues({ dcs_id_string_monitor: idValue(row.dcsId) }).length })]
    ]
};

function renderSelection() {
    const row = LK.selected;
    lk.actions.textContent = '';
    lk.result.textContent = '';
    if (!row) {
        lk.selected.textContent = t('Select a row, then fill.');
        return;
    }
    const crew = crewLabel(row);
    lk.selected.textContent = t('{title} - {device}, btn {button}, DCS ID {id}, click {value}', {
        title: rowTitle(row), device: deviceLabel(row), button: row.button, id: row.dcsId || '-', value: row.value || '-'
    }) + (crew ? `, ${crew}` : '');
    for (const [label, handler, primary] of actionsForKind[kind()] || []) {
        const button = document.createElement('button');
        button.className = `btn btn-sm ${primary ? 'btn-primary' : 'btn-secondary'}`;
        button.textContent = t(label);
        button.addEventListener('click', () => {
            lastApplied = [];
            showChanges(lk.result, handler(row));
        });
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
    setInfo(t('Checking path...'));
    sendLookup({ cmd: 'lookupPath', path: lk.path.value.trim() });
});
lk.module.addEventListener('change', () => loadModule());
lk.reload.addEventListener('click', () => loadModule(true));
lk.search.addEventListener('input', renderList);
renderSelection();
