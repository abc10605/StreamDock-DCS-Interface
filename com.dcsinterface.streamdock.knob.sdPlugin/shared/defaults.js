// Default settings of every action, shared by the plugin (require('../shared/defaults'), bundled into the backend) and by
// the Property Inspector (<script src="../../shared/defaults.js">, global SharedDefaults). One copy, so the two cannot drift.
//
// source ('bios' = DCS-BIOS control names, the default; 'exportscript' = Device/Button/DCS IDs) has no stored default here:
// settings saved before DCS-BIOS existed have no `source`, and those with ExportScript IDs must stay ExportScript. The
// plugin infers it (resolveSource), the Property Inspector infers it and writes it when the page is opened.
(function (root, factory) {
    const shared = factory();
    if (typeof module === 'object' && module.exports) module.exports = shared;
    else root.SharedDefaults = shared;
})(typeof self !== 'undefined' ? self : this, () => {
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
    const BIOS_COMMON = { bios_module: '', bios_control: '', bios_value_control: '', bios_state_control: '' };
    const BIOS_PUSH = { bios_press_arg: '1', bios_release_arg: '' };
    // Push / key: every second press sends these instead (on / off). Empty release = nothing on the second release.
    const SECOND_PRESS = {
        second_press_enabled: false, second_press_value: '0', second_release_value: '',
        bios_second_press_arg: '0', bios_second_release_arg: '', second_label: ''
    };

    // Push / switch buttons can also set a named condition when pressed (empty name = off); own settings, never part of a variant.
    const CONDITION_SET = { condition_set_name: '', condition_set_mode: 'set', condition_set_value: '', condition_set_values: '' };

    const DEFAULTS = {
        rotary: {
            ...DISPLAY_DEFAULTS, ...PUSH_VALUES,
            device_id: '', button_id: '', dcs_id_increment_monitor: '',
            increment_value: '0.1', increment_min: '0', increment_max: '1',
            increment_cycle_allowed_check: false, invert_direction: false,
            push_enabled: false, push_device_id: '', push_button_id: '',
            ...BIOS_COMMON, ...BIOS_PUSH, bios_step: '', bios_push_control: '',
            show_bar: true, // the range bar under the value (a rotary / increment key shows its position in the range)
            bios_spring: 'auto' // 'auto' (DOWN/OFF/UP dials), 'on' or 'off': press and release per tick, see bios-actions.js
        },
        push: { ...DISPLAY_DEFAULTS, label_only: false, ...PUSH_VALUES, device_id: '', button_id: '', ...BIOS_COMMON, ...BIOS_PUSH, ...SECOND_PRESS, ...CONDITION_SET },
        toggle: {
            ...DISPLAY_DEFAULTS, label_only: false, device_id: '', button_id: '',
            send_when_first_state_value: '1', send_when_second_state_value: '-1',
            ...BIOS_COMMON, bios_first_arg: '1', bios_second_arg: '0', ...CONDITION_SET
        }
    };

    // Key (Keypad) actions reuse the knob logic: keypush = push, keyswitch = toggle, keyincrement = rotary.
    const BEHAVIOR = { keypush: 'push', keyswitch: 'toggle', keyincrement: 'rotary', keyselector: 'selector', keylabel: 'label', keycondition: 'condition' };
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

    return { DEFAULTS, BEHAVIOR };
});
