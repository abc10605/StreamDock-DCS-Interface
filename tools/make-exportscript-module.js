// Creates a DCS-ExportScript module file for an aircraft variant that the ExportScript package does not ship.
//
// ExportScript opens ExportsModules\<aircraft name>.lua, where the name is what DCS reports (LoGetSelfData().Name).
// For the Heatblur F-14BU that is "F-14BU", but only F-14B.lua exists, so nothing is exported for it
// (Export.log: "Unknown Module Name: F-14BU"). This script copies the base module and appends the cockpit arguments
// that the aircraft's current clickabledata.lua defines and the base module lacks.
//
// Usage (needs `npm install` in com.dcsinterface.streamdock.knob.sdPlugin/plugin first):
//   node tools/make-exportscript-module.js [--base F-14B] [--target F-14BU] [--module F14BU#F-14BU]
//                                          [--dcs <DCS World dir>] [--modules-dir <ExportsModules dir>] [--dry-run]
// --module is a module id of the plugin's ID Lookup (a Mods\aircraft folder, F-14 variants as FOLDER#variant).
// The target file is never overwritten.
const fs = require('fs');
const path = require('path');

const pluginDir = path.join(__dirname, '..', 'com.dcsinterface.streamdock.knob.sdPlugin', 'plugin');
const lookup = require(path.join(pluginDir, 'lookup.js'));
const biosDocs = require(path.join(pluginDir, 'bios-docs.js'));

const args = new Map();
for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (!arg.startsWith('--')) continue;
    const next = process.argv[i + 1];
    if (next === undefined || next.startsWith('--')) args.set(arg.slice(2), true);
    else { args.set(arg.slice(2), next); i++; }
}
const base = args.get('base') || 'F-14B';
const target = args.get('target') || 'F-14BU';
const moduleId = args.get('module') || 'F14BU#F-14BU';
const dryRun = args.has('dry-run');

function findModulesDir() {
    if (typeof args.get('modules-dir') === 'string') return args.get('modules-dir');
    const root = biosDocs.savedGamesDir();
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        const dir = path.join(root, entry.name, 'Scripts', 'DCS-ExportScript', 'ExportsModules');
        if (entry.isDirectory() && /^DCS/i.test(entry.name) && fs.existsSync(dir)) return dir;
    }
    throw new Error('ExportsModules folder not found; pass --modules-dir');
}

const modulesDir = findModulesDir();
const source = path.join(modulesDir, `${base}.lua`);
const output = path.join(modulesDir, `${target}.lua`);
if (!fs.existsSync(source)) throw new Error(`base module not found: ${source}`);
if (fs.existsSync(output) && !dryRun) throw new Error(`${output} already exists; not overwriting`);

const dcsPath = typeof args.get('dcs') === 'string' ? args.get('dcs') : lookup.detectDcsPath();
const entry = lookup.listModules(dcsPath).find((m) => m.id === moduleId);
if (!entry) throw new Error(`module ${moduleId} not found in ${dcsPath}`);

const raw = fs.readFileSync(source, 'utf8');
const eol = raw.includes('\r\n') ? '\r\n' : '\n';
const lines = raw.split(/\r?\n/);
const have = new Set();
for (const line of lines) {
    const match = /^\s*\[(\d+)\]\s*=\s*"/.exec(line);
    if (match) have.add(Number(match[1]));
}

const byArgument = new Map();
for (const row of lookup.extractRows(dcsPath, entry)) {
    if (!/^\d+$/.test(row[5])) continue;
    const id = Number(row[5]);
    if (!have.has(id)) (byArgument.get(id) || byArgument.set(id, []).get(id)).push(row);
}

// Integer-valued, non-axis controls are exported as %1d, everything else with 4 decimals.
const formatFor = (rows) => (rows.every((r) => r[4] !== 'LEV' && [r[6], r[7], r[8]].every((v) => v === '' || Number.isInteger(Number(v)))) ? '%1d' : '%.4f');
const added = [...byArgument.keys()].sort((a, b) => a - b).map((id) => {
    const rows = byArgument.get(id);
    const first = rows[0];
    const hint = (first[9] || first[3]).replace(/[\r\n]/g, ' ');
    return `\t[${id}] = "${formatFor(rows)}",   -- ${hint}, (${first[6] || '0'}, ${first[7] || '0'}, ${first[8] || '1'})`;
});

const start = lines.findIndex((l) => /^ExportScript\.ConfigArguments\s*=/.test(l));
let end = -1;
for (let i = start + 1; i < lines.length && start >= 0; i++) {
    if (/^\}\s*$/.test(lines[i])) { end = i; break; }
}
if (start < 0 || end < 0) throw new Error('ExportScript.ConfigArguments table not found in the base module');

lines[0] = `-- ${target} (${base} module plus the cockpit arguments that the ${target} clickabledata adds / the ${base} list lacks)`;
lines.splice(end, 0, '', `\t-- ---- added for ${target}: ${added.length} arguments found in the clickabledata.lua of ${moduleId} but missing above ----`, ...added);

console.log(`${base}.lua has ${have.size} argument ids; ${moduleId} uses ${added.length} more.`);
if (dryRun) {
    console.log('dry run: nothing written');
} else {
    fs.writeFileSync(output, lines.join(eol), 'utf8');
    console.log(`written ${output}`);
}
