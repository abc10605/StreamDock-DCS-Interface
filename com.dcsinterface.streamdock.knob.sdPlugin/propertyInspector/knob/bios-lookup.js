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
    result: $('#bkResult'),
    detect: $('#bkDetect'),
    detectState: $('#bkDetectState'),
    detected: $('#bkDetected')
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
    if (!c.inputs.length) return t('no inputs');
    return c.inputs.map((i) => {
        if (i.iface === 'set_state') return t('set 0..{max}', { max: i.max });
        if (i.iface === 'action') return t('action {arg}', { arg: i.arg });
        if (i.iface === 'variable_step') return t('analog step');
        return i.iface === 'fixed_step' ? 'INC/DEC' : i.iface;
    }).join(', ');
}

function describeOutputs(c) {
    if (!c.outputs.length) return t('no value');
    return c.outputs.map((o) => (o.type === 'string' ? t('text({length})', { length: o.maxLength }) : `0..${o.max}`)).join(', ');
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
    if (DT.running) stopDetect();
    BK.module = bk.module.value;
    BK.rows = [];
    BK.total = 0;
    BK.selected = null;
    renderBiosList();
    renderBiosSelection();
    if (!BK.module) return;
    setBiosInfo(t('Loading {name}...', { name: BK.module }));
    $websocket.sendToPlugin({ cmd: 'biosData', path: bk.path.value.trim(), module: BK.module });
}

