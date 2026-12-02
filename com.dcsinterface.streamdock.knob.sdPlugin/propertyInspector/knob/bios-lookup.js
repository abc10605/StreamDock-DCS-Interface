// DCS-BIOS Lookup panel: search a module's controls and fill this action's settings from one.
// Relies on globals from index.js / lookup.js: $settings, kind(), setValues(), isNum().

const BK = { modules: [], module: '', rows: [], total: 0, selected: null, started: false };
const bk = {
    details: $('#biosDetails'),
    path: $('#bkPath'),
    pathApply: $('#bkPathApply'),
    module: $('#bkModule'),
    reload: $('#bkReload'),
    info: $('#bkInfo'),
    search: $('#bkSearch'),
    list: $('#bkList'),
    count: $('#bkCount'),
    selected: $('#bkSelected'),
    actions: $('#bkActions'),
    result: $('#bkResult')
};

// [id, category, type, description, [[interface, max, argument, step]...], [[type, max, maxLength]...], positions|null]
const toControl = (r) => ({
    id: r[0], category: r[1], type: r[2], description: r[3],
    inputs: r[4].map((i) => ({ iface: i[0], max: i[1], arg: i[2], step: i[3] })),
    outputs: r[5].map((o) => ({ type: o[0], max: o[1], maxLength: o[2] })),
    positions: r[6]
});

const inputOf = (c, name) => c.inputs.find((i) => i.iface === name);
const hasInput = (c, name) => !!inputOf(c, name);
const hasIntegerOutput = (c) => c.outputs.some((o) => o.type === 'integer');
const controlTitle = (c) => c.description || c.id;

function describeInputs(c) {
    if (!c.inputs.length) return 'no inputs';
    return c.inputs.map((i) => {
        if (i.iface === 'set_state') return `set 0..${i.max}`;
        if (i.iface === 'action') return `action ${i.arg}`;
        if (i.iface === 'variable_step') return 'analog step';
        return i.iface === 'fixed_step' ? 'INC/DEC' : i.iface;
    }).join(', ');
}

function describeOutputs(c) {
    if (!c.outputs.length) return 'no value';
    return c.outputs.map((o) => (o.type === 'string' ? `text(${o.maxLength})` : `0..${o.max}`)).join(', ');
}

function setBiosInfo(text, isError = false) {
    bk.info.textContent = text;
    bk.info.style.color = isError ? '#ff8a8a' : '';
}

function fillBiosModules(modules, selected) {
    BK.modules = modules;
    bk.module.innerHTML = '';
    for (const name of modules) {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name;
        bk.module.appendChild(option);
    }
    bk.module.value = modules.includes(selected) ? selected : (modules[0] || '');
}

function loadBiosModule() {
    BK.module = bk.module.value;
    BK.rows = [];
    BK.total = 0;
    BK.selected = null;
    renderBiosList();
    renderBiosSelection();
    if (!BK.module) return;
    setBiosInfo(`Loading ${BK.module}...`);
    $websocket.sendToPlugin({ cmd: 'biosData', path: bk.path.value.trim(), module: BK.module });
}

function handleBiosLookupEvent(payload) {
    switch (payload.event) {
        case 'biosInit':
            bk.path.value = payload.docDir || '';
            fillBiosModules(payload.modules, payload.selected);
            if (!payload.valid) setBiosInfo('DCS-BIOS documentation not found. Enter the folder Saved Games\\DCS\\Scripts\\DCS-BIOS\\doc\\json.', true);
            else if (payload.liveMatch) setBiosInfo(`DCS-BIOS reports ${payload.aircraft}: module ${payload.liveMatch} selected automatically.`);
            if (bk.module.value) loadBiosModule();
            break;
        case 'biosModules':
            if (!payload.valid) {
                setBiosInfo(`No DCS-BIOS documentation in ${payload.docDir} (AircraftAliases.json is missing).`, true);
                break;
            }
            fillBiosModules(payload.modules, bk.module.value);
            setBiosInfo(`${payload.modules.length} modules found.`);
            if (bk.module.value) loadBiosModule();
            break;
        case 'biosData':
            if (payload.module !== BK.module) break;
            if (payload.offset === 0) BK.rows = [];
            BK.rows.push(...payload.rows.map(toControl));
            BK.total = payload.total;
            if (BK.rows.length >= BK.total) setBiosInfo(`${BK.total} controls in ${BK.module}.`);
            renderBiosList();
            break;
        case 'biosError':
            if (payload.module === BK.module) setBiosInfo(payload.message, true);
            break;
        default:
    }
}

