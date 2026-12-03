// DCS-BIOS stream parser and documentation reader, against fake data.
const assert = require('node:assert/strict');
const { test, makeFakeBiosDocs, biosBlock, biosWord, biosFrame } = require('./harness');

async function biosTests() {
    const { BiosStream } = require('../bios');
    const docs = require('../bios-docs');
    const docDir = makeFakeBiosDocs();

    await test('bios stream: datagrams larger than 1024 bytes and arbitrary splits are decoded', () => {
        const stream = biosFrame({ knob: 3, dial: 777, text: 'AB12', pad: 1400 });
        assert.ok(stream.length > 1460 - 100);
        const whole = new BiosStream();
        assert.equal(whole.push(stream), true);
        assert.equal(whole.aircraft, 'F-TEST');
        assert.equal(whole.readInteger(100, 3840, 8), 3);
        assert.equal(whole.readInteger(104, 65535, 0), 777);
        assert.equal(whole.readString(110, 4), 'AB12');
        assert.equal(whole.frames, 1);
        const split = new BiosStream();
        for (let at = 0; at < stream.length; at += 333) split.push(stream.subarray(at, at + 333));
        assert.equal(split.readInteger(100, 3840, 8), 3);
        assert.equal(split.readString(110, 4), 'AB12');
        assert.equal(split.push(stream), false, 'identical data reports no change');
    });
    await test('bios stream: a new aircraft clears earlier values; unknown words read as undefined', () => {
        const s = new BiosStream();
        s.push(biosFrame({ knob: 5 }));
        assert.equal(s.readInteger(100, 3840, 8), 5);
        s.push(Buffer.concat([Buffer.from([0x55, 0x55, 0x55, 0x55]), biosBlock(0, Buffer.from('OTHER'.padEnd(24, '\0'))), biosBlock(0xfffe, biosWord(2))]));
        assert.equal(s.aircraft, 'OTHER');
        assert.equal(s.readInteger(100, 3840, 8), undefined);
        assert.equal(s.readString(110, 4), undefined);
    });
    await test('bios docs: modules, aircraft aliases and control lookup', () => {
        assert.equal(docs.isDocDir(docDir), true);
        assert.deepEqual(docs.listModules(docDir), ['F-TEST']);
        assert.equal(docs.matchAircraft(docDir, 'F-TEST-BU'), 'F-TEST');
        assert.equal(docs.matchAircraft(docDir, 'nothing'), '');
        const knob = docs.getControl(docDir, 'F-TEST', 'KNOB_SEL');
        assert.deepEqual(knob.outputs[0], { type: 'integer', address: 100, mask: 3840, shift: 8, max: 8, maxLength: undefined });
        assert.equal(knob.positions[3], 'P3');
        assert.equal(docs.getControl(docDir, 'F-TEST', 'MISSING'), null);
        const rows = docs.lookupRows(docDir, 'F-TEST');
        assert.equal(rows.length, 8);
        assert.deepEqual(rows.find((r) => r[0] === 'DIAL_VAR')[4], [['variable_step', 65535, '', 3200]]);
    });

    await test('bios stream: a word that changes after it was seen is reported; the first sight and a new aircraft are not', () => {
        const s = new BiosStream();
        const seen = [];
        s.onWordChange = (address, previous, word) => seen.push([address, previous, word]);
        s.push(biosFrame({ knob: 1 }));
        assert.deepEqual(seen, [], 'the first values are not changes');
        s.push(biosFrame({ knob: 2 }));
        assert.deepEqual(seen, [[100, 256, 512]]);
        s.push(biosFrame({ knob: 2 }));
        assert.equal(seen.length, 1, 'the same value is not a change');
        s.push(Buffer.concat([Buffer.from([0x55, 0x55, 0x55, 0x55]), biosBlock(0, Buffer.from('OTHER'.padEnd(24, '\0'))), biosBlock(100, biosWord(7 << 8)), biosBlock(0xfffe, biosWord(3))]));
        assert.equal(seen.length, 1, 'a new aircraft starts again');
    });
    await test('bios docs: compact rows in one place, and an index from stream addresses to the controls there', () => {
        const knob = docs.getControl(docDir, 'F-TEST', 'KNOB_SEL');
        assert.deepEqual(docs.rowOf(knob), docs.lookupRows(docDir, 'F-TEST').find((r) => r[0] === 'KNOB_SEL'));
        const index = docs.addressIndex(docDir, 'F-TEST');
        const ids = (address) => (index.get(address) || []).map((c) => c.id).sort();
        assert.deepEqual(ids(100), ['KNOB_SEL']);
        assert.deepEqual(ids(102), ['BTN_SET', 'LED_STATE'], 'two controls share one word');
        assert.deepEqual(ids(110), ['DISP']);
        assert.deepEqual(ids(112), ['DISP'], 'a text covers every word of its length');
        assert.deepEqual(ids(114), []);
        assert.equal(docs.addressIndex(docDir, 'F-TEST'), index, 'built once');
    });
    await test('bios detect: finds the control moved in the cockpit; ignores what changes by itself; commands first', () => {
        const { createDetector } = require('../bios-detect');
        let clock = 1000;
        const bios = { stream: new BiosStream() };
        const detector = createDetector({ bios, getDocDir: () => docDir, now: () => clock });
        const frame = (fields) => bios.stream.push(biosFrame(fields));
        frame({ knob: 1, state: 0, dial: 10, toggle: 0, text: 'AB' });

        detector.start('F-TEST', 1500);
        assert.equal(detector.state().phase, 'baseline');
        clock += 400;
        frame({ knob: 1, state: 0, dial: 11, toggle: 0 }); // the dial drifts during the baseline: noise
        clock += 1500;
        assert.equal(detector.state().phase, 'listening');
        frame({ knob: 1, state: 0, dial: 12, toggle: 0 });
        assert.deepEqual(detector.state().candidates, [], 'the drifting dial is ignored');

        frame({ knob: 4, state: 0, dial: 13, toggle: 0 }); // the user turns the selector (the dial keeps drifting)
        let found = detector.state().candidates;
        assert.deepEqual(found.map((c) => [c.id, c.kind, c.from, c.to, c.label, c.hasInputs]), [['KNOB_SEL', 'value', 1, 4, 'P4', true]]);
        assert.deepEqual(found[0].row, docs.rowOf(docs.getControl(docDir, 'F-TEST', 'KNOB_SEL')));

        clock += 100;
        frame({ knob: 4, state: 3, dial: 13, toggle: 0 }); // one word, two controls: a push button (commands) and its lamp
        found = detector.state().candidates;
        assert.deepEqual(found.map((c) => c.id), ['BTN_SET', 'KNOB_SEL', 'LED_STATE'], 'with inputs first (newest first), then what only reports');
        frame({ knob: 4, state: 3, dial: 13, toggle: 0, text: 'HI' });
        assert.equal(detector.state().candidates.find((c) => c.id === 'DISP').kind, 'text');
        assert.equal(detector.state().candidates.find((c) => c.id === 'DISP').text, 'HI');

        // the bits of one word are told apart
        detector.start('F-TEST', 0);
        frame({ knob: 4, state: 1, dial: 13, toggle: 0 });
        assert.deepEqual(detector.state().candidates.map((c) => c.id), ['LED_STATE'], 'state 3 -> 1 moves the lamp bit only, not the push button bit');

        // sessions end
        clock += 130000;
        assert.deepEqual(detector.state(), { active: false, phase: 'idle', candidates: [], expired: true });
        assert.equal(bios.stream.onWordChange, null, 'no listener is left behind');
        detector.start('NO-SUCH-MODULE', 0);
        frame({ knob: 6 });
        assert.deepEqual(detector.state().candidates, [], 'an unknown module finds nothing, and does not fail');
        detector.stop();
        assert.deepEqual(detector.state().candidates, []);
    });
    return docDir;
}

module.exports = { biosTests };
