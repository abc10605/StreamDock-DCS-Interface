// Condition buttons and the actions that follow them.
const assert = require('node:assert/strict');
const { test, sleep } = require('../harness');

module.exports = async function conditionsTests(ctx) {
    const { received, socket, commands, biosCommands, waitFor, emit, appear, appearKey, LIT_GREEN_BG, images, lastSvg, alerts, cmdIndex, nextCommands, rotary } = ctx;

    await test('conditions: condition buttons switch the knobs and keys that follow them (settings, source, label, reset, persistence)', async () => {
        const lastGlobal = () => received.filter((m) => m.event === 'setGlobalSettings').at(-1)?.payload;
        const press = (name, context) => emit('keyDown', name, context, { controller: 'Keypad' });
        const lit = (context) => lastSvg(context).includes(LIT_GREEN_BG);
        const es = { increment_value: '0.1', increment_min: '0', increment_max: '1' };
        appearKey('keycondition', 'CA', { condition_name: 'MODE', condition_value: 'A', label: 'A GROUP' });
        appearKey('keycondition', 'CB', { condition_name: 'MODE', condition_value: 'B', label: 'B GROUP' });
        appearKey('keycondition', 'CD', { condition_name: 'MODE', condition_value: '', label: 'DEFAULT' });
        appearKey('keycondition', 'CT', { condition_name: 'PAGE', condition_mode: 'toggle', condition_value: 'X', label: 'PAGE X' });
        appearKey('keycondition', 'CY', { condition_name: 'CYC', condition_mode: 'cycle', condition_values: 'A,B,C', label: 'CYCLE' });
        appearKey('keycondition', 'CN', { condition_name: '', condition_value: 'A' });
        appear('rotary', 'FR', {
            device_id: '25', button_id: '3001', ...es, label: 'BASE', condition_name: ' MODE ',
            variants: {
                A: { device_id: '26', button_id: '3002', ...es, label: 'A KNOB' },
                B: { source: 'bios', bios_module: 'F-TEST', bios_control: 'KNOB_SEL', label: 'B KNOB' }
            }
        });
        appear('label', 'FL', { label: 'BASE LBL', condition_name: 'MODE', variants: { A: { label: 'LBL A' }, B: { label: 'LBL B' } } });
        appearKey('keypush', 'FK', { device_id: '12', button_id: '3299', label: 'IN BASE', condition_name: 'PAGE', variants: { X: { device_id: '12', button_id: '3300', label: 'IN X' } } });
        appearKey('keypush', 'FU', { device_id: '12', button_id: '3301', label: 'OTHER', condition_name: 'NOPE', variants: { A: { button_id: '3302' } } });
        appearKey('keypush', 'FB', { device_id: '12', button_id: '3303', label: 'BAD', condition_name: 'MODE', variants: 'oops' });
        await waitFor(() => ['CA', 'CB', 'CD', 'CT', 'CY', 'CN', 'FR', 'FL', 'FK', 'FU', 'FB'].every((c) => images(c).length), 'condition images');

        // nothing is set yet: the buttons show their labels, only the "default" button is lit, the followers use their own settings
        assert.ok(lastSvg('CA').includes('>GROUP<') && !lit('CA') && !lit('CB') && lit('CD'));
        assert.ok(lastSvg('CN').includes('SET NAME'), 'a condition button without a name says so');
        assert.ok(lastSvg('FL').includes('>BASE LBL<') && lastSvg('FR').includes('>BASE<'));
        let from = cmdIndex();
        emit('dialRotate', 'rotary', 'FR', { ticks: 1 });
        assert.deepEqual(await nextCommands(from, 1), ['C25,3001,0.1']);

        // MODE = A: the label and the rotary function change, the rotary's own value starts again
        press('keycondition', 'CA');
        await waitFor(() => lit('CA') && lastSvg('FL').includes('>LBL A<') && lastSvg('FR').includes('>A KNOB<'), 'group A');
        assert.ok(!lit('CD') && !lit('CB'), 'one button at a time is lit');
        assert.deepEqual(lastGlobal().conditions, { MODE: 'A' }, 'the condition is saved with the global settings');
        assert.ok(lastSvg('FU').includes('>OTHER<') && lastSvg('FB').includes('>BAD<'), 'a follower of another condition, and one with broken variants, are untouched');
        from = cmdIndex();
        emit('dialRotate', 'rotary', 'FR', { ticks: 1 });
        assert.deepEqual(await nextCommands(from, 1), ['C26,3002,0.1'], 'the variant command, from the start of its range');

        // MODE = B: the variant uses another data source
        press('keycondition', 'CB');
        await waitFor(() => lit('CB') && !lit('CA') && lastSvg('FL').includes('>LBL B<') && lastSvg('FR').includes('>B KNOB<'), 'group B');
        const biosFrom = biosCommands.length;
        from = cmdIndex();
        emit('dialRotate', 'rotary', 'FR', { ticks: 1 });
        await waitFor(() => biosCommands.length > biosFrom, 'a DCS-BIOS command from variant B');
        assert.deepEqual(biosCommands.slice(biosFrom), ['KNOB_SEL INC\n']);
        await sleep(150);
        assert.equal(commands.length, from, 'nothing is sent to ExportScript any more');

        // the "default" button, and a value without a variant, give the own settings back
        press('keycondition', 'CD');
        await waitFor(() => lit('CD') && lastSvg('FL').includes('>BASE LBL<') && lastSvg('FR').includes('>BASE<'), 'back to the default');
        assert.deepEqual(lastGlobal().conditions, {});

        // toggle: a second press clears it; a second condition is independent of MODE
        press('keycondition', 'CT');
        await waitFor(() => lit('CT') && lastSvg('FK').includes('>IN X<'), 'PAGE = X');
        from = cmdIndex();
        press('keypush', 'FK');
        emit('keyUp', 'keypush', 'FK', { controller: 'Keypad' });
        assert.deepEqual(await nextCommands(from, 1), ['C12,3300,1']);
        press('keycondition', 'CT');
        await waitFor(() => !lit('CT') && lastSvg('FK').includes('>IN BASE<'), 'PAGE cleared');
        assert.ok(lastSvg('FL').includes('>BASE LBL<'), 'MODE was not touched');

        // cycle: shows the current value, wraps around
        const shown = [];
        for (let i = 0; i < 4; i++) {
            press('keycondition', 'CY');
            const expected = ['A', 'B', 'C', 'A'][i];
            await waitFor(() => lastSvg('CY').includes(`>${expected}<`), `cycle value ${expected}`);
            shown.push(expected);
        }
        assert.deepEqual(shown, ['A', 'B', 'C', 'A']);
        assert.deepEqual(lastGlobal().conditions, { CYC: 'A' });

        // a button without a name alerts
        const alertsBefore = alerts('CN');
        press('keycondition', 'CN');
        await waitFor(() => alerts('CN') === alertsBefore + 1, 'alert for a condition button without a name');

        // the Property Inspector learns the names, values and live values
        const infoFrom = received.length;
        emit('sendToPlugin', 'rotary', 'FR', { cmd: 'status' });
        const status = (await waitFor(() => received.slice(infoFrom).find((m) => m.event === 'sendToPropertyInspector' && m.payload.event === 'status'), 'status reply')).payload;
        assert.deepEqual(status.conditions.current, { CYC: 'A' });
        for (const name of ['MODE', 'PAGE', 'CYC', 'NOPE']) assert.ok(status.conditions.names.includes(name), name);
        assert.deepEqual(status.conditions.values.MODE, ['A', 'B'], 'values from the buttons and the variants');
        assert.deepEqual(status.conditions.values.CYC, ['A', 'B', 'C']);

        // StreamDock restarts: the saved value is loaded and applied to the actions that appear first
        socket.send(JSON.stringify({ event: 'didReceiveGlobalSettings', payload: { settings: { ...lastGlobal(), conditions: { MODE: 'B', bad: 7 } } } }));
        await waitFor(() => lit('CB') && lastSvg('FL').includes('>LBL B<') && !lastSvg('CY').includes('>A<'), 'saved condition loaded');
        assert.ok(lastSvg('CY').includes('>--<'), 'the cycle condition was not in the saved settings: no value');

        // an action that goes away is forgotten, and later presses do not break anything
        emit('willDisappear', 'label', 'FL', { settings: {} });
        press('keycondition', 'CA');
        await waitFor(() => lit('CA'), 'a press after a follower disappeared');
    });

    await test('conditions: a push key and a switch key also set a condition when pressed (after their DCS command)', async () => {
        const lastGlobal = () => received.filter((m) => m.event === 'setGlobalSettings').at(-1)?.payload;
        const keyDown = (name, context) => emit('keyDown', name, context, { controller: 'Keypad' });
        const keyUp = (name, context) => emit('keyUp', name, context, { controller: 'Keypad' });
        appearKey('keylabel', 'KF', { label: 'BASE', condition_name: 'COMBO', variants: { A: { label: 'COMBO A' }, B: { label: 'COMBO B' } } });
        appearKey('keypush', 'KP', { device_id: '12', button_id: '3400', press_value: '1', condition_set_name: 'COMBO', condition_set_mode: 'set', condition_set_value: 'A' });
        appearKey('keypush', 'KC', { device_id: '12', button_id: '3401', press_value: '1', condition_set_name: 'COMBO', condition_set_mode: 'cycle', condition_set_values: 'A,B' });
        appearKey('keypush', 'KN', { device_id: '12', button_id: '3402', press_value: '1' });
        appearKey('keypush', 'KS', { device_id: '12', button_id: '3403', press_value: '1', release_value: '9', condition_name: 'SELF', condition_set_name: 'SELF', condition_set_mode: 'toggle', condition_set_value: 'X',
            variants: { X: { device_id: '12', button_id: '3404', press_value: '2', release_value: '7' } } });
        appearKey('keyswitch', 'KW', { device_id: '12', button_id: '3405', dcs_id_compare_monitor: '', condition_set_name: 'COMBO', condition_set_mode: 'set', condition_set_value: 'B' });
        await waitFor(() => ['KF', 'KP', 'KC', 'KN', 'KS', 'KW'].every((c) => images(c).length), 'combined key images');
        assert.ok(lastSvg('KF').includes('>BASE<'));

        // the command first, then the condition: the follower changes and the value is saved
        let from = cmdIndex();
        keyDown('keypush', 'KP');
        assert.deepEqual(await nextCommands(from, 1), ['C12,3400,1']);
        await waitFor(() => lastSvg('KF').includes('>COMBO A<'), 'COMBO = A');
        assert.equal(lastGlobal().conditions.COMBO, 'A');
        keyUp('keypush', 'KP');

        // cycle: each press moves on; a button without a condition name leaves it alone
        from = cmdIndex();
        keyDown('keypush', 'KC');
        assert.deepEqual(await nextCommands(from, 1), ['C12,3401,1']);
        await waitFor(() => lastSvg('KF').includes('>COMBO B<'), 'cycle: A -> B');
        keyUp('keypush', 'KC');
        keyDown('keypush', 'KC');
        await waitFor(() => lastSvg('KF').includes('>COMBO A<'), 'cycle wraps to A');
        keyUp('keypush', 'KC');
        from = cmdIndex();
        keyDown('keypush', 'KN');
        assert.deepEqual(await nextCommands(from, 1), ['C12,3402,1']);
        await sleep(150);
        assert.ok(lastSvg('KF').includes('>COMBO A<'), 'no condition name: nothing is set');
        keyUp('keypush', 'KN');

        // a switch key sets it when pressed (the flip is sent first)
        from = cmdIndex();
        keyUp('keyswitch', 'KW');
        await nextCommands(from, 1);
        await waitFor(() => lastSvg('KF').includes('>COMBO B<'), 'switch key sets COMBO = B');

        // a key that follows the condition it sets is released with the settings it was pressed with
        from = cmdIndex();
        keyDown('keypush', 'KS');
        assert.deepEqual(await nextCommands(from, 1), ['C12,3403,1']);
        await sleep(100);
        keyUp('keypush', 'KS');
        assert.deepEqual(await nextCommands(from + 1, 1), ['C12,3403,9'], 'the release of the base settings, not of variant X');
        keyDown('keypush', 'KS');
        assert.deepEqual(await nextCommands(from + 2, 1), ['C12,3404,2'], 'the next press uses variant X');
        keyUp('keypush', 'KS');
        assert.deepEqual(await nextCommands(from + 3, 1), ['C12,3404,7']);

        // the Property Inspector can suggest the name and the values of what a button sets
        const infoFrom = received.length;
        emit('sendToPlugin', 'keypush', 'KC', { cmd: 'status' });
        const status = (await waitFor(() => received.slice(infoFrom).find((m) => m.event === 'sendToPropertyInspector' && m.payload.event === 'status'), 'status reply')).payload;
        assert.ok(status.conditions.names.includes('COMBO') && status.conditions.names.includes('SELF'));
        assert.deepEqual(status.conditions.values.COMBO, ['A', 'B']);
    });
};
