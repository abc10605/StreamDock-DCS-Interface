// Conditions in the Property Inspector: the "Follow condition" variants editor and the hints for condition buttons.
// Relies on globals from index.js: $settings, editing, variantsOf(), fillSettings().

const vr = {
    details: $('#variantDetails'),
    summary: $('#variantSummary'),
    select: $('#variantSelect'),
    newValue: $('#variantNew'),
    add: $('#variantAdd'),
    remove: $('#variantRemove'),
    now: $('#variantNow'),
    banner: $('#variantBanner'),
    names: $('#conditionNames'),
    values: $('#conditionValues'),
    buttonNow: $('#conditionNow'),
    opened: false
};
let conditionInfo = { current: {}, names: [], values: {} };

const followedName = () => String($settings?.condition_name ?? '').trim();
const FORBIDDEN_VALUES = ['__proto__', 'constructor', 'prototype'];

// The plugin answers every 2 s: a list that is rebuilt with the same items would close the suggestions the user has open.
function fillDatalist(list, items) {
    const same = list.options.length === items.length && items.every((item, i) => list.options[i].value === item);
    if (same) return;
    list.textContent = '';
    for (const item of items) {
        const option = document.createElement('option');
        option.value = item;
        list.appendChild(option);
    }
}

// Live values from the plugin plus what the visible pages already use (for suggestions).
function updateConditionInfo(info) {
    conditionInfo = { current: info.current || {}, names: info.names || [], values: info.values || {} };
    updateConditionHints();
}

function updateConditionHints() {
    const name = followedName();
    const current = name ? (conditionInfo.current[name] ?? '') : '';
    fillDatalist(vr.names, conditionInfo.names);
    fillDatalist(vr.values, name ? (conditionInfo.values[name] || []) : []);
    if (vr.now) {
        const hasVariant = current !== '' && Object.prototype.hasOwnProperty.call(variantsOf($settings), current);
        vr.now.textContent = name
            ? t('{name} is now {value}; this action uses {uses}.', {
                name, value: current === '' ? t('(no value)') : current,
                uses: hasVariant ? t('the variant for {value}', { value: current }) : t('its default settings')
            })
            : '';
    }
    if (vr.buttonNow) {
        vr.buttonNow.textContent = name
            ? t('{name} is now {value}. The button lights up while its value is the current one.', {
                name, value: current === '' ? t('(no value: the followers use their default settings)') : current
            })
            : t('Enter a condition name.');
    }
}

// Rebuilds the "Editing" list, the amber banner and the summary from the saved settings.
function renderVariantUi(base) {
    if (!vr.select) return;
    const name = String(base?.condition_name ?? '').trim();
    const keys = Object.keys(variantsOf(base));
    vr.select.textContent = '';
    const addOption = (value, text) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        vr.select.appendChild(option);
    };
    addOption('', t('Default settings'));
    for (const key of keys) addOption(key, `${name || '?'} = ${key}`);
    vr.select.value = editing === null ? '' : editing;
    vr.remove.hidden = editing === null;
    vr.summary.textContent = name
        ? `- ${t('follows {name} ({variants})', { name, variants: keys.length ? (keys.length > 1 ? t('{count} variants', { count: keys.length }) : t('{count} variant', { count: keys.length })) : t('no variants yet') })}`
        : '';
    if (name && !vr.opened) {
        vr.opened = true;
        vr.details.open = true;
    }
    vr.banner.hidden = editing === null;
    vr.banner.textContent = editing === null ? ''
        : t('Editing the variant {name} = {value}. Changes apply only while {name} is {value}. Choose "Default settings" under Conditions to edit the rest.', { name, value: editing });
    document.body.classList.toggle('editing-variant', editing !== null);
    updateConditionHints();
}

vr.select.addEventListener('change', () => {
    editing = vr.select.value === '' ? null : vr.select.value;
    fillSettings($settings);
});

vr.add.addEventListener('click', () => {
    const value = vr.newValue.value.trim();
    if (!followedName() || !value || FORBIDDEN_VALUES.includes(value)) {
        vr.newValue.classList.add('is-invalid');
        return;
    }
    vr.newValue.classList.remove('is-invalid');
    const variants = { ...variantsOf($settings) };
    if (!Object.prototype.hasOwnProperty.call(variants, value)) {
        const source = editing === null ? $settings : variants[editing];
        const copy = JSON.parse(JSON.stringify(source));
        delete copy.variants;
        delete copy.condition_name;
        variants[value] = copy;
        $settings.variants = variants;
    }
    editing = value;
    vr.newValue.value = '';
    fillSettings($settings);
});

vr.remove.addEventListener('click', () => {
    if (editing === null) return;
    const variants = { ...variantsOf($settings) };
    delete variants[editing];
    $settings.variants = variants;
    editing = null;
    fillSettings($settings);
});

vr.newValue.addEventListener('input', () => vr.newValue.classList.remove('is-invalid'));
