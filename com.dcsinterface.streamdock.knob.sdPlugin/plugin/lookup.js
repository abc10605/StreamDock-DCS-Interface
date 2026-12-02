// ID Lookup: reads DCS module clickabledata.lua through a pure-JavaScript Lua VM (fengari), so no external
// Lua binary or the original plugin's exe is needed.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { lua, lauxlib, lualib, to_luastring, to_jsstring } = require('fengari');

const EXTRACT_SCRIPT = fs.readFileSync(path.join(__dirname, 'extract_clickabledata.lua'), 'utf8');

const REGISTRY_KEYS = ['DCS World', 'DCS World OpenBeta'];
const COMMON_PATHS = [
    'C:\\Program Files\\Eagle Dynamics\\DCS World',
    'C:\\Program Files\\Eagle Dynamics\\DCS World OpenBeta',
    'D:\\Eagle Dynamics\\DCS World',
    'D:\\Eagle Dynamics\\DCS World OpenBeta',
    'C:\\Program Files (x86)\\Steam\\steamapps\\common\\DCSWorld',
    'D:\\SteamLibrary\\steamapps\\common\\DCSWorld'
];

// Heatblur's F-14 clickabledata.lua branches on the variant name, not on the folder name.
const FOLDER_VARIANTS = {
    F14: [['F-14B', 'F-14B'], ['F-14A-135-GR', 'F-14A-135-GR']],
    F14BU: [['F-14BU', 'F-14BU']]
};

const aircraftDir = (dcsPath) => path.join(dcsPath, 'Mods', 'aircraft');
const isDcsPath = (dcsPath) => !!dcsPath && fs.existsSync(aircraftDir(dcsPath));

function detectDcsPath() {
    if (process.platform === 'win32') {
        for (const key of REGISTRY_KEYS) {
            try {
                const out = execFileSync('reg', ['query', `HKCU\\Software\\Eagle Dynamics\\${key}`, '/v', 'Path'],
                    { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
                const found = /REG_SZ\s+(.+?)\s*$/m.exec(out);
                if (found && isDcsPath(found[1])) return found[1];
            } catch { /* key not present */ }
        }
    }
    return COMMON_PATHS.find(isDcsPath) || '';
}

const hasClickableData = (dcsPath, folder) => {
    const cockpit = path.join(aircraftDir(dcsPath), folder, 'Cockpit');
    return fs.existsSync(path.join(cockpit, 'clickabledata.lua'))
        || fs.existsSync(path.join(cockpit, 'Scripts', 'clickabledata.lua'));
};

// Modules that have a clickable cockpit. A folder can expand to several entries (variants).
function listModules(dcsPath) {
    if (!isDcsPath(dcsPath)) return [];
    const entries = [];
    for (const dirent of fs.readdirSync(aircraftDir(dcsPath), { withFileTypes: true })) {
        if (!dirent.isDirectory()) continue;
        const folder = dirent.name;
        if (!hasClickableData(dcsPath, folder) && !/C-101|L-39/.test(folder)) continue;
        const variants = FOLDER_VARIANTS[folder];
        if (variants) {
            for (const [type, label] of variants) {
                entries.push({ id: `${folder}#${type}`, label: `${folder} (${label})`, folder, aircraftType: type });
            }
        } else {
            entries.push({ id: folder, label: folder, folder });
        }
    }
    return entries.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
}

const normalize = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Picks the entry for the aircraft DCS reports through ExportScript (for example "FA-18C_hornet" -> FA-18C).
function matchLiveModule(entries, liveName) {
    const live = normalize(liveName);
    if (!live) return null;
    const exact = entries.find((e) => e.aircraftType && normalize(e.aircraftType) === live)
        || entries.find((e) => normalize(e.folder) === live && !e.aircraftType);
    if (exact) return exact;
    let best = null;
    for (const entry of entries) {
        const folder = normalize(entry.folder);
        if (live.startsWith(folder) && (!best || folder.length > normalize(best.folder).length)) best = entry;
    }
    return best;
}

const luaError = (L) => to_jsstring(lua.lua_tostring(L, -1));

function runExtraction(dcsPath, folder, aircraftType) {
    const L = lauxlib.luaL_newstate();
    try {
        lualib.luaL_openlibs(L);
        const setGlobal = (name, value) => {
            lua.lua_pushstring(L, to_luastring(value));
            lua.lua_setglobal(L, to_luastring(name));
        };
        setGlobal('dcs_install_path', dcsPath);
        setGlobal('module_name', folder);
        if (aircraftType) setGlobal('aircraft_type', aircraftType);
        const preload = 'package.preload["i_18n"] = function() return { translate = function(s) return s end, '
            + 'get_locale = function() return "en", "US" end } end';
        if (lauxlib.luaL_dostring(L, to_luastring(preload))) throw new Error(luaError(L));
        if (lauxlib.luaL_loadstring(L, to_luastring(EXTRACT_SCRIPT))) throw new Error(luaError(L));
        if (lua.lua_pcall(L, 0, 1, 0)) throw new Error(luaError(L));
        return to_jsstring(lua.lua_tostring(L, -1));
    } finally {
        lua.lua_close(L);
    }
}

// Lua 5.3 prints 1.0 where DCS (Lua 5.1) prints 1.
function normalizeNumber(text) {
    if (text === '') return '';
    const value = Number(text);
    if (!Number.isFinite(value)) return text;
    return Object.is(value, -0) ? '0' : String(value);
}

// Row: [device, deviceId, buttonId, element, type, dcsId, value, min, max, hint, crew]
function extractRows(dcsPath, entry) {
    if (!isDcsPath(dcsPath)) throw new Error(`DCS install path not found: ${dcsPath}`);
    const text = runExtraction(dcsPath, entry.folder, entry.aircraftType);
    const rows = text.split('\n').filter(Boolean).map((line) => {
        const f = line.split('\t');
        return [f[0], f[1], f[2], f[3], f[4], normalizeNumber(f[5]), normalizeNumber(f[6]),
            normalizeNumber(f[7]), normalizeNumber(f[8]), f[9] || '', f[10] || ''];
    });
    rows.sort((a, b) => a[0].localeCompare(b[0]) || a[3].localeCompare(b[3], 'en', { numeric: true })
        || a[2].localeCompare(b[2], 'en', { numeric: true }) || Number(a[6]) - Number(b[6]));
    return rows;
}

module.exports = { detectDcsPath, isDcsPath, listModules, matchLiveModule, extractRows };
