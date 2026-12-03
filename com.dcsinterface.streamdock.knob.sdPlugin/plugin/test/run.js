// Offline test: pure logic + the real plugin process against a fake StreamDock (WebSocket) and a fake
// DCS-ExportScript (UDP). Set PLUGIN_ENTRY to test the bundled build, e.g. PLUGIN_ENTRY=build/index.js
const { spawn } = require('node:child_process');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { WebSocketServer } = require('ws');
const L = require('../logic');

setTimeout(() => {
    console.log('WATCHDOG: test run took longer than 60 s, aborting');
    process.exit(2);
}, 60000).unref();

const results = [];
const test = async (name, fn) => {
    try {
        await fn();
        results.push([true, name]);
        console.log(`PASS  ${name}`);
    } catch (error) {
        results.push([false, name]);
        console.log(`FAIL  ${name}\n      ${error.stack.split('\n').slice(0, 4).join('\n      ')}`);
    }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------------------------- unit tests
const dec = (text) => L.parseDecimal(text);
const fmt = (text) => L.formatDecimal(dec(text));

async function selectorRenderTests() {
    const { selectorLayout, selectorHitTest, renderSelector, renderLabel, renderKnob } = require('../render');
    const knob = { width: 176, height: 112 };
    const key = { width: 112, height: 112 };
    await test('selector layout: columns grow with the number of options; every cell stays inside the screen', () => {
        const columnsOf = (count, size, titled) => new Set(selectorLayout(count, size, titled).cells.map((c) => Math.round(c.x))).size;
        assert.equal(columnsOf(3, knob, true), 1);
        assert.equal(columnsOf(5, knob, true), 2);
        assert.equal(columnsOf(9, knob, true), 3);
        for (const size of [knob, key]) {
            for (const count of [1, 2, 3, 5, 6, 8, 9]) {
                const { cells } = selectorLayout(count, size, true);
                assert.equal(cells.length, count);
                for (const c of cells) {
                    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= size.width + 0.01 && c.y + c.h <= size.height + 0.01 && c.w > 0 && c.h > 0, JSON.stringify({ count, c }));
                }
            }
        }
    });
    await test('selector hit test finds the cell under a touch', () => {
        const { cells } = selectorLayout(5, knob, true);
        cells.forEach((c, i) => assert.equal(selectorHitTest(5, knob, true, c.x + c.w / 2, c.y + c.h / 2), i));
        assert.equal(selectorHitTest(5, knob, true, -5, 10), -1);
        assert.equal(selectorHitTest(5, knob, true, 10, 500), -1);
        assert.equal(selectorHitTest(5, knob, true, NaN, 10), -1);
        assert.equal(selectorHitTest(5, knob, true, 5, 3), -1, 'the title row selects nothing');
    });
    await test('label-only button: big centred label, two lines when that is larger, no value text', () => {
        const svg = (view, size = key) => decodeURIComponent(renderKnob(view, size).split(',').slice(1).join(','));
        const sizes = (text) => [...text.matchAll(/font-size="([\d.]+)"/g)].map((match) => Number(match[1]));
        const texts = (text) => (text.match(/<text/g) || []).length;
        const normal = svg({ label: 'MASTER ARM', value: 'ON' });
        const only = svg({ label: 'MASTER ARM', value: null, labelOnly: true });
        assert.equal(texts(only), 2, 'split into two lines');
        assert.ok(only.includes('>MASTER<') && only.includes('>ARM<') && !only.includes('>ON<'));
        assert.ok(Math.min(...sizes(only)) > sizes(normal)[0] * 1.2, 'much larger than the small label');
        assert.equal(Math.min(...sizes(only)), Math.max(...sizes(only)), 'both lines use the same size');
        const short = svg({ label: 'ARM', value: null, labelOnly: true });
        assert.equal(texts(short), 1);
        assert.ok(sizes(short)[0] >= 40 && sizes(short)[0] <= 56, `short label is big (${sizes(short)[0]}) but within the key`);
        assert.equal(texts(svg({ label: 'LONGWORDWITHOUTSPACES', value: null, labelOnly: true })), 1, 'no space: stays on one line');
        assert.match(svg({ label: 'A&<B>', value: null, labelOnly: true }), />A&amp;&lt;B&gt;</);
        assert.match(svg({ label: '', value: null, labelOnly: true }), />DCS</);
        assert.match(svg({ label: 'X', value: 'SETUP', warn: true, labelOnly: true }), /fill="rgb\(255,170,60\)"[^>]*>SETUP</, 'a warning keeps its value text');
        assert.ok(!only.includes('#'));
    });
    await test('label rendering: lines, #rrggbb colours as rgb(), escaping, automatic size, placeholder', () => {
        const svg = (view, size = key) => decodeURIComponent(renderLabel(view, size).split(',').slice(1).join(','));
        const sizeOf = (text) => Number(/font-size="([\d.]+)"/.exec(text)[1]);
        const out = svg({ text: 'A & B\nsecond', color: '#f80', background: '#102030', align: 'right' });
        for (const text of ['>A &amp; B<', '>second<', 'rgb(255,136,0)', 'rgb(16,32,48)', 'text-anchor="end"']) assert.ok(out.includes(text), text);
        assert.ok(!out.includes('#') && !/<(style|filter|mask|clipPath)/.test(out));
        assert.ok(sizeOf(svg({ text: 'MM' })) > sizeOf(svg({ text: 'MMMMMMMMMMMM' })), 'long text shrinks');
        assert.ok(sizeOf(svg({ text: 'ABCD' })) > sizeOf(svg({ text: '中文標籤' })), 'wide CJK glyphs shrink more');
        assert.equal(sizeOf(svg({ text: 'AB', fontSize: 30 })), 30);
        assert.match(svg({ text: 'x', color: 'red', background: 'blue' }), /fill="rgb\(255,255,255\)"[^>]*>x</, 'invalid colours fall back');
        assert.match(svg({ text: '' }), />LABEL</);
        assert.equal((svg({ text: '1\n2\n3\n4\n5\n6' }).match(/<text/g) || []).length, 4, 'at most 4 lines');
        assert.match(svg({ text: 'x', bold: false }), /<text(?![^>]*font-weight)/);
    });
    await test('selector rendering: all labels, one highlighted, escaping, SETUP when empty', () => {
        const svg = (view, size) => decodeURIComponent(renderSelector(view, size).split(',').slice(1).join(','));
        const out = svg({ title: 'HSD <MODE>', lampColor: 'amber', items: [{ label: 'ECM', active: false }, { label: 'TID', active: true }, { label: 'NAV & Co', active: false }] }, knob);
        for (const text of ['>ECM<', '>TID<', '>NAV &amp; Co<', '>HSD &lt;MODE&gt;<']) assert.ok(out.includes(text), text);
        assert.equal((out.match(/stroke="rgb\(255,196,64\)"/g) || []).length, 1, 'exactly one highlighted option');
        assert.match(out, /font-weight="bold"[^>]*>TID</);
        assert.ok(!out.includes('#') && !/<(style|filter|mask|clipPath)/.test(out));
        assert.match(svg({ title: '', items: [] }, key), />SETUP</);
    });
}

async function unitTests() {
    await test('decimal: exact addition and formatting', () => {
        assert.equal(L.formatDecimal(L.addDecimal(dec('0.1'), dec('0.2'))), '0.3');
        assert.equal(L.formatDecimal(L.addDecimal(dec('0.30'), dec('0.1'))), '0.4');
        assert.equal(L.formatDecimal(L.addDecimal(dec('1'), dec('-0.25'))), '0.75');
        assert.equal(L.formatDecimal(L.addDecimal(dec('0.1'), dec('-0.3'))), '-0.2');
        assert.equal(fmt('2.00'), '2');
        assert.equal(fmt('-0.5'), '-0.5');
        assert.equal(fmt('1e-3'), '0.001');
        assert.equal(dec('abc'), null);
        assert.equal(dec(''), null);
    });
    await test('increment: clamps at both ends', () => {
        const step = dec('0.1'), min = dec('0'), max = dec('1');
        assert.equal(L.formatDecimal(L.applyTicks(dec('0.9'), 3, step, min, max, false)), '1');
        assert.equal(L.formatDecimal(L.applyTicks(dec('0.1'), -3, step, min, max, false)), '0');
    });
    await test('increment: cycling wraps to the other end', () => {
        const step = dec('0.1'), min = dec('0'), max = dec('0.2');
        assert.equal(L.formatDecimal(L.applyTicks(dec('0.2'), 1, step, min, max, true)), '0');
        assert.equal(L.formatDecimal(L.applyTicks(dec('0'), -1, step, min, max, true)), '0.2');
        // 0.1 -> 0.2 -> wrap 0 -> 0.1 -> 0.2 -> wrap 0
        assert.equal(L.formatDecimal(L.applyTicks(dec('0.1'), 5, step, min, max, true)), '0');
    });
    await test('increment: multi-tick equals repeated single ticks', () => {
        const step = dec('0.1'), min = dec('-0.1'), max = dec('0.3');
        let one = dec('0');
        for (let i = 0; i < 6; i++) one = L.applyTicks(one, 1, step, min, max, true);
        assert.equal(L.formatDecimal(one), L.formatDecimal(L.applyTicks(dec('0'), 6, step, min, max, true)));
    });
    await test('lamp comparison', () => {
        assert.equal(L.evaluateLamp('1', 'GREATER_THAN', '0'), 1);
        assert.equal(L.evaluateLamp('0.0', 'GREATER_THAN', '0'), 0);
        assert.equal(L.evaluateLamp('0.10', 'EQUAL_TO', '0.1'), 1);
        assert.equal(L.evaluateLamp('-1', 'LESS_THAN', '0'), 1);
        assert.equal(L.evaluateLamp(undefined, 'GREATER_THAN', '0'), 0);
    });
    await test('mapping matches numerically and by text', () => {
        const map = L.parseMapping('0.0=OFF,0.1=ON,AUTO=A');
        assert.equal(L.mapValue(map, '0.10'), 'ON');
        assert.equal(L.mapValue(map, '0'), 'OFF');
        assert.equal(L.mapValue(map, 'AUTO'), 'A');
        assert.equal(L.mapValue(map, '9'), '');
    });
    await test('scaling: 0..65535 as degrees / percent, decimals, wrap, and every way it can be switched off', () => {
        const deg = { scale_enabled: true, scale_in_min: '0', scale_in_max: '65535', scale_out_min: '0', scale_out_max: '360', scale_decimals: '0', scale_suffix: '°', scale_wrap: false };
        assert.equal(L.scaleText(deg, 0), '0°');
        assert.equal(L.scaleText(deg, 32768), '180°');
        assert.equal(L.scaleText(deg, '16384'), '90°');
        assert.equal(L.scaleText(deg, 65535), '360°', 'without wrap the top of the range is the shown max');
        assert.equal(L.scaleText({ ...deg, scale_wrap: true }, 65535), '0°', 'wrap: 360 is shown as 0');
        assert.equal(L.scaleText({ ...deg, scale_wrap: true }, 65500), '0°', '359.8 rounds to 360 and wraps');
        assert.equal(L.scaleText({ ...deg, scale_wrap: true, scale_decimals: '1' }, 65500), '359.8°');
        assert.equal(L.scaleText({ ...deg, scale_decimals: '2' }, 1), '0.01°');
        assert.equal(L.scaleText({ ...deg, scale_out_max: '100', scale_suffix: '%' }, 49151), '75%');
        assert.equal(L.scaleText({ ...deg, scale_in_max: '1', scale_suffix: '' }, '0.5'), '180', 'ExportScript style 0..1 input, text value, no unit');
        assert.equal(L.scaleText({ ...deg, scale_out_min: '-180', scale_out_max: '180', scale_decimals: '0' }, 0), '-180°');
        assert.equal(L.scaleText({ ...deg, scale_out_min: '-90', scale_out_max: '90' }, 32768), '0°', 'no negative zero');
        assert.equal(L.scaleText({ ...deg, scale_decimals: '9' }, 1), '0.0055°', 'at most 4 decimals');
        for (const off of [{ scale_enabled: false }, { scale_in_min: '5', scale_in_max: '5' }, { scale_out_max: '' }, { scale_in_max: 'abc' }]) {
            assert.equal(L.scaleText({ ...deg, ...off }, 100), null, JSON.stringify(off));
        }
        assert.equal(L.scaleText(deg, 'ABC'), null, 'text is not scaled');
        assert.equal(L.scaleText(deg, ''), null);
        assert.equal(L.scaleText(deg, undefined), null);
        assert.equal(L.scaleText(undefined, 1), null);
    });
    await test('substring: 1-based start, negative from the end, optional length, trimmed, safe on bad input', () => {
        const sub = (start, length, text = '251.275') => L.substringText({ substr_start: start, substr_length: length }, text);
        assert.equal(sub('1', '3'), '251');
        assert.equal(sub('5', ''), '275');
        assert.equal(sub('5', '2'), '27');
        assert.equal(sub('', '3'), '251', 'length only: from the start');
        assert.equal(sub('-3', ''), '275');
        assert.equal(sub('-3', '2'), '27');
        assert.equal(sub('-100', '3'), '251', 'a start before the first character is clamped');
        assert.equal(sub('2', '0'), '');
        assert.equal(sub('50', '3'), '', 'past the end gives an empty text');
        assert.equal(sub('2', '99'), '51.275');
        assert.equal(sub('1', '5', '  AB  CD '), 'AB', 'the result is trimmed');
        assert.equal(sub('+2', '1'), '5', 'explicit plus sign');
        assert.equal(sub('1', '2', '中文標籤'), '中文', 'characters, not bytes');
        assert.equal(sub('2', '1', 'a😀b'), '😀', 'characters, not UTF-16 units');
        for (const [start, length] of [['', ''], [' ', ' '], [undefined, undefined]]) assert.equal(sub(start, length), '251.275', 'off when both are empty');
        for (const [start, length] of [['0', '3'], ['x', '3'], ['1.5', '3'], ['1', '-1'], ['1', 'y'], ['1', '1.5']]) assert.equal(sub(start, length), '251.275', `invalid ${start}/${length} leaves the text alone`);
        assert.equal(L.substringText(undefined, 'ABC'), 'ABC');
    });
    await test('conditions: a variant replaces the settings for its value; anything else keeps the own settings', () => {
        const defaults = { a: 'default-a', b: 'default-b', condition_name: '', variants: {} };
        const raw = { a: 'own', condition_name: ' MODE ', variants: { A: { b: 'variant-b' }, E: 'oops', L: ['x'] } };
        const eff = (value, source = raw) => L.effectiveSettings(defaults, source, value);
        assert.deepEqual(eff('A'), { a: 'default-a', b: 'variant-b', condition_name: ' MODE ', variants: raw.variants }, 'variant over the defaults, not over the own settings');
        for (const value of ['', undefined, 'Z', 'E', 'L', 'toString', '__proto__']) assert.equal(eff(value), raw, `own settings for ${JSON.stringify(value)}`);
        const noName = { a: 'own', variants: raw.variants };
        assert.equal(eff('A', noName), noName, 'no condition_name at all');
        const unnamed = { a: 'own', condition_name: '', variants: raw.variants };
        assert.equal(eff('A', unnamed), unnamed, 'no condition name: variants are ignored');
        assert.equal(eff('A', { a: 'own', condition_name: 'MODE', variants: 'oops' }).a, 'own');
        assert.equal(L.effectiveSettings(defaults, undefined, 'A'), undefined);
    });
    await test('conditions: set, toggle and cycle', () => {
        const next = (s, current) => L.nextConditionValue(s, current);
        assert.equal(next({ condition_mode: 'set', condition_value: ' A ' }, ''), 'A');
        assert.equal(next({ condition_mode: 'set', condition_value: 'A' }, 'A'), 'A', 'set is idempotent');
        assert.equal(next({ condition_mode: 'set', condition_value: '' }, 'B'), '', 'an empty value goes back to the default');
        assert.equal(next({ condition_value: 'A' }, ''), 'A', 'set is the default mode');
        assert.equal(next({ condition_mode: 'toggle', condition_value: 'A' }, ''), 'A');
        assert.equal(next({ condition_mode: 'toggle', condition_value: 'A' }, 'A'), '');
        assert.equal(next({ condition_mode: 'toggle', condition_value: 'A' }, 'B'), 'A');
        const cycle = { condition_mode: 'cycle', condition_values: 'A, B ,,C' };
        assert.deepEqual(['', 'A', 'B', 'C'].map((current) => next(cycle, current)), ['A', 'B', 'C', 'A']);
        assert.equal(next(cycle, 'unknown'), 'A');
        assert.equal(next({ condition_mode: 'cycle', condition_values: ' , ' }, 'B'), 'B', 'an empty list changes nothing');
    });
    await test('ExportScript packet parsing', () => {
        assert.deepEqual(L.parseExportPacket('header*761=1:765=2.00:2026=TEXT_STR:2027=4\n'),
            [['761', '1'], ['765', '2.00'], ['2026', 'TEXT_STR'], ['2027', '4']]);
        assert.deepEqual(L.parseExportPacket('no header here'), []);
    });
}

