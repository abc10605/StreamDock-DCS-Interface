// Generates the 14 StreamDock language files (<lang>.json) of the plugin from the table below.
// Usage: node tools/gen-locales.js   (run from the repository root)
const fs = require('fs');
const path = require('path');

const pluginDir = path.join(__dirname, '..', 'com.dcsinterface.streamdock.knob.sdPlugin');
const UUID = 'com.dcsinterface.streamdock.knob';
const ACTIONS = ['rotary', 'push', 'toggle', 'keypush', 'keyswitch', 'keyincrement', 'selector', 'keyselector', 'label', 'keylabel', 'condition', 'keycondition'];

const text = {
    en: {
        name: 'DCS Interface Knob',
        description: 'Control DCS World cockpit dials, switches and buttons from StreamDock knobs and keys (Mirabox N4 Pro), using DCS-ExportScript or DCS-BIOS.',
        category: 'DCS Interface Knob',
        actions: {
            rotary: ['DCS Rotary (Increment)', 'Rotate to step a DCS clickable value; press to send an optional button command'],
            push: ['DCS Push (Momentary)', 'Press the knob (or tap its screen) to send press / release values to a DCS button'],
            toggle: ['DCS Switch (Two-state)', 'Press the knob to flip a two-position DCS switch, based on a monitored DCS state'],
            keypush: ['DCS Key (Momentary)', 'Press the key to send press / release values to a DCS button; shows a label, a value and a lamp'],
            keyswitch: ['DCS Key (Two-state Switch)', 'Press the key to flip a two-position DCS switch, based on a monitored DCS state'],
            keyincrement: ['DCS Key (Increment)', 'Each press steps a DCS value up (or down) inside a range, for dials and multi-position switches'],
            selector: ['DCS Mode Selector', 'Lists all positions of a DCS switch or all buttons of a mode group and highlights the active one; rotate to change it'],
            keyselector: ['DCS Key (Mode Selector)', 'Lists all positions of a DCS switch or all buttons of a mode group and highlights the active one; each press selects the next'],
            label: ['DCS Label', 'Shows a text label only: no DCS data, no commands'],
            keylabel: ['DCS Key (Label)', 'Shows a text label only: no DCS data, no commands'],
            condition: ['DCS Condition', 'Pressing it sets a named condition; knobs and keys that follow the condition switch to their matching group'],
            keycondition: ['DCS Key (Condition)', 'Pressing it sets a named condition; knobs and keys that follow the condition switch to their matching group']
        }
    },
    zh_HK: {
        name: 'DCS Interface 旋鈕',
        description: '使用 DCS-ExportScript 或 DCS-BIOS，以 StreamDock 旋鈕與按鍵（Mirabox N4 Pro）操作 DCS World 座艙的旋鈕、開關與按鈕。',
        category: 'DCS Interface 旋鈕',
        actions: {
            rotary: ['DCS 旋鈕（增量）', '旋轉以遞增／遞減 DCS 可點擊項目的數值；按下可送出選用的按鈕指令'],
            push: ['DCS 按鈕（瞬時）', '按下旋鈕（或點擊其螢幕）即對 DCS 按鈕送出按下／放開數值'],
            toggle: ['DCS 開關（雙態）', '按下旋鈕即依監看的 DCS 狀態切換雙位置開關'],
            keypush: ['DCS 按鍵（瞬時）', '按下按鍵即對 DCS 按鈕送出按下／放開數值，並顯示標籤、數值與燈號'],
            keyswitch: ['DCS 按鍵（雙態開關）', '按下按鍵即依監看的 DCS 狀態切換雙位置開關'],
            keyincrement: ['DCS 按鍵（增量）', '每按一次就在範圍內遞增（或遞減）DCS 數值，適合旋鈕與多段開關'],
            selector: ['DCS 模式選擇器', '列出 DCS 開關的所有檔位或一組模式按鈕並反白目前的選項；旋轉即可切換'],
            keyselector: ['DCS 按鍵（模式選擇器）', '列出 DCS 開關的所有檔位或一組模式按鈕並反白目前的選項；每按一次選下一個'],
            label: ['DCS 標籤', '只顯示文字標籤：不讀取 DCS 資料，也不送出指令'],
            keylabel: ['DCS 按鍵（標籤）', '只顯示文字標籤：不讀取 DCS 資料，也不送出指令'],
            condition: ['DCS 條件', '按下後設定一個命名條件；跟隨該條件的旋鈕與按鍵會切換到對應的群組'],
            keycondition: ['DCS 按鍵（條件）', '按下後設定一個命名條件；跟隨該條件的旋鈕與按鍵會切換到對應的群組']
        }
    },
    zh_CN: {
        name: 'DCS Interface 旋钮',
        description: '使用 DCS-ExportScript 或 DCS-BIOS，通过 StreamDock 旋钮与按键（Mirabox N4 Pro）操作 DCS World 座舱的旋钮、开关与按钮。',
        category: 'DCS Interface 旋钮',
        actions: {
            rotary: ['DCS 旋钮（增量）', '旋转以递增／递减 DCS 可点击项目的数值；按下可发送可选的按钮指令'],
            push: ['DCS 按钮（瞬时）', '按下旋钮（或点击其屏幕）即向 DCS 按钮发送按下／松开数值'],
            toggle: ['DCS 开关（双态）', '按下旋钮即根据监视的 DCS 状态切换双位置开关'],
            keypush: ['DCS 按键（瞬时）', '按下按键即向 DCS 按钮发送按下／松开数值，并显示标签、数值与指示灯'],
            keyswitch: ['DCS 按键（双态开关）', '按下按键即根据监视的 DCS 状态切换双位置开关'],
            keyincrement: ['DCS 按键（增量）', '每按一次就在范围内递增（或递减）DCS 数值，适合旋钮与多段开关'],
            selector: ['DCS 模式选择器', '列出 DCS 开关的所有档位或一组模式按钮并高亮当前选项；旋转即可切换'],
            keyselector: ['DCS 按键（模式选择器）', '列出 DCS 开关的所有档位或一组模式按钮并高亮当前选项；每按一次选下一个'],
            label: ['DCS 标签', '只显示文字标签：不读取 DCS 数据，也不送出指令'],
            keylabel: ['DCS 按键（标签）', '只显示文字标签：不读取 DCS 数据，也不送出指令'],
            condition: ['DCS 条件', '按下后设定一个命名条件；跟随该条件的旋钮与按键会切换到对应的群组'],
            keycondition: ['DCS 按键（条件）', '按下后设定一个命名条件；跟随该条件的旋钮与按键会切换到对应的群组']
        }
    }
};
const LANGUAGES = ['de', 'el', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt', 'ru', 'tr', 'zh_CN', 'zh_HK'];

for (const language of LANGUAGES) {
    const t = text[language] || text.en;
    const file = { Name: t.name, Description: t.description, Category: t.category };
    for (const action of ACTIONS) file[`${UUID}.${action}`] = { Name: t.actions[action][0], Tooltip: t.actions[action][1] };
    file.Localization = {};
    fs.writeFileSync(path.join(pluginDir, `${language}.json`), `${JSON.stringify(file, null, 2)}\n`, 'utf8');
}
console.log(`wrote ${LANGUAGES.length} language files to ${pluginDir}`);
