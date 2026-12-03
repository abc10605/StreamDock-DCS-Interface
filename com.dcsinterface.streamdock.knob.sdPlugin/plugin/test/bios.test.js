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
    return docDir;
}

module.exports = { biosTests };
