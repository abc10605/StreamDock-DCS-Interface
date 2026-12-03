// A small StreamDock host for checking the plugin and its settings page (Property Inspector) in a browser, without the
// StreamDock app or the N4 Pro. It runs the real plugin, plays the host's WebSocket side, and fakes DCS-ExportScript and
// DCS-BIOS over UDP. Not shipped; see README.md in this folder. Needs `npm install` in the plugin folder (for ws).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const dgram = require('node:dgram');
const os = require('node:os');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..', '..', 'com.dcsinterface.streamdock.knob.sdPlugin');
const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcsknob-sim-')); // the plugin writes its log here
const { WebSocketServer } = require(path.join(root, 'plugin/node_modules/ws'));

const PORT = Number(process.env.SIM_PORT || 38080);
const RX = 36725, TX = 36027;
const UUID = (k) => `com.dcsinterface.streamdock.knob.${k}`;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff': 'font/woff', '.woff2': 'font/woff2' };

const BIOS_RX = 35010, BIOS_TX = 37778, GROUP = '239.255.50.10';
const state = { images: {}, commands: [], biosCommands: [], alerts: {}, settings: {},
    globals: { connection: { ip: '127.0.0.1', rxPort: RX, txPort: TX }, bios: { host: '127.0.0.1', group: GROUP, rxPort: BIOS_RX, txPort: BIOS_TX } }, log: [] };
let plugin = null;
const pis = {};
const kindOf = (context) => context.replace('CTX-', '');

const dcs = dgram.createSocket('udp4');
dcs.on('message', (b) => state.commands.push(b.toString()));
dcs.bind(TX, '127.0.0.1');
const biosCmd = dgram.createSocket('udp4');
biosCmd.on('message', (b) => state.biosCommands.push(b.toString().trim().replace(/\n/g, ' | ')));
biosCmd.bind(BIOS_TX, '127.0.0.1');
const biosOut = dgram.createSocket('udp4');
const block = (addr, data) => Buffer.concat([Buffer.from([addr & 255, addr >> 8, data.length & 255, data.length >> 8]), data]);
function biosFrame(aircraft, writes, pad) {
    const name = Buffer.alloc(24); name.write(aircraft);
    return Buffer.concat([Buffer.from([0x55, 0x55, 0x55, 0x55]), block(0, name),
        ...writes.map(([a, v]) => block(a, Buffer.from([v & 255, v >> 8]))),
        ...(pad ? [block(0x3000, Buffer.alloc(pad))] : []), block(0xfffe, Buffer.from([1, 0]))]);
}

const send = (ws, msg) => ws && ws.readyState === 1 && ws.send(JSON.stringify(msg));
const toPlugin = (event, kind, context, payload = {}) => send(plugin, {
    event, action: UUID(kind), context, device: 'DEV',
    payload: { settings: state.settings[context] || {}, controller: kind.startsWith('key') ? 'Keypad' : 'Knob', width: kind.startsWith('key') ? 112 : 176, height: 112, coordinates: { column: 0, row: 0 }, ...payload }
});

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/__state') {
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify(state));
    }
    if (url.pathname === '/__event') {
        const kind = url.searchParams.get('kind');
        const context = `CTX-${kind}`;
        const name = url.searchParams.get('name');
        const extra = name === 'dialRotate' ? { ticks: Number(url.searchParams.get('ticks') || 1) } : {};
        toPlugin(name, kind, context, extra);
        return res.end('ok');
    }
    if (url.pathname === '/__biosframe') {
        const writes = (url.searchParams.get('w') || '').split(',').filter(Boolean).map((p) => p.split(':').map(Number));
        const buf = biosFrame(url.searchParams.get('aircraft') || 'F-14BU', writes, Number(url.searchParams.get('pad') || 1300));
        for (let i = 0; i < 3; i++) biosOut.send(buf, BIOS_RX, GROUP);
        return res.end(String(buf.length));
    }
    if (url.pathname === '/__dcs') {
        dcs.send(Buffer.from(url.searchParams.get('data')), RX, '127.0.0.1');
        return res.end('ok');
    }
    if (url.pathname === '/__seed') { state.settings['CTX-' + url.searchParams.get('kind')] = JSON.parse(url.searchParams.get('json')); return res.end('ok'); }
    if (url.pathname === '/__appear') {
        const kind = url.searchParams.get('kind');
        const context = `CTX-${kind}`;
        state.settings[context] = state.settings[context] || {};
        toPlugin('willAppear', kind, context);
        return res.end('ok');
    }
    const file = url.pathname === '/sim.html' ? path.join(__dirname, 'sim.html') : path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root) && !file.startsWith(__dirname) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.statusCode = 404;
        return res.end('not found');
    }
    res.setHeader('content-type', types[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
});

const wss = new WebSocketServer({ server });
wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
        const m = JSON.parse(raw.toString());
        if (m.event === 'registerPlugin') { plugin = ws; ws.role = 'plugin'; return; }
        if (m.event === 'registerPropertyInspector') {
            ws.role = 'pi';
            pis[m.uuid] = ws;
            const kind = kindOf(m.uuid);
            send(ws, { event: 'didReceiveSettings', action: UUID(kind), context: m.uuid, payload: { settings: state.settings[m.uuid] || {}, coordinates: { column: 0, row: 0 } } });
            toPlugin('propertyInspectorDidAppear', kind, m.uuid);
            return;
        }
        if (ws.role === 'plugin') {
            if (m.event === 'getGlobalSettings') send(ws, { event: 'didReceiveGlobalSettings', payload: { settings: state.globals } });
            else if (m.event === 'setGlobalSettings') {
                state.globals = m.payload;
                for (const pi of Object.values(pis)) send(pi, { event: 'didReceiveGlobalSettings', payload: { settings: state.globals } });
            } else if (m.event === 'setImage') state.images[m.context] = m.payload.image;
            else if (m.event === 'showAlert') state.alerts[m.context] = (state.alerts[m.context] || 0) + 1;
            else if (m.event === 'sendToPropertyInspector') send(pis[m.context], m);
            else if (m.event === 'setSettings') state.settings[m.context] = m.payload;
            else state.log.push(m);
        } else if (ws.role === 'pi') {
            const kind = kindOf(m.context || '');
            if (m.event === 'setSettings') {
                state.settings[m.context] = m.payload;
                toPlugin('didReceiveSettings', kind, m.context, { settings: m.payload });
            } else if (m.event === 'sendToPlugin') send(plugin, { ...m, action: m.action });
            else if (m.event === 'getGlobalSettings') send(ws, { event: 'didReceiveGlobalSettings', payload: { settings: state.globals } });
            else if (m.event === 'setGlobalSettings') {
                state.globals = m.payload;
                send(plugin, { event: 'didReceiveGlobalSettings', payload: { settings: state.globals } });
            }
        }
    });
});

server.listen(PORT, '127.0.0.1', () => {
    const entry = path.join(root, 'plugin', process.env.PLUGIN_ENTRY || 'index.js');
    const child = spawn(process.execPath, [entry, '-port', String(PORT), '-pluginUUID', 'SIMUUID', '-registerEvent', 'registerPlugin',
        '-info', JSON.stringify({ application: { language: 'en' } })], { cwd: runDir, stdio: 'inherit' });
    child.on('exit', (code) => console.log('plugin exited', code));
    console.log(`sim ready on http://127.0.0.1:${PORT}/sim.html?kind=rotary`);
});