function handleBiosLookupEvent(payload) {
    switch (payload.event) {
        case 'biosInit':
            bk.path.value = payload.docDir || '';
            fillBiosModules(payload.modules, payload.selected);
            if (!payload.valid) setBiosInfo(t('DCS-BIOS documentation not found. Enter the folder Saved Games\\DCS\\Scripts\\DCS-BIOS\\doc\\json.'), true);
            else if (payload.liveMatch) setBiosInfo(t('DCS-BIOS reports {aircraft}: module {module} selected automatically.', { aircraft: payload.aircraft, module: payload.liveMatch }));
            if (bk.module.value) loadBiosModule();
            break;
        case 'biosModules':
            if (!payload.valid) {
                setBiosInfo(t('No DCS-BIOS documentation in {path} (AircraftAliases.json is missing).', { path: payload.docDir }), true);
                break;
            }
            fillBiosModules(payload.modules, bk.module.value);
            setBiosInfo(t('{count} modules found.', { count: payload.modules.length }));
            if (bk.module.value) loadBiosModule();
            break;
        case 'biosData':
            if (payload.module !== BK.module) break;
            if (payload.offset === 0) BK.rows = [];
            BK.rows.push(...payload.rows.map(toControl));
            BK.total = payload.total;
            if (BK.rows.length >= BK.total) setBiosInfo(t('{count} controls in {name}.', { count: BK.total, name: BK.module }));
            renderBiosList();
            break;
        case 'biosDetected':
            renderDetected(payload);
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
        meta.textContent = t('{id} - {type} - {category} - {inputs} - value {outputs}', { id: c.id, type: c.type, category: c.category, inputs: describeInputs(c), outputs: describeOutputs(c) });
        div.append(title, meta);
        div.addEventListener('click', () => {
            BK.selected = c;
            renderBiosList();
            renderBiosSelection();
        });
        bk.list.appendChild(div);
    }
    bk.count.textContent = BK.rows.length
        ? t('{shown} of {total} matches shown', { shown: Math.min(matches.length, MAX_LIST_ROWS), total: matches.length })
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

const reportsOnly = (c) => t('{id} has no inputs (it only reports a value, {outputs}): use it as a State / lamp control or Value control instead. Nothing was changed.', { id: c.id, outputs: describeOutputs(c) });

function fillBiosRotary(c) {
    if (!c.inputs.length) return reportsOnly(c);
    const variable = inputOf(c, 'variable_step');
    if (!hasInput(c, 'fixed_step') && !variable && !hasInput(c, 'set_state')) {
        return t('{id} cannot be stepped ({inputs}): use it as a press command. Nothing was changed.', { id: c.id, inputs: describeInputs(c) });
    }
    const applied = setValues({
        bios_module: BK.module,
        bios_control: c.id,
        bios_step: variable && isNum(variable.step) ? String(variable.step) : '',
        ...labelFor(c)
    });
    const springBack = hasInput(c, 'set_state') && Array.isArray(c.positions) && c.positions.map((p) => String(p).toUpperCase()).join('/') === 'DOWN/OFF/UP';
    const how = springBack ? t('spring-return dial: each tick presses it up / down and releases it (Dial type: Automatic)')
        : (hasInput(c, 'fixed_step') ? t('INC / DEC per tick') : (variable ? t('analog steps') : t('absolute positions')));
    return t('Rotation filled ({count} fields): {how}.', { count: applied.length, how });
}

function fillBiosPress(c) {
    if (!c.inputs.length) return reportsOnly(c);
    const { press, release } = pressArguments(c);
    const rotary = kind() === 'rotary';
    const values = rotary
        ? { push_enabled: true, bios_push_control: c.id, ...moduleIfEmpty() }
        : { bios_module: BK.module, bios_control: c.id, ...labelFor(c) };
    const applied = setValues({ ...values, bios_press_arg: press, bios_release_arg: release });
    return t('Press command filled ({count} fields): sends {id} {press}{then}.', {
        count: applied.length, id: c.id, press, then: release === '' ? '' : t(', then {value} on release', { value: release })
    });
}

function fillBiosToggle(c) {
    if (!hasInput(c, 'set_state') && !inputOf(c, 'action')) {
        return c.inputs.length
            ? t('{id} has no set-state or toggle action ({inputs}): pick another control. Nothing was changed.', { id: c.id, inputs: describeInputs(c) })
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
    const note = hasIntegerOutput(c) ? '' : ` ${t('This control has no value to read: set a state control yourself.')}`;
    return t('Switch filled ({count} fields): sends {first} when state is 0, {second} when state is 1.{note}', { count: applied.length, first, second, note });
}

const biosActionsForKind = {
    rotary: [
        [tx('Auto fill rotation'), fillBiosRotary, true],
        [tx('Use as press command'), fillBiosPress],
        [tx('State / lamp control'), (c) => t('State control set ({count} fields).', { count: setValues({ bios_state_control: c.id, ...moduleIfEmpty() }).length })],
        [tx('Value control'), (c) => t('Value control set ({count} fields).', { count: setValues({ bios_value_control: c.id, ...moduleIfEmpty() }).length })]
    ],
    push: [
        [tx('Auto fill press command'), fillBiosPress, true],
        [tx('State / lamp control'), (c) => t('State control set ({count} fields).', { count: setValues({ bios_state_control: c.id, ...moduleIfEmpty() }).length })],
        [tx('Value control'), (c) => t('Value control set ({count} fields).', { count: setValues({ bios_value_control: c.id, ...moduleIfEmpty() }).length })]
    ],
    toggle: [
        [tx('Auto fill switch'), fillBiosToggle, true],
        [tx('Value control'), (c) => t('Value control set ({count} fields).', { count: setValues({ bios_value_control: c.id, ...moduleIfEmpty() }).length })]
    ]
};

function renderBiosSelection() {
    const c = BK.selected;
    bk.actions.textContent = '';
    bk.result.textContent = '';
    if (!c) {
        bk.selected.textContent = t('Select a control, then fill.');
        return;
    }
    bk.selected.textContent = t('{title} - {id} ({type}) - {inputs}', { title: controlTitle(c), id: c.id, type: c.type, inputs: describeInputs(c) })
        + (c.positions ? ` - ${t('positions: {list}', { list: c.positions.join(' / ') })}` : '');
    for (const [label, handler, primary] of biosActionsForKind[kind()] || []) {
        const button = document.createElement('button');
        button.className = `btn btn-sm ${primary ? 'btn-primary' : 'btn-secondary'}`;
        button.textContent = t(label);
        button.addEventListener('click', () => {
            lastApplied = [];
            showChanges(bk.result, handler(c));
        });
        bk.actions.appendChild(button);
    }
}

// ---- detect a control from the cockpit -------------------------------------------------------------------------
// The plugin watches the DCS-BIOS stream while the user operates the control in DCS and names what moved (bios-detect.js).

const DT = { running: false, timer: null };

function setDetecting(on) {
    DT.running = on;
    clearInterval(DT.timer);
    DT.timer = on ? setInterval(() => $websocket.sendToPlugin({ cmd: 'biosDetectPoll' }), 600) : null;
    bk.detect.textContent = on ? t('Stop detecting') : t('Detect from cockpit');
    if (!on) bk.detectState.textContent = '';
}

function startDetect() {
    if (!BK.module) {
        bk.detectState.textContent = t('Choose a module first.');
        return;
    }
    bk.detected.textContent = '';
    bk.detected.hidden = true;
    setDetecting(true);
    $websocket.sendToPlugin({ cmd: 'biosDetectStart', module: BK.module, path: bk.path.value.trim() });
}

function stopDetect() {
    $websocket.sendToPlugin({ cmd: 'biosDetectStop' });
    setDetecting(false);
}

// Choosing a candidate is like clicking the control in the list: the fill buttons appear.
function pickDetected(row) {
    BK.selected = toControl(row);
    stopDetect();
    bk.detected.hidden = true;
    renderBiosList();
    renderBiosSelection();
    bk.selected.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function describeChange(candidate) {
    if (candidate.kind === 'text') return t('text: {text}', { text: candidate.text });
    const change = t('{from} -> {to}', { from: candidate.from, to: candidate.to });
    return candidate.label ? `${change} (${candidate.label})` : change;
}

function renderDetected(payload) {
    if (!DT.running) return;
    if (!payload.active) {
        setDetecting(false);
        if (payload.expired) bk.detectState.textContent = t('Detection stopped (it listens for two minutes).');
        return;
    }
    if (!payload.receiving) bk.detectState.textContent = t('No DCS-BIOS data: start a mission (or check the connection below).');
    else if (payload.phase === 'baseline') bk.detectState.textContent = t('Do not touch anything in the cockpit for a moment...');
    else bk.detectState.textContent = payload.candidates.length ? t('Found: click the control you meant.') : t('Now operate the control in the cockpit (a switch, a knob or a button).');
    bk.detected.hidden = !payload.candidates.length;
    bk.detected.textContent = '';
    for (const candidate of payload.candidates) {
        const control = toControl(candidate.row);
        const div = document.createElement('div');
        div.className = 'lk-row';
        const title = document.createElement('div');
        title.className = 'lk-hint';
        title.textContent = controlTitle(control);
        const meta = document.createElement('div');
        meta.className = 'lk-meta';
        meta.textContent = `${control.id} - ${describeChange(candidate)}${candidate.hasInputs ? '' : ` - ${t('reports a value only')}`}`;
        div.append(title, meta);
        div.addEventListener('click', () => pickDetected(candidate.row));
        bk.detected.appendChild(div);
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
    setBiosInfo(t('Checking folder...'));
    $websocket.sendToPlugin({ cmd: 'biosPath', path: bk.path.value.trim() });
});
bk.module.addEventListener('change', loadBiosModule);
bk.reload.addEventListener('click', loadBiosModule);
bk.detect.addEventListener('click', () => (DT.running ? stopDetect() : startDetect()));
bk.search.addEventListener('input', renderBiosList);
renderBiosSelection();
