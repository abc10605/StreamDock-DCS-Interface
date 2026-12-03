// DCS-BIOS: stream-driven screens and commands, and the DCS-BIOS lookup in the Property Inspector.
const assert = require('node:assert/strict');
const { test, sleep, CONNECTION, BIOS_PORTS, BIOS_GROUP, biosFrame } = require('../harness');

module.exports = async function dcsBiosTests(ctx) {
    const { received, biosCommands, sendBios, waitFor, emit, appear, images, lastSvg, alerts, rotary, biosDocDir } = ctx;

    await test('DCS-BIOS: large stream datagrams drive the screen; rotary / push / toggle send BIOS commands', async () => {
        const infoFrom = received.length;
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosPath', path: biosDocDir });
        emit('sendToPlugin', 'rotary', 'R1', {
            cmd: 'setConnection', connection: CONNECTION,
            bios: { host: '127.0.0.1', group: BIOS_GROUP, rxPort: BIOS_PORTS.rx, txPort: BIOS_PORTS.tx }
        });
        const biosStatus = async () => {
            const from = received.length;
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'status' });
            return (await waitFor(() => received.slice(from).find((m) => m.event === 'sendToPropertyInspector'
                && m.payload.event === 'status'), 'status')).payload.bios;
        };
        let listening = false;
        for (let i = 0; i < 40 && !listening; i++) { listening = (await biosStatus()).state === 'listening'; if (!listening) await sleep(100); }
        assert.equal(listening, true, 'bios link is listening');

        const base = { source: 'bios', bios_module: 'F-TEST' };
        appear('rotary', 'BR1', { ...base, bios_control: 'KNOB_SEL', label: 'SEL', push_enabled: true, bios_push_control: 'BTN_SET', bios_release_arg: '0' });
        appear('rotary', 'BR2', { ...base, bios_control: 'DIAL_VAR' });
        appear('rotary', 'BR3', { ...base, bios_control: 'NO_SUCH_CONTROL' });
        appear('push', 'BP1', { ...base, bios_control: 'BTN_SET', bios_release_arg: '0', bios_value_control: 'DISP', label: 'MSG' });
        appear('toggle', 'BT1', { ...base, bios_control: 'BTN_SET', bios_state_control: 'LED_STATE', bios_first_arg: '1', bios_second_arg: '0' });
        await waitFor(() => ['BR1', 'BR2', 'BR3', 'BP1', 'BT1'].every((c) => images(c).length), 'initial BIOS images');
        assert.match(lastSvg('BR3'), />SETUP</);

        const frame = biosFrame({ knob: 3, state: 0, dial: 32768, text: 'AB12', pad: 1300 });
        assert.ok(frame.length > 1024, `frame is ${frame.length} B`);
        await sendBios(frame);
        await waitFor(() => lastSvg('BR1').includes('>P3<'), 'selector position label');
        await waitFor(() => lastSvg('BR2').includes('>32768<'), 'dial value');
        await waitFor(() => lastSvg('BP1').includes('>AB12<'), 'string display');
        assert.match(lastSvg('BR1'), /<rect x="[\d.]+" y="[\d.]+" width="[\d.]+" height="[\d.]+" rx="[\d.]+" fill="rgb\(90,165,255\)"/);

        let from = biosCommands.length;
        emit('dialRotate', 'rotary', 'BR1', { ticks: 2 });
        await waitFor(() => biosCommands.length > from, 'fixed_step command');
        assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL INC\nKNOB_SEL INC\n']);
        await waitFor(() => lastSvg('BR1').includes('>P5<'), 'optimistic position after rotation');

        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'BR2', { ticks: -2 });
        await waitFor(() => biosCommands.length > from, 'variable_step command');
        assert.deepEqual(biosCommands.slice(from), ['DIAL_VAR -6400\n']);

        emit('didReceiveSettings', 'rotary', 'BR1', { settings: { ...base, bios_control: 'KNOB_SEL', label: 'SEL', increment_cycle_allowed_check: true },
            controller: 'Knob', width: 176, height: 112 });
        await sleep(750);
        await sendBios(biosFrame({ knob: 8 }));
        await sleep(150);
        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'BR1', { ticks: 1 });
        await waitFor(() => biosCommands.length > from, 'set_state command with cycling');
        assert.deepEqual(biosCommands.slice(from), ['KNOB_SEL 0\n']);

        emit('didReceiveSettings', 'rotary', 'BR1', { settings: { ...base, bios_control: 'KNOB_SEL', label: 'SEL', push_enabled: true, bios_push_control: 'BTN_SET', bios_release_arg: '0' },
            controller: 'Knob', width: 176, height: 112 });
        from = biosCommands.length;
        emit('dialDown', 'rotary', 'BR1', { controller: 'Knob' });
        emit('dialUp', 'rotary', 'BR1', { controller: 'Knob' });
        await waitFor(() => biosCommands.length >= from + 2, 'rotary push');
        assert.deepEqual(biosCommands.slice(from, from + 2), ['BTN_SET 1\n', 'BTN_SET 0\n']);

        from = biosCommands.length;
        emit('touchTap', 'push', 'BP1', { controller: 'Knob' });
        await waitFor(() => biosCommands.length >= from + 2, 'touchTap pulse');
        assert.deepEqual(biosCommands.slice(from, from + 2), ['BTN_SET 1\n', 'BTN_SET 0\n']);

        const alertsBefore = alerts('BR3');
        from = biosCommands.length;
        emit('dialRotate', 'rotary', 'BR3', { ticks: 1 });
        await waitFor(() => alerts('BR3') === alertsBefore + 1, 'alert for unknown control');
        assert.equal(biosCommands.length, from);

        await sendBios(biosFrame({ knob: 0, state: 0 }));
        await sleep(200);
        from = biosCommands.length;
        emit('dialUp', 'toggle', 'BT1', { controller: 'Knob' });
        await waitFor(() => biosCommands.length > from, 'toggle first value');
        assert.deepEqual(biosCommands.slice(from), ['BTN_SET 1\n']);
        await sendBios(biosFrame({ knob: 0, state: 2 }));
        await waitFor(() => lastSvg('BT1').includes('rgb(70,230,130)'), 'lit state lamp');
        from = biosCommands.length;
        emit('dialUp', 'toggle', 'BT1', { controller: 'Knob' });
        await waitFor(() => biosCommands.length > from, 'toggle second value');
        assert.deepEqual(biosCommands.slice(from), ['BTN_SET 0\n']);

        const status = await biosStatus();
        assert.equal(status.aircraft, 'F-TEST');
        assert.ok(status.largestPacket > 1024, `largest packet ${status.largestPacket} B was processed`);
        assert.ok(status.packets >= 4 && status.frames >= 4);
        assert.ok(received.slice(infoFrom).some((m) => m.event === 'setGlobalSettings' && m.payload.bios?.rxPort === BIOS_PORTS.rx));
    });

    await test('Property Inspector: DCS-BIOS lookup init picks the module of the aircraft in the stream', async () => {
        const from = received.length;
        const replies = (name) => received.slice(from).filter((m) => m.event === 'sendToPropertyInspector' && m.payload.event === name);
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosInit' });
        const init = (await waitFor(() => replies('biosInit')[0], 'biosInit')).payload;
        assert.equal(init.valid, true);
        assert.equal(init.docDir, biosDocDir);
        assert.deepEqual(init.modules, ['F-TEST']);
        assert.equal(init.selected, 'F-TEST');
        assert.equal(init.aircraft, 'F-TEST');
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosData', path: biosDocDir, module: 'F-TEST' });
        const chunk = (await waitFor(() => replies('biosData')[0], 'biosData')).payload;
        assert.equal(chunk.total, 8);
        assert.equal(chunk.rows.find((r) => r[0] === 'KNOB_SEL')[6][3], 'P3');
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosData', path: biosDocDir, module: 'NOPE' });
        const error = (await waitFor(() => replies('biosError')[0], 'biosError')).payload;
        assert.match(error.message, /not found/);
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosPath', path: 'Z:\\nope' });
        assert.equal((await waitFor(() => replies('biosModules')[0], 'biosModules')).payload.valid, false);
    });

    await test('Property Inspector: detecting a DCS-BIOS control from the cockpit (baseline, candidates, stop)', async () => {
        const from = received.length;
        const detections = () => received.slice(from).filter((m) => m.event === 'sendToPropertyInspector' && m.payload.event === 'biosDetected').map((m) => m.payload);
        await sendBios(biosFrame({ knob: 3 })); // the plugin knows a value to compare with
        await sleep(100);
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosDetectStart', module: 'F-TEST', path: biosDocDir, baselineMs: 60 });
        const started = (await waitFor(() => detections()[0], 'start reply'));
        assert.equal(started.active, true);
        assert.equal(started.phase, 'baseline');
        assert.equal(started.receiving, true, 'the stream is arriving');
        await sleep(150);
        await sendBios(biosFrame({ knob: 7 })); // the user turns the selector
        const turned = async () => {
            emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosDetectPoll' });
            await sleep(120);
            return detections().at(-1);
        };
        let latest = await turned();
        await waitFor(async () => (latest = await turned()).candidates.some((c) => c.id === 'KNOB_SEL'), 'KNOB_SEL detected');
        assert.equal(latest.phase, 'listening');
        const knob = latest.candidates.find((c) => c.id === 'KNOB_SEL');
        assert.deepEqual([knob.kind, knob.from, knob.to, knob.label, knob.hasInputs], ['value', 3, 7, 'P7', true]);
        assert.equal(knob.row[0], 'KNOB_SEL', 'the compact row the lookup list uses');
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'biosDetectStop' });
        await waitFor(() => detections().at(-1).active === false, 'stopped');
        assert.deepEqual(detections().at(-1).candidates, []);
    });
};
