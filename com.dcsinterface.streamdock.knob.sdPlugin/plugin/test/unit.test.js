// Pure logic and drawing: decimals, ranges, mapping, scaling, substring, conditions, the selector / label / knob SVG.
const assert = require('node:assert/strict');
const L = require('../logic');
const { test } = require('./harness');

const dec = (text) => L.parseDecimal(text);
const fmt = (text) => L.formatDecimal(dec(text));

async function selectorRenderTests() {
    const { selectorLayout, selectorHitTest, renderSelector, renderLabel, renderKnob } = require('../render');
    const knob = { width: 176, height: 112 };
    const key = { width: 112, height: 112 };
    await test('selector layout: columns grow with the number of options; every cell stays inside the screen', () => {
        const columnsOf = (count, size, titled) => new Set(selectorLayout(count, size, titled).cells.map((c) => Math.round(c.x))).size;
        assert.equal(columnsOf(3, knob, true), 1);
        assert.equal(columnsOf(5, knob, true), 2);
        assert.equal(columnsOf(9, knob, true), 3);
        for (const size of [knob, key]) {
            for (const count of [1, 2, 3, 5, 6, 8, 9]) {
                const { cells } = selectorLayout(count, size, true);
                assert.equal(cells.length, count);
                for (const c of cells) {
                    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= size.width + 0.01 && c.y + c.h <= size.height + 0.01 && c.w > 0 && c.h > 0, JSON.stringify({ count, c }));
                }
            }
        }
    });
    await test('selector hit test finds the cell under a touch', () => {
        const { cells } = selectorLayout(5, knob, true);
        cells.forEach((c, i) => assert.equal(selectorHitTest(5, knob, true, c.x + c.w / 2, c.y + c.h / 2), i));
        assert.equal(selectorHitTest(5, knob, true, -5, 10), -1);
        assert.equal(selectorHitTest(5, knob, true, 10, 500), -1);
        assert.equal(selectorHitTest(5, knob, true, NaN, 10), -1);
        assert.equal(selectorHitTest(5, knob, true, 5, 3), -1, 'the title row selects nothing');
    });
    await test('label-only button: big centred label, two lines when that is larger, no value text', () => {
        const svg = (view, size = key) => decodeURIComponent(renderKnob(view, size).split(',').slice(1).join(','));
        const sizes = (text) => [...text.matchAll(/font-size="([\d.]+)"/g)].map((match) => Number(match[1]));
        const texts = (text) => (text.match(/<text/g) || []).length;
        const normal = svg({ label: 'MASTER ARM', value: 'ON' });
        const only = svg({ label: 'MASTER ARM', value: null, labelOnly: true });
        assert.equal(texts(only), 2, 'split into two lines');
        assert.ok(only.includes('>MASTER<') && only.includes('>ARM<') && !only.includes('>ON<'));
        assert.ok(Math.min(...sizes(only)) > sizes(normal)[0] * 1.2, 'much larger than the small label');
        assert.equal(Math.min(...sizes(only)), Math.max(...sizes(only)), 'both lines use the same size');
        const short = svg({ label: 'ARM', value: null, labelOnly: true });
        assert.equal(texts(short), 1);
        assert.ok(sizes(short)[0] >= 40 && sizes(short)[0] <= 56, `short label is big (${sizes(short)[0]}) but within the key`);
        assert.equal(texts(svg({ label: 'LONGWORDWITHOUTSPACES', value: null, labelOnly: true })), 1, 'no space: stays on one line');
        assert.match(svg({ label: 'A&<B>', value: null, labelOnly: true }), />A&amp;&lt;B&gt;</);
        assert.match(svg({ label: '', value: null, labelOnly: true }), />DCS</);
        assert.match(svg({ label: 'X', value: 'SETUP', warn: true, labelOnly: true }), /fill="rgb\(255,170,60\)"[^>]*>SETUP</, 'a warning keeps its value text');
        assert.ok(!only.includes('#'));
    });
    await test('label rendering: lines, #rrggbb colours as rgb(), escaping, automatic size, placeholder', () => {
        const svg = (view, size = key) => decodeURIComponent(renderLabel(view, size).split(',').slice(1).join(','));
        const sizeOf = (text) => Number(/font-size="([\d.]+)"/.exec(text)[1]);
        const out = svg({ text: 'A & B\nsecond', color: '#f80', background: '#102030', align: 'right' });
        for (const text of ['>A &amp; B<', '>second<', 'rgb(255,136,0)', 'rgb(16,32,48)', 'text-anchor="end"']) assert.ok(out.includes(text), text);
        assert.ok(!out.includes('#') && !/<(style|filter|mask|clipPath)/.test(out));
        assert.ok(sizeOf(svg({ text: 'MM' })) > sizeOf(svg({ text: 'MMMMMMMMMMMM' })), 'long text shrinks');
        assert.ok(sizeOf(svg({ text: 'ABCD' })) > sizeOf(svg({ text: '中文標籤' })), 'wide CJK glyphs shrink more');
        assert.equal(sizeOf(svg({ text: 'AB', fontSize: 30 })), 30);
        assert.match(svg({ text: 'x', color: 'red', background: 'blue' }), /fill="rgb\(255,255,255\)"[^>]*>x</, 'invalid colours fall back');
        assert.match(svg({ text: '' }), />LABEL</);
        assert.equal((svg({ text: '1\n2\n3\n4\n5\n6' }).match(/<text/g) || []).length, 4, 'at most 4 lines');
        assert.match(svg({ text: 'x', bold: false }), /<text(?![^>]*font-weight)/);
    });
    await test('selector rendering: all labels, one highlighted, escaping, SETUP when empty', () => {
        const svg = (view, size) => decodeURIComponent(renderSelector(view, size).split(',').slice(1).join(','));
        const out = svg({ title: 'HSD <MODE>', lampColor: 'amber', items: [{ label: 'ECM', active: false }, { label: 'TID', active: true }, { label: 'NAV & Co', active: false }] }, knob);
        for (const text of ['>ECM<', '>TID<', '>NAV &amp; Co<', '>HSD &lt;MODE&gt;<']) assert.ok(out.includes(text), text);
        assert.equal((out.match(/stroke="rgb\(255,196,64\)"/g) || []).length, 1, 'exactly one highlighted option');
        assert.match(out, /font-weight="bold"[^>]*>TID</);
        assert.ok(!out.includes('#') && !/<(style|filter|mask|clipPath)/.test(out));
        assert.match(svg({ title: '', items: [] }, key), />SETUP</);
    });
}

