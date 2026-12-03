// Shared pieces of the offline tests: the test runner, fake DCS-BIOS data, and startPlugin(), which runs the real plugin
// process against a fake StreamDock (WebSocket), a fake DCS-ExportScript and a fake DCS-BIOS (UDP).
const { spawn } = require('node:child_process');
const dgram = require('node:dgram');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebSocketServer } = require('ws');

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

const ACTION = (name) => `com.dcsinterface.streamdock.knob.${name}`;
const PORTS = { rx: 36725, tx: 36027, busy: 36999 };
const CONNECTION = { ip: '127.0.0.1', rxPort: PORTS.rx, txPort: PORTS.tx };

const svgOf = (image) => decodeURIComponent(image.slice(image.indexOf(',') + 1));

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

async function startPlugin(dcsRoot, biosDocDir) {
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


    await waitFor(() => socket, 'plugin to connect');
    socket.send(JSON.stringify({ event: 'didReceiveGlobalSettings', payload: { settings: { connection: CONNECTION } } }));

    const rotary = {
        device_id: '25', button_id: '3001', dcs_id_increment_monitor: '400',
        increment_value: '0.1', increment_min: '0', increment_max: '1', label: 'HDG',
        push_enabled: true, push_device_id: '25', push_button_id: '3002', release_value: '0'
    };

    const appearKey = (name, context, settings, size = { width: 112, height: 112 }) => emit('willAppear', name, context, {
        settings, controller: 'Keypad', ...size, coordinates: { column: 1, row: 1 }, state: 0 });
    const LIT_GREEN_BG = 'rgb(24,96,52)';

    return {
        entry, workDir, received, get socket() { return socket; }, wss, commands, fakeDcs, sendState, biosCommands, fakeBios, biosTx, sendBios,
        stderr, child, waitFor, emit, appear, appearKey, LIT_GREEN_BG, images, lastSvg, alerts, cmdIndex, nextCommands, rotary, dcsRoot, biosDocDir,
        async stop() {
            child.kill();
            fakeDcs.close();
            fakeBios.close();
            biosTx.close();
            wss.close();
            await sleep(100);
            fs.rmSync(workDir, { recursive: true, force: true });
        }
    };
}

module.exports = {
    results, test, sleep, ACTION, PORTS, CONNECTION, svgOf, BIOS_PORTS, BIOS_GROUP,
    makeFakeBiosDocs, biosBlock, biosWord, biosFrame, startPlugin
};
