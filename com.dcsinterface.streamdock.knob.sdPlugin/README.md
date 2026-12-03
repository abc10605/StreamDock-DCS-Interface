# DCS Interface Knob (StreamDock / Mirabox N4 Pro)

Brings DCS World cockpit controls to the **knobs and keys** of a Mirabox N4 Pro. It extends
[enertial/streamdeck-dcs-interface](https://github.com/enertial/streamdeck-dcs-interface), whose actions are keys only
(no `Controllers`, SDKVersion 2) and so can never be dropped on a knob. This is a separate Node.js plugin (StreamDock
SDKVersion 3) with `Knob` and `Keypad` actions that speak the same DCS-ExportScript UDP protocol, or alternatively
DCS-BIOS (see below). It is licensed GPL-3.0 like the upstream project (see `LICENSE`).

## Actions

Knob actions (`Controllers: ["Knob"]`):

| Action | Rotate | Press / tap screen | Screen |
|---|---|---|---|
| **DCS Rotary (Increment)** | Steps a value by *Increment per tick* inside min/max (clamp or cycle), sends `C<device>,<button>,<value>` | Optional separate command (press / release values) | Label, current value, range bar, lamp |
| **DCS Push (Momentary)** | ignored | Press value on `dialDown`, release value on `dialUp` | Label, lamp |
| **DCS Switch (Two-state)** | ignored | Sends "state 0" or "state 1" value, chosen from a monitored DCS ID | Label, lamp |

Key actions (`Controllers: ["Keypad"]`) use the same engine, settings, data sources and lookups, so the original
plugin is no longer needed for keys either:

| Action | Key down / up | Screen |
|---|---|---|
| **DCS Key (Momentary)** | Press value on key down, release value on key up | Label, optional value text, lamp |
| **DCS Key (Two-state Switch)** | On key up sends the value for the current monitored state | Label, lamp |
| **DCS Key (Increment)** | Each press steps the value up (or down, with *Decrease instead of increase*) inside min/max | Label, value, range bar, lamp |

**Label instead of a value** (*Display > Show the label instead of a value*, on *DCS Push*, *DCS Switch* and their key
versions): the value text is dropped and the label is drawn big and centred on the screen or key. A label with a space
is split into two lines when that makes the text clearly larger (`MASTER ARM` -> `MASTER` / `ARM`). The value fields
(Value DCS ID / control, mapping) are hidden while it is on. The lamp still works, and a set-up warning (`SETUP`,
`SET STATE ID`) is still shown instead of the label so a half-configured button is not mistaken for a working one.
Setting: `label_only`.

**Scaling a number** (*Display > Scale the number*, all knob and key actions that show a value): DCS-BIOS analog
controls report a raw 0..65535, which says little on a screen. With scaling on, `shown = shown min + (value - input min) /
(input max - input min) x (shown max - shown min)`, rounded to *Decimals* (0-4) and followed by a *Unit*. The buttons
*0..65535 to 0..360 °* and *0..65535 to 0..100 %* fill the fields. *Wrap at the shown max* makes a heading of 360 appear as
0. It applies to the knob's own value and to the *Value control* / *Value DCS ID*, for both data sources (ExportScript
values are usually 0..1: set *Input max* to 1), replaces the mapping, and leaves text values (for example `ABC`)
untouched. Settings: `scale_enabled`, `scale_in_min`, `scale_in_max`, `scale_out_min`, `scale_out_max`,
`scale_decimals`, `scale_suffix`, `scale_wrap`.

Which controls fit degrees: continuously turning dials (`analog_dial`, `multiturn`; in the F-14 `PLT_HSD_KNOB_HDG` and
`PLT_HSD_KNOB_CRS`) cover 0..65535 per turn. Dials with stops (`limited_dial`, e.g. volume or brightness) are a position
along the knob's travel, so use the percent preset. Some controls already report degrees as a plain number (F-14
`HSD_MAN_CRS`, `HSD_TACAN_CRS`, and `HDG_DEG` in CommonData): use them as the value control without scaling. The
rotary's step is in raw units too: DCS-BIOS suggests 3200 per tick (about 17.6 degrees); enter *Step size per tick* 182
for about 1 degree.

