// Mode selector: option editor and the Lookup buttons that build the option list.
// Relies on globals from index.js / bios-lookup.js: $settings, setValues(), BK, bk, inputOf(), hasInput(),
// hasIntegerOutput(), controlTitle(), biosActionsForKind.

const MAX_SELECTOR_ITEMS = 12;
const ITEM_FIELDS = [
    ['label', tx('Label')],
    ['control', tx('Control')],
    ['arg', tx('Sends')],
    ['release', tx('Release')],
    ['state_control', tx('State control')],
    ['state_value', tx('Active at')]
];

const sel = { box: $('#selItems'), empty: $('#selEmpty') };
let selItems = [];

const cleanItem = (item) => ({
    label: String(item?.label ?? ''), control: String(item?.control ?? ''), arg: String(item?.arg ?? ''),
    release: String(item?.release ?? ''), state_control: String(item?.state_control ?? ''), state_value: String(item?.state_value ?? '')
});

function saveSelectorItems() {
    writeSetting('selector_items', selItems.map(cleanItem));
}

function renderSelectorItems(items) {
    if (items !== undefined) selItems = (Array.isArray(items) ? items : []).map(cleanItem);
    sel.box.textContent = '';
    sel.empty.hidden = selItems.length > 0;
    selItems.forEach((item, index) => {
        const row = document.createElement('div');
        row.className = 'lk-row mb-1';
        const grid = document.createElement('div');
        grid.className = 'row g-1';
        for (const [key, label] of ITEM_FIELDS) {
            const col = document.createElement('div');
            col.className = key === 'control' || key === 'state_control' ? 'col-5' : (key === 'label' ? 'col-4' : 'col-3');
            const caption = document.createElement('div');
            caption.className = 'lk-meta';
            caption.textContent = t(label);
            const input = document.createElement('input');
            input.type = 'text';
            input.autocomplete = 'off';
            input.className = 'form-control form-control-sm';
            input.value = item[key];
            input.addEventListener('change', () => {
                item[key] = input.value.trim();
                saveSelectorItems();
            });
            col.append(caption, input);
            grid.appendChild(col);
        }
        const tools = document.createElement('div');
        tools.className = 'col-12 d-flex gap-1 justify-content-end';
        const move = (delta) => {
            const target = index + delta;
            if (target < 0 || target >= selItems.length) return;
            [selItems[index], selItems[target]] = [selItems[target], selItems[index]];
            saveSelectorItems();
            renderSelectorItems();
        };
        for (const [text, handler] of [[tx('Up'), () => move(-1)], [tx('Down'), () => move(1)], [tx('Remove'), () => {
            selItems.splice(index, 1);
            saveSelectorItems();
            renderSelectorItems();
        }]]) {
            const button = document.createElement('button');
            button.className = 'btn btn-sm btn-secondary';
            button.textContent = t(text);
            button.addEventListener('click', handler);
            tools.appendChild(button);
        }
        grid.appendChild(tools);
        row.appendChild(grid);
        sel.box.appendChild(row);
    });
}

const shortTitle = (c) => controlTitle(c).replace(/^(PILOT|RIO)\s+/i, '').replace(/\s+Mode$/i, '').slice(0, 12);

// The command that selects "on" for one control, from the interfaces it offers.
function selectCommand(c) {
    if (hasInput(c, 'set_state')) return { arg: '1', release: c.type === 'push_button' ? '0' : '' };
    const action = inputOf(c, 'action');
    if (action && action.arg) return { arg: action.arg, release: '' };
    if (hasInput(c, 'fixed_step')) return { arg: 'INC', release: '' };
    return null;
}

function createFromPositions(c) {
    const set = inputOf(c, 'set_state');
    if (!set) return t('{id} has no set-state input ({inputs}): it cannot jump to a position. Use Add as option instead. Nothing was changed.', { id: c.id, inputs: describeInputs(c) });
    const count = Math.min(Number(set.max) + 1, MAX_SELECTOR_ITEMS);
    const stateControl = hasIntegerOutput(c) ? c.id : '';
    selItems = [];
    for (let i = 0; i < count; i++) {
        selItems.push(cleanItem({
            label: (c.positions && c.positions[i]) || String(i), control: c.id, arg: String(i), state_control: stateControl, state_value: String(i)
        }));
    }
    const applied = setValues({
        bios_module: BK.module,
        ...(document.querySelector('[data-key="label"]').value.trim() ? {} : { label: controlTitle(c).replace(/^(PILOT|RIO)\s+/i, '').slice(0, 24) })
    });
    saveSelectorItems();
    renderSelectorItems();
    const note = stateControl ? '' : ` ${t('This control has no value to read, so nothing will be highlighted.')}`;
    return t('{count} options created from the positions of {id} ({fields} fields).{note}', { count, id: c.id, fields: applied.length, note });
}

function addAsOption(c) {
    const command = selectCommand(c);
    if (!command) return t('{id} has no input that can select it ({inputs}). Nothing was changed.', { id: c.id, inputs: describeInputs(c) });
    if (selItems.length >= MAX_SELECTOR_ITEMS) return t('At most {max} options fit on the screen.', { max: MAX_SELECTOR_ITEMS });
    const moduleName = document.querySelector('[data-key="bios_module"]').value.trim();
    if (moduleName && moduleName !== BK.module) return t('This selector is for module {selector}, but {id} comes from {module}. Nothing was changed.', { selector: moduleName, id: c.id, module: BK.module });
    selItems.push(cleanItem({
        label: shortTitle(c), control: c.id, arg: command.arg, release: command.release,
        state_control: hasIntegerOutput(c) ? c.id : '', state_value: '1'
    }));
    setValues({ bios_module: BK.module });
    saveSelectorItems();
    renderSelectorItems();
    return t('Option {n} added: {id} {arg}{state}.', {
        n: selItems.length, id: c.id, arg: command.arg,
        state: hasIntegerOutput(c) ? t(', active while its value is 1') : ` ${t('(no value to read, it will never highlight)')}`
    });
}

biosActionsForKind.selector = [
    [tx('Create from positions'), createFromPositions, true],
    [tx('Add as option'), addAsOption]
];
renderBiosSelection();
