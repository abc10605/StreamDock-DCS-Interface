# Why the original plugin's DCS-BIOS button shows almost no values with DCS-BIOS 0.11

Findings about `enertial/streamdeck-dcs-interface` (the original plugin, `streamdeck_dcs_interface.exe`) measured on
Windows with DCS-BIOS 0.11.7 and the Heatblur F-14BU. This plugin avoids the problem by keeping its own persistent
memory image of the stream (`plugin/bios.js`); nothing here is needed to use it.

## Symptom

A DCS-BIOS button of the original plugin (title monitor on `PLT_LIGHT_INTENT_INSTRUMENT`, address 4638, mask 3840,
shift 8) shows the value for a single frame every few seconds and is blank otherwise. A lamp (image state) monitor on
the same control flickers 1 -> 0 in the same rhythm. A string monitor on the aircraft name alternates between a
truncated name and an empty string several times per second.

## Measurements

The original exe was started against a fake StreamDock while a real F-14BU mission was running, and the multicast
stream `239.255.50.10:5010` was captured at the same time.

- Steady-state datagrams are small (66 to 132 bytes, one frame per datagram, ~26 frames/s). The 1024-byte receive
  buffer of the exe (`DcsBiosProtocol::update_simulator_state`, `MAX_UDP_MSG_SIZE`) drops larger datagrams whole on
  Windows, but DCS-BIOS 0.11 only produces those at the start of a mission, so this is not the cause.
- DCS-BIOS 0.11 sends only changed words plus two "autosync" words per module per frame (`BIOSStateMachine`,
  `MemoryMap:autosyncStep`). The 12 words of `_ACFT_NAME` (address 0x0000, 24 bytes) therefore appear in only about
  one frame in six (109 of 651 captured frames).

## Root cause

At the end of every frame the exe runs `DcsBiosProtocol::monitor_for_module_change()`: it reads `_ACFT_NAME` from its
stored state and, when the name differs from the last one, replaces the **whole stored state** by the data of the
current frame (`get_data_by_address_updated_this_frame()`). That worked with older DCS-BIOS versions that resent
everything every frame. With deltas the name is read while only some of its words are present, the state is wiped,
and the cycle repeats: every monitored value is readable only in the frame that happens to carry it.

Port of the exe's algorithm replayed over the 651 captured frames:

| Stream | State wipes | Frames where the monitored value is readable |
|---|---|---|
| as sent by DCS-BIOS 0.11.7 | 218 | 1.5 % |
| same frames, all name words added to every frame | 1 | 79.7 % (the rest: not yet re-sent after joining) |

## Possible workaround on the DCS-BIOS side (not applied anywhere)

Resend the whole aircraft name in every frame, e.g. in `Scripts\DCS-BIOS\lib\BIOSStateMachine.lua`,
`BIOSStateMachine:queue_module_data`, replace the two `module.memoryMap:autosyncStep()` calls by

```lua
local autosync_steps = 2
if module == self.metadata_start then autosync_steps = 12 end -- the aircraft name is 12 words
for _ = 1, autosync_steps do
	module.memoryMap:autosyncStep()
end
```

This is valid for the DCS-BIOS protocol (values may always be resent) and costs about 50 bytes per frame. It was
validated only offline (the replay above); it was not run inside DCS, and a DCS-BIOS update overwrites the file.

## Other limits of the original exe

- DCS-BIOS commands and the ExportScript receive port are fixed in code (`StreamdeckInterface.cpp`), the DCS-BIOS
  multicast group and ports cannot be configured.
- The ID Lookup runs the module's `clickabledata.lua` in a minimal mock of the DCS scripting environment. Heatblur's
  F-14 needs `get_sim_plugin_path` and variant names in `get_aircraft_type()`; without them the lookup fails
  (`attempt to call a nil value (global 'get_sim_plugin_path')`). `plugin/extract_clickabledata.lua` in this repository
  contains both.