**Substring of the value** (*Display > Text from position / Length*): shows only part of the value text, for example the
first digits of a DCS-BIOS frequency string. *Text from position* is 1-based (1 = first character) and may be negative
(-3 = third from the end); *Length* empty means "to the end"; both empty = off. For `251.275`: position 1 / length 3 shows
`251`, position -3 shows `275`. It is applied last (after mapping or scaling, so a scaled `180°` can become `180`),
counts characters rather than bytes, removes spaces around the result, leaves the `--` placeholder and set-up warnings
alone, and leaves the text unchanged when a number is invalid. Settings: `substr_start`, `substr_length`.

**Release is off by default.** A button is normally tapped, not held, so *Value when released* starts empty and nothing is
sent on release. Enter a value (e.g. `0`) and it is sent on release; clear it to turn the release off again. This applies to
DCS Push, DCS Key (Momentary) and the optional press command of the rotary, for both data sources. (The old *Do not send
a value on release* checkbox is gone; actions that had it ticked are converted when their settings are opened, and the
backend still honours it for actions that were never reopened.)

If a key or knob is held while its page or profile changes, the pending release (when one is set) is sent first, so
nothing stays pressed in DCS. Events that arrive after an action has gone are ignored.

**Second press (on / off)** on *DCS Push* and *DCS Key (Momentary)*: tick *Second press sends something else* and
the presses alternate: the 1st sends the press value / argument, the 2nd sends the second one (with its own release,
empty = nothing), the 3rd the first again.

- Which one is next comes from the State / lamp source when one is set, so the button stays right when the switch is
  also moved in the cockpit.
- Without a State / lamp source the button counts its own presses and lights its lamp while "on". The count starts again
  at "off" when the page changes or StreamDock restarts.
- *Label while "on"* shows a different text after the first press (e.g. ARM / SAFE).
- Settings: `second_press_enabled`, `second_press_value`, `second_release_value`, `bios_second_press_arg`,
  `bios_second_release_arg`, `second_label`.

**Label** (*DCS Label* on a knob, *DCS Key (Label)* on a key): only draws text. No DCS connection, no commands, nothing
happens when it is pressed or turned. Up to 4 lines, font size (empty = fit automatically), alignment, bold, text and
background colour. Settings: `label`, `label_font_size`, `label_color`, `label_bg` (`#rrggbb`), `label_align`, `label_bold`.

**Mode selector** (DCS-BIOS only), for multi-position switches and groups of mode buttons (HSD MODE, DISP MODE, ...):

| Action | Control | Screen |
|---|---|---|
| **DCS Mode Selector** (knob) | Rotate steps to the next / previous option (wrap or stop at the ends, *Invert*, several ticks at once). Optional, experimental *Tap an option on the screen* (`touchTap`; the coordinates are logged as `selector touchTap`) | Title and **every option**, the active one highlighted |
| **DCS Key (Mode Selector)** | Each press selects the next option (*Go to the previous option instead* for a second key) | Same list on the key |

An option is `label`, the command sent (`control` + `arg`, plus an optional `release` argument sent 80 ms later for
momentary buttons) and the state it is active at (`state_control` = `state_value`, read live from DCS-BIOS). In the
Property Inspector, the DCS-BIOS Lookup builds the list: **Create from positions** for one multi-position control
(e.g. `PLT_HSD_DIS_MODE`: ECM / TID / NAV), or **Add as option** once per button of a group (e.g.
`PLT_HUD_MODE_TAKEOFF`, `_CRUISE`, `_LAND`). Up to 12 options; columns are added as the list grows.

**Conditions (switching groups)**: a *condition* is a named value (for example `MODE` = `A`) that *Condition buttons* set and
that any other action can follow, so that one knob or key does something different per group.