// ------------------------------------------------------------------------------------------- lookup tests

// A fake DCS install whose path has "(x86)" and "-" (both are Lua pattern characters).
function makeFakeDcs() {
    const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dcsfake-')), 'Eagle (x86)', 'DCS-World');
    const write = (rel, text) => {
        const file = path.join(root, 'Mods', 'aircraft', rel);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
    };
    write('TESTJET/Cockpit/devices.lua', 'devices = {}\ndevices["ENGINE"] = 1\ndevices["LIGHTS"] = 2\n');
    write('TESTJET/Cockpit/clickabledata.lua', `
dofile(LockOn_Options.script_path.."devices.lua")
local gettext = require("i_18n")
_ = gettext.translate
elements = {}
elements["PNT_LIGHT"] = { class = {class_type.TUMB, class_type.TUMB}, hint = _("Panel Light"), device = devices.LIGHTS,
    action = {3010, 3010}, arg = {100, 100}, arg_value = {-0.125, 0.125}, arg_lim = {{0, 1}, {0, 1}}, crew_member_access = {0, 1} }
elements["PNT_BTN"] = { class = {class_type.BTN}, hint = _("Fire\\tTest"), device = devices.ENGINE,
    action = {3020}, arg = {101}, arg_value = {1}, arg_lim = {{0, 1}} }
for i = 1, 400 do
    elements["PNT_BULK_" .. i] = { class = {class_type.BTN}, hint = "Bulk " .. i, device = devices.ENGINE,
        action = {4000 + i}, arg = {500 + i}, arg_value = {1.0}, arg_lim = {{0.0, 1.0}} }
end
`);
    write('NOELEMENTS/Cockpit/clickabledata.lua', 'x = 1\n');
    // Heatblur style: paths.lua uses a DCS-provided function and clickabledata branches on the variant name.
    for (const folder of ['F14', 'F14BU']) {
        write(`${folder}/Cockpit/paths.lua`, 'local base = get_sim_plugin_path("F-14B by Heatblur Simulations")\nbase_script_path = base .. "/Cockpit/"\n');
        write(`${folder}/Cockpit/clickabledata.lua`, `
dofile(LockOn_Options.script_path.."paths.lua")
dofile(base_script_path.."devices.lua")
submodel = get_aircraft_type()
elements = {}
local function btn(arg) return { class = {class_type.BTN}, hint = "x" .. arg, device = devices.ENGINE, action = {3000 + arg}, arg = {arg}, arg_value = {1}, arg_lim = {{0, 1}} } end
if submodel == "F-14A-135-GR" then elements["A_ONLY"] = btn(1) end
if submodel == "F-14BU" then elements["BU_ONLY"] = btn(2) end
elements["COMMON"] = btn(3)
`);
    }
    write('F14/Cockpit/devices.lua', 'devices = {}\ndevices["ENGINE"] = 1\n');
    return root;
}

async function lookupTests() {
    const L2 = require('../lookup');
    const dcsRoot = makeFakeDcs();
    const modules = L2.listModules(dcsRoot);
    const byId = (id) => modules.find((m) => m.id === id);
    const elementsOf = (id) => L2.extractRows(dcsRoot, byId(id)).map((r) => r[3]).sort();

    await test('lookup: lists only modules with clickabledata and expands F-14 variants', () => {
        assert.deepEqual(modules.map((m) => m.id).sort(), ['F14#F-14A-135-GR', 'F14#F-14B', 'F14BU#F-14BU', 'NOELEMENTS', 'TESTJET']);
        assert.equal(L2.listModules('Z:\\does\\not\\exist').length, 0);
        assert.equal(L2.isDcsPath(dcsRoot), true);
    });
    await test('lookup: extracts rows (device names, normalised numbers, crew, tab-safe hints)', () => {
        const rows = L2.extractRows(dcsRoot, byId('TESTJET'));
        assert.equal(rows.length, 403);
        const light = rows.filter((r) => r[3] === 'PNT_LIGHT');
        assert.deepEqual(light, [
            ['LIGHTS', '2', '3010', 'PNT_LIGHT', 'TUMB', '100', '-0.125', '0', '1', 'Panel Light', '0+1'],
            ['LIGHTS', '2', '3010', 'PNT_LIGHT', 'TUMB', '100', '0.125', '0', '1', 'Panel Light', '0+1']
        ]);
        assert.deepEqual(rows.find((r) => r[3] === 'PNT_BTN'),
            ['ENGINE', '1', '3020', 'PNT_BTN', 'BTN', '101', '1', '0', '1', 'Fire Test', '']);
        assert.equal(rows.find((r) => r[3] === 'PNT_BULK_7')[6], '1', 'Lua 5.3 "1.0" is shown as 1');
    });
    await test('lookup: F-14 style paths.lua and variant names resolve per variant', () => {
        assert.deepEqual(elementsOf('F14#F-14B'), ['COMMON']);
        assert.deepEqual(elementsOf('F14#F-14A-135-GR'), ['A_ONLY', 'COMMON']);
        assert.deepEqual(elementsOf('F14BU#F-14BU'), ['BU_ONLY', 'COMMON']);
    });
    await test('lookup: a module without an elements table gives a readable error', () => {
        assert.throws(() => L2.extractRows(dcsRoot, byId('NOELEMENTS')), /no clickable cockpit data/);
    });
    await test('lookup: live aircraft name selects the matching module', () => {
        assert.equal(L2.matchLiveModule(modules, 'F-14B').id, 'F14#F-14B');
        assert.equal(L2.matchLiveModule(modules, 'F-14A-135-GR').id, 'F14#F-14A-135-GR');
        assert.equal(L2.matchLiveModule(modules, 'TESTJET_v2').id, 'TESTJET');
        assert.equal(L2.matchLiveModule(modules, 'Unknown'), null);
        assert.equal(L2.matchLiveModule(modules, ''), null);
    });
    return dcsRoot;
}

// --------------------------------------------------------------------------------------------- BIOS tests

const BIOS_PORTS = { rx: 35010, tx: 37778 };
const BIOS_GROUP = '239.255.50.10';