// ---- list ---------------------------------------------------------------------------------------------------

function filteredControls() {
    const tokens = bk.search.value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return BK.rows;
    return BK.rows.filter((c) => {
        const text = `${c.id} ${c.description} ${c.category} ${c.type} ${(c.positions || []).join(' ')}`.toLowerCase();
        return tokens.every((token) => text.includes(token));
    });
}

function renderBiosList() {
    const matches = filteredControls();
    bk.list.textContent = '';
    for (const c of matches.slice(0, MAX_LIST_ROWS)) {
        const div = document.createElement('div');
        div.className = `lk-row${c === BK.selected ? ' selected' : ''}`;
        const title = document.createElement('div');
        title.className = 'lk-hint';
        title.textContent = controlTitle(c);
        const meta = document.createElement('div');
        meta.className = 'lk-meta';
        meta.textContent = `${c.id} - ${c.type} - ${c.category} - ${describeInputs(c)} - value ${describeOutputs(c)}`;
        div.append(title, meta);
        div.addEventListener('click', () => {
            BK.selected = c;
            renderBiosList();
            renderBiosSelection();
        });
        bk.list.appendChild(div);
    }
    bk.count.textContent = BK.rows.length
        ? `${Math.min(matches.length, MAX_LIST_ROWS)} of ${matches.length} matches shown`
        : '';
}

// ---- fill settings --------------------------------------------------------------------------------------------

const currentLabel = () => document.querySelector('[data-key="label"]').value.trim();
const labelFor = (c) => (currentLabel() ? {} : { label: controlTitle(c).slice(0, 24) });
const moduleIfEmpty = () => (document.querySelector('[data-key="bios_module"]').value.trim() ? {} : { bios_module: BK.module });

// What a press sends and what a release sends, from the interfaces the control offers.
// Momentary push buttons are pressed and released; toggles with an action get that action once.
function pressArguments(c) {
    const action = inputOf(c, 'action');
    if (c.type === 'push_button' && hasInput(c, 'set_state')) return { press: '1', release: '0' };
    if (action && action.arg) return { press: action.arg, release: '' };
    if (hasInput(c, 'set_state')) return { press: '1', release: '0' };
    if (hasInput(c, 'fixed_step')) return { press: 'INC', release: '' };
    return { press: '1', release: '0' };
}

const reportsOnly = (c) => `${c.id} has no inputs (it only reports a value, ${describeOutputs(c)}): use it as a State / lamp control or Value control instead. Nothing was changed.`;

function fillBiosRotary(c) {
    if (!c.inputs.length) return reportsOnly(c);
    const variable = inputOf(c, 'variable_step');
    if (!hasInput(c, 'fixed_step') && !variable && !hasInput(c, 'set_state')) {
        return `${c.id} cannot be stepped (${describeInputs(c)}): use it as a press command. Nothing was changed.`;
    }
    const applied = setValues({
        bios_module: BK.module,
        bios_control: c.id,
        bios_step: variable && isNum(variable.step) ? String(variable.step) : '',
        ...labelFor(c)
    });
    const springBack = hasInput(c, 'set_state') && Array.isArray(c.positions) && c.positions.map((p) => String(p).toUpperCase()).join('/') === 'DOWN/OFF/UP';
    const how = springBack ? 'spring-return dial: each tick presses it up / down and releases it (Dial type: Automatic)'
        : (hasInput(c, 'fixed_step') ? 'INC / DEC per tick' : (variable ? 'analog steps' : 'absolute positions'));
    return `Rotation filled (${applied.length} fields): ${how}.`;
}

