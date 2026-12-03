// The mode selector (knob and key).
const assert = require('node:assert/strict');
const { test, sleep, biosFrame } = require('../harness');

module.exports = async function selectorTests(ctx) {
    const { biosCommands, sendBios, waitFor, emit, appear, appearKey, images, lastSvg, alerts } = ctx;

    await test('mode selector (knob): lists every position, highlights the active one, steps, wraps, taps', async () => {
        const { selectorLayout } = require('../../render');
        const positions = [0, 1, 2, 3].map((i) => ({ label: `P${i}`, control: 'KNOB_SEL', arg: String(i), state_control: 'KNOB_SEL', state_value: String(i) }));
        const settings = { bios_module: 'F-TEST', label: 'MODE', selector_items: positions };
        const highlighted = (svg) => (svg.match(/stroke="rgb\(90,240,140\)"/g) || []).length;
        const boldLabel = (svg) => (/font-weight="bold"[^>]*>(P\d)</.exec(svg) || [])[1];
        appear('selector', 'SN1', settings);
        await waitFor(() => images('SN1').length, 'selector image');
        for (const label of ['P0', 'P1', 'P2', 'P3', 'MODE']) assert.ok(lastSvg('SN1').includes(`>${label}<`), label);
        await sendBios(biosFrame({ knob: 1 }));
        await waitFor(() => boldLabel(lastSvg('SN1')) === 'P1', 'P1 highlighted');
        assert.equal(highlighted(lastSvg('SN1')), 1);

        let from = biosCommands.length;
        emit('dialRotate', 'selector', 'SN1', { ticks: 1 });
        await waitFor(() => biosCommands.length > from, 'select next');
        assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL 2\n']);
        await waitFor(() => boldLabel(lastSvg('SN1')) === 'P2', 'optimistic highlight');

        await sleep(750);
        await sendBios(biosFrame({ knob: 3 }));
        await waitFor(() => boldLabel(lastSvg('SN1')) === 'P3', 'last position highlighted');
        from = biosCommands.length;
        emit('dialRotate', 'selector', 'SN1', { ticks: 1 });
        await waitFor(() => biosCommands.length > from, 'wrap to the first option');
        assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL 0\n']);

        emit('didReceiveSettings', 'selector', 'SN1', { settings: { ...settings, selector_wrap: false }, controller: 'Knob', width: 176, height: 112 });
        await sleep(750);
        from = biosCommands.length;
        emit('dialRotate', 'selector', 'SN1', { ticks: 2 });
        await sleep(250);
        assert.equal(biosCommands.length, from, 'no wrap: already on the last option, nothing to send');
        emit('dialRotate', 'selector', 'SN1', { ticks: -3 });
        await waitFor(() => biosCommands.length > from, 'multi-tick step back');
        assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL 0\n']);

        await sleep(750);
        const cell = selectorLayout(4, { width: 176, height: 112 }, true).cells[2];
        const tapAt = { tapPos: [cell.x + cell.w / 2, cell.y + cell.h / 2], hold: false, width: 176, height: 112 };
        from = biosCommands.length;
        emit('touchTap', 'selector', 'SN1', { controller: 'Knob', ...tapAt });
        await sleep(250);
        assert.equal(biosCommands.length, from, 'tap selection is off by default');
        emit('didReceiveSettings', 'selector', 'SN1', { settings: { ...settings, selector_tap: true }, controller: 'Knob', width: 176, height: 112 });
        await sleep(50);
        emit('touchTap', 'selector', 'SN1', { controller: 'Knob', ...tapAt });
        await waitFor(() => biosCommands.length > from, 'tap on an option');
        assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL 2\n']);
        from = biosCommands.length;
        emit('touchTap', 'selector', 'SN1', { controller: 'Knob', tapPos: [5000, 5000], width: 176, height: 112 });
        await sleep(200);
        assert.equal(biosCommands.length, from, 'a tap outside every option is ignored');
    });

    await test('mode selector (key and group of separate controls): next / previous, state from different controls', async () => {
        const group = [
            { label: 'BTN', control: 'BTN_SET', arg: '1', release: '0', state_control: 'BTN_SET', state_value: '1' },
            { label: 'SW', control: 'SW_TOGGLE', arg: 'TOGGLE', state_control: 'SW_TOGGLE', state_value: '1' },
            { label: 'POS3', control: 'KNOB_SEL', arg: '3', state_control: 'KNOB_SEL', state_value: '3' }
        ];
        const base = { bios_module: 'F-TEST', selector_items: group };
        appearKey('keyselector', 'SK1', base);
        appearKey('keyselector', 'SK2', { ...base, invert_direction: true });
        appearKey('keyselector', 'SK3', { bios_module: 'F-TEST', selector_items: [] });
        await waitFor(() => ['SK1', 'SK2', 'SK3'].every((c) => images(c).length), 'selector key images');
        assert.match(lastSvg('SK1'), /<svg[^>]*width="112"[^>]*height="112"/);
        assert.match(lastSvg('SK3'), />SETUP</);
        await sendBios(biosFrame({ knob: 0, state: 1, toggle: 0 }));
        const bold = (c) => (/font-weight="bold"[^>]*>([A-Z0-9]+)</.exec(lastSvg(c)) || [])[1];
        await waitFor(() => bold('SK1') === 'BTN', 'first group member active');
        let from = biosCommands.length;
        emit('keyDown', 'keyselector', 'SK1', { controller: 'Keypad' });
        await waitFor(() => biosCommands.length > from, 'next group member');
        assert.deepEqual(biosCommands.slice(from), ['SW_TOGGLE TOGGLE\n']);
        await sleep(750);
        await sendBios(biosFrame({ knob: 0, state: 0, toggle: 1 }));
        await waitFor(() => bold('SK1') === 'SW', 'second group member active');
        from = biosCommands.length;
        emit('keyDown', 'keyselector', 'SK2', { controller: 'Keypad' });
        await waitFor(() => biosCommands.length >= from + 2, 'previous group member and its release');
        assert.deepEqual(biosCommands.slice(from), ['BTN_SET 1\n', 'BTN_SET 0\n']);
        const alertsBefore = alerts('SK3');
        emit('keyDown', 'keyselector', 'SK3', { controller: 'Keypad' });
        await waitFor(() => alerts('SK3') === alertsBefore + 1, 'alert for a selector without options');
    });
};
