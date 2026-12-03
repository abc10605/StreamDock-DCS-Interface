// DCS-BIOS control documentation: <Saved Games>\DCS\Scripts\DCS-BIOS\doc\json\<module>.json
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SAVED_GAMES_FOLDER_ID = '{4C5C32FF-BB9D-43B0-B5B4-2D72E54EAAA4}';
const NOT_AIRCRAFT = new Set(['AircraftAliases', 'MetadataStart', 'MetadataEnd', 'CommonData']);
const SHARED_MODULES = new Set(['CommonData', 'NS430', 'MetadataStart', 'MetadataEnd']);

const aliasesPath = (docDir) => path.join(docDir, 'AircraftAliases.json');
const isDocDir = (docDir) => !!docDir && fs.existsSync(aliasesPath(docDir));

function savedGamesDir() {
    if (process.platform === 'win32') {
        try {
            const out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders',
                '/v', SAVED_GAMES_FOLDER_ID], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
            const found = /REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(out);
            if (found) {
                const expanded = found[1].replace(/%([^%]+)%/g, (_, name) => process.env[name] || `%${name}%`);
                if (fs.existsSync(expanded)) return expanded;
            }
        } catch { /* fall back */ }
    }
    return path.join(os.homedir(), 'Saved Games');
}

// The Saved Games\DCS* folder whose DCS-BIOS docs were written most recently (DCS rewrites them at every start).
function detectDocDir() {
    const root = savedGamesDir();
    let best = null;
    try {
        for (const dirent of fs.readdirSync(root, { withFileTypes: true })) {
            if (!dirent.isDirectory() || !/^DCS/i.test(dirent.name)) continue;
            const docDir = path.join(root, dirent.name, 'Scripts', 'DCS-BIOS', 'doc', 'json');
            if (!isDocDir(docDir)) continue;
            const mtime = fs.statSync(aliasesPath(docDir)).mtimeMs;
            if (!best || mtime > best.mtime) best = { docDir, mtime };
        }
    } catch { /* no Saved Games folder */ }
    return best ? best.docDir : '';
}

function listModules(docDir) {
    if (!isDocDir(docDir)) return [];
    return fs.readdirSync(docDir)
        .filter((file) => file.endsWith('.json'))
        .map((file) => file.slice(0, -5))
        .filter((name) => !NOT_AIRCRAFT.has(name))
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

const normalize = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Module for the aircraft DCS-BIOS reports in its stream (_ACFT_NAME), e.g. "F-14BU" -> "F-14".
function matchAircraft(docDir, aircraftName) {
    if (!isDocDir(docDir) || !aircraftName) return '';
    const modules = listModules(docDir);
    try {
        const aliases = JSON.parse(fs.readFileSync(aliasesPath(docDir), 'utf8'));
        const names = aliases[aircraftName];
        if (Array.isArray(names)) {
            const own = names.find((name) => !SHARED_MODULES.has(name) && modules.includes(name));
            if (own) return own;
        }
    } catch { /* fall back to name matching */ }
    const live = normalize(aircraftName);
    return modules.find((name) => normalize(name) === live) || '';
}

const cache = new Map(); // "<dir>|<module>" -> { mtime, controls }

function flatten(moduleName, json) {
    const controls = new Map();
    for (const [category, items] of Object.entries(json)) {
        for (const [identifier, c] of Object.entries(items || {})) {
            controls.set(identifier, {
                module: moduleName,
                id: identifier,
                category,
                type: c.control_type || '',
                description: c.description || '',
                inputs: (c.inputs || []).map((i) => ({
                    interface: i.interface, max: i.max_value, argument: i.argument, step: i.suggested_step
                })),
                outputs: (c.outputs || []).map((o) => ({
                    type: o.type, address: o.address, mask: o.mask, shift: o.shift_by, max: o.max_value, maxLength: o.max_length
                })),
                positions: Array.isArray(c.positions) ? c.positions : null
            });
        }
    }
    return controls;
}

function loadModule(docDir, moduleName) {
    const file = path.join(docDir, `${moduleName}.json`);
    const key = `${docDir}|${moduleName}`;
    const mtime = fs.statSync(file).mtimeMs;
    const cached = cache.get(key);
    if (cached && cached.mtime === mtime) return cached.controls;
    const controls = flatten(moduleName, JSON.parse(fs.readFileSync(file, 'utf8')));
    cache.set(key, { mtime, controls });
    return controls;
}

// A control by identifier: the selected module first, then the shared CommonData.
function getControl(docDir, moduleName, identifier) {
    if (!isDocDir(docDir) || !identifier) return null;
    for (const name of [moduleName, 'CommonData']) {
        if (!name) continue;
        try {
            const control = loadModule(docDir, name).get(identifier);
            if (control) return control;
        } catch { /* module file missing */ }
    }
    return null;
}

// A compact row for the Property Inspector.
// [id, category, type, description, [[interface, max, argument, step]...], [[type, max, maxLength]...], positions|null]
const rowOf = (c) => [c.id, c.category, c.type, c.description,
    c.inputs.map((i) => [i.interface, i.max ?? '', i.argument ?? '', i.step ?? '']),
    c.outputs.map((o) => [o.type, o.max ?? '', o.maxLength ?? '']),
    c.positions];

// Even stream address -> the controls that have an output in that 16-bit word (strings: every word of the text).
function addressIndex(docDir, moduleName) {
    loadModule(docDir, moduleName);
    const entry = cache.get(`${docDir}|${moduleName}`);
    if (!entry.index) {
        const index = new Map();
        const add = (address, control) => {
            const list = index.get(address) || [];
            if (!list.includes(control)) list.push(control);
            index.set(address, list);
        };
        for (const control of entry.controls.values()) {
            if (control.type === 'metadata') continue;
            for (const o of control.outputs) {
                if (!Number.isFinite(o.address)) continue;
                if (o.type === 'integer') add(o.address & 0xfffe, control);
                else if (o.type === 'string') for (let offset = 0; offset < (o.maxLength || 0); offset += 2) add((o.address + offset) & 0xfffe, control);
            }
        }
        entry.index = index;
    }
    return entry.index;
}

// Compact rows for the Property Inspector.
function lookupRows(docDir, moduleName) {
    const rows = [];
    for (const c of loadModule(docDir, moduleName).values()) {
        if (c.type === 'metadata') continue;
        rows.push(rowOf(c));
    }
    return rows.sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0], 'en', { numeric: true }));
}

module.exports = { isDocDir, detectDocDir, savedGamesDir, listModules, matchAircraft, getControl, lookupRows, rowOf, addressIndex };
