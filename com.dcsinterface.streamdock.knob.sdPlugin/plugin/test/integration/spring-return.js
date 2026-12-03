// Spring-return dials (DOWN / OFF / UP).
const assert = require('node:assert/strict');
const { test, sleep } = require('../harness');

module.exports = async function springReturnTests(ctx) {
    const { commands, biosCommands, waitFor, emit, appear, appearKey, images } = ctx;

    await test('spring-return dials (DOWN / OFF / UP) press and release per tick instead of staying pushed', async () => {
        const base = { source: 'bios', bios_module: 'F-TEST' };
        const recorded = async (count, from) => {
            await waitFor(() => biosCommands.length >= from + count, `${count} DCS-BIOS commands after #${from}, have ${JSON.stringify(biosCommands.slice(from))}`);
            await sleep(450);
            return biosCommands.slice(from);
        };
        appear('rotary', 'SP1', { ...base, bios_control: 'UHF_DIAL' });
        appear('rotary', 'SP2', { ...base, bios_control: 'UHF_DIAL', invert_direction: true });
        appear('rotary', 'SP3', { ...base, bios_control: 'UHF_DIAL', bios_spring: 'off' });
        appear('rotary', 'SP4', { ...base, bios_control: 'LATCH3' });
        appear('rotary', 'SP5', { ...base, bios_control: 'LATCH3', bios_spring: 'on' });
        appearKey('keyincrement', 'SP6', { ...base, bios_control: 'UHF_DIAL' });
        appear('rotary', 'SP7', { ...base, bios_control: 'KNOB_SEL' });
        await waitFor(() => ['SP1', 'SP2', 'SP3', 'SP4', 'SP5', 'SP6', 'SP7'].every((c) => images(c).length), 'SP images');
        await sleep(300);

        let from = biosCommands.length;
        const started = Date.now();
        emit('dialRotate', 'rotary', 'SP1', { ticks: 1 });
        await waitFor(() => biosCommands.length > from, 'first press');
        assert.ok(Date.now() - started < 120, 'the first click is not delayed');
        assert.deepEqual(await recorded(2, from), ['UHF_DIAL 2\n', 'UHF_DIAL 1\n'], 'one tick up: pushed to UP, back to the middle, nothing else');

        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'SP1', { ticks: -2 });
        assert.deepEqual(await recorded(4, from), ['UHF_DIAL 0\n', 'UHF_DIAL 1\n', 'UHF_DIAL 0\n', 'UHF_DIAL 1\n'], 'two ticks down: two clicks, ends in the middle');

        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'SP1', { ticks: 1 });
        emit('dialRotate', 'rotary', 'SP1', { ticks: 1 });
        assert.deepEqual(await recorded(4, from), ['UHF_DIAL 2\n', 'UHF_DIAL 1\n', 'UHF_DIAL 2\n', 'UHF_DIAL 1\n'], 'quick ticks are queued, never overlapped');

        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'SP2', { ticks: 1 });
        assert.deepEqual(await recorded(2, from), ['UHF_DIAL 0\n', 'UHF_DIAL 1\n'], 'invert direction');

        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'SP3', { ticks: 1 });
        assert.deepEqual(await recorded(1, from), ['UHF_DIAL INC\n'], 'dial type Normal: plain INC');

        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'SP4', { ticks: 1 });
        assert.deepEqual(await recorded(1, from), ['LATCH3 INC\n'], 'a three-position switch that stays put is not a spring dial');

        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'SP5', { ticks: 1 });
        assert.deepEqual(await recorded(2, from), ['LATCH3 2\n', 'LATCH3 1\n'], 'dial type Spring-return forces it');

        from = biosCommands.length;
        emit('keyDown', 'keyincrement', 'SP6', { controller: 'Keypad' });
        assert.deepEqual(await recorded(2, from), ['UHF_DIAL 2\n', 'UHF_DIAL 1\n'], 'a key press is one click');

        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'SP7', { ticks: 1 });
        assert.deepEqual(await recorded(1, from), ['KNOB_SEL INC\n'], 'ordinary selectors are unchanged');

        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'SP1', { ticks: 1 });
        await waitFor(() => biosCommands.length > from, 'press');
        emit('willDisappear', 'rotary', 'SP1', { settings: {} });
        assert.deepEqual(await recorded(2, from), ['UHF_DIAL 2\n', 'UHF_DIAL 1\n'], 'the dial is released even when the action disappears in between');
    });
};
