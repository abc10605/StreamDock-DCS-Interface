// Label instead of a value, release off by default, second press (on / off).
const assert = require('node:assert/strict');
const { test, sleep, biosFrame } = require('../harness');

module.exports = async function buttonOptionsTests(ctx) {
    const { commands, sendState, biosCommands, sendBios, waitFor, emit, appear, appearKey, LIT_GREEN_BG, images, lastSvg, cmdIndex, nextCommands } = ctx;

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
};