- **Condition button** (*DCS Condition* on a knob, *DCS Key (Condition)* on a key): settings `condition_name`, `condition_mode`
  and `condition_value` / `condition_values`. *Set* sets the value (an empty value goes back to the default settings),
  *Toggle* sets it and clears it on the next press, *Cycle* steps through a comma-separated list (`A,B,C`). The button shows
  its label (or the value) and lights up while its value is the current one, like a radio button; a cycle button shows the
  current value instead. The condition values are kept with the global settings, so they survive a restart.
- **Following a condition** (*Conditions (optional)* at the top of the settings of every other action except the condition
  buttons): enter the condition name, then add one **variant** per value. A variant is a complete copy of the action's
  settings (a new one starts as a copy of what you were editing), so group A can be a UHF dial on DCS-BIOS and group B a
  different control on ExportScript. The *Editing* list switches the form between the default settings and the variants;
  while a variant is shown the page gets an amber bar so the wrong set is not edited by accident. When the condition has a
  value with a variant, that variant is used; otherwise (no value, or no variant for it) the default settings are used.
  Settings: `condition_name` and `variants` (`{ "<value>": { ...settings } }`); labels, selectors and keys can follow too.
- **A push or switch button that sets a condition too** (*Also set a condition (optional)* in the settings of *DCS Push*,
  *DCS Switch* and their keys): when pressed, the button sends its DCS command and then sets the condition, so one press
  does both. Settings `condition_set_name` (empty = off), `condition_set_mode` (`set` / `toggle` / `cycle`) and
  `condition_set_value` / `condition_set_values`; they belong to the button itself and are never part of a variant. A switch
  does it when it flips. A button that follows the condition it sets is released with the settings it was pressed with.
