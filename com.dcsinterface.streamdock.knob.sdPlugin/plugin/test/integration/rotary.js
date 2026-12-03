// The rotary: drawing, rotation, clamping and cycling, invert, the press command, missing set-up.
const assert = require('node:assert/strict');
const { test, sleep } = require('../harness');

module.exports = async function rotaryTests(ctx) {
    const { commands, sendState, waitFor, emit, appear, appearKey, images, lastSvg, alerts, cmdIndex, nextCommands, rotary } = ctx;

    await test('registers and draws the knob screen on willAppear', async () => {
        appear('rotary', 'R1', rotary);
        await waitFor(() => images('R1').length, 'first setImage');
        const svg = lastSvg('R1');
        assert.match(svg, /<svg[^>]*width="176"[^>]*height="112"/);
        assert.match(svg, />HDG</);
        assert.match(svg, />0</);
        assert.ok(!svg.includes('#'), 'SVG must not use # colours');
        assert.ok(!/<(style|filter|mask|clipPath)/.test(svg), 'only SVG Tiny 1.2 elements');
    });

    await test('asks ExportScript to resend state ("R") after binding', async () => {
        await waitFor(() => commands.includes('R'), 'R command');
    });

    await test('shows the DCS value and range bar from an ExportScript packet', async () => {
        sendState('Header*400=0.3:999=7');
        await waitFor(() => lastSvg('R1').includes('>0.3<'), 'image with 0.3');
        assert.match(lastSvg('R1'), /<rect x="[\d.]+" y="[\d.]+" width="[\d.]+" height="[\d.]+" rx="[\d.]+" fill="rgb\(90,165,255\)"/);
    });

    await test('dialRotate +1 sends C<dev>,<btn>,<value> using the DCS value', async () => {
        const from = cmdIndex();
        emit('dialRotate', 'rotary', 'R1', { ticks: 1, pressed: false, settings: rotary });
        assert.deepEqual(await nextCommands(from, 1), ['C25,3001,0.4']);
    });

    await test('fast consecutive ticks do not reuse the stale DCS value', async () => {
        const from = cmdIndex();
        emit('dialRotate', 'rotary', 'R1', { ticks: 1 });
        emit('dialRotate', 'rotary', 'R1', { ticks: 1 });
        assert.deepEqual(await nextCommands(from, 2), ['C25,3001,0.5', 'C25,3001,0.6']);
    });

    await test('multi-tick rotation is clamped to the range max', async () => {
        await sleep(750);
        sendState('H*400=0.9');
        await sleep(100);
        const from = cmdIndex();
        emit('dialRotate', 'rotary', 'R1', { ticks: 3 });
        assert.deepEqual(await nextCommands(from, 1), ['C25,3001,1']);
    });

    await test('negative ticks decrease the value', async () => {
        await sleep(750);
        sendState('H*400=0.5');
        await sleep(100);
        const from = cmdIndex();
        emit('dialRotate', 'rotary', 'R1', { ticks: -2 });
        assert.deepEqual(await nextCommands(from, 1), ['C25,3001,0.3']);
    });

    await test('cycling wraps past the max (settings change via didReceiveSettings)', async () => {
        const cycling = { ...rotary, increment_cycle_allowed_check: true };
        emit('didReceiveSettings', 'rotary', 'R1', { settings: cycling, controller: 'Knob', width: 176, height: 112 });
        await sleep(750);
        sendState('H*400=1');
        await sleep(100);
        const from = cmdIndex();
        emit('dialRotate', 'rotary', 'R1', { ticks: 1 });
        assert.deepEqual(await nextCommands(from, 1), ['C25,3001,0']);
    });

    await test('invert_direction flips the rotation', async () => {
        const inverted = { ...rotary, invert_direction: true };
        emit('didReceiveSettings', 'rotary', 'R1', { settings: inverted, controller: 'Knob', width: 176, height: 112 });
        await sleep(750);
        sendState('H*400=0.5');
        await sleep(100);
        const from = cmdIndex();
        emit('dialRotate', 'rotary', 'R1', { ticks: 1 });
        assert.deepEqual(await nextCommands(from, 1), ['C25,3001,0.4']);
        emit('didReceiveSettings', 'rotary', 'R1', { settings: rotary, controller: 'Knob', width: 176, height: 112 });
    });

    await test('rotary push: dialDown/dialUp send press and release values', async () => {
        const from = cmdIndex();
        emit('dialDown', 'rotary', 'R1', { controller: 'Knob' });
        emit('dialUp', 'rotary', 'R1', { controller: 'Knob' });
        assert.deepEqual(await nextCommands(from, 2), ['C25,3002,1', 'C25,3002,0']);
    });

    await test('rotation without a configured command raises showAlert instead of sending', async () => {
        appear('rotary', 'R2', { source: 'exportscript', increment_value: '0.1', increment_min: '0', increment_max: '1' });
        await waitFor(() => images('R2').length, 'R2 image');
        assert.match(lastSvg('R2'), />SETUP</);
        const from = cmdIndex();
        emit('dialRotate', 'rotary', 'R2', { ticks: 1 });
        await waitFor(() => alerts('R2') === 1, 'showAlert');
        await sleep(100);
        assert.equal(commands.length, from);
    });

    await test('the range bar is optional (rotary and increment key); on by default', async () => {
        const hasBar = (context) => lastSvg(context).includes('rgb(56,64,82)') && lastSvg(context).includes('rgb(90,165,255)');
        appear('rotary', 'RB1', { ...rotary, push_enabled: false });
        appear('rotary', 'RB2', { ...rotary, push_enabled: false, show_bar: false });
        appearKey('keyincrement', 'RB3', { ...rotary, push_enabled: false });
        appearKey('keyincrement', 'RB4', { ...rotary, push_enabled: false, show_bar: false });
        await waitFor(() => ['RB1', 'RB2', 'RB3', 'RB4'].every((c) => images(c).length), 'RB images');
        sendState('H*400=0.5');
        await waitFor(() => lastSvg('RB1').includes('>0.5<') && lastSvg('RB2').includes('>0.5<'), 'value shown');
        assert.ok(hasBar('RB1') && hasBar('RB3'), 'the bar is drawn by default');
        assert.ok(!hasBar('RB2') && !hasBar('RB4'), 'no bar when switched off');
        assert.ok(lastSvg('RB2').includes('>HDG<'), 'label and value stay');
        emit('didReceiveSettings', 'rotary', 'RB2', { settings: { ...rotary, push_enabled: false, show_bar: true }, controller: 'Knob', width: 176, height: 112 });
        await waitFor(() => hasBar('RB2'), 'the bar comes back when switched on');
    });
};