function makeFakeBiosDocs() {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'biosdocs-')), 'json');
    fs.mkdirSync(dir, { recursive: true });
    const out = (address, mask, shift, max) => ({ address, mask, shift_by: shift, max_value: max, suffix: '', type: 'integer', description: '' });
    const control = (identifier, type, description, inputs, outputs, extra = {}) =>
        [identifier, { category: 'Panel', control_type: type, description, identifier, inputs, outputs, ...extra }];
    const controls = Object.fromEntries([
        control('KNOB_SEL', 'selector', 'Selector knob',
            [{ interface: 'fixed_step', description: 'step' }, { interface: 'set_state', max_value: 8, description: 'set' }],
            [out(100, 3840, 8, 8)], { positions: ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'] }),
        control('DIAL_VAR', 'analog_dial', 'Variable dial',
            [{ interface: 'variable_step', suggested_step: 3200, max_value: 65535, description: 'vs' }], [out(104, 65535, 0, 65535)]),
        control('BTN_SET', 'push_button', 'Push button', [{ interface: 'set_state', max_value: 1, description: 'set' }], [out(102, 1, 0, 1)]),
        control('LED_STATE', 'led', 'State lamp', [], [out(102, 2, 1, 1)]),
        control('SW_TOGGLE', 'toggle_switch', 'Toggle switch',
            [{ interface: 'action', argument: 'TOGGLE', description: 'toggle' }], [out(106, 4, 2, 1)]),
        control('DISP', 'display', 'Text display', [], [{ address: 110, max_length: 4, suffix: '', type: 'string', description: '' }]),
        control('UHF_DIAL', 'selector', 'Spring-return thumbwheel',
            [{ interface: 'fixed_step', description: 'step' }, { interface: 'set_state', max_value: 2, description: 'set' }],
            [out(108, 3, 0, 2)], { positions: ['DOWN', 'OFF', 'UP'] }),
        control('LATCH3', 'selector', 'Three-position switch that stays where it is',
            [{ interface: 'fixed_step', description: 'step' }, { interface: 'set_state', max_value: 2, description: 'set' }],
            [out(108, 12, 2, 2)], { positions: ['LEFT', 'MID', 'RIGHT'] })
    ]);
    fs.writeFileSync(path.join(dir, 'F-TEST.json'), JSON.stringify({ Panel: controls }));
    fs.writeFileSync(path.join(dir, 'CommonData.json'), JSON.stringify({ Common: {} }));
    fs.writeFileSync(path.join(dir, 'AircraftAliases.json'), JSON.stringify({ 'F-TEST': ['CommonData', 'F-TEST'], 'F-TEST-BU': ['CommonData', 'F-TEST'] }));
    return dir;
}

// Classic DCS-BIOS frame: sync, blocks of (address, byte count, data), end-of-frame block at 0xfffe.
const biosBlock = (address, data) => Buffer.concat([Buffer.from([address & 255, address >> 8, data.length & 255, data.length >> 8]), data]);
const biosWord = (value) => Buffer.from([value & 255, value >> 8]);
function biosFrame({ aircraft = 'F-TEST', knob = 0, state = 0, dial = 0, toggle = 0, text = null, pad = 0 }) {
    const name = Buffer.alloc(24);
    name.write(aircraft);
    return Buffer.concat([Buffer.from([0x55, 0x55, 0x55, 0x55]), biosBlock(0, name), biosBlock(100, biosWord(knob << 8)),
        biosBlock(102, biosWord(state)), biosBlock(104, biosWord(dial)), biosBlock(106, biosWord(toggle << 2)),
        ...(text ? [biosBlock(110, Buffer.from(text.padEnd(4, '\0'), 'latin1'))] : []),
        ...(pad ? [biosBlock(0x3000, Buffer.alloc(pad))] : []), biosBlock(0xfffe, biosWord(1))]);
}

async function biosTests() {
    const { BiosStream } = require('../bios');
    const docs = require('../bios-docs');
    const docDir = makeFakeBiosDocs();

    await test('bios stream: datagrams larger than 1024 bytes and arbitrary splits are decoded', () => {
        const stream = biosFrame({ knob: 3, dial: 777, text: 'AB12', pad: 1400 });
        assert.ok(stream.length > 1460 - 100);
        const whole = new BiosStream();
        assert.equal(whole.push(stream), true);
        assert.equal(whole.aircraft, 'F-TEST');
        assert.equal(whole.readInteger(100, 3840, 8), 3);
        assert.equal(whole.readInteger(104, 65535, 0), 777);
        assert.equal(whole.readString(110, 4), 'AB12');
        assert.equal(whole.frames, 1);
        const split = new BiosStream();
        for (let at = 0; at < stream.length; at += 333) split.push(stream.subarray(at, at + 333));
        assert.equal(split.readInteger(100, 3840, 8), 3);
        assert.equal(split.readString(110, 4), 'AB12');
        assert.equal(split.push(stream), false, 'identical data reports no change');
    });
    await test('bios stream: a new aircraft clears earlier values; unknown words read as undefined', () => {
        const s = new BiosStream();
        s.push(biosFrame({ knob: 5 }));
        assert.equal(s.readInteger(100, 3840, 8), 5);
        s.push(Buffer.concat([Buffer.from([0x55, 0x55, 0x55, 0x55]), biosBlock(0, Buffer.from('OTHER'.padEnd(24, '\0'))), biosBlock(0xfffe, biosWord(2))]));
        assert.equal(s.aircraft, 'OTHER');
        assert.equal(s.readInteger(100, 3840, 8), undefined);
        assert.equal(s.readString(110, 4), undefined);
    });
    await test('bios docs: modules, aircraft aliases and control lookup', () => {
        assert.equal(docs.isDocDir(docDir), true);
        assert.deepEqual(docs.listModules(docDir), ['F-TEST']);
        assert.equal(docs.matchAircraft(docDir, 'F-TEST-BU'), 'F-TEST');
        assert.equal(docs.matchAircraft(docDir, 'nothing'), '');
        const knob = docs.getControl(docDir, 'F-TEST', 'KNOB_SEL');
        assert.deepEqual(knob.outputs[0], { type: 'integer', address: 100, mask: 3840, shift: 8, max: 8, maxLength: undefined });
        assert.equal(knob.positions[3], 'P3');
        assert.equal(docs.getControl(docDir, 'F-TEST', 'MISSING'), null);
        const rows = docs.lookupRows(docDir, 'F-TEST');
        assert.equal(rows.length, 8);
        assert.deepEqual(rows.find((r) => r[0] === 'DIAL_VAR')[4], [['variable_step', 65535, '', 3200]]);
    });
    return docDir;
}

// ----------------------------------------------------------------------------------------- integration tests
const ACTION = (name) => `com.dcsinterface.streamdock.knob.${name}`;
const PORTS = { rx: 36725, tx: 36027, busy: 36999 };
const CONNECTION = { ip: '127.0.0.1', rxPort: PORTS.rx, txPort: PORTS.tx };

const svgOf = (image) => decodeURIComponent(image.slice(image.indexOf(',') + 1));

async function integrationTests(dcsRoot, biosDocDir) {
    const entry = path.resolve(__dirname, '..', process.env.PLUGIN_ENTRY || 'index.js');
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcsknob-'));

    const received = []; // plugin -> StreamDock
    let socket = null;
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((resolve) => wss.on('listening', resolve));
    wss.on('connection', (ws) => {
        socket = ws;
        ws.on('message', (raw) => {
            const message = JSON.parse(raw.toString());
            if (message.event === 'getGlobalSettings') {
                ws.send(JSON.stringify({ event: 'didReceiveGlobalSettings', payload: { settings: { connection: CONNECTION } } }));
            }
            received.push(message);
        });
    });

    const commands = []; // what the fake DCS-ExportScript receives
    const fakeDcs = dgram.createSocket('udp4');
    fakeDcs.on('message', (buffer) => commands.push(buffer.toString()));
    await new Promise((resolve) => fakeDcs.bind(PORTS.tx, '127.0.0.1', resolve));
    const sendState = (text) => fakeDcs.send(Buffer.from(text), PORTS.rx, '127.0.0.1');

    const biosCommands = []; // what DCS-BIOS (UDP 7778 in the real world) receives
    const fakeBios = dgram.createSocket('udp4');
    fakeBios.on('message', (buffer) => biosCommands.push(buffer.toString()));
    await new Promise((resolve) => fakeBios.bind(BIOS_PORTS.tx, '127.0.0.1', resolve));
    const biosTx = dgram.createSocket('udp4');
    const sendBios = (buffer) => new Promise((resolve) => biosTx.send(buffer, BIOS_PORTS.rx, BIOS_GROUP, resolve));

    const stderr = [];
    const child = spawn(process.execPath, [entry, '-port', String(wss.address().port), '-pluginUUID', 'TESTUUID',
        '-registerEvent', 'registerPlugin', '-info', JSON.stringify({ application: { language: 'en' } })],
        { cwd: workDir, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', (chunk) => stderr.push(chunk.toString()));

    const waitFor = async (predicate, what, timeout = 3000) => {
        const start = Date.now();
        for (;;) {
            const value = predicate();
            if (value) return value;
            if (Date.now() - start > timeout) throw new Error(`timeout waiting for ${what}`);
            await sleep(15);
        }
    };
    const emit = (event, name, context, payload = {}) =>
        socket.send(JSON.stringify({ event, action: ACTION(name), context, device: 'DEV', payload }));
    const appear = (name, context, settings) => emit('willAppear', name, context,
        { settings, controller: 'Knob', width: 176, height: 112, coordinates: { column: 0, row: 0 } });
    const images = (context) => received.filter((m) => m.event === 'setImage' && m.context === context);
    const lastSvg = (context) => svgOf(images(context).at(-1).payload.image);
    const alerts = (context) => received.filter((m) => m.event === 'showAlert' && m.context === context).length;
    const cmdIndex = () => commands.length;
    const nextCommands = (from, count) => waitFor(() => commands.length >= from + count && commands.slice(from, from + count),
        `${count} DCS command(s) after #${from}, have: ${JSON.stringify(commands.slice(from))}`);

    try {
        await waitFor(() => socket, 'plugin to connect');
        socket.send(JSON.stringify({ event: 'didReceiveGlobalSettings', payload: { settings: { connection: CONNECTION } } }));

        const rotary = {
            device_id: '25', button_id: '3001', dcs_id_increment_monitor: '400',
            increment_value: '0.1', increment_min: '0', increment_max: '1', label: 'HDG',
            push_enabled: true, push_device_id: '25', push_button_id: '3002', release_value: '0'
        };

        await test('registers and draws the knob screen on willAppear', async () => {
            appear('rotary', 'R1', rotary);
            await waitFor(() => images('R1').length, 'first setImage');
            const svg = lastSvg('R1');
            assert.match(svg, /<svg[^>]*width="176"[^>]*height="112"/);
            assert.match(svg, />HDG</);
            assert.match(svg, />0</);
            assert.ok(!svg.includes('#'), 'SVG must not use # colours');
            assert.ok(!/<(style|filter|mask|clipPath)/.test(svg), 'only SVG Tiny 1.2 elements');
        });

        await test('asks ExportScript to resend state ("R") after binding', async () => {
            await waitFor(() => commands.includes('R'), 'R command');
        });

        await test('shows the DCS value and range bar from an ExportScript packet', async () => {
            sendState('Header*400=0.3:999=7');
            await waitFor(() => lastSvg('R1').includes('>0.3<'), 'image with 0.3');
            assert.match(lastSvg('R1'), /<rect x="[\d.]+" y="[\d.]+" width="[\d.]+" height="[\d.]+" rx="[\d.]+" fill="rgb\(90,165,255\)"/);
        });

        await test('dialRotate +1 sends C<dev>,<btn>,<value> using the DCS value', async () => {
            const from = cmdIndex();
            emit('dialRotate', 'rotary', 'R1', { ticks: 1, pressed: false, settings: rotary });
            assert.deepEqual(await nextCommands(from, 1), ['C25,3001,0.4']);
        });

        await test('fast consecutive ticks do not reuse the stale DCS value', async () => {
            const from = cmdIndex();
            emit('dialRotate', 'rotary', 'R1', { ticks: 1 });
            emit('dialRotate', 'rotary', 'R1', { ticks: 1 });
            assert.deepEqual(await nextCommands(from, 2), ['C25,3001,0.5', 'C25,3001,0.6']);
        });

        await test('multi-tick rotation is clamped to the range max', async () => {
            await sleep(750);
            sendState('H*400=0.9');
            await sleep(100);
            const from = cmdIndex();
            emit('dialRotate', 'rotary', 'R1', { ticks: 3 });
            assert.deepEqual(await nextCommands(from, 1), ['C25,3001,1']);
        });

        await test('negative ticks decrease the value', async () => {
            await sleep(750);
            sendState('H*400=0.5');
            await sleep(100);
            const from = cmdIndex();
            emit('dialRotate', 'rotary', 'R1', { ticks: -2 });
            assert.deepEqual(await nextCommands(from, 1), ['C25,3001,0.3']);
        });

        await test('cycling wraps past the max (settings change via didReceiveSettings)', async () => {
            const cycling = { ...rotary, increment_cycle_allowed_check: true };
            emit('didReceiveSettings', 'rotary', 'R1', { settings: cycling, controller: 'Knob', width: 176, height: 112 });
            await sleep(750);
            sendState('H*400=1');
            await sleep(100);
            const from = cmdIndex();
            emit('dialRotate', 'rotary', 'R1', { ticks: 1 });
            assert.deepEqual(await nextCommands(from, 1), ['C25,3001,0']);
        });

        await test('invert_direction flips the rotation', async () => {
            const inverted = { ...rotary, invert_direction: true };
            emit('didReceiveSettings', 'rotary', 'R1', { settings: inverted, controller: 'Knob', width: 176, height: 112 });
            await sleep(750);
            sendState('H*400=0.5');
            await sleep(100);
            const from = cmdIndex();
            emit('dialRotate', 'rotary', 'R1', { ticks: 1 });
            assert.deepEqual(await nextCommands(from, 1), ['C25,3001,0.4']);
            emit('didReceiveSettings', 'rotary', 'R1', { settings: rotary, controller: 'Knob', width: 176, height: 112 });
        });

        await test('rotary push: dialDown/dialUp send press and release values', async () => {
            const from = cmdIndex();
            emit('dialDown', 'rotary', 'R1', { controller: 'Knob' });
            emit('dialUp', 'rotary', 'R1', { controller: 'Knob' });
            assert.deepEqual(await nextCommands(from, 2), ['C25,3002,1', 'C25,3002,0']);
        });

        await test('rotation without a configured command raises showAlert instead of sending', async () => {
            appear('rotary', 'R2', { source: 'exportscript', increment_value: '0.1', increment_min: '0', increment_max: '1' });
            await waitFor(() => images('R2').length, 'R2 image');
            assert.match(lastSvg('R2'), />SETUP</);
            const from = cmdIndex();
            emit('dialRotate', 'rotary', 'R2', { ticks: 1 });
            await waitFor(() => alerts('R2') === 1, 'showAlert');
            await sleep(100);
            assert.equal(commands.length, from);
        });

        await test('push action: press/release and touchTap pulse', async () => {
            const push = { device_id: '12', button_id: '3280', press_value: '1', release_value: '0', label: 'MC' };
            appear('push', 'P1', push);
            await waitFor(() => images('P1').length, 'P1 image');
            assert.match(lastSvg('P1'), />MC</);
            let from = cmdIndex();
            emit('dialDown', 'push', 'P1', { controller: 'Knob' });
            emit('dialUp', 'push', 'P1', { controller: 'Knob' });
            assert.deepEqual(await nextCommands(from, 2), ['C12,3280,1', 'C12,3280,0']);
            from = cmdIndex();
            emit('touchTap', 'push', 'P1', { controller: 'Knob', tapPos: [10, 10], hold: false });
            assert.deepEqual(await nextCommands(from, 2), ['C12,3280,1', 'C12,3280,0']);
        });

        await test('push action ignores touchTap from Card controllers and rotation', async () => {
            const from = cmdIndex();
            emit('touchTap', 'push', 'P1', { controller: 'Card' });
            emit('dialRotate', 'push', 'P1', { ticks: 2 });
            await sleep(250);
            assert.equal(commands.length, from);
        });

        await test('release can be disabled', async () => {
            const push = { device_id: '12', button_id: '3280', press_value: '1', release_value: '0', disable_release_check: true };
            emit('didReceiveSettings', 'push', 'P1', { settings: push, controller: 'Knob', width: 176, height: 112 });
            const from = cmdIndex();
            emit('dialDown', 'push', 'P1', { controller: 'Knob' });
            emit('dialUp', 'push', 'P1', { controller: 'Knob' });
            await sleep(250);
            assert.deepEqual(commands.slice(from), ['C12,3280,1']);
        });

        await test('toggle: sends the value for the current monitored state', async () => {
            const toggle = {
                device_id: '30', button_id: '3100', send_when_first_state_value: '1', send_when_second_state_value: '-1',
                dcs_id_compare_monitor: '500', label: 'GEAR'
            };
            appear('toggle', 'T1', toggle);
            await waitFor(() => images('T1').length, 'T1 image');
            sendState('H*500=0');
            await sleep(120);
            let from = cmdIndex();
            emit('dialUp', 'toggle', 'T1', { controller: 'Knob' });
            assert.deepEqual(await nextCommands(from, 1), ['C30,3100,1']);
            sendState('H*500=1');
            await waitFor(() => lastSvg('T1').includes('rgb(70,230,130)'), 'lit lamp');
            from = cmdIndex();
            emit('dialUp', 'toggle', 'T1', { controller: 'Knob' });
            assert.deepEqual(await nextCommands(from, 1), ['C30,3100,-1']);
        });

        await test('toggle without a state DCS ID warns on screen', async () => {
            appear('toggle', 'T2', { device_id: '30', button_id: '3100' });
            await waitFor(() => images('T2').length, 'T2 image');
            assert.match(lastSvg('T2'), />SET STATE ID</);
        });

        await test('value mapping replaces numeric values with text', async () => {
            const mapped = {
                ...rotary, dcs_id_string_monitor: '600', string_monitor_passthrough_check: false,
                string_monitor_mapping: '0.0=OFF,0.1=ON'
            };
            emit('didReceiveSettings', 'rotary', 'R1', { settings: mapped, controller: 'Knob', width: 176, height: 112 });
            sendState('H*600=0.10');
            await waitFor(() => lastSvg('R1').includes('>ON<'), 'mapped text');
            sendState('H*600=0.0');
            await waitFor(() => lastSvg('R1').includes('>OFF<'), 'mapped text OFF');
            emit('didReceiveSettings', 'rotary', 'R1', { settings: rotary, controller: 'Knob', width: 176, height: 112 });
        });

        await test('SVG escapes XML in labels', async () => {
            appear('push', 'P2', { device_id: '1', button_id: '2', label: 'A&B <x>' });
            await waitFor(() => images('P2').length, 'P2 image');
            assert.match(lastSvg('P2'), />A&amp;B &lt;x&gt;</);
        });

        await test('redraw is skipped when nothing visible changed', async () => {
            await sleep(200);
            const before = images('R1').length;
            sendState('H*12345=1');
            await sleep(250);
            assert.equal(images('R1').length, before);
        });

        await test('Property Inspector: status and values replies', async () => {
            const infoFrom = received.length;
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'status' });
            const status = await waitFor(() => received.slice(infoFrom).find((m) => m.event === 'sendToPropertyInspector'
                && m.payload.event === 'status'), 'status reply');
            assert.equal(status.context, 'R1');
            assert.equal(status.payload.status.state, 'listening');
            assert.equal(status.payload.status.rxPort, PORTS.rx);
            assert.ok(status.payload.status.packets > 0);
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'values' });
            const values = await waitFor(() => received.slice(infoFrom).find((m) => m.event === 'sendToPropertyInspector'
                && m.payload.event === 'values'), 'values reply');
            assert.match(values.payload.text, /^400=/m);
        });

        await test('Property Inspector: ID Lookup init, chunked data, errors and persisted choice', async () => {
            const from = received.length;
            const replies = (name) => received.slice(from).filter((m) => m.event === 'sendToPropertyInspector' && m.payload.event === name);
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'lookupPath', path: dcsRoot });
            const modulesReply = (await waitFor(() => replies('lookupModules')[0], 'lookupModules')).payload;
            assert.equal(modulesReply.valid, true);
            assert.ok(modulesReply.modules.some((m) => m.id === 'TESTJET'));
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'lookupPath', path: 'Z:\\nope' });
            await waitFor(() => replies('lookupModules').length === 2, 'second lookupModules');
            assert.equal(replies('lookupModules')[1].payload.valid, false);

            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'lookupData', path: dcsRoot, moduleId: 'TESTJET' });
            await waitFor(() => replies('lookupData').reduce((n, m) => n + m.payload.rows.length, 0) >= 403, 'all chunks');
            const chunks = replies('lookupData').map((m) => m.payload);
            assert.ok(chunks.length >= 3, 'rows are sent in chunks');
            assert.equal(chunks[0].offset, 0);
            assert.equal(chunks[0].total, 403);
            assert.ok(chunks.every((c) => c.rows.length <= 150));
            assert.ok(received.slice(from).some((m) => m.event === 'setGlobalSettings'
                && m.payload.lookup?.dcsPath === dcsRoot && m.payload.lookup.module === 'TESTJET'), 'saves path and module');

            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'lookupData', path: dcsRoot, moduleId: 'NOELEMENTS' });
            const error = (await waitFor(() => replies('lookupError')[0], 'lookupError')).payload;
            assert.match(error.message, /no clickable cockpit data/);
            assert.ok(!/\[string/.test(error.message), 'Lua chunk prefix is stripped');

            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'lookupInit' });
            const init = (await waitFor(() => replies('lookupInit')[0], 'lookupInit')).payload;
            assert.ok(Array.isArray(init.modules));
            assert.equal(typeof init.dcsPath, 'string');
        });

        await test('DCS-BIOS: large stream datagrams drive the screen; rotary / push / toggle send BIOS commands', async () => {
            const infoFrom = received.length;
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosPath', path: biosDocDir });
            emit('sendToPlugin', 'rotary', 'R1', {
                cmd: 'setConnection', connection: CONNECTION,
                bios: { host: '127.0.0.1', group: BIOS_GROUP, rxPort: BIOS_PORTS.rx, txPort: BIOS_PORTS.tx }
            });
            const biosStatus = async () => {
                const from = received.length;
                emit('sendToPlugin', 'rotary', 'R1', { cmd: 'status' });
                return (await waitFor(() => received.slice(from).find((m) => m.event === 'sendToPropertyInspector'
                    && m.payload.event === 'status'), 'status')).payload.bios;
            };
            let listening = false;
            for (let i = 0; i < 40 && !listening; i++) { listening = (await biosStatus()).state === 'listening'; if (!listening) await sleep(100); }
            assert.equal(listening, true, 'bios link is listening');

            const base = { source: 'bios', bios_module: 'F-TEST' };
            appear('rotary', 'BR1', { ...base, bios_control: 'KNOB_SEL', label: 'SEL', push_enabled: true, bios_push_control: 'BTN_SET', bios_release_arg: '0' });
            appear('rotary', 'BR2', { ...base, bios_control: 'DIAL_VAR' });
            appear('rotary', 'BR3', { ...base, bios_control: 'NO_SUCH_CONTROL' });
            appear('push', 'BP1', { ...base, bios_control: 'BTN_SET', bios_release_arg: '0', bios_value_control: 'DISP', label: 'MSG' });
            appear('toggle', 'BT1', { ...base, bios_control: 'BTN_SET', bios_state_control: 'LED_STATE', bios_first_arg: '1', bios_second_arg: '0' });
            await waitFor(() => ['BR1', 'BR2', 'BR3', 'BP1', 'BT1'].every((c) => images(c).length), 'initial BIOS images');
            assert.match(lastSvg('BR3'), />SETUP</);

            const frame = biosFrame({ knob: 3, state: 0, dial: 32768, text: 'AB12', pad: 1300 });
            assert.ok(frame.length > 1024, `frame is ${frame.length} B`);
            await sendBios(frame);
            await waitFor(() => lastSvg('BR1').includes('>P3<'), 'selector position label');
            await waitFor(() => lastSvg('BR2').includes('>32768<'), 'dial value');
            await waitFor(() => lastSvg('BP1').includes('>AB12<'), 'string display');
            assert.match(lastSvg('BR1'), /<rect x="[\d.]+" y="[\d.]+" width="[\d.]+" height="[\d.]+" rx="[\d.]+" fill="rgb\(90,165,255\)"/);

            let from = biosCommands.length;
            emit('dialRotate', 'rotary', 'BR1', { ticks: 2 });
            await waitFor(() => biosCommands.length > from, 'fixed_step command');
            assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL INC\nKNOB_SEL INC\n']);
            await waitFor(() => lastSvg('BR1').includes('>P5<'), 'optimistic position after rotation');

            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'BR2', { ticks: -2 });
            await waitFor(() => biosCommands.length > from, 'variable_step command');
            assert.deepEqual(biosCommands.slice(from), ['DIAL_VAR -6400\n']);

            emit('didReceiveSettings', 'rotary', 'BR1', { settings: { ...base, bios_control: 'KNOB_SEL', label: 'SEL', increment_cycle_allowed_check: true },
                controller: 'Knob', width: 176, height: 112 });
            await sleep(750);
            await sendBios(biosFrame({ knob: 8 }));
            await sleep(150);
            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'BR1', { ticks: 1 });
            await waitFor(() => biosCommands.length > from, 'set_state command with cycling');
            assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL 0\n']);

            emit('didReceiveSettings', 'rotary', 'BR1', { settings: { ...base, bios_control: 'KNOB_SEL', label: 'SEL', push_enabled: true, bios_push_control: 'BTN_SET', bios_release_arg: '0' },
                controller: 'Knob', width: 176, height: 112 });
            from = biosCommands.length;
            emit('dialDown', 'rotary', 'BR1', { controller: 'Knob' });
            emit('dialUp', 'rotary', 'BR1', { controller: 'Knob' });
            await waitFor(() => biosCommands.length >= from + 2, 'rotary push');
            assert.deepEqual(biosCommands.slice(from, from + 2), ['BTN_SET 1\n', 'BTN_SET 0\n']);

            from = biosCommands.length;
            emit('touchTap', 'push', 'BP1', { controller: 'Knob' });
            await waitFor(() => biosCommands.length >= from + 2, 'touchTap pulse');
            assert.deepEqual(biosCommands.slice(from, from + 2), ['BTN_SET 1\n', 'BTN_SET 0\n']);

            const alertsBefore = alerts('BR3');
            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'BR3', { ticks: 1 });
            await waitFor(() => alerts('BR3') === alertsBefore + 1, 'alert for unknown control');
            assert.equal(biosCommands.length, from);

            await sendBios(biosFrame({ knob: 0, state: 0 }));
            await sleep(200);
            from = biosCommands.length;
            emit('dialUp', 'toggle', 'BT1', { controller: 'Knob' });
            await waitFor(() => biosCommands.length > from, 'toggle first value');
            assert.deepEqual(biosCommands.slice(from), ['BTN_SET 1\n']);
            await sendBios(biosFrame({ knob: 0, state: 2 }));
            await waitFor(() => lastSvg('BT1').includes('rgb(70,230,130)'), 'lit state lamp');
            from = biosCommands.length;
            emit('dialUp', 'toggle', 'BT1', { controller: 'Knob' });
            await waitFor(() => biosCommands.length > from, 'toggle second value');
            assert.deepEqual(biosCommands.slice(from), ['BTN_SET 0\n']);

            const status = await biosStatus();
            assert.equal(status.aircraft, 'F-TEST');
            assert.ok(status.largestPacket > 1024, `largest packet ${status.largestPacket} B was processed`);
            assert.ok(status.packets >= 4 && status.frames >= 4);
            assert.ok(received.slice(infoFrom).some((m) => m.event === 'setGlobalSettings' && m.payload.bios?.rxPort === BIOS_PORTS.rx));
        });

        await test('Property Inspector: DCS-BIOS lookup init picks the module of the aircraft in the stream', async () => {
            const from = received.length;
            const replies = (name) => received.slice(from).filter((m) => m.event === 'sendToPropertyInspector' && m.payload.event === name);
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosInit' });
            const init = (await waitFor(() => replies('biosInit')[0], 'biosInit')).payload;
            assert.equal(init.valid, true);
            assert.equal(init.docDir, biosDocDir);
            assert.deepEqual(init.modules, ['F-TEST']);
            assert.equal(init.selected, 'F-TEST');
            assert.equal(init.aircraft, 'F-TEST');
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosData', path: biosDocDir, module: 'F-TEST' });
            const chunk = (await waitFor(() => replies('biosData')[0], 'biosData')).payload;
            assert.equal(chunk.total, 8);
            assert.equal(chunk.rows.find((r) => r[0] === 'KNOB_SEL')[6][3], 'P3');
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosData', path: biosDocDir, module: 'NOPE' });
            const error = (await waitFor(() => replies('biosError')[0], 'biosError')).payload;
            assert.match(error.message, /not found/);
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosPath', path: 'Z:\\nope' });
            assert.equal((await waitFor(() => replies('biosModules')[0], 'biosModules')).payload.valid, false);
        });

        const appearKey = (name, context, settings, size = { width: 112, height: 112 }) => emit('willAppear', name, context, {
            settings, controller: 'Keypad', ...size, coordinates: { column: 1, row: 1 }, state: 0 });
        const LIT_GREEN_BG = 'rgb(24,96,52)';

        await test('key actions (ExportScript): momentary key with a lamp that lights the whole key', async () => {
            appearKey('keypush', 'K1', { device_id: '12', button_id: '3280', release_value: '0', label: 'MC', dcs_id_compare_monitor: '540' });
            await waitFor(() => images('K1').length, 'K1 image');
            assert.match(lastSvg('K1'), /<svg[^>]*width="112"[^>]*height="112"/);
            assert.match(lastSvg('K1'), />MC</);
            assert.ok(!lastSvg('K1').includes(LIT_GREEN_BG), 'lamp is off');
            let from = cmdIndex();
            emit('keyDown', 'keypush', 'K1', { controller: 'Keypad', width: 112, height: 112 });
            emit('keyUp', 'keypush', 'K1', { controller: 'Keypad', width: 112, height: 112 });
            assert.deepEqual(await nextCommands(from, 2), ['C12,3280,1', 'C12,3280,0']);
            sendState('H*540=1');
            await waitFor(() => lastSvg('K1').includes(LIT_GREEN_BG), 'lit key background');
            assert.ok(!/<circle/.test(lastSvg('K1')), 'fill style draws no indicator dot');
            sendState('H*540=0');
            await waitFor(() => !lastSvg('K1').includes(LIT_GREEN_BG), 'lamp off again');
            from = cmdIndex();
            emit('dialDown', 'keypush', 'K1', {});
            emit('touchTap', 'keypush', 'K1', { controller: 'Knob' });
            await sleep(200);
            assert.equal(commands.length, from, 'knob events are ignored by key actions');
        });

        await test('key actions: lamp colour and dot style, and fallback size when the host sends none', async () => {
            emit('willAppear', 'keypush', 'K2', { settings: { device_id: '1', button_id: '2', label: 'X', lamp_style: 'dot', lamp_color: 'amber',
                dcs_id_compare_monitor: '541' }, controller: 'Keypad', coordinates: { column: 0, row: 0 } });
            await waitFor(() => images('K2').length, 'K2 image');
            assert.match(lastSvg('K2'), /<svg[^>]*width="112"[^>]*height="112"/);
            sendState('H*541=1');
            await waitFor(() => lastSvg('K2').includes('rgb(255,190,60)'), 'amber dot');
            assert.match(lastSvg('K2'), /<circle/);
        });

        await test('key actions (ExportScript): two-state switch flips on key release; increment steps per press', async () => {
            appearKey('keyswitch', 'K3', { device_id: '30', button_id: '3100', send_when_first_state_value: '1', send_when_second_state_value: '-1',
                dcs_id_compare_monitor: '550', label: 'GEAR' });
            await waitFor(() => images('K3').length, 'K3 image');
            sendState('H*550=0');
            await sleep(150);
            let from = cmdIndex();
            emit('keyDown', 'keyswitch', 'K3', { controller: 'Keypad' });
            await sleep(150);
            assert.equal(commands.length, from, 'nothing is sent on key down');
            emit('keyUp', 'keyswitch', 'K3', { controller: 'Keypad' });
            assert.deepEqual(await nextCommands(from, 1), ['C30,3100,1']);
            sendState('H*550=1');
            await waitFor(() => lastSvg('K3').includes(LIT_GREEN_BG), 'switch lamp lit');
            from = cmdIndex();
            emit('keyUp', 'keyswitch', 'K3', { controller: 'Keypad' });
            assert.deepEqual(await nextCommands(from, 1), ['C30,3100,-1']);

            const inc = { device_id: '25', button_id: '3002', dcs_id_increment_monitor: '520', increment_value: '0.1', increment_min: '0', increment_max: '1', label: 'VOL' };
            appearKey('keyincrement', 'K4', inc);
            await waitFor(() => images('K4').length, 'K4 image');
            sendState('H*520=0.3');
            await waitFor(() => lastSvg('K4').includes('>0.3<'), 'value on the key');
            from = cmdIndex();
            emit('keyDown', 'keyincrement', 'K4', { controller: 'Keypad' });
            emit('keyUp', 'keyincrement', 'K4', { controller: 'Keypad' });
            assert.deepEqual(await nextCommands(from, 1), ['C25,3002,0.4']);
            await sleep(250);
            assert.equal(commands.length, from + 1, 'one command per press');
            emit('didReceiveSettings', 'keyincrement', 'K4', { settings: { ...inc, invert_direction: true }, controller: 'Keypad', width: 112, height: 112 });
            await sleep(750);
            sendState('H*520=0.3');
            await sleep(120);
            from = cmdIndex();
            emit('keyDown', 'keyincrement', 'K4', { controller: 'Keypad' });
            assert.deepEqual(await nextCommands(from, 1), ['C25,3002,0.2']);
        });

        await test('key actions (DCS-BIOS): momentary, switch with whole-key lamp, and INC per press', async () => {
            const base = { source: 'bios', bios_module: 'F-TEST' };
            appearKey('keypush', 'KB1', { ...base, bios_control: 'BTN_SET', bios_release_arg: '0', label: 'BTN' });
            appearKey('keyswitch', 'KB2', { ...base, bios_control: 'BTN_SET', bios_state_control: 'LED_STATE', bios_first_arg: '1', bios_second_arg: '0', lamp_color: 'red' });
            appearKey('keyincrement', 'KB3', { ...base, bios_control: 'KNOB_SEL', label: 'SEL' });
            await waitFor(() => ['KB1', 'KB2', 'KB3'].every((c) => images(c).length), 'BIOS key images');
            await sendBios(biosFrame({ knob: 1, state: 0 }));
            await waitFor(() => lastSvg('KB3').includes('>P1<'), 'selector position on the key');
            let from = biosCommands.length;
            emit('keyDown', 'keypush', 'KB1', { controller: 'Keypad' });
            emit('keyUp', 'keypush', 'KB1', { controller: 'Keypad' });
            await waitFor(() => biosCommands.length >= from + 2, 'BIOS key press / release');
            assert.deepEqual(biosCommands.slice(from, from + 2), ['BTN_SET 1\n', 'BTN_SET 0\n']);
            from = biosCommands.length;
            emit('keyDown', 'keyincrement', 'KB3', { controller: 'Keypad' });
            await waitFor(() => biosCommands.length > from, 'BIOS INC');
            assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL INC\n']);
            await sendBios(biosFrame({ knob: 1, state: 2 }));
            await waitFor(() => lastSvg('KB2').includes('rgb(124,26,26)'), 'red lit key');
            from = biosCommands.length;
            emit('keyUp', 'keyswitch', 'KB2', { controller: 'Keypad' });
            await waitFor(() => biosCommands.length > from, 'BIOS switch');
            assert.deepEqual(biosCommands.slice(from), ['BTN_SET 0\n']);
        });

        await test('mode selector (knob): lists every position, highlights the active one, steps, wraps, taps', async () => {
            const { selectorLayout } = require('../render');
            const positions = [0, 1, 2, 3].map((i) => ({ label: `P${i}`, control: 'KNOB_SEL', arg: String(i), state_control: 'KNOB_SEL', state_value: String(i) }));
            const settings = { bios_module: 'F-TEST', label: 'MODE', selector_items: positions };
            const highlighted = (svg) => (svg.match(/stroke="rgb\(90,240,140\)"/g) || []).length;
            const boldLabel = (svg) => (/font-weight="bold"[^>]*>(P\d)</.exec(svg) || [])[1];
            appear('selector', 'SN1', settings);
            await waitFor(() => images('SN1').length, 'selector image');
            for (const label of ['P0', 'P1', 'P2', 'P3', 'MODE']) assert.ok(lastSvg('SN1').includes(`>${label}<`), label);
            await sendBios(biosFrame({ knob: 1 }));
            await waitFor(() => boldLabel(lastSvg('SN1')) === 'P1', 'P1 highlighted');
            assert.equal(highlighted(lastSvg('SN1')), 1);

            let from = biosCommands.length;
            emit('dialRotate', 'selector', 'SN1', { ticks: 1 });
            await waitFor(() => biosCommands.length > from, 'select next');
            assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL 2\n']);
            await waitFor(() => boldLabel(lastSvg('SN1')) === 'P2', 'optimistic highlight');

            await sleep(750);
            await sendBios(biosFrame({ knob: 3 }));
            await waitFor(() => boldLabel(lastSvg('SN1')) === 'P3', 'last position highlighted');
            from = biosCommands.length;
            emit('dialRotate', 'selector', 'SN1', { ticks: 1 });
            await waitFor(() => biosCommands.length > from, 'wrap to the first option');
            assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL 0\n']);

            emit('didReceiveSettings', 'selector', 'SN1', { settings: { ...settings, selector_wrap: false }, controller: 'Knob', width: 176, height: 112 });
            await sleep(750);
            from = biosCommands.length;
            emit('dialRotate', 'selector', 'SN1', { ticks: 2 });
            await sleep(250);
            assert.equal(biosCommands.length, from, 'no wrap: already on the last option, nothing to send');
            emit('dialRotate', 'selector', 'SN1', { ticks: -3 });
            await waitFor(() => biosCommands.length > from, 'multi-tick step back');
            assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL 0\n']);

            await sleep(750);
            const cell = selectorLayout(4, { width: 176, height: 112 }, true).cells[2];
            const tapAt = { tapPos: [cell.x + cell.w / 2, cell.y + cell.h / 2], hold: false, width: 176, height: 112 };
            from = biosCommands.length;
            emit('touchTap', 'selector', 'SN1', { controller: 'Knob', ...tapAt });
            await sleep(250);
            assert.equal(biosCommands.length, from, 'tap selection is off by default');
            emit('didReceiveSettings', 'selector', 'SN1', { settings: { ...settings, selector_tap: true }, controller: 'Knob', width: 176, height: 112 });
            await sleep(50);
            emit('touchTap', 'selector', 'SN1', { controller: 'Knob', ...tapAt });
            await waitFor(() => biosCommands.length > from, 'tap on an option');
            assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL 2\n']);
            from = biosCommands.length;
            emit('touchTap', 'selector', 'SN1', { controller: 'Knob', tapPos: [5000, 5000], width: 176, height: 112 });
            await sleep(200);
            assert.equal(biosCommands.length, from, 'a tap outside every option is ignored');
        });

        await test('mode selector (key and group of separate controls): next / previous, state from different controls', async () => {
            const group = [
                { label: 'BTN', control: 'BTN_SET', arg: '1', release: '0', state_control: 'BTN_SET', state_value: '1' },
                { label: 'SW', control: 'SW_TOGGLE', arg: 'TOGGLE', state_control: 'SW_TOGGLE', state_value: '1' },
                { label: 'POS3', control: 'KNOB_SEL', arg: '3', state_control: 'KNOB_SEL', state_value: '3' }
            ];
            const base = { bios_module: 'F-TEST', selector_items: group };
            appearKey('keyselector', 'SK1', base);
            appearKey('keyselector', 'SK2', { ...base, invert_direction: true });
            appearKey('keyselector', 'SK3', { bios_module: 'F-TEST', selector_items: [] });
            await waitFor(() => ['SK1', 'SK2', 'SK3'].every((c) => images(c).length), 'selector key images');
            assert.match(lastSvg('SK1'), /<svg[^>]*width="112"[^>]*height="112"/);
            assert.match(lastSvg('SK3'), />SETUP</);
            await sendBios(biosFrame({ knob: 0, state: 1, toggle: 0 }));
            const bold = (c) => (/font-weight="bold"[^>]*>([A-Z0-9]+)</.exec(lastSvg(c)) || [])[1];
            await waitFor(() => bold('SK1') === 'BTN', 'first group member active');
            let from = biosCommands.length;
            emit('keyDown', 'keyselector', 'SK1', { controller: 'Keypad' });
            await waitFor(() => biosCommands.length > from, 'next group member');
            assert.deepEqual(biosCommands.slice(from), ['SW_TOGGLE TOGGLE\n']);
            await sleep(750);
            await sendBios(biosFrame({ knob: 0, state: 0, toggle: 1 }));
            await waitFor(() => bold('SK1') === 'SW', 'second group member active');
            from = biosCommands.length;
            emit('keyDown', 'keyselector', 'SK2', { controller: 'Keypad' });
            await waitFor(() => biosCommands.length >= from + 2, 'previous group member and its release');
            assert.deepEqual(biosCommands.slice(from), ['BTN_SET 1\n', 'BTN_SET 0\n']);
            const alertsBefore = alerts('SK3');
            emit('keyDown', 'keyselector', 'SK3', { controller: 'Keypad' });
            await waitFor(() => alerts('SK3') === alertsBefore + 1, 'alert for a selector without options');
        });

        await test('label (knob and key): draws its text, ignores every control, sends nothing', async () => {
            appearKey('keylabel', 'LB1', { label: 'LINE1\nLINE2 <x>', label_color: '#ff8000', label_bg: '#102030', label_align: 'left' });
            appear('label', 'LB2', { label: 'HSD' });
            await waitFor(() => images('LB1').length && images('LB2').length, 'label images');
            for (const text of ['>LINE1<', '>LINE2 &lt;x&gt;<', 'rgb(255,128,0)', 'rgb(16,32,48)', 'text-anchor="start"']) assert.ok(lastSvg('LB1').includes(text), text);
            assert.match(lastSvg('LB1'), /<svg[^>]*width="112"[^>]*height="112"/);
            assert.match(lastSvg('LB2'), /<svg[^>]*width="176"[^>]*height="112"/);
            const from = cmdIndex();
            const biosFrom = biosCommands.length;
            const alertsBefore = alerts('LB1') + alerts('LB2');
            for (const [name, context, controller] of [['keylabel', 'LB1', 'Keypad'], ['label', 'LB2', 'Knob']]) {
                for (const event of ['keyDown', 'keyUp', 'dialDown', 'dialUp', 'touchTap']) emit(event, name, context, { controller });
                emit('dialRotate', name, context, { controller, ticks: 1 });
            }
            await sleep(250);
            assert.equal(commands.length, from);
            assert.equal(biosCommands.length, biosFrom);
            assert.equal(alerts('LB1') + alerts('LB2'), alertsBefore);
            emit('didReceiveSettings', 'label', 'LB2', { settings: { label: 'NEW TEXT' }, controller: 'Knob', width: 176, height: 112 });
            await waitFor(() => lastSvg('LB2').includes('>NEW TEXT<'), 'redrawn label');
        });

        await test('spring-return dials (DOWN / OFF / UP) press and release per tick instead of staying pushed', async () => {
            const base = { source: 'bios', bios_module: 'F-TEST' };
            const recorded = async (count, from) => {
                await waitFor(() => biosCommands.length >= from + count, `${count} DCS-BIOS commands after #${from}, have ${JSON.stringify(biosCommands.slice(from))}`);
                await sleep(450);
                return biosCommands.slice(from);
            };
            appear('rotary', 'SP1', { ...base, bios_control: 'UHF_DIAL' });
            appear('rotary', 'SP2', { ...base, bios_control: 'UHF_DIAL', invert_direction: true });
            appear('rotary', 'SP3', { ...base, bios_control: 'UHF_DIAL', bios_spring: 'off' });
            appear('rotary', 'SP4', { ...base, bios_control: 'LATCH3' });
            appear('rotary', 'SP5', { ...base, bios_control: 'LATCH3', bios_spring: 'on' });
            appearKey('keyincrement', 'SP6', { ...base, bios_control: 'UHF_DIAL' });
            appear('rotary', 'SP7', { ...base, bios_control: 'KNOB_SEL' });
            await waitFor(() => ['SP1', 'SP2', 'SP3', 'SP4', 'SP5', 'SP6', 'SP7'].every((c) => images(c).length), 'SP images');
            await sleep(300);

            let from = biosCommands.length;
            const started = Date.now();
            emit('dialRotate', 'rotary', 'SP1', { ticks: 1 });
            await waitFor(() => biosCommands.length > from, 'first press');
            assert.ok(Date.now() - started < 120, 'the first click is not delayed');
            assert.deepEqual(await recorded(2, from), ['UHF_DIAL 2\n', 'UHF_DIAL 1\n'], 'one tick up: pushed to UP, back to the middle, nothing else');

            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'SP1', { ticks: -2 });
            assert.deepEqual(await recorded(4, from), ['UHF_DIAL 0\n', 'UHF_DIAL 1\n', 'UHF_DIAL 0\n', 'UHF_DIAL 1\n'], 'two ticks down: two clicks, ends in the middle');

            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'SP1', { ticks: 1 });
            emit('dialRotate', 'rotary', 'SP1', { ticks: 1 });
            assert.deepEqual(await recorded(4, from), ['UHF_DIAL 2\n', 'UHF_DIAL 1\n', 'UHF_DIAL 2\n', 'UHF_DIAL 1\n'], 'quick ticks are queued, never overlapped');

            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'SP2', { ticks: 1 });
            assert.deepEqual(await recorded(2, from), ['UHF_DIAL 0\n', 'UHF_DIAL 1\n'], 'invert direction');

            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'SP3', { ticks: 1 });
            assert.deepEqual(await recorded(1, from), ['UHF_DIAL INC\n'], 'dial type Normal: plain INC');

            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'SP4', { ticks: 1 });
            assert.deepEqual(await recorded(1, from), ['LATCH3 INC\n'], 'a three-position switch that stays put is not a spring dial');

            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'SP5', { ticks: 1 });
            assert.deepEqual(await recorded(2, from), ['LATCH3 2\n', 'LATCH3 1\n'], 'dial type Spring-return forces it');

            from = biosCommands.length;
            emit('keyDown', 'keyincrement', 'SP6', { controller: 'Keypad' });
            assert.deepEqual(await recorded(2, from), ['UHF_DIAL 2\n', 'UHF_DIAL 1\n'], 'a key press is one click');

            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'SP7', { ticks: 1 });
            assert.deepEqual(await recorded(1, from), ['KNOB_SEL INC\n'], 'ordinary selectors are unchanged');

            from = biosCommands.length;
            emit('dialRotate', 'rotary', 'SP1', { ticks: 1 });
            await waitFor(() => biosCommands.length > from, 'press');
            emit('willDisappear', 'rotary', 'SP1', { settings: {} });
            assert.deepEqual(await recorded(2, from), ['UHF_DIAL 2\n', 'UHF_DIAL 1\n'], 'the dial is released even when the action disappears in between');
        });

        await test('scaling shows analog values as degrees / percent (DCS-BIOS and ExportScript, knob and key)', async () => {
            const deg = { scale_enabled: true, scale_wrap: true, scale_suffix: '°' };
            appear('rotary', 'SC1', { source: 'bios', bios_module: 'F-TEST', bios_control: 'DIAL_VAR', label: 'HDG', ...deg });
            appear('rotary', 'SC2', { source: 'bios', bios_module: 'F-TEST', bios_control: 'DIAL_VAR', label: 'RAW' });
            appearKey('keypush', 'SC3', { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_value_control: 'DIAL_VAR', label: 'PCT',
                scale_enabled: true, scale_out_max: '100', scale_suffix: '%' });
            appearKey('keypush', 'SC4', { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_value_control: 'KNOB_SEL', label: 'SEL', ...deg });
            appear('rotary', 'SC5', { device_id: '25', button_id: '3001', dcs_id_increment_monitor: '580', increment_value: '0.1', increment_min: '0', increment_max: '1', label: 'ES',
                scale_enabled: true, scale_in_max: '1', scale_out_max: '360', scale_suffix: '°' });
            appearKey('keypush', 'SC6', { device_id: '12', button_id: '3296', dcs_id_string_monitor: '581', label: 'TXT', ...deg });
            await waitFor(() => ['SC1', 'SC2', 'SC3', 'SC4', 'SC5', 'SC6'].every((c) => images(c).length), 'SC images');
            await sendBios(biosFrame({ knob: 2, dial: 32768 }));
            await waitFor(() => lastSvg('SC2').includes('>32768<'), 'raw value without scaling');
            await waitFor(() => lastSvg('SC1').includes('>180°<'), 'dial value as degrees');
            await waitFor(() => lastSvg('SC3').includes('>50%<'), 'value control as percent');
            await waitFor(() => lastSvg('SC4').includes('>0°<') && !lastSvg('SC4').includes('>2<'), 'a selector value (2 of 65535) is scaled too when asked');
            sendState('H*580=0.5:581=ABC');
            await waitFor(() => lastSvg('SC5').includes('>180°<'), 'ExportScript rotary value as degrees');
            await waitFor(() => lastSvg('SC6').includes('>ABC<'), 'text from ExportScript is not scaled');
            sendState('H*581=0.25');
            await waitFor(() => lastSvg('SC6').includes('>0°<') && !lastSvg('SC6').includes('0.25'), 'a numeric text value is scaled');
            assert.ok(!lastSvg('SC1').includes('#'));
        });

        await test('substring of the shown value (DCS-BIOS and ExportScript, after scaling; "--" and warnings stay)', async () => {
            const bios = { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_value_control: 'DISP' };
            appearKey('keypush', 'SU1', { ...bios, substr_start: '3', label: 'A' });
            appearKey('keypush', 'SU2', { ...bios, substr_start: '-2', substr_length: '1', label: 'B' });
            appearKey('keypush', 'SU3', { device_id: '12', button_id: '3297', dcs_id_string_monitor: '590', substr_start: '2', substr_length: '3', label: 'C' });
            appear('rotary', 'SU4', { source: 'bios', bios_module: 'F-TEST', bios_control: 'DIAL_VAR', scale_enabled: true, scale_wrap: true, scale_suffix: '°',
                substr_start: '1', substr_length: '3', label: 'D' });
            appearKey('keypush', 'SU5', { ...bios, substr_start: 'x', label: 'E' });
            appearKey('keypush', 'SU6', { device_id: '12', button_id: '3298', dcs_id_string_monitor: '599', substr_start: '2', label: 'F' });
            appearKey('keypush', 'SU7', { source: 'bios', bios_module: 'F-TEST', substr_start: '2', label: 'G' });
            await waitFor(() => ['SU1', 'SU2', 'SU3', 'SU4', 'SU5', 'SU6', 'SU7'].every((c) => images(c).length), 'SU images');
            assert.ok(lastSvg('SU6').includes('>--<'), 'no data yet: the placeholder is not cut');
            assert.ok(lastSvg('SU7').includes('>SETUP<'), 'a set-up warning is not cut');
            await sendBios(biosFrame({ knob: 2, dial: 32768, text: 'AB12' }));
            await waitFor(() => lastSvg('SU1').includes('>12<'), 'position 3 to the end');
            await waitFor(() => lastSvg('SU2').includes('>1<'), 'one character, counted from the end');
            await waitFor(() => lastSvg('SU4').includes('>180<'), 'cut after scaling: 180 degrees without the unit');
            await waitFor(() => lastSvg('SU5').includes('>AB12<'), 'invalid start: unchanged');
            sendState('H*590=ABCDEF');
            await waitFor(() => lastSvg('SU3').includes('>BCD<'), 'ExportScript text');
            sendState('H*599=');
            await sleep(150);
            assert.ok(lastSvg('SU6').includes('>--<'), 'an empty ExportScript value stays a placeholder');
        });

        await test('conditions: condition buttons switch the knobs and keys that follow them (settings, source, label, reset, persistence)', async () => {
            const lastGlobal = () => received.filter((m) => m.event === 'setGlobalSettings').at(-1)?.payload;
            const press = (name, context) => emit('keyDown', name, context, { controller: 'Keypad' });
            const lit = (context) => lastSvg(context).includes(LIT_GREEN_BG);
            const es = { increment_value: '0.1', increment_min: '0', increment_max: '1' };
            appearKey('keycondition', 'CA', { condition_name: 'MODE', condition_value: 'A', label: 'A GROUP' });
            appearKey('keycondition', 'CB', { condition_name: 'MODE', condition_value: 'B', label: 'B GROUP' });
            appearKey('keycondition', 'CD', { condition_name: 'MODE', condition_value: '', label: 'DEFAULT' });
            appearKey('keycondition', 'CT', { condition_name: 'PAGE', condition_mode: 'toggle', condition_value: 'X', label: 'PAGE X' });
            appearKey('keycondition', 'CY', { condition_name: 'CYC', condition_mode: 'cycle', condition_values: 'A,B,C', label: 'CYCLE' });
            appearKey('keycondition', 'CN', { condition_name: '', condition_value: 'A' });
            appear('rotary', 'FR', {
                device_id: '25', button_id: '3001', ...es, label: 'BASE', condition_name: ' MODE ',
                variants: {
                    A: { device_id: '26', button_id: '3002', ...es, label: 'A KNOB' },
                    B: { source: 'bios', bios_module: 'F-TEST', bios_control: 'KNOB_SEL', label: 'B KNOB' }
                }
            });
            appear('label', 'FL', { label: 'BASE LBL', condition_name: 'MODE', variants: { A: { label: 'LBL A' }, B: { label: 'LBL B' } } });
            appearKey('keypush', 'FK', { device_id: '12', button_id: '3299', label: 'IN BASE', condition_name: 'PAGE', variants: { X: { device_id: '12', button_id: '3300', label: 'IN X' } } });
            appearKey('keypush', 'FU', { device_id: '12', button_id: '3301', label: 'OTHER', condition_name: 'NOPE', variants: { A: { button_id: '3302' } } });
            appearKey('keypush', 'FB', { device_id: '12', button_id: '3303', label: 'BAD', condition_name: 'MODE', variants: 'oops' });
            await waitFor(() => ['CA', 'CB', 'CD', 'CT', 'CY', 'CN', 'FR', 'FL', 'FK', 'FU', 'FB'].every((c) => images(c).length), 'condition images');

            // nothing is set yet: the buttons show their labels, only the "default" button is lit, the followers use their own settings
            assert.ok(lastSvg('CA').includes('>GROUP<') && !lit('CA') && !lit('CB') && lit('CD'));
            assert.ok(lastSvg('CN').includes('SET NAME'), 'a condition button without a name says so');
            assert.ok(lastSvg('FL').includes('>BASE LBL<') && lastSvg('FR').includes('>BASE<'));
            let from = cmdIndex();
            emit('dialRotate', 'rotary', 'FR', { ticks: 1 });
            assert.deepEqual(await nextCommands(from, 1), ['C25,3001,0.1']);

            // MODE = A: the label and the rotary function change, the rotary's own value starts again
            press('keycondition', 'CA');
            await waitFor(() => lit('CA') && lastSvg('FL').includes('>LBL A<') && lastSvg('FR').includes('>A KNOB<'), 'group A');
            assert.ok(!lit('CD') && !lit('CB'), 'one button at a time is lit');
            assert.deepEqual(lastGlobal().conditions, { MODE: 'A' }, 'the condition is saved with the global settings');
            assert.ok(lastSvg('FU').includes('>OTHER<') && lastSvg('FB').includes('>BAD<'), 'a follower of another condition, and one with broken variants, are untouched');
            from = cmdIndex();
            emit('dialRotate', 'rotary', 'FR', { ticks: 1 });
            assert.deepEqual(await nextCommands(from, 1), ['C26,3002,0.1'], 'the variant command, from the start of its range');

            // MODE = B: the variant uses another data source
            press('keycondition', 'CB');
            await waitFor(() => lit('CB') && !lit('CA') && lastSvg('FL').includes('>LBL B<') && lastSvg('FR').includes('>B KNOB<'), 'group B');
            const biosFrom = biosCommands.length;
            from = cmdIndex();
            emit('dialRotate', 'rotary', 'FR', { ticks: 1 });
            await waitFor(() => biosCommands.length > biosFrom, 'a DCS-BIOS command from variant B');
            assert.deepEqual(biosCommands.slice(biosFrom), ['KNOB_SEL INC\n']);
            await sleep(150);
            assert.equal(commands.length, from, 'nothing is sent to ExportScript any more');

            // the "default" button, and a value without a variant, give the own settings back
            press('keycondition', 'CD');
            await waitFor(() => lit('CD') && lastSvg('FL').includes('>BASE LBL<') && lastSvg('FR').includes('>BASE<'), 'back to the default');
            assert.deepEqual(lastGlobal().conditions, {});

            // toggle: a second press clears it; a second condition is independent of MODE
            press('keycondition', 'CT');
            await waitFor(() => lit('CT') && lastSvg('FK').includes('>IN X<'), 'PAGE = X');
            from = cmdIndex();
            press('keypush', 'FK');
            emit('keyUp', 'keypush', 'FK', { controller: 'Keypad' });
            assert.deepEqual(await nextCommands(from, 1), ['C12,3300,1']);
            press('keycondition', 'CT');
            await waitFor(() => !lit('CT') && lastSvg('FK').includes('>IN BASE<'), 'PAGE cleared');
            assert.ok(lastSvg('FL').includes('>BASE LBL<'), 'MODE was not touched');

            // cycle: shows the current value, wraps around
            const shown = [];
            for (let i = 0; i < 4; i++) {
                press('keycondition', 'CY');
                const expected = ['A', 'B', 'C', 'A'][i];
                await waitFor(() => lastSvg('CY').includes(`>${expected}<`), `cycle value ${expected}`);
                shown.push(expected);
            }
            assert.deepEqual(shown, ['A', 'B', 'C', 'A']);
            assert.deepEqual(lastGlobal().conditions, { CYC: 'A' });

            // a button without a name alerts
            const alertsBefore = alerts('CN');
            press('keycondition', 'CN');
            await waitFor(() => alerts('CN') === alertsBefore + 1, 'alert for a condition button without a name');

            // the Property Inspector learns the names, values and live values
            const infoFrom = received.length;
            emit('sendToPlugin', 'rotary', 'FR', { cmd: 'status' });
            const status = (await waitFor(() => received.slice(infoFrom).find((m) => m.event === 'sendToPropertyInspector' && m.payload.event === 'status'), 'status reply')).payload;
            assert.deepEqual(status.conditions.current, { CYC: 'A' });
            for (const name of ['MODE', 'PAGE', 'CYC', 'NOPE']) assert.ok(status.conditions.names.includes(name), name);
            assert.deepEqual(status.conditions.values.MODE, ['A', 'B'], 'values from the buttons and the variants');
            assert.deepEqual(status.conditions.values.CYC, ['A', 'B', 'C']);

            // StreamDock restarts: the saved value is loaded and applied to the actions that appear first
            socket.send(JSON.stringify({ event: 'didReceiveGlobalSettings', payload: { settings: { ...lastGlobal(), conditions: { MODE: 'B', bad: 7 } } } }));
            await waitFor(() => lit('CB') && lastSvg('FL').includes('>LBL B<') && !lastSvg('CY').includes('>A<'), 'saved condition loaded');
            assert.ok(lastSvg('CY').includes('>--<'), 'the cycle condition was not in the saved settings: no value');

            // an action that goes away is forgotten, and later presses do not break anything
            emit('willDisappear', 'label', 'FL', { settings: {} });
            press('keycondition', 'CA');
            await waitFor(() => lit('CA'), 'a press after a follower disappeared');
        });

        await test('label_only: the label replaces the value text on push / switch (key and knob), lamp and warnings stay', async () => {
            const base = { device_id: '12', button_id: '3295', dcs_id_string_monitor: '560', dcs_id_compare_monitor: '561' };
            appearKey('keypush', 'LO1', { ...base, label: 'MC ONE' });
            appearKey('keypush', 'LO2', { ...base, label: 'MC ONE', label_only: true });
            appear('push', 'LO3', { ...base, label: 'KNOB LBL', label_only: true });
            appearKey('keyswitch', 'LO4', { device_id: '30', button_id: '3100', label: 'GEAR', label_only: true });
            appear('rotary', 'LO5', { device_id: '25', button_id: '3001', dcs_id_increment_monitor: '520', label: 'VOL', label_only: true });
            await waitFor(() => ['LO1', 'LO2', 'LO3', 'LO4', 'LO5'].every((c) => images(c).length), 'LO images');
            sendState('H*560=VALUE1:561=1:520=0.4');
            await waitFor(() => lastSvg('LO1').includes('>VALUE1<') && lastSvg('LO2').includes(LIT_GREEN_BG), 'value and lamp arrive');
            assert.ok(lastSvg('LO1').includes('>VALUE1<'), 'without the option the value is shown');
            assert.ok(lastSvg('LO2').includes('>MC<') && lastSvg('LO2').includes('>ONE<') && !lastSvg('LO2').includes('VALUE1'), 'label only, two lines');
            assert.ok(lastSvg('LO2').includes(LIT_GREEN_BG), 'the lamp still lights the key');
            assert.ok(lastSvg('LO3').includes('>KNOB<') && lastSvg('LO3').includes('>LBL<') && !lastSvg('LO3').includes('VALUE1'), 'knob push too');
            assert.ok(lastSvg('LO4').includes('SET STATE ID'), 'a set-up warning is not hidden');
            await waitFor(() => lastSvg('LO5').includes('>0.4<'), 'rotary ignores label_only');
        });

        await test('label_only (DCS-BIOS): label replaces the value control text', async () => {
            appearKey('keypush', 'LO6', { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_value_control: 'DISP', label: 'MSG', label_only: true });
            appearKey('keypush', 'LO7', { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_value_control: 'DISP', label: 'MSG' });
            await waitFor(() => images('LO6').length && images('LO7').length, 'LO6 / LO7 images');
            await sendBios(biosFrame({ text: 'AB12' }));
            await waitFor(() => lastSvg('LO7').includes('>AB12<'), 'value shown without the option');
            assert.ok(lastSvg('LO6').includes('>MSG<') && !lastSvg('LO6').includes('AB12'));
        });

        await test('release is off by default and turns on when a release value is entered (ExportScript and DCS-BIOS, key and knob)', async () => {
            appearKey('keypush', 'KR1', { device_id: '12', button_id: '3282' });
            appearKey('keypush', 'KR2', { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET' });
            appear('push', 'KR3', { device_id: '12', button_id: '3283' });
            await waitFor(() => ['KR1', 'KR2', 'KR3'].every((c) => images(c).length), 'KR images');
            let from = cmdIndex();
            let biosFrom = biosCommands.length;
            emit('keyDown', 'keypush', 'KR1', { controller: 'Keypad' });
            emit('keyUp', 'keypush', 'KR1', { controller: 'Keypad' });
            emit('keyDown', 'keypush', 'KR2', { controller: 'Keypad' });
            emit('keyUp', 'keypush', 'KR2', { controller: 'Keypad' });
            emit('dialDown', 'push', 'KR3', { controller: 'Knob' });
            emit('dialUp', 'push', 'KR3', { controller: 'Knob' });
            assert.deepEqual(await nextCommands(from, 2), ['C12,3282,1', 'C12,3283,1']);
            await waitFor(() => biosCommands.length > biosFrom, 'BIOS press');
            await sleep(300);
            assert.equal(commands.length, from + 2, 'no release value was sent to ExportScript');
            assert.deepEqual(biosCommands.slice(biosFrom), ['BTN_SET 1\n'], 'no release argument was sent to DCS-BIOS');
            emit('didReceiveSettings', 'keypush', 'KR1', { settings: { device_id: '12', button_id: '3282', release_value: '0' }, controller: 'Keypad', width: 112, height: 112 });
            emit('didReceiveSettings', 'keypush', 'KR2', { settings: { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_release_arg: '0' }, controller: 'Keypad', width: 112, height: 112 });
            await sleep(100);
            from = cmdIndex();
            biosFrom = biosCommands.length;
            emit('keyDown', 'keypush', 'KR1', { controller: 'Keypad' });
            emit('keyUp', 'keypush', 'KR1', { controller: 'Keypad' });
            emit('keyDown', 'keypush', 'KR2', { controller: 'Keypad' });
            emit('keyUp', 'keypush', 'KR2', { controller: 'Keypad' });
            assert.deepEqual(await nextCommands(from, 2), ['C12,3282,1', 'C12,3282,0']);
            await waitFor(() => biosCommands.length >= biosFrom + 2, 'BIOS press and release');
            assert.deepEqual(biosCommands.slice(biosFrom, biosFrom + 2), ['BTN_SET 1\n', 'BTN_SET 0\n']);
        });

        await test('second press (ExportScript key): alternates press / second values, lamp and label follow the presses', async () => {
            appearKey('keypush', 'KL1', { device_id: '12', button_id: '3281', release_value: '0', label: 'ARM', second_label: 'SAFE', second_press_enabled: true,
                second_press_value: '-1', second_release_value: '' });
            await waitFor(() => images('KL1').length, 'KL1 image');
            assert.ok(lastSvg('KL1').includes('>ARM<') && !lastSvg('KL1').includes(LIT_GREEN_BG));
            const tap = () => { emit('keyDown', 'keypush', 'KL1', { controller: 'Keypad' }); emit('keyUp', 'keypush', 'KL1', { controller: 'Keypad' }); };
            let from = cmdIndex();
            tap();
            assert.deepEqual(await nextCommands(from, 2), ['C12,3281,1', 'C12,3281,0']);
            await waitFor(() => lastSvg('KL1').includes(LIT_GREEN_BG) && lastSvg('KL1').includes('>SAFE<'), 'lit after the first press');
            from = cmdIndex();
            tap();
            assert.deepEqual(await nextCommands(from, 1), ['C12,3281,-1']);
            await sleep(250);
            assert.equal(commands.length, from + 1, 'an empty second release sends nothing');
            await waitFor(() => !lastSvg('KL1').includes(LIT_GREEN_BG) && lastSvg('KL1').includes('>ARM<'), 'off after the second press');
            from = cmdIndex();
            tap();
            assert.deepEqual(await nextCommands(from, 2), ['C12,3281,1', 'C12,3281,0'], 'the third press is a first press again');
        });

        await test('second press (DCS-BIOS key): the real state decides which command is next', async () => {
            appearKey('keypush', 'KL2', { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_state_control: 'LED_STATE', label: 'LED', bios_release_arg: '0',
                second_press_enabled: true, bios_second_press_arg: '0', bios_second_release_arg: '' });
            await waitFor(() => images('KL2').length, 'KL2 image');
            await sendBios(biosFrame({ state: 2 }));
            await waitFor(() => lastSvg('KL2').includes(LIT_GREEN_BG), 'lamp lit by the DCS-BIOS state');
            const tap = () => { emit('keyDown', 'keypush', 'KL2', { controller: 'Keypad' }); emit('keyUp', 'keypush', 'KL2', { controller: 'Keypad' }); };
            let from = biosCommands.length;
            tap();
            await waitFor(() => biosCommands.length > from, 'second-press command');
            await sleep(250);
            assert.deepEqual(biosCommands.slice(from), ['BTN_SET 0\n']);
            await sleep(700);
            await sendBios(biosFrame({ state: 0 }));
            await waitFor(() => !lastSvg('KL2').includes(LIT_GREEN_BG), 'lamp off');
            from = biosCommands.length;
            tap();
            await waitFor(() => biosCommands.length >= from + 2, 'first-press command and its release');
            assert.deepEqual(biosCommands.slice(from, from + 2), ['BTN_SET 1\n', 'BTN_SET 0\n']);
        });

        await test('default source is DCS-BIOS; settings without a source but with ExportScript IDs stay ExportScript', async () => {
            appear('push', 'S1', { bios_module: 'F-TEST', bios_control: 'BTN_SET' });
            appear('push', 'S2', { device_id: '12', button_id: '3280' });
            await waitFor(() => images('S1').length && images('S2').length, 'S1 / S2 images');
            const commandsBefore = cmdIndex();
            let from = biosCommands.length;
            emit('dialDown', 'push', 'S1', { controller: 'Knob' });
            await waitFor(() => biosCommands.length > from, 'BIOS command from an action without a source');
            assert.deepEqual(biosCommands.slice(from), ['BTN_SET 1\n']);
            await sleep(150);
            assert.equal(commands.length, commandsBefore, 'nothing sent to ExportScript');
            from = biosCommands.length;
            emit('dialDown', 'push', 'S2', { controller: 'Knob' });
            assert.deepEqual(await nextCommands(commandsBefore, 1), ['C12,3280,1']);
            await sleep(150);
            assert.equal(biosCommands.length, from, 'nothing sent to DCS-BIOS');
        });

        await test('setConnection to a busy port reports bind-error but commands still go out', async () => {
            const blocker = dgram.createSocket('udp4');
            await new Promise((resolve) => blocker.bind(PORTS.busy, '127.0.0.1', resolve));
            const infoFrom = received.length;
            emit('sendToPlugin', 'rotary', 'R1', {
                cmd: 'setConnection', connection: { ip: '127.0.0.1', rxPort: PORTS.busy, txPort: PORTS.tx }
            });
            const status = await waitFor(() => received.slice(infoFrom).find((m) => m.event === 'sendToPropertyInspector'
                && m.payload.event === 'status'), 'status after setConnection');
            assert.equal(status.payload.status.state, 'bind-error');
            assert.ok(received.slice(infoFrom).some((m) => m.event === 'setGlobalSettings'
                && m.payload.connection.rxPort === PORTS.busy), 'persists global settings');
            const from = cmdIndex();
            emit('dialRotate', 'rotary', 'R1', { ticks: 1 });
            assert.equal((await nextCommands(from, 1))[0].startsWith('C25,3001,'), true);
            blocker.close();
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'setConnection', connection: CONNECTION });
            await waitFor(() => commands.filter((c) => c === 'R').length >= 2, 'rebinding after restoring the port');
        });

        await test('an action that disappears while pressed lets go first; late events for gone actions are ignored', async () => {
            appearKey('keypush', 'KD1', { device_id: '12', button_id: '3290', release_value: '0' });
            appearKey('keypush', 'KD2', { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_release_arg: '0' });
            appearKey('keypush', 'KD3', { device_id: '12', button_id: '3291' });
            await waitFor(() => ['KD1', 'KD2', 'KD3'].every((c) => images(c).length), 'KD images');
            const from = cmdIndex();
            const biosFrom = biosCommands.length;
            for (const context of ['KD1', 'KD2', 'KD3']) emit('keyDown', 'keypush', context, { controller: 'Keypad' });
            assert.deepEqual(await nextCommands(from, 2), ['C12,3290,1', 'C12,3291,1']);
            await waitFor(() => biosCommands.length > biosFrom, 'BIOS press');
            for (const context of ['KD1', 'KD2', 'KD3']) emit('willDisappear', 'keypush', context, { settings: {} });
            assert.deepEqual(await nextCommands(from, 3), ['C12,3290,1', 'C12,3291,1', 'C12,3290,0']);
            await waitFor(() => biosCommands.length >= biosFrom + 2, 'BIOS release after the action disappeared');
            assert.deepEqual(biosCommands.slice(biosFrom, biosFrom + 2), ['BTN_SET 1\n', 'BTN_SET 0\n']);
            await sleep(250);
            assert.equal(commands.length, from + 3, 'KD3 has no release value: nothing more is sent');

            appear('rotary', 'GR1', { device_id: '25', button_id: '3001', push_enabled: true, push_device_id: '25', push_button_id: '3002', release_value: '0' });
            appear('toggle', 'GT1', { device_id: '30', button_id: '3100', dcs_id_compare_monitor: '550' });
            appear('selector', 'GS1', { bios_module: 'F-TEST', selector_items: [{ label: 'A', control: 'KNOB_SEL', arg: '1', state_control: 'KNOB_SEL', state_value: '1' }], selector_tap: true });
            appearKey('keyswitch', 'GK1', { device_id: '30', button_id: '3101', dcs_id_compare_monitor: '551' });
            await waitFor(() => ['GR1', 'GT1', 'GS1', 'GK1'].every((c) => images(c).length), 'G images');
            for (const [name, context] of [['rotary', 'GR1'], ['toggle', 'GT1'], ['selector', 'GS1'], ['keyswitch', 'GK1']]) emit('willDisappear', name, context, { settings: {} });
            await sleep(100);
            const lateFrom = cmdIndex();
            const lateBiosFrom = biosCommands.length;
            for (const [name, context] of [['rotary', 'GR1'], ['toggle', 'GT1'], ['selector', 'GS1']]) {
                for (const event of ['dialRotate', 'dialDown', 'dialUp', 'touchTap']) emit(event, name, context, { controller: 'Knob', ticks: 1, tapPos: [10, 10], width: 176, height: 112 });
            }
            emit('keyUp', 'keyswitch', 'GK1', { controller: 'Keypad' });
            emit('keyUp', 'keypush', 'KD1', { controller: 'Keypad' });
            await sleep(300);
            assert.equal(commands.length, lateFrom, 'late events send nothing to ExportScript');
            assert.equal(biosCommands.length, lateBiosFrom, 'late events send nothing to DCS-BIOS');
        });
        await test('willDisappear stops redraws for that context', async () => {
            emit('willDisappear', 'push', 'P2', { settings: {} });
            await sleep(100);
            const before = images('P2').length;
            sendState('H*400=0.8');
            await sleep(200);
            assert.equal(images('P2').length, before);
        });

        await test('plugin process stayed healthy', () => {
            assert.equal(child.exitCode, null, 'process still running');
            assert.equal(stderr.join(''), '');
            const logDir = path.join(workDir, 'log');
            const logText = fs.existsSync(logDir) ? fs.readdirSync(logDir).map((f) => fs.readFileSync(path.join(logDir, f), 'utf8')).join('') : '';
            assert.ok(!/\[ERROR\]/.test(logText), `plugin log contains errors:\n${logText}`);
            const warnings = logText.match(/\[WARN\].*/g) || [];
            assert.equal(warnings.length, 3, `only the three deliberate warnings, got:\n${warnings.join('\n')}`);
            assert.ok(warnings.some((w) => /socket error/.test(w)) && warnings.some((w) => /ID lookup failed/.test(w))
                && warnings.some((w) => /DCS-BIOS lookup failed/.test(w)));
        });
    } finally {
        child.kill();
        fakeDcs.close();
        fakeBios.close();
        biosTx.close();
        wss.close();
        await sleep(100);
        fs.rmSync(workDir, { recursive: true, force: true });
    }
}