- Switching resets what the action remembers (the rotary's own value, the second-press state, optimistic values). Conditions
  with different names are independent. The names and values on the visible pages are offered as suggestions. A condition
  has no list of its own to delete from: it disappears from the suggestions when no visible action uses it and it has no
  value. To drop its value, press a condition button with an empty value (*Set*).

The lamp can be a small indicator (default on knobs) or light up the **whole screen** (default on keys), in green,
amber, red or white (*Display > Lamp style / Lamp color*). Original plugin equivalents: momentary button with lamp and
the UFC / text display buttons = *Key (Momentary)* (value text from a DCS ID or BIOS control, with mapping); switch input
= *Key (Two-state Switch)*; incremental input = *Key (Increment)*.

Settings keep the upstream key names (`device_id`, `button_id`, `increment_value`, `dcs_id_increment_monitor`, ...), so
values copied from the original plugin's ID Lookup window carry over. The three upstream features are kept:
command, image-state monitor (lamp dot) and title monitor (value text, with `0.0=OFF,0.1=ON` mapping).

Improvements over upstream for knobs: multi-tick events, an optimistic value for ~0.6 s so fast turns do not reuse the
stale exported value, numeric-tolerant value mapping, invert direction, a `SETUP` / `SET STATE ID` warning on the screen,
and `touchTap` on the N4 Pro screen (handled as a press, per Mirabox guidance, next to `dialDown`/`dialUp`).

## Settings page

- **Short by default**: the shared *DCS connection* panel is collapsed to one line (`ExportScript: receiving / DCS-BIOS: no data`,
  coloured; it opens itself once when a port is busy), and *Value formatting* (mapping, scaling, substring) is collapsed too,
  opening by itself when one of them is in use.
- **A rejected value says why**: under the field, in red, e.g. `Enter a whole number, 0 or more`, `Must be greater than 0`
  (increment per tick), `Must not be smaller than Range min`, `Must differ from Input min` (scaling), `Use 0 to 4 decimals`. The
  rules that involve two fields are re-checked when either one changes.
- **A lookup fill shows what it changed**: the result lists the fields it filled (`Changed: Module, Control, ...`) and those
  fields flash in the form; the page scrolls to the first one only when it is out of view. A mode selector fill flashes the
  options list.

## Languages

The action names are translated into 14 languages (the generated `<language>.json` files). The **settings page** (Property
Inspector) is available in English, **Traditional Chinese** (`zh_HK`) and **Simplified Chinese** (`zh_CN`, converted from the
Traditional text, including the usual mainland terms such as `数据`, `端口`, `控件`; it has not been reviewed by a native
speaker). The language is the one StreamDock reports; any other language shows English. A text without a translation is
always shown in English, never blank. The SDK's own auto-translation is not used.

Adding a language: `propertyInspector/knob/i18n-zh.js` holds the texts as `English text: translation` (keys are the texts of
`index.html` with spaces collapsed, or the strings passed to `t('...')` / `tx('...')` in the scripts; `{name}` is replaced by a
value). Register a dictionary as `I18N_TEXT.<language code>`. The tests fail when a text is missing a translation, when a
translation drops a `{variable}`, or when a translation is left over for a text that no longer exists.

## Install

Either double-click `release/com.dcsinterface.streamdock.knob.sdPlugin` (a ZIP installer), or copy the folder
`com.dcsinterface.streamdock.knob.sdPlugin` (without `plugin/node_modules`) to
`%APPDATA%\HotSpot\StreamDock\plugins\` and **restart StreamDock once**. The actions appear under the category
*DCS Interface Knob* when you select a knob on the N4 Pro.

Requirements: StreamDock >= 3.10.188.226 (built-in Node 20), DCS-ExportScript installed as described upstream.

## DCS connection and the port conflict (important)

Defaults: listen `127.0.0.1:1726` (DCS state), send to `26027` (commands, the ExportScript listener). Change them in the
*DCS connection* panel of any action.

Commands are plain UDP sends, so they work next to the original plugin. **Receiving is different:** the original
plugin's exe binds UDP 1725 (the Ikarus port in `Config.lua`). On Windows a unicast datagram sent to two sockets bound
to the same port is delivered to only one of them, so this plugin listens on its own port, 1726.

DCS-ExportScript can feed both ports at once using its built-in D.A.C. output, with no change to `Tools.lua`
(`ProcessArguments` sends every argument to the Ikarus target and to each `DAC[n]` target, each with its own
change cache; `R` resets both). In `Saved Games\DCS\Scripts\DCS-ExportScript\Config.lua`:

```lua
ExportScript.Config.IkarusPort     = 1725   -- original DCS Interface plugin (unchanged)
ExportScript.Config.DACExport      = true
ExportScript.Config.DAC[1].Host     = "127.0.0.1"
ExportScript.Config.DAC[1].SendPort = 1726   -- this plugin
```

Restart DCS after editing. Limit: values computed by a module's custom Lua functions (for example the F-14 fuel,
altitude and clock gauges) are only sent to the Ikarus target, because the modules' DAC functions are empty. Plain
cockpit arguments (switch positions, lamps, knob positions) go to both.

Without state the rotary still works: it tracks its own value (starting at *Range min*), but cannot follow changes
made with the mouse in the cockpit.

The panel shows live status (listening / no data / port busy), can resend the DCS state (`R`), and lists the values it
has received, which helps checking IDs.

## ID Lookup and auto-fill

Open **ID Lookup (auto-fill)** at the top of any action's settings.

- The DCS install path is read from the registry (`HKCU\Software\Eagle Dynamics\DCS World`) and remembered; edit it
  and press *Update* if you use another install.
- The module list shows every `Mods\aircraft` folder that has a `clickabledata.lua`. If DCS is running with
  ExportScript, the module for the loaded aircraft is selected automatically.
- Search by hint, element name, device, button ID, DCS ID or seat (two-seaters show `pilot` / `RIO`).
- Select a row, then:
  - **Rotary**: *Auto fill rotation* sets Device ID, Button ID, DCS ID, increment per tick (from the click value) and
    min / max (from the limits), plus the label. *Use as press command* fills the optional press command.
  - **Push**: *Auto fill press command* sets IDs, the press value and the release value (the other end of the range).
  - **Switch**: *Auto fill switch* finds the +/- rows of the same element for the two values and uses the element's
    DCS ID as the state monitor.
  - *State / lamp ID* and *Value DCS ID* fill the display monitors from the row's DCS ID.

How it works: unlike the original plugin (which runs Lua 5.4 inside its exe), this plugin runs the module's
`clickabledata.lua` in a JavaScript Lua VM ([fengari](https://github.com/fengari-lua/fengari)) with a small mock of the
DCS scripting environment (`plugin/extract_clickabledata.lua`, adapted from the upstream script). Compared with the
upstream script it also provides `get_sim_plugin_path` and variant names for Heatblur's F-14 (`F14` is offered as
F-14B and F-14A-135-GR, `F14BU` as F-14BU), matches the install path as plain text (paths such as
`Program Files (x86)` work) and reports seats. Output matches the original script row for row on A-10C, FA-18C and
F-14B/BU. Modules without clickable cockpit data (FC3 aircraft and similar) show an error message.

## DCS-BIOS source

Each action has a **Data source**: *DCS-BIOS* (control names such as `PLT_LIGHT_INTENT_INSTRUMENT`, the default for new
actions) or *DCS-ExportScript* (Device / Button / DCS IDs, as above). An action saved before DCS-BIOS support existed
has no stored source: if it carries ExportScript IDs it stays on ExportScript, otherwise it uses DCS-BIOS.

- **Receive**: the multicast export stream `239.255.50.10:5010` (several programs can listen at once, so there is no
  port conflict with the original plugin). Whole datagrams are processed (DCS-BIOS 0.11 may send up to 1460 bytes; the
  original plugin's exe reads at most 1024 per datagram and drops larger ones, which only matters for the first frames
  of a mission). Values are kept in a persistent memory image and are not cleared by partial aircraft-name frames.
  Measured with a live DCS-BIOS 0.11.7 / F-14BU session: the original plugin's exe clears its whole state whenever
  the aircraft name it reads differs from the last one, and DCS-BIOS 0.11 only sends the name words once every 6
  frames, so the exe cleared its state ~1 frame in 3 and a monitored value was readable in only ~1.5% of frames.
- **Send**: text commands to UDP `7778`, one per line.
- **Rotary**: selectors (`fixed_step`) send `INC` / `DEC` per tick, so the knob never needs to know the current value;
  analog dials (`variable_step`) send `+N` / `-N`; *Wrap around* sends absolute positions (`set_state`) that wrap at
  the ends. **Push / Switch** send the arguments you choose (`1` / `0`, or `TOGGLE`).
- **Spring-return dials** (*Dial type*, rotary only): some cockpit controls rest in the middle and spring back, such as
  the F-14 radio frequency thumbwheels (`PLT_UHF1_*_DIAL`, `RIO_VUHF_*_DIAL`: positions `DOWN` / `OFF` / `UP`, 0 / 1 / 2).
  `INC` would leave them pushed to `UP`, where they keep stepping the frequency until something returns them. With
  *Automatic* (default; it recognises the `DOWN` / `OFF` / `UP` pattern) or *Spring-return*, every tick sends the end
  position and, 60 ms later, the middle position again; several ticks become several clicks 160 ms apart (queued, never
  overlapping, at most about 2.5 s ahead), and the release is sent even if the page changes in between. *Normal* forces
  plain `INC` / `DEC`. Other three-position switches that stay where they are (for example `ON` / `OFF` / `TNG`) are not
  affected unless you choose *Spring-return*. Setting: `bios_spring` (`auto` / `on` / `off`).
- **Display**: the value comes from the control's output (`address` / `mask` / `shift_by` in the stream); selector
  positions are shown by name (`OFF`, `TEST`, ...), text displays as text, and a *state control* drives the lamp.
- **DCS-BIOS Lookup (auto-fill)**: reads `Saved Games\DCS*\Scripts\DCS-BIOS\doc\json` (found automatically; the newest
  one is used), selects the module of the aircraft in the stream (`AircraftAliases.json`, so `F-14BU` -> `F-14`),
  and fills module, control, step size and press arguments from the control's interfaces. Controls without inputs
  (gauges, lamps) are refused for commands and can be used as state or value controls.
- **Detect from cockpit** (in the DCS-BIOS Lookup): pick the module, press the button, leave the cockpit alone for about
  1.5 s (words that change by themselves, such as clocks and gauges, are learnt and ignored), then operate the control in
  DCS. The controls whose output changed are listed (those with inputs first, with the change such as `0 -> 2 (NAV)`);
  clicking one selects it like a click in the list, and the fill buttons work as usual. It listens for two minutes at most
  and needs a running mission. Backend: `plugin/bios-detect.js`.
- **Range bar** (rotary and increment key): *Show the range bar* (`show_bar`, on by default) can switch the bar under the
  value off.
- The *DCS connection* panel shows DCS-BIOS status (aircraft, packets, largest packet). It can only receive while a
  mission runs and `Scripts\DCS-BIOS\BIOS.lua` is loaded from `Export.lua`. The DCS-BIOS Hub is not needed.

Known DCS-BIOS issue seen on the F-14 module (0.11.7, and again in 0.11.9 with `RIO_TACAN_COMAND_IND`,
`PLT_SWEEP_POS`, `RIO_DDD_RANGE_ROLLER`, `RIO_TID_STEER_ROLLER` and the fuel totals `PLT_FUEL_TOTAL_DISP` /
`RIO_FUEL_TOTAL_DISP`; 0.11.7 also had `PLT_MIRROR_*`, `RIO_MIRROR_TOP`, `RIO_TCS_FOV`): a few controls produce values
outside their range and flood `DCS-BIOS.log`; their values are not usable.

## ExportScript module for the F-14BU

ExportScript opens `ExportsModules\<aircraft name>.lua`. DCS reports `F-14BU`, which the ExportScript package does not
ship, so nothing was exported for that aircraft (`Export.log`: `Unknown Module Name: F-14BU`). A `F-14BU.lua` made from
`F-14B.lua` plus the 158 cockpit arguments that the current Heatblur F-14BU `clickabledata.lua` has and `F-14B.lua`
lacks fixes this (`F-14B.lua` itself misses 50 of the F-14B's arguments). The repository's
`tools/make-exportscript-module.js` creates such a file from your own `F-14B.lua` and DCS installation:
`node tools/make-exportscript-module.js --dry-run` first, then without `--dry-run` (it never overwrites). Restart DCS
afterwards; `Export.log` then shows `File Path: ...\F-14BU.lua`.

## Not ported

- The original plugin's DCS-BIOS *button action UI* (control reference window); the DCS-BIOS source above replaces it.

## Development and tests

Needs Node 20 (`cd plugin && npm install`).

- `npm test` - unit tests for the ported logic, the DCS-BIOS stream parser and docs loader, checks of the repository
  (translations, shared defaults, no control characters), plus integration tests of the real plugin process against a fake
  StreamDock (WebSocket), a fake ExportScript (UDP) and a fake DCS-BIOS (multicast stream, command port). The files are in
  `plugin/test/` (`run.js` runs them; `integration/` has one file per feature). `PLUGIN_ENTRY=build/index.js npm test` tests
  the bundle.
- `node tools/sim/sim.js` (repository root) - a browser simulator of the StreamDock host to look at the settings page and the
  key / knob image (see `tools/sim/README.md`); not part of the tests.
- `npm run bundle` - single-file backend in `plugin/build` (StreamDock's Node has no `ws` / `log4js`).
- `npm run package` - writes `release/<name>.sdPlugin` from the bundle.
- `npm run build` - bundle + install into the StreamDock plugins folder (kills the running plugin process).

Not verified on real hardware: how the N4 Pro reports knob image size (the screen falls back to 176x112 SVG scaled by
the host) and the exact `touchTap` behaviour of your firmware.
