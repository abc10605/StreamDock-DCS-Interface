# AGENTS.md

Guidance for AI agents (and humans) working on this repository.

## About this project

**This project is vibe coded**: it was written largely by AI agents working from the owner's requests and from testing
on real hardware (Mirabox N4 Pro, DCS World with the Heatblur F-14BU). Expect that:

- Behaviour is defined by the tests and by what the owner confirmed on hardware, not by a spec. Read the tests before
  changing a behaviour; change a test only when the behaviour is meant to change.
- Some things are **not verified on real hardware** (list below). Say so when you touch them; do not claim they work.
- The owner communicates in Traditional Chinese; answer in the language the user writes in, keep it concise.

What it is: a StreamDock plugin (`com.dcsinterface.streamdock.knob`) that puts DCS cockpit controls on the **knobs and
keys** of an N4 Pro. It continues [enertial/streamdeck-dcs-interface](https://github.com/enertial/streamdeck-dcs-interface),
whose actions are keys only. Data sources: DCS-BIOS (default) and DCS-ExportScript.

## Layout

```
com.dcsinterface.streamdock.knob.sdPlugin/   the plugin itself (what gets installed)
  manifest.json                              12 actions: rotary, push, toggle, selector, label, condition (Knob); keypush, keyswitch, keyincrement, keyselector, keylabel, keycondition (Keypad)
  plugin/                                    Node.js backend + tests
    index.js                                 entry: wiring, per-action handlers, rendering, links (~350 lines)
    conditions.js / commands.js              conditions (named values, variants); ExportScript press / release / tap / rotate + second-press latch
    pi-messages.js                           messages from the Property Inspector (lookups, connection, status)
    timing.js                                the timings shared by the modules (optimistic value, tap pulse, render rate)
    logic.js                                 pure value logic (steps, ranges, mapping, comparisons)
    render.js                                SVG rendering of knob / key screens, the mode selector (+ hit test) and the label
    dcs.js                                   ExportScript UDP link (listen 1726, send 26027)
    bios.js / bios-docs.js / bios-actions.js DCS-BIOS stream parser, doc\json reader, BIOS action logic
    bios-detect.js                           "Detect from cockpit": baseline noise, then which controls changed (uses BiosStream.onWordChange)
    selector-actions.js                      mode selector logic (current option, step, select, tap)
    lookup.js                                ExportScript ID lookup (clickabledata via fengari)
    test/run.js                              runs the test files in order (harness.js: runner, fakes, startPlugin(); *.test.js: unit,
                                             lookup, bios, repo checks; integration/*.js: one group per feature, sharing one plugin process)
  shared/defaults.js                         default settings of every action: the ONE copy, required by the plugin and loaded by the Property Inspector
  propertyInspector/knob/                    settings UI: index.html, index.js, lookup.js, bios-lookup.js, selector.js, variants.js (conditions), i18n.js + i18n-zh.js (translations)
  static/, *.json                            icons and language files (language files are GENERATED, see below)
tools/                                       gen-locales.js (writes the 14 language files), make-exportscript-module.js, sim/ (browser simulator of the host)
docs/                                        analysis notes (why the original plugin fails with DCS-BIOS 0.11)
```

## Commands

Run from `com.dcsinterface.streamdock.knob.sdPlugin/plugin`. Use **Node 20** (StreamDock's built-in Node is 20.8.1).

| Command | What it does |
|---|---|
| `npm test` | all tests, about 7 s, 60 s watchdog |
| `npm run bundle` | single-file backend into `build/index.js` (ncc) |
| `npm run package` | release folder in `release/` |
| `node tools/gen-locales.js` (repo root) | regenerate the language files after changing action names in the script |

Do not run `npm run build`: it installs and kills processes. Releases go to
`%APPDATA%\HotSpot\StreamDock\plugins\com.dcsinterface.streamdock.knob.sdPlugin`; StreamDock must be restarted.

Tests bind the ports 36725, 36027, 35010 and 37778. Stop leftover Node processes and the simulator first, otherwise the
tests fail on bind errors. After `npm run bundle`, also run the tests against the bundle in an isolated folder:
`PLUGIN_ENTRY=<folder>\index.js node test/run.js`.

## Rules and conventions

- **Settings keys are stable.** They keep the upstream names (`device_id`, `button_id`, `increment_value`, ...), and users
  have saved actions. Never rename or remove a key; add new ones with a default.
- **Conditions.** An action follows `condition_name` and carries `variants` (a full settings copy per value). The backend runs
  every handler on the *effective* settings (`this.data[context]`, resolved by `applyEffective`; the saved ones are kept in
  `rt.raw`), so handlers never look at `variants`. In the Property Inspector every setting must be written with
  `writeSetting(key, value)` (never `$settings[key] = ...`) so it lands in the variant being edited; `condition_name` and
  `variants` belong to the action itself. `$settings` is a Proxy that saves only on assignment: replace `variants` as a
  whole instead of changing it in place.
- **Property Inspector texts are translated** (`propertyInspector/knob/i18n.js`, dictionaries in `i18n-zh.js`). New static text
  goes into `index.html` as it is and needs an entry in `I18N_TEXT.zh_HK`; text made by a script goes through
  `t('English text with {variables}', { variables })` (or `tx('...')` when it is kept in a table and shown later with `t()`).
  Never build a user-visible sentence from pieces; one template per sentence, so it can be translated. English is the key and
  the fallback. A text with inline markup gets `data-i18n` on its element and counts as one text. The tests list what is
  missing. `zh_CN` is generated from `zh_HK` (add a character pair or a term to `ZH_CN_CHARS` / `ZH_CN_TERMS` when a test or a
  look at the page shows a Traditional character left).
- **Release is opt-in.** An empty release value / argument sends nothing on release; only a non-empty one is sent. The old
  `disable_release_check` flag is still honoured by the backend and converted by the Property Inspector.
- **`source` has no stored default.** Settings saved before DCS-BIOS existed have no `source`; ones with ExportScript IDs
  stay ExportScript, others use DCS-BIOS (`resolveSource` in `plugin/index.js`, `inferSource` in the Property
  Inspector). Keep both in sync.
- `DEFAULTS` exist once, in `shared/defaults.js` (the plugin `require`s it and ncc bundles it; the Property Inspector loads it with a
  `<script>` before `index.js`). Add a setting there; `source` is the exception (no stored default, see below). Do not copy defaults
  into either side.
- Render with plain SVG only: no `#` colours, no `<style>`, filters, masks or clip paths (the host's renderer is picky).
  Use `rgb(...)` colours. The tests check this.
- The Property Inspector runs in a browser: no Node APIs; talk to the backend with `sendToPlugin` messages.
- The host's settings page does not open the browser's own `<datalist>` popup (the arrow did nothing on the N4 Pro's StreamDock). For suggestions
  give the input `data-suggest="<datalist id>"` (variants.js draws the list); never use the `list` attribute. Do not rebuild such a list with
  the same items on every status poll.
- Keep the backend dependency-free apart from what is bundled; it must run on StreamDock's Node without a compiler.
- Match the surrounding style; comments only where the code is not obvious.
- When editing files from PowerShell, never put text with backticks in a double-quoted string: `` `0 `` becomes a NUL
  character (it once broke a README), `` `n `` / `` `t `` become control characters. Use the edit tool, or single-quoted /
  here-strings. A test checks that no text file contains control characters.
- Never commit secrets. The `.gitignore` is a **whitelist** (plugin, tools, docs only); the user's own DCS files live next
  to the repo and must not be touched or committed. Push with a one-off
  `git -c "http.extraHeader=AUTHORIZATION: basic <base64 x-access-token:TOKEN>" push` and never store the token in files or
  `.git/config`.
- Edits to the user's DCS installation (Saved Games, ExportScript, DCS-BIOS) only after asking, and with a backup.

## Testing without hardware

The integration tests (`startPlugin()` in `test/harness.js`) start the real backend against fake StreamDock (WebSocket), fake ExportScript (UDP) and fake DCS-BIOS
(multicast + command port). New behaviour needs a test there: unit test for pure logic, integration test for event flows.
The settings page has no automated test: check it with `tools/sim` (`node tools/sim/sim.js`, see its README). It runs the real
plugin and shows the page and the key / knob image in a browser, with `?lang=zh_HK` for the translations. The simulator and the
tests use the same UDP ports, so never run both at once. A frame that is already open keeps its old scripts: reload it.

Integration tests are groups in `test/integration/`, run in the order listed in `test/run.js`, on ONE plugin process: a group may
rely on what the earlier ones left (BIOS stream state, global settings). Add a new group at the end unless it needs a clean slate.

## Not verified on real N4 Pro hardware

- The real knob screen size reported by the host (fallbacks: 176x112 for knobs, 112x112 for keys).
- Firmware `touchTap` behaviour: the mode selector's *tap an option* is optional, off by default, and logs
  `selector touchTap` with the coordinates to calibrate it.
- Mode selector with real DCS-BIOS data (tested with fake streams only): whether sending `1` to one button of a group such
  as `PLT_HUD_MODE_TAKEOFF` / `_CRUISE` / `_LAND` clears the others in the F-14.

## Known context

- DCS-BIOS 0.11.x: the original plugin's executable wipes its state every few frames, so DCS-BIOS does not work in the
  original plugin (`docs/original-plugin-dcs-bios.md`). This plugin parses the stream itself.
- Default connections: ExportScript listens on 127.0.0.1:1726, sends to 26027; DCS-BIOS multicast 239.255.50.10:5010,
  commands to 7778. The original plugin's executable holds 1725 and 5010; do not run both at once.
- Heatblur F-14: ExportScript needs the `F-14BU.lua` module (made by `tools/make-exportscript-module.js`); DCS-BIOS has
  the module `F-14` in `doc\json`.
