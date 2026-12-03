// The push and switch actions.
const assert = require('node:assert/strict');
const { test, sleep } = require('../harness');

module.exports = async function pushToggleTests(ctx) {
    const { commands, sendState, waitFor, emit, appear, images, lastSvg, cmdIndex, nextCommands } = ctx;

    await test('push action: press/release and touchTap pulse', async () => {
        const push = { device_id: '12', button_id: '3280', press_value: '1', release_value: '0', label: 'MC' };
        appear('push', 'P1', push);
        await waitFor(() => images('P1').length, 'P1 image');
        assert.match(lastSvg('P1'), />MC</);
        let from = cmdIndex();
        emit('dialDown', 'push', 'P1', { controller: 'Knob' });
        emit('dialUp', 'push', 'P1', { controller: 'Knob' });
        assert.deepEqual(await nextCommands(from, 2), ['C12,3280,1', 'C12,3280,0']);
        from = cmdIndex();
        emit('touchTap', 'push', 'P1', { controller: 'Knob', tapPos: [10, 10], hold: false });
        assert.deepEqual(await nextCommands(from, 2), ['C12,3280,1', 'C12,3280,0']);
    });

    await test('push action ignores touchTap from Card controllers and rotation', async () => {
        const from = cmdIndex();
        emit('touchTap', 'push', 'P1', { controller: 'Card' });
        emit('dialRotate', 'push', 'P1', { ticks: 2 });
        await sleep(250);
        assert.equal(commands.length, from);
    });

    await test('release can be disabled', async () => {
        const push = { device_id: '12', button_id: '3280', press_value: '1', release_value: '0', disable_release_check: true };
        emit('didReceiveSettings', 'push', 'P1', { settings: push, controller: 'Knob', width: 176, height: 112 });
        const from = cmdIndex();
        emit('dialDown', 'push', 'P1', { controller: 'Knob' });
        emit('dialUp', 'push', 'P1', { controller: 'Knob' });
        await sleep(250);
        assert.deepEqual(commands.slice(from), ['C12,3280,1']);
    });

    await test('toggle: sends the value for the current monitored state', async () => {
        const toggle = {
            device_id: '30', button_id: '3100', send_when_first_state_value: '1', send_when_second_state_value: '-1',
            dcs_id_compare_monitor: '500', label: 'GEAR'
        };
        appear('toggle', 'T1', toggle);
        await waitFor(() => images('T1').length, 'T1 image');
        sendState('H*500=0');
        await sleep(120);
        let from = cmdIndex();
        emit('dialUp', 'toggle', 'T1', { controller: 'Knob' });
        assert.deepEqual(await nextCommands(from, 1), ['C30,3100,1']);
        sendState('H*500=1');
        await waitFor(() => lastSvg('T1').includes('rgb(70,230,130)'), 'lit lamp');
        from = cmdIndex();
        emit('dialUp', 'toggle', 'T1', { controller: 'Knob' });
        assert.deepEqual(await nextCommands(from, 1), ['C30,3100,-1']);
    });

    await test('toggle without a state DCS ID warns on screen', async () => {
        appear('toggle', 'T2', { device_id: '30', button_id: '3100' });
        await waitFor(() => images('T2').length, 'T2 image');
        assert.match(lastSvg('T2'), />SET STATE ID</);
    });
};
