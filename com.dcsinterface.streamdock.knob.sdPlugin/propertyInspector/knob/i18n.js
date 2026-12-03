// Property Inspector texts in other languages. English is the source: a text without a translation is shown as it is,
// so a missing entry can never blank a label. The dictionaries (English text -> translation) are in i18n-zh.js.
//
//   t('Rotation filled ({n} fields)', { n: 3 })   a text made in a script; {name} is replaced
//   the static texts of index.html (text nodes, placeholder, title) are translated once by translateDom()
//   data-i18n on an element: its whole inner HTML (tags included) is one entry, for text with inline markup
//
// The language comes from the host (zh_HK = Traditional Chinese, zh_CN = Simplified Chinese).

const I18N_TEXT = {};
let i18nLanguage = 'en';

// tx('text') only marks a text for translation: it returns the text itself; the script that shows it calls t(text).
const tx = (text) => text;

const i18nNormalize = (text) => String(text).replace(/\s+/g, ' ').trim();
const i18nDictionary = () => I18N_TEXT[i18nLanguage] || null;

function t(text, vars) {
    const dictionary = i18nDictionary();
    const template = (dictionary && Object.prototype.hasOwnProperty.call(dictionary, text)) ? dictionary[text] : text;
    return vars ? template.replace(/\{(\w+)\}/g, (_, name) => (vars[name] === undefined ? '' : String(vars[name]))) : template;
}

function translateDom(root = document.body) {
    const dictionary = i18nDictionary();
    if (!dictionary) return;
    const lookup = (text) => {
        const key = i18nNormalize(text);
        return key && Object.prototype.hasOwnProperty.call(dictionary, key) ? dictionary[key] : null;
    };
    for (const el of root.querySelectorAll('[data-i18n]')) {
        const translated = lookup(el.innerHTML);
        if (translated !== null) el.innerHTML = translated;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => (node.parentElement && !node.parentElement.closest('script, style, [data-i18n]') && node.data.trim()
            ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
        const translated = lookup(node.data);
        if (translated !== null) node.data = translated;
    }
    for (const el of root.querySelectorAll('[placeholder], [title]')) {
        for (const attribute of ['placeholder', 'title']) {
            const translated = el.hasAttribute(attribute) ? lookup(el.getAttribute(attribute)) : null;
            if (translated !== null) el.setAttribute(attribute, translated);
        }
    }
    const title = lookup(document.title);
    if (title !== null) document.title = title;
}

function setLanguage(code) {
    i18nLanguage = I18N_TEXT[code] ? code : 'en';
    if (i18nLanguage === 'en') return;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => translateDom());
    else translateDom();
}

// The host tells the language when it connects; the SDK's own auto-translation is off ($local = false).
(function hookLanguage() {
    const connect = window.connectElgatoStreamDeckSocket;
    if (typeof connect !== 'function') return;
    window.connectElgatoStreamDeckSocket = function (port, uuid, event, app, info) {
        try { setLanguage(JSON.parse(app).application.language); } catch { /* English */ }
        return connect.apply(this, arguments);
    };
})();