// Property Inspector texts (propertyInspector/knob): every English text must have a Chinese translation, so a new text
// without one fails here instead of showing up half translated.
async function translationTests() {
    const piDir = path.resolve(__dirname, '..', '..', 'propertyInspector', 'knob');
    const normalize = (text) => text.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    const placeholdersOf = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',');
    // examples and code that are the same in every language
    const NOT_TRANSLATED = new Set(['DCS ID', '...\\Saved Games\\DCS\\Scripts\\DCS-BIOS\\doc\\json', 'C:\\Program Files\\Eagle Dynamics\\DCS World', '0.0=OFF,0.1=NAV,0.2=ARM']);
    const sandbox = { I18N_TEXT: {} };
    vm.createContext(sandbox);
    vm.runInContext(`${fs.readFileSync(path.join(piDir, 'i18n-zh.js'), 'utf8')};this.CHARS = ZH_CN_CHARS;`, sandbox);
    const zhHK = sandbox.I18N_TEXT.zh_HK;
    const zhCN = sandbox.I18N_TEXT.zh_CN;

    let html = fs.readFileSync(path.join(piDir, 'index.html'), 'utf8').replace(/<style>[\s\S]*<\/style>/, '').replace(/<script[\s\S]*?<\/script>/g, '');
    const needed = new Set();
    for (const block of html.matchAll(/<(\w+)[^>]*\sdata-i18n(?:="[^"]*")?\s*>([\s\S]*?)<\/\1>/g)) { // inline markup: the whole inner HTML is one text
        needed.add(normalize(block[2]));
        html = html.replace(block[2], '');
    }
    for (const match of html.matchAll(/>([^<>]+)</g)) needed.add(normalize(match[1]));
    for (const match of html.matchAll(/(?:placeholder|title)="([^"]+)"/g)) needed.add(normalize(match[1]));
    const fromHtml = new Set([...needed].filter((text) => (/[A-Za-z]{2,}/.test(text) || text.startsWith('e.g.')) && !NOT_TRANSLATED.has(text)));
    const fromScripts = new Set();
    for (const file of ['index.js', 'lookup.js', 'bios-lookup.js', 'selector.js', 'variants.js']) {
        const source = fs.readFileSync(path.join(piDir, file), 'utf8');
        for (const match of source.matchAll(/\b(?:t|tx)\(\s*'((?:\\.|[^'\\])*)'/g)) fromScripts.add(match[1].replace(/\\\\/g, '\\').replace(/\\'/g, "'"));
    }
    const all = new Set([...fromHtml, ...fromScripts]);

    await test('Property Inspector: every text of index.html and of the scripts has a Traditional Chinese translation', () => {
        assert.ok(fromHtml.size > 120 && fromScripts.size > 90, `found ${fromHtml.size} static and ${fromScripts.size} script texts`);
        assert.deepEqual([...all].filter((text) => !Object.prototype.hasOwnProperty.call(zhHK, text)), [], 'texts without a zh_HK translation');
        assert.deepEqual(Object.keys(zhHK).filter((text) => !all.has(text)), [], 'translations of texts that no longer exist');
    });
    await test('Property Inspector: translations keep the {variables} of their text; zh_CN has no Traditional-only characters left', () => {
        for (const [text, translated] of Object.entries(zhHK)) {
            assert.equal(placeholdersOf(translated), placeholdersOf(text), `variables of "${text}"`);
            assert.ok(translated.trim() && translated !== text, `"${text}" is translated`);
        }
        assert.deepEqual(Object.keys(zhCN), Object.keys(zhHK));
        const left = new Set();
        for (const translated of Object.values(zhCN)) for (const ch of translated) if (sandbox.CHARS.has(ch)) left.add(ch);
        assert.deepEqual([...left], []);
        assert.equal(zhCN['Data source'], '数据来源');
        assert.equal(zhCN['Listen port'], '接收端口');
    });
}

