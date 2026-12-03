// Properties of the repository itself: translations, the shared defaults, no control characters in text files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('./harness');

// Property Inspector texts (propertyInspector/knob): every English text must have a Chinese translation, so a new text
// without one fails here instead of showing up half translated.
async function translationTests() {
    const piDir = path.resolve(__dirname, '..', '..', 'propertyInspector', 'knob');
    const normalize = (text) => text.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    const placeholdersOf = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',');
    // examples and code that are the same in every language
    const NOT_TRANSLATED = new Set(['DCS ID', '...\\Saved Games\\DCS\\Scripts\\DCS-BIOS\\doc\\json', 'C:\\Program Files\\Eagle Dynamics\\DCS World', '0.0=OFF,0.1=NAV,0.2=ARM']);
    const sandbox = { I18N_TEXT: {} };
    vm.createContext(sandbox);
    vm.runInContext(`${fs.readFileSync(path.join(piDir, 'i18n-zh.js'), 'utf8')};this.CHARS = ZH_CN_CHARS;`, sandbox);
    const zhHK = sandbox.I18N_TEXT.zh_HK;
    const zhCN = sandbox.I18N_TEXT.zh_CN;

    let html = fs.readFileSync(path.join(piDir, 'index.html'), 'utf8').replace(/<style>[\s\S]*<\/style>/, '').replace(/<script[\s\S]*?<\/script>/g, '');
    const needed = new Set();
    for (const block of html.matchAll(/<(\w+)[^>]*\sdata-i18n(?:="[^"]*")?\s*>([\s\S]*?)<\/\1>/g)) { // inline markup: the whole inner HTML is one text
        needed.add(normalize(block[2]));
        html = html.replace(block[2], '');
    }
    for (const match of html.matchAll(/>([^<>]+)</g)) needed.add(normalize(match[1]));
    for (const match of html.matchAll(/(?:placeholder|title)="([^"]+)"/g)) needed.add(normalize(match[1]));
    const fromHtml = new Set([...needed].filter((text) => (/[A-Za-z]{2,}/.test(text) || text.startsWith('e.g.')) && !NOT_TRANSLATED.has(text)));
    const fromScripts = new Set();
    for (const file of ['index.js', 'lookup.js', 'bios-lookup.js', 'selector.js', 'variants.js']) {
        const source = fs.readFileSync(path.join(piDir, file), 'utf8');
        for (const match of source.matchAll(/\b(?:t|tx)\(\s*'((?:\\.|[^'\\])*)'/g)) fromScripts.add(match[1].replace(/\\\\/g, '\\').replace(/\\'/g, "'"));
    }
    const all = new Set([...fromHtml, ...fromScripts]);

    await test('Property Inspector: every text of index.html and of the scripts has a Traditional Chinese translation', () => {
        assert.ok(fromHtml.size > 120 && fromScripts.size > 90, `found ${fromHtml.size} static and ${fromScripts.size} script texts`);
        assert.deepEqual([...all].filter((text) => !Object.prototype.hasOwnProperty.call(zhHK, text)), [], 'texts without a zh_HK translation');
        assert.deepEqual(Object.keys(zhHK).filter((text) => !all.has(text)), [], 'translations of texts that no longer exist');
    });
    await test('Property Inspector: translations keep the {variables} of their text; zh_CN has no Traditional-only characters left', () => {
        for (const [text, translated] of Object.entries(zhHK)) {
            assert.equal(placeholdersOf(translated), placeholdersOf(text), `variables of "${text}"`);
            assert.ok(translated.trim() && translated !== text, `"${text}" is translated`);
        }
        assert.deepEqual(Object.keys(zhCN), Object.keys(zhHK));
        const left = new Set();
        for (const translated of Object.values(zhCN)) for (const ch of translated) if (sandbox.CHARS.has(ch)) left.add(ch);
        assert.deepEqual([...left], []);
        assert.equal(zhCN['Data source'], '数据来源');
        assert.equal(zhCN['Listen port'], '接收端口');
    });
}

// The default settings exist once (shared/defaults.js): the plugin requires it, the Property Inspector loads it as a script.
async function sharedDefaultsTests() {
    const pluginRoot = path.resolve(__dirname, '..', '..');
    const file = path.join(pluginRoot, 'shared', 'defaults.js');
    await test('shared defaults: the same object for the plugin (require) and the Property Inspector (script), loaded before index.js', () => {
        const fromNode = require(file);
        const browser = { self: null };
        browser.self = browser;
        vm.createContext(browser);
        vm.runInContext(fs.readFileSync(file, 'utf8'), browser);
        assert.deepEqual(JSON.parse(JSON.stringify(browser.SharedDefaults)), JSON.parse(JSON.stringify(fromNode)));
        const kinds = Object.keys(fromNode.DEFAULTS);
        for (const action of ['rotary', 'push', 'toggle', 'selector', 'label', 'condition', 'keypush', 'keyswitch', 'keyincrement', 'keyselector', 'keylabel', 'keycondition']) {
            assert.ok(kinds.includes(action), `defaults for ${action}`);
        }
        for (const key of ['keypush', 'keyswitch', 'keyincrement']) assert.equal(fromNode.DEFAULTS[key].lamp_style, 'fill');
        assert.ok(!Object.values(fromNode.DEFAULTS).some((defaults) => 'source' in defaults), 'source has no stored default');
        for (const [action, behaviour] of Object.entries(fromNode.BEHAVIOR)) assert.ok(fromNode.DEFAULTS[behaviour], `${action} -> ${behaviour}`);
        const html = fs.readFileSync(path.join(pluginRoot, 'propertyInspector', 'knob', 'index.html'), 'utf8');
        const order = [...html.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]);
        assert.ok(order.indexOf('../../shared/defaults.js') >= 0 && order.indexOf('../../shared/defaults.js') < order.indexOf('index.js'), order.join(', '));
    });
}

// A NUL (or any control character) in a text file makes GitHub and editors treat it as binary and break the layout.
// It crept into a README once when PowerShell turned a backtick-zero into a NUL.
async function hygieneTests() {
    await test('source, docs and settings files contain no control characters', () => {
        const pluginRoot = path.resolve(__dirname, '..', '..');
        const repoRoot = path.resolve(pluginRoot, '..');
        const roots = [pluginRoot, ...['README.md', 'AGENTS.md', 'tools', 'docs'].map((name) => path.join(repoRoot, name))];
        const textFile = /\.(md|js|cjs|json|html|svg|lua|txt|gitignore|gitattributes)$/i;
        const bad = [];
        const visit = (target) => {
            if (!fs.existsSync(target)) return;
            const stat = fs.statSync(target);
            if (stat.isDirectory()) {
                if (/^(node_modules|build|build-keepalive|release|log)$/.test(path.basename(target))) return;
                for (const name of fs.readdirSync(target)) visit(path.join(target, name));
            } else if (textFile.test(target)) {
                const bytes = fs.readFileSync(target);
                const index = bytes.findIndex((byte) => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13);
                if (index >= 0) bad.push(`${path.relative(repoRoot, target)} (byte 0x${bytes[index].toString(16)} at ${index})`);
            }
        };
        roots.forEach(visit);
        assert.deepEqual(bad, []);
    });
}

module.exports = { translationTests, sharedDefaultsTests, hygieneTests };
