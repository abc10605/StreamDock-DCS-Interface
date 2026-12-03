# Settings-page simulator

A small StreamDock host for checking the plugin and its settings page (Property Inspector) in a browser, without the
StreamDock app or the N4 Pro. It starts the real plugin (`plugin/index.js`, or `PLUGIN_ENTRY=build/index.js`), plays the
host's WebSocket side, and fakes DCS-ExportScript and DCS-BIOS over UDP. The settings page and the knob / key image are
shown side by side.

```powershell
cd com.dcsinterface.streamdock.knob.sdPlugin\plugin; npm install     # once (the simulator uses the plugin's ws)
node tools\sim\sim.js                                                  # then open the URL it prints
```

`http://127.0.0.1:38080/sim.html?kind=<action>&lang=<language>`

- `kind`: `rotary`, `push`, `toggle`, `selector`, `label`, `condition`, `keypush`, `keyswitch`, `keyincrement`, `keyselector`,
  `keylabel`, `keycondition`.
- `lang`: `en` (default), `zh_HK`, `zh_CN`: the language the host reports to the settings page.
- The buttons on the left send knob / key events; the boxes send a fake DCS packet (`Header*400=0.5`) and show what the fake
  DCS-ExportScript and DCS-BIOS received and the settings the page stored.
- `SIM_PORT` changes the web port (default 38080).

Handy for scripts (browser automation) too: `GET /__state` (stored settings, images, commands), `/__seed?kind=<k>&json=<settings>`
(start the next page load with those settings), `/__event?kind=<k>&name=<event>`, `/__dcs?data=<packet>`,
`/__biosframe?aircraft=F-14BU&w=<address>:<value>,...`.

The simulator uses the same UDP ports as the tests (36725, 36027, 35010, 37778): do not run both at once. A page that is
already open keeps its scripts: reload the frame after editing them.