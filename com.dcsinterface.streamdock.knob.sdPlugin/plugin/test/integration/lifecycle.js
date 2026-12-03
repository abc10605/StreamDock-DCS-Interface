// Settings without a source, a busy port, actions that disappear, and the health of the plugin process.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dgram = require('node:dgram');
const { test, sleep, PORTS, CONNECTION } = require('../harness');

module.exports = async function lifecycleTests(ctx) {
    const { received, socket, commands, sendState, biosCommands, stderr, child, workDir, waitFor, emit, appear, appearKey, images, cmdIndex, nextCommands } = ctx;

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
};
