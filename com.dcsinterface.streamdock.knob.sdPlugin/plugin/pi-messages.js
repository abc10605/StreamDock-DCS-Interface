// Messages from the Property Inspector: ID lookup, DCS-BIOS lookup, connection settings, status.
const { normalizeConnection } = require('./dcs');
const { normalizeBios } = require('./bios');
const biosDocs = require('./bios-docs');
const lookup = require('./lookup');

const MAX_DEBUG_ENTRIES = 300;
const LOOKUP_CHUNK = 150;

const { DEFAULT_BASELINE_MS } = require('./bios-detect');

function createPiMessages({ plugin, Plugins, dcs, bios, log, getDocDir, ensureBios, conditionCatalog, detector }) {
    const lookupCache = new Map(); // "<dcs path>|<module id>" -> rows

    function saveLookupSettings(patch) {
        const current = Plugins.globalSettings || {};
        plugin.setGlobalSettings({ ...current, lookup: { ...(current.lookup || {}), ...patch } });
    }

    function handleLookup(payload, reply) {
        switch (payload.cmd) {
            case 'lookupInit': {
                const saved = Plugins.globalSettings?.lookup || {};
                const dcsPath = lookup.isDcsPath(saved.dcsPath) ? saved.dcsPath : lookup.detectDcsPath();
                const modules = lookup.listModules(dcsPath);
                const live = lookup.matchLiveModule(modules, dcs.module);
                const selected = live?.id || modules.find((m) => m.id === saved.module)?.id || '';
                reply({ event: 'lookupInit', dcsPath, modules, selected, liveModule: dcs.module, liveMatch: live?.id || '' });
                break;
            }
            case 'lookupPath': {
                const dcsPath = String(payload.path || '').trim();
                const valid = lookup.isDcsPath(dcsPath);
                if (valid) saveLookupSettings({ dcsPath });
                reply({ event: 'lookupModules', dcsPath, valid, modules: valid ? lookup.listModules(dcsPath) : [] });
                break;
            }
            case 'lookupData': {
                const dcsPath = String(payload.path || '').trim();
                const entry = lookup.listModules(dcsPath).find((m) => m.id === payload.moduleId);
                const cacheKey = `${dcsPath}|${payload.moduleId}`;
                try {
                    if (!entry) throw new Error('Module not found in this DCS installation');
                    if (payload.force) lookupCache.delete(cacheKey);
                    if (!lookupCache.has(cacheKey)) lookupCache.set(cacheKey, lookup.extractRows(dcsPath, entry));
                    const rows = lookupCache.get(cacheKey);
                    saveLookupSettings({ dcsPath, module: payload.moduleId });
                    for (let offset = 0; offset === 0 || offset < rows.length; offset += LOOKUP_CHUNK) {
                        reply({ event: 'lookupData', moduleId: payload.moduleId, total: rows.length, offset,
                            rows: rows.slice(offset, offset + LOOKUP_CHUNK) });
                    }
                } catch (error) {
                    log.warn('ID lookup failed', payload.moduleId, error.message);
                    reply({ event: 'lookupError', moduleId: payload.moduleId, message: String(error.message).replace(/^\[string "[^"]*"\]:\d+: /, '') });
                }
                break;
            }
            default:
        }
    }

    function saveBiosSettings(patch) {
        const current = Plugins.globalSettings || {};
        plugin.setGlobalSettings({ ...current, bios: { ...(current.bios || {}), ...patch } });
    }

    // What the detection found so far, and whether DCS-BIOS is delivering data at all.
    function detectorReply() {
        const status = bios.status();
        return { event: 'biosDetected', ...detector.state(), receiving: status.packets > 0 && status.lastPacketAgeMs !== null && status.lastPacketAgeMs < 3000 };
    }

    function handleBiosLookup(payload, reply) {
        switch (payload.cmd) {
            case 'biosInit': {
                ensureBios();
                const docDir = getDocDir();
                const modules = biosDocs.listModules(docDir);
                const live = biosDocs.matchAircraft(docDir, bios.stream.aircraft);
                const saved = Plugins.globalSettings?.bios?.module;
                const selected = (live && modules.includes(live) && live) || (modules.includes(saved) ? saved : '');
                reply({ event: 'biosInit', docDir, valid: biosDocs.isDocDir(docDir), modules, selected,
                    aircraft: bios.stream.aircraft, liveMatch: live });
                break;
            }
            case 'biosPath': {
                const docDir = String(payload.path || '').trim();
                const valid = biosDocs.isDocDir(docDir);
                if (valid) saveBiosSettings({ docDir });
                reply({ event: 'biosModules', docDir, valid, modules: valid ? biosDocs.listModules(docDir) : [] });
                break;
            }
            case 'biosData': {
                const docDir = String(payload.path || '').trim();
                try {
                    if (!biosDocs.listModules(docDir).includes(payload.module)) throw new Error('Module not found in the DCS-BIOS documentation');
                    const rows = biosDocs.lookupRows(docDir, payload.module);
                    saveBiosSettings({ docDir, module: payload.module });
                    for (let offset = 0; offset === 0 || offset < rows.length; offset += LOOKUP_CHUNK) {
                        reply({ event: 'biosData', module: payload.module, total: rows.length, offset,
                            rows: rows.slice(offset, offset + LOOKUP_CHUNK) });
                    }
                } catch (error) {
                    log.warn('DCS-BIOS lookup failed', payload.module, error.message);
                    reply({ event: 'biosError', module: payload.module, message: error.message });
                }
                break;
            }
            case 'biosDetectStart': {
                ensureBios();
                const baseline = Number(payload.baselineMs);
                detector.start(payload.module, Number.isFinite(baseline) ? Math.min(5000, Math.max(0, baseline)) : DEFAULT_BASELINE_MS, String(payload.path || '').trim());
                reply(detectorReply());
                break;
            }
            case 'biosDetectPoll':
                reply(detectorReply());
                break;
            case 'biosDetectStop':
                detector.stop();
                reply(detectorReply());
                break;
            default:
        }
    }

    function handlePropertyInspector({ action, context, payload = {} }) {
        const reply = (body) => plugin.ws.send(JSON.stringify({
            event: 'sendToPropertyInspector', action, context, payload: body
        }));
        const publishStatus = () => reply({
            event: 'status', status: dcs.status(), bios: bios.status(), biosActive: bios.active, conditions: conditionCatalog()
        });
        if (String(payload.cmd).startsWith('lookup')) {
            handleLookup(payload, reply);
            return;
        }
        if (String(payload.cmd).startsWith('bios')) {
            handleBiosLookup(payload, reply);
            return;
        }
        switch (payload.cmd) {
            case 'status':
                publishStatus();
                break;
            case 'setConnection': {
                const connection = normalizeConnection(payload.connection);
                const settings = { ...Plugins.globalSettings, connection };
                if (payload.bios) settings.bios = { ...(Plugins.globalSettings?.bios || {}), ...normalizeBios(payload.bios) };
                plugin.setGlobalSettings(settings);
                dcs.connect(connection);
                if (payload.bios) bios.connect(settings.bios);
                setTimeout(publishStatus, 300);
                break;
            }
            case 'reset':
                dcs.sendReset();
                setTimeout(publishStatus, 500);
                break;
            case 'values': {
                const rows = [...dcs.values.entries()].sort((a, b) => a[0] - b[0]);
                const lines = rows.slice(0, MAX_DEBUG_ENTRIES).map(([id, value]) => `${id}=${value}`);
                if (rows.length > MAX_DEBUG_ENTRIES) lines.push(`... ${rows.length - MAX_DEBUG_ENTRIES} more`);
                reply({ event: 'values', module: dcs.module, text: lines.join('\n') });
                break;
            }
            default:
        }
    }

    return { handlePropertyInspector };
}

module.exports = { createPiMessages };