// The default settings exist once (shared/defaults.js): the plugin requires it, the Property Inspector loads it as a script.
async function sharedDefaultsTests() {
    const pluginRoot = path.resolve(__dirname, '..', '..');
    const file = path.join(pluginRoot, 'shared', 'defaults.js');
    await test('shared defaults: the same object for the plugin (require) and the Property Inspector (script), loaded before index.js', () => {
        const fromNode = require(file);
        const browser = { self: null };
        browser.self = browser;
        vm.createContext(browser);
        vm.runInContext(fs.readFileSync(file, 'utf8'), browser);
        assert.deepEqual(JSON.parse(JSON.stringify(browser.SharedDefaults)), JSON.parse(JSON.stringify(fromNode)));
        const kinds = Object.keys(fromNode.DEFAULTS);
        for (const action of ['rotary', 'push', 'toggle', 'selector', 'label', 'condition', 'keypush', 'keyswitch', 'keyincrement', 'keyselector', 'keylabel', 'keycondition']) {
            assert.ok(kinds.includes(action), `defaults for ${action}`);
        }
        for (const key of ['keypush', 'keyswitch', 'keyincrement']) assert.equal(fromNode.DEFAULTS[key].lamp_style, 'fill');
        assert.ok(!Object.values(fromNode.DEFAULTS).some((defaults) => 'source' in defaults), 'source has no stored default');
        for (const [action, behaviour] of Object.entries(fromNode.BEHAVIOR)) assert.ok(fromNode.DEFAULTS[behaviour], `${action} -> ${behaviour}`);
        const html = fs.readFileSync(path.join(pluginRoot, 'propertyInspector', 'knob', 'index.html'), 'utf8');
        const order = [...html.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]);
        assert.ok(order.indexOf('../../shared/defaults.js') >= 0 && order.indexOf('../../shared/defaults.js') < order.indexOf('index.js'), order.join(', '));
    });
}

