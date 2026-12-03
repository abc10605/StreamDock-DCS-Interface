# StreamDock DCS Interface

DCS World cockpit controls on the **knobs and keys** of a Mirabox N4 Pro (StreamDock), through DCS-ExportScript or
DCS-BIOS. It continues [enertial/streamdeck-dcs-interface](https://github.com/enertial/streamdeck-dcs-interface),
whose actions are keys only and cannot be placed on a knob.

- **12 actions**: rotary (increment), push (momentary), two-state switch, **mode selector**, **label** and **condition** for
  knobs; momentary, two-state switch, increment, mode selector, label and condition for keys. Push / key buttons can
  alternate between two commands on every second press (on / off).
- **Conditions**: a condition button sets a named value (`MODE` = `A`); knobs and keys that follow it switch to the settings
  saved for that value, so one knob can serve several groups. Label, value text, range bar and a lamp (small indicator or
  whole screen) are drawn on the knob screen / key. The mode selector lists every position of a switch (or every
  button of a mode group) and highlights the active one.
- **Two data sources per action**: DCS-BIOS (control names; the default; selectors step with `INC` / `DEC`, positions
  are shown by name) or DCS-ExportScript (Device / Button / DCS IDs). The mode selector is DCS-BIOS only.
- **ID Lookup with auto-fill** for both sources, inside the Property Inspector: DCS install and DCS-BIOS
  documentation are found automatically, the module of the running aircraft is selected, and one button fills the
  action. Works for the Heatblur F-14 / F-14BU too.
- Runs on StreamDock's built-in Node.js; no external Lua, no compiler, no dependency on the original plugin.

Everything about the plugin (settings, data sources, connection, ports, build and tests) is in
[`com.dcsinterface.streamdock.knob.sdPlugin/README.md`](com.dcsinterface.streamdock.knob.sdPlugin/README.md).

## Repository layout

| Path | Content |
|---|---|
| `com.dcsinterface.streamdock.knob.sdPlugin/` | the plugin: `manifest.json`, `plugin/` (Node.js backend and tests), `propertyInspector/` (settings page, in English / Traditional / Simplified Chinese), `shared/` (default settings used by both), `static/`, language files |
| `tools/gen-locales.js` | regenerates the 14 language files |
| `tools/sim/` | a browser simulator of the StreamDock host: the settings page and the key / knob image, with the real plugin behind them |
| `tools/make-exportscript-module.js` | creates a missing DCS-ExportScript module file (for example `F-14BU.lua`) from the base module plus the arguments of the aircraft's `clickabledata.lua` |
| `docs/original-plugin-dcs-bios.md` | why the original plugin's DCS-BIOS button loses its values with DCS-BIOS 0.11 (measurements, root cause) |

## Quick start

```powershell
cd com.dcsinterface.streamdock.knob.sdPlugin\plugin
npm install
npm test            # unit + integration tests against fake StreamDock / ExportScript / DCS-BIOS
npm run package     # writes release\com.dcsinterface.streamdock.knob.sdPlugin (ZIP installer)
```

Double-click the installer (or copy the folder to `%APPDATA%\HotSpot\StreamDock\plugins\`) and restart StreamDock.

## Status

The code is covered by automated tests (the real plugin process against fake StreamDock, ExportScript and DCS-BIOS
endpoints) and was exercised in a StreamDock simulator against a live DCS-BIOS stream. Behaviour on the N4 Pro hardware
itself (image size reported for knob screens, `touchTap` of the firmware) still needs confirmation.

## License

GPL-3.0, like the upstream project: see [`LICENSE`](LICENSE). Copyright of the ported logic belongs to Charles Tytler
(upstream); the DCS-BIOS stream parser follows DCS-BIOS' `ExportStreamParser` (GPL-3.0).
