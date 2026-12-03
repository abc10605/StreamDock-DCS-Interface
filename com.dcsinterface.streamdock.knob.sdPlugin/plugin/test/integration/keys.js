// Key actions (ExportScript and DCS-BIOS).
const assert = require('node:assert/strict');
const { test, sleep, biosFrame } = require('../harness');

module.exports = async function keysTests(ctx) {
    const { commands, sendState, biosCommands, sendBios, waitFor, emit, appearKey, LIT_GREEN_BG, images, lastSvg, cmdIndex, nextCommands } = ctx;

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
};
