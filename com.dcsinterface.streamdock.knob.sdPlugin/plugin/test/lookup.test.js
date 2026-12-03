// ExportScript ID lookup (clickabledata.lua read with fengari) against a fake DCS install.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { test } = require('./harness');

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

module.exports = { makeFakeDcs, lookupTests };
