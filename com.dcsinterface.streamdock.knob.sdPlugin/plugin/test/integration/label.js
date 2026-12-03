// The label action.
const assert = require('node:assert/strict');
const { test, sleep } = require('../harness');

module.exports = async function labelTests(ctx) {
    const { commands, biosCommands, waitFor, emit, appear, appearKey, images, lastSvg, alerts, cmdIndex } = ctx;

    await test('label (knob and key): draws its text, ignores every control, sends nothing', async () => {
        appearKey('keylabel', 'LB1', { label: 'LINE1\nLINE2 <x>', label_color: '#ff8000', label_bg: '#102030', label_align: 'left' });
        appear('label', 'LB2', { label: 'HSD' });
        await waitFor(() => images('LB1').length && images('LB2').length, 'label images');
        for (const text of ['>LINE1<', '>LINE2 &lt;x&gt;<', 'rgb(255,128,0)', 'rgb(16,32,48)', 'text-anchor="start"']) assert.ok(lastSvg('LB1').includes(text), text);
        assert.match(lastSvg('LB1'), /<svg[^>]*width="112"[^>]*height="112"/);
        assert.match(lastSvg('LB2'), /<svg[^>]*width="176"[^>]*height="112"/);
        const from = cmdIndex();
        const biosFrom = biosCommands.length;
        const alertsBefore = alerts('LB1') + alerts('LB2');
        for (const [name, context, controller] of [['keylabel', 'LB1', 'Keypad'], ['label', 'LB2', 'Knob']]) {
            for (const event of ['keyDown', 'keyUp', 'dialDown', 'dialUp', 'touchTap']) emit(event, name, context, { controller });
            emit('dialRotate', name, context, { controller, ticks: 1 });
        }
        await sleep(250);
        assert.equal(commands.length, from);
        assert.equal(biosCommands.length, biosFrom);
        assert.equal(alerts('LB1') + alerts('LB2'), alertsBefore);
        emit('didReceiveSettings', 'label', 'LB2', { settings: { label: 'NEW TEXT' }, controller: 'Knob', width: 176, height: 112 });
        await waitFor(() => lastSvg('LB2').includes('>NEW TEXT<'), 'redrawn label');
    });
};