// A NUL (or any control character) in a text file makes GitHub and editors treat it as binary and break the layout.
// It crept into a README once when PowerShell turned a backtick-zero into a NUL.
async function hygieneTests() {
    await test('source, docs and settings files contain no control characters', () => {
        const pluginRoot = path.resolve(__dirname, '..', '..');
        const repoRoot = path.resolve(pluginRoot, '..');
        const roots = [pluginRoot, ...['README.md', 'AGENTS.md', 'tools', 'docs'].map((name) => path.join(repoRoot, name))];
        const textFile = /\.(md|js|cjs|json|html|svg|lua|txt|gitignore|gitattributes)$/i;
        const bad = [];
        const visit = (target) => {
            if (!fs.existsSync(target)) return;
            const stat = fs.statSync(target);
            if (stat.isDirectory()) {
                if (/^(node_modules|build|build-keepalive|release|log)$/.test(path.basename(target))) return;
                for (const name of fs.readdirSync(target)) visit(path.join(target, name));
            } else if (textFile.test(target)) {
                const bytes = fs.readFileSync(target);
                const index = bytes.findIndex((byte) => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13);
                if (index >= 0) bad.push(`${path.relative(repoRoot, target)} (byte 0x${bytes[index].toString(16)} at ${index})`);
            }
        };
        roots.forEach(visit);
        assert.deepEqual(bad, []);
    });
}

(async () => {
    await hygieneTests();
    await sharedDefaultsTests();
    await translationTests();
    await unitTests();
    await selectorRenderTests();
    const dcsRoot = await lookupTests();
    const biosDocDir = await biosTests();
    await integrationTests(dcsRoot, biosDocDir);
    const failed = results.filter(([ok]) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed ? 1 : 0);
})();
