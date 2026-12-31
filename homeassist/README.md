# Glance for HA

For [Home Assistant](https://www.home-assistant.io), but not affiliated with or endorsed by it.

Puts up to six Home Assistant entities on the BUSY Bar, one per page: the name, the state with its unit, and a
coloured pixel icon for the kind of entity. Turn the wheel to flip pages. Press OK to toggle a light, switch,
fan or cover, lock or unlock a lock, or run a scene or script, without opening the HA app.

![lock](design/screenshots/device-lock.png)
![thermostat](design/screenshots/device-thermostat.png)
![setup](design/screenshots/setup.png)

## Setup

1. **URL:** your Home Assistant address as the bar can reach it, e.g. `http://192.168.1.10:8123`, or your
   Nabu Casa / reverse-proxy `https://...` URL. Use the IP address: `homeassistant.local` (mDNS) may not
   resolve on the bar. If it can't, the screen says `Can't reach HA (.local? use IP)`.
2. **Token:** in Home Assistant open your profile, then *Security*, then *Long-lived access tokens*, then
   *Create token*. Paste the token (about 183 characters) into the **Long-lived access token** setting. It is
   stored as a sensitive (masked) setting.
3. **Entities:** up to 6 entity ids, comma-separated, e.g.
   `light.desk,sensor.outdoor_temperature,climate.living_room,lock.front_door,person.matt,scene.movie_night`.
   The default is `sun.sun`, which exists in every HA install, so you see something as soon as URL and token
   are set. Find ids in HA under *Settings > Devices & services > Entities*.

Enter all three in the bar's web page (`http://<bar-ip>` > **Apps**). Until then the bar names the next missing one
(`Add your server URL`, `Add an access token`, `Add entity ids`) and shows a QR code for that page on its back
display. Changes apply within a few seconds.

## Controls

| Control | Action |
|---|---|
| Encoder | previous / next entity (an entity is re-read when you land on it, if its data is older than 5 s) |
| OK (short) | primary action for the entity (table below). Unlocking and garage doors ask for a second OK within 4 s. Entities without an action show `Nothing to toggle`. |
| Start (short) | runs scenes, scripts and buttons; on any other entity, refreshes now |
| Back (short) | quit |

| Domain | Shows | OK does |
|---|---|---|
| `light` | On/Off, brightness % | `light.toggle` |
| `switch`, `input_boolean`, `automation`, `siren`, `humidifier` | On/Off | `<domain>.toggle` |
| `fan` | On/Off, speed % | `fan.toggle` |
| `cover` | Open/Closed/Opening/Closing, position % | `cover.toggle` (garage/gate/door covers ask for confirmation) |
| `lock` | Locked/Unlocked/Jammed | `lock.unlock` (asks for confirmation) / `lock.lock` |
| `scene` | Activate | `scene.turn_on` (also Start) |
| `script` | Run/Running | `script.turn_on` (also Start) |
| `button`, `input_button` | Press | `<domain>.press` (also Start) |
| `media_player` | track title when playing, else state | `media_player.media_play_pause` |
| `sensor` | value + unit; icons for temperature (coloured by temperature), humidity, power/energy, battery (red below 15 %), illuminance, others | none |
| `binary_sensor` | door/window: Open/Closed; motion/occupancy: Detected/Clear; moisture, smoke/gas/problem, connectivity | none |
| `climate` | current temperature, `>target` in the mode colour (flame = heat, snowflake = cool) | none |
| `person`, `device_tracker` | Home / Away / zone name | none |
| `sun` | Up/Down, next sunset/sunrise time | none |
| `input_number`, `number`, `counter`, `weather`, `alarm_control_panel`, anything else | state (+ unit) | none |

After OK, the predicted new state shows dimmed right away (`Off`, `Unlocking`, `Opening`). The app then calls the
service and re-reads the entity after 0.6 s and 2.5 s (covers and locks: 0.7 s, 3 s and 8 s) to confirm. If the
call fails, the old state comes back and a red toast says why.

## Settings

| Setting | Default | |
|---|---|---|
| Home Assistant URL | *(empty)* | `http://<ip>:8123` or an https URL. A missing `http://` is added and a trailing `/api` is removed. |
| Long-lived access token | *(empty, sensitive)* | up to 255 characters |
| Entities | `sun.sun` | up to 6 ids separated by commas or spaces (255 characters max) |
| Refresh every (seconds) | 10 | 5-120 |
| Confirm locks and garage doors | on | second OK needed to unlock, or to open/close a garage/gate/door cover |

## Data source

The Home Assistant REST API with a Bearer token:

- `GET /api/states/<entity_id>` per entity (0.5-2 KB each). All entities are read once at start. After that,
  each refresh reads the entity on screen plus one background entity in turn, so there are at most 2 requests
  per interval and every page stays reasonably fresh.
- `POST /api/services/<domain>/<service>` with `{"entity_id": ...}` for actions.

Only friendly name, state, unit, device class and a few numeric attributes (brightness, temperatures,
position, percentage) are kept. Names and states are folded to ASCII. `°` is drawn as a pixel glyph, `µg/m³`
becomes `ug/m3`.

## Errors

| Screen | Meaning |
|---|---|
| `Token rejected` / `Check the token in settings` | HTTP 401/403 |
| `Can't reach HA` + the address | network error (wrong IP, HA down, bar offline) |
| `HA timed out` | no answer within 8 s |
| `HA error 500` | server error |
| `Unknown entity` (red, `?` icon) on one page | that entity id doesn't exist (404). The other pages keep working. |
| amber page dot | the last refresh failed. The page shows the last known state. |

Errors back off (5 s, then doubling up to 10 min) and recover by themselves. Start forces a retry.

## Limitations

- Polling, not live updates: the HA WebSocket API needs a persistent connection, which the bar's fetch
  (5 s inactivity timeout, no WebSockets) can't hold. State changes made elsewhere show up within one refresh
  interval for the visible entity, and within (number of entities - 1) intervals for the others.
- No brightness, colour, temperature-setpoint or cover-position control: only the single primary action.
- Up to 6 entities, because of the 255-character limit of one string setting.
- `.local` hostnames may not resolve. Self-signed HTTPS certificates won't validate against the firmware's CA
  bundle, so use plain `http://` on the LAN, or a publicly trusted certificate.
- Not tested against a real Home Assistant instance. It was developed against the documented REST API and the
  simulator in `test/mock-ha.mjs`.

## Development

```sh
npm run typecheck && npm run build
node ../emulator/emu.mjs . --mock test/mock-ha.mjs --set base_url=http://ha.mock:8123 --set token=mock-token \
  --set entities=light.living_room,climate.thermostat,lock.front_door,cover.garage_door,scene.movie_night \
  --script "wait:1500,ascii,ok,wait:1500,ascii,cw,ok,ok,wait:4000,ascii,back,wait:300"
```

`test/mock-ha.mjs` simulates about 20 entities across all supported domains, checks the token
(`mock-token`, anything else gives 401), returns 404 for unknown entities, and changes state on service calls,
including `opening`/`locking` phases. `HA_MOCK=slow|error500|dropout` simulate a timeout, a server error, and a
server that dies after the first reads. Any host containing `unreachable` fails like a dead LAN address.
