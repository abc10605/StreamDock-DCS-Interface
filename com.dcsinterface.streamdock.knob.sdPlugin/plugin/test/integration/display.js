// Value mapping, XML escaping, skipped redraws.
const assert = require('node:assert/strict');
const { test, sleep } = require('../harness');

module.exports = async function displayTests(ctx) {
    const { sendState, waitFor, emit, appear, images, lastSvg, rotary } = ctx;

    await test('value mapping replaces numeric values with text', async () => {
        const mapped = {
            ...rotary, dcs_id_string_monitor: '600', string_monitor_passthrough_check: false,
            string_monitor_mapping: '0.0=OFF,0.1=ON'
        };
        emit('didReceiveSettings', 'rotary', 'R1', { settings: mapped, controller: 'Knob', width: 176, height: 112 });
        sendState('H*600=0.10');
        await waitFor(() => lastSvg('R1').includes('>ON<'), 'mapped text');
        sendState('H*600=0.0');
        await waitFor(() => lastSvg('R1').includes('>OFF<'), 'mapped text OFF');
        emit('didReceiveSettings', 'rotary', 'R1', { settings: rotary, controller: 'Knob', width: 176, height: 112 });
    });

    await test('SVG escapes XML in labels', async () => {
        appear('push', 'P2', { device_id: '1', button_id: '2', label: 'A&B <x>' });
        await waitFor(() => images('P2').length, 'P2 image');
        assert.match(lastSvg('P2'), />A&amp;B &lt;x&gt;</);
    });

    await test('redraw is skipped when nothing visible changed', async () => {
        await sleep(200);
        const before = images('R1').length;
        sendState('H*12345=1');
        await sleep(250);
        assert.equal(images('R1').length, before);
    });
};