function fillBiosPress(c) {
    if (!c.inputs.length) return reportsOnly(c);
    const { press, release } = pressArguments(c);
    const rotary = kind() === 'rotary';
    const values = rotary
        ? { push_enabled: true, bios_push_control: c.id, ...moduleIfEmpty() }
        : { bios_module: BK.module, bios_control: c.id, ...labelFor(c) };
    const applied = setValues({ ...values, bios_press_arg: press, bios_release_arg: release });
    return `Press command filled (${applied.length} fields): sends ${c.id} ${press}${release === '' ? '' : `, then ${release} on release`}.`;
}

function fillBiosToggle(c) {
    if (!hasInput(c, 'set_state') && !inputOf(c, 'action')) {
        return c.inputs.length
            ? `${c.id} has no set-state or toggle action (${describeInputs(c)}): pick another control. Nothing was changed.`
            : reportsOnly(c);
    }
    const action = inputOf(c, 'action');
    let first = '1';
    let second = '0';
    if (!hasInput(c, 'set_state') && action && action.arg) {
        first = action.arg;
        second = action.arg;
    }
    const applied = setValues({
        bios_module: BK.module,
        bios_control: c.id,
        bios_first_arg: first,
        bios_second_arg: second,
        bios_state_control: hasIntegerOutput(c) ? c.id : '',
        dcs_id_compare_condition: 'GREATER_THAN',
        dcs_id_comparison_value: '0',
        ...labelFor(c)
    });
    const note = hasIntegerOutput(c) ? '' : ' This control has no value to read: set a state control yourself.';
    return `Switch filled (${applied.length} fields): sends ${first} when state is 0, ${second} when state is 1.${note}`;
}

const biosActionsForKind = {
    rotary: [
        ['Auto fill rotation', fillBiosRotary, true],
        ['Use as press command', fillBiosPress],
        ['State / lamp control', (c) => `State control set (${setValues({ bios_state_control: c.id, ...moduleIfEmpty() }).length} fields).`],
        ['Value control', (c) => `Value control set (${setValues({ bios_value_control: c.id, ...moduleIfEmpty() }).length} fields).`]
    ],
    push: [
        ['Auto fill press command', fillBiosPress, true],
        ['State / lamp control', (c) => `State control set (${setValues({ bios_state_control: c.id, ...moduleIfEmpty() }).length} fields).`],
        ['Value control', (c) => `Value control set (${setValues({ bios_value_control: c.id, ...moduleIfEmpty() }).length} fields).`]
    ],
    toggle: [
        ['Auto fill switch', fillBiosToggle, true],
        ['Value control', (c) => `Value control set (${setValues({ bios_value_control: c.id, ...moduleIfEmpty() }).length} fields).`]
    ]
};

function renderBiosSelection() {
    const c = BK.selected;
    bk.actions.textContent = '';
    bk.result.textContent = '';
    if (!c) {
        bk.selected.textContent = 'Select a control, then fill.';
        return;
    }
    bk.selected.textContent = `${controlTitle(c)} - ${c.id} (${c.type}) - ${describeInputs(c)}${c.positions ? ` - positions: ${c.positions.join(' / ')}` : ''}`;
    for (const [label, handler, primary] of biosActionsForKind[kind()] || []) {
        const button = document.createElement('button');
        button.className = `btn btn-sm ${primary ? 'btn-primary' : 'btn-secondary'}`;
        button.textContent = label;
        button.addEventListener('click', () => { bk.result.textContent = handler(c); });
        bk.actions.appendChild(button);
    }
}

// ---- events ---------------------------------------------------------------------------------------------------

bk.details.addEventListener('toggle', () => {
    if (bk.details.open && !BK.started) {
        BK.started = true;
        $websocket.sendToPlugin({ cmd: 'biosInit' });
    }
});
bk.pathApply.addEventListener('click', () => {
    setBiosInfo('Checking folder...');
    $websocket.sendToPlugin({ cmd: 'biosPath', path: bk.path.value.trim() });
});
bk.module.addEventListener('change', loadBiosModule);
bk.reload.addEventListener('click', loadBiosModule);
bk.search.addEventListener('input', renderBiosList);
renderBiosSelection();
