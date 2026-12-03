// Conditions: named values set by condition buttons and followed by other actions (see logic.effectiveSettings).
const L = require('./logic');

function createConditions({ plugin, Plugins, runtime, DEFAULTS, scheduleRender, ensureLinks }) {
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

    // A push / switch button that also sets a condition (its own saved settings: a variant never changes this).
    function setOnPress(context) {
        const raw = runtime.get(context)?.raw;
        const name = String(raw?.condition_set_name ?? '').trim();
        if (!name) return;
        const next = L.nextConditionValue({ condition_mode: raw.condition_set_mode, condition_value: raw.condition_set_value, condition_values: raw.condition_set_values }, conditionValue(name));
        setCondition(name, next);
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
            if (String(raw.condition_set_name ?? '').trim()) {
                add(raw.condition_set_name, raw.condition_set_value);
                for (const item of String(raw.condition_set_values ?? '').split(',')) add(raw.condition_set_name, item.trim());
            }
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

    return { applyEffective, applyConditions, loadConditions, pressCondition, setOnPress, conditionView, conditionCatalog };
}

module.exports = { createConditions };