async function unitTests() {
    await test('decimal: exact addition and formatting', () => {
        assert.equal(L.formatDecimal(L.addDecimal(dec('0.1'), dec('0.2'))), '0.3');
        assert.equal(L.formatDecimal(L.addDecimal(dec('0.30'), dec('0.1'))), '0.4');
        assert.equal(L.formatDecimal(L.addDecimal(dec('1'), dec('-0.25'))), '0.75');
        assert.equal(L.formatDecimal(L.addDecimal(dec('0.1'), dec('-0.3'))), '-0.2');
        assert.equal(fmt('2.00'), '2');
        assert.equal(fmt('-0.5'), '-0.5');
        assert.equal(fmt('1e-3'), '0.001');
        assert.equal(dec('abc'), null);
        assert.equal(dec(''), null);
    });
    await test('increment: clamps at both ends', () => {
        const step = dec('0.1'), min = dec('0'), max = dec('1');
        assert.equal(L.formatDecimal(L.applyTicks(dec('0.9'), 3, step, min, max, false)), '1');
        assert.equal(L.formatDecimal(L.applyTicks(dec('0.1'), -3, step, min, max, false)), '0');
    });
    await test('increment: cycling wraps to the other end', () => {
        const step = dec('0.1'), min = dec('0'), max = dec('0.2');
        assert.equal(L.formatDecimal(L.applyTicks(dec('0.2'), 1, step, min, max, true)), '0');
        assert.equal(L.formatDecimal(L.applyTicks(dec('0'), -1, step, min, max, true)), '0.2');
        // 0.1 -> 0.2 -> wrap 0 -> 0.1 -> 0.2 -> wrap 0
        assert.equal(L.formatDecimal(L.applyTicks(dec('0.1'), 5, step, min, max, true)), '0');
    });
    await test('increment: multi-tick equals repeated single ticks', () => {
        const step = dec('0.1'), min = dec('-0.1'), max = dec('0.3');
        let one = dec('0');
        for (let i = 0; i < 6; i++) one = L.applyTicks(one, 1, step, min, max, true);
        assert.equal(L.formatDecimal(one), L.formatDecimal(L.applyTicks(dec('0'), 6, step, min, max, true)));
    });
    await test('lamp comparison', () => {
        assert.equal(L.evaluateLamp('1', 'GREATER_THAN', '0'), 1);
        assert.equal(L.evaluateLamp('0.0', 'GREATER_THAN', '0'), 0);
        assert.equal(L.evaluateLamp('0.10', 'EQUAL_TO', '0.1'), 1);
        assert.equal(L.evaluateLamp('-1', 'LESS_THAN', '0'), 1);
        assert.equal(L.evaluateLamp(undefined, 'GREATER_THAN', '0'), 0);
    });
    await test('mapping matches numerically and by text', () => {
        const map = L.parseMapping('0.0=OFF,0.1=ON,AUTO=A');
        assert.equal(L.mapValue(map, '0.10'), 'ON');
        assert.equal(L.mapValue(map, '0'), 'OFF');
        assert.equal(L.mapValue(map, 'AUTO'), 'A');
        assert.equal(L.mapValue(map, '9'), '');
    });
    await test('scaling: 0..65535 as degrees / percent, decimals, wrap, and every way it can be switched off', () => {
        const deg = { scale_enabled: true, scale_in_min: '0', scale_in_max: '65535', scale_out_min: '0', scale_out_max: '360', scale_decimals: '0', scale_suffix: '°', scale_wrap: false };
        assert.equal(L.scaleText(deg, 0), '0°');
        assert.equal(L.scaleText(deg, 32768), '180°');
        assert.equal(L.scaleText(deg, '16384'), '90°');
        assert.equal(L.scaleText(deg, 65535), '360°', 'without wrap the top of the range is the shown max');
        assert.equal(L.scaleText({ ...deg, scale_wrap: true }, 65535), '0°', 'wrap: 360 is shown as 0');
        assert.equal(L.scaleText({ ...deg, scale_wrap: true }, 65500), '0°', '359.8 rounds to 360 and wraps');
        assert.equal(L.scaleText({ ...deg, scale_wrap: true, scale_decimals: '1' }, 65500), '359.8°');
        assert.equal(L.scaleText({ ...deg, scale_decimals: '2' }, 1), '0.01°');
        assert.equal(L.scaleText({ ...deg, scale_out_max: '100', scale_suffix: '%' }, 49151), '75%');
        assert.equal(L.scaleText({ ...deg, scale_in_max: '1', scale_suffix: '' }, '0.5'), '180', 'ExportScript style 0..1 input, text value, no unit');
        assert.equal(L.scaleText({ ...deg, scale_out_min: '-180', scale_out_max: '180', scale_decimals: '0' }, 0), '-180°');
        assert.equal(L.scaleText({ ...deg, scale_out_min: '-90', scale_out_max: '90' }, 32768), '0°', 'no negative zero');
        assert.equal(L.scaleText({ ...deg, scale_decimals: '9' }, 1), '0.0055°', 'at most 4 decimals');
        for (const off of [{ scale_enabled: false }, { scale_in_min: '5', scale_in_max: '5' }, { scale_out_max: '' }, { scale_in_max: 'abc' }]) {
            assert.equal(L.scaleText({ ...deg, ...off }, 100), null, JSON.stringify(off));
        }
        assert.equal(L.scaleText(deg, 'ABC'), null, 'text is not scaled');
        assert.equal(L.scaleText(deg, ''), null);
        assert.equal(L.scaleText(deg, undefined), null);
        assert.equal(L.scaleText(undefined, 1), null);
    });
    await test('substring: 1-based start, negative from the end, optional length, trimmed, safe on bad input', () => {
        const sub = (start, length, text = '251.275') => L.substringText({ substr_start: start, substr_length: length }, text);
        assert.equal(sub('1', '3'), '251');
        assert.equal(sub('5', ''), '275');
        assert.equal(sub('5', '2'), '27');
        assert.equal(sub('', '3'), '251', 'length only: from the start');
        assert.equal(sub('-3', ''), '275');
        assert.equal(sub('-3', '2'), '27');
        assert.equal(sub('-100', '3'), '251', 'a start before the first character is clamped');
        assert.equal(sub('2', '0'), '');
        assert.equal(sub('50', '3'), '', 'past the end gives an empty text');
        assert.equal(sub('2', '99'), '51.275');
        assert.equal(sub('1', '5', '  AB  CD '), 'AB', 'the result is trimmed');
        assert.equal(sub('+2', '1'), '5', 'explicit plus sign');
        assert.equal(sub('1', '2', '中文標籤'), '中文', 'characters, not bytes');
        assert.equal(sub('2', '1', 'a😀b'), '😀', 'characters, not UTF-16 units');
        for (const [start, length] of [['', ''], [' ', ' '], [undefined, undefined]]) assert.equal(sub(start, length), '251.275', 'off when both are empty');
        for (const [start, length] of [['0', '3'], ['x', '3'], ['1.5', '3'], ['1', '-1'], ['1', 'y'], ['1', '1.5']]) assert.equal(sub(start, length), '251.275', `invalid ${start}/${length} leaves the text alone`);
        assert.equal(L.substringText(undefined, 'ABC'), 'ABC');
    });
    await test('conditions: a variant replaces the settings for its value; anything else keeps the own settings', () => {
        const defaults = { a: 'default-a', b: 'default-b', condition_name: '', variants: {} };
        const raw = { a: 'own', condition_name: ' MODE ', variants: { A: { b: 'variant-b' }, E: 'oops', L: ['x'] } };
        const eff = (value, source = raw) => L.effectiveSettings(defaults, source, value);
        assert.deepEqual(eff('A'), { a: 'default-a', b: 'variant-b', condition_name: ' MODE ', variants: raw.variants }, 'variant over the defaults, not over the own settings');
        for (const value of ['', undefined, 'Z', 'E', 'L', 'toString', '__proto__']) assert.equal(eff(value), raw, `own settings for ${JSON.stringify(value)}`);
        const noName = { a: 'own', variants: raw.variants };
        assert.equal(eff('A', noName), noName, 'no condition_name at all');
        const unnamed = { a: 'own', condition_name: '', variants: raw.variants };
        assert.equal(eff('A', unnamed), unnamed, 'no condition name: variants are ignored');
        assert.equal(eff('A', { a: 'own', condition_name: 'MODE', variants: 'oops' }).a, 'own');
        assert.equal(L.effectiveSettings(defaults, undefined, 'A'), undefined);
    });
    await test('conditions: set, toggle and cycle', () => {
        const next = (s, current) => L.nextConditionValue(s, current);
        assert.equal(next({ condition_mode: 'set', condition_value: ' A ' }, ''), 'A');
        assert.equal(next({ condition_mode: 'set', condition_value: 'A' }, 'A'), 'A', 'set is idempotent');
        assert.equal(next({ condition_mode: 'set', condition_value: '' }, 'B'), '', 'an empty value goes back to the default');
        assert.equal(next({ condition_value: 'A' }, ''), 'A', 'set is the default mode');
        assert.equal(next({ condition_mode: 'toggle', condition_value: 'A' }, ''), 'A');
        assert.equal(next({ condition_mode: 'toggle', condition_value: 'A' }, 'A'), '');
        assert.equal(next({ condition_mode: 'toggle', condition_value: 'A' }, 'B'), 'A');
        const cycle = { condition_mode: 'cycle', condition_values: 'A, B ,,C' };
        assert.deepEqual(['', 'A', 'B', 'C'].map((current) => next(cycle, current)), ['A', 'B', 'C', 'A']);
        assert.equal(next(cycle, 'unknown'), 'A');
        assert.equal(next({ condition_mode: 'cycle', condition_values: ' , ' }, 'B'), 'B', 'an empty list changes nothing');
    });
    await test('ExportScript packet parsing', () => {
        assert.deepEqual(L.parseExportPacket('header*761=1:765=2.00:2026=TEXT_STR:2027=4\n'),
            [['761', '1'], ['765', '2.00'], ['2026', 'TEXT_STR'], ['2027', '4']]);
        assert.deepEqual(L.parseExportPacket('no header here'), []);
    });
}

module.exports = { unitTests, selectorRenderTests };
