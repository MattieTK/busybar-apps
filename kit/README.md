# BUSY Bar app kit — developer guide

Everything learned while building these apps, verified against a real BUSY Bar (firmware 1.3.1 to 1.6.2, HTTP API 27.14.0 to 29.1.0)
and the [firmware sources](https://github.com/busy-app/busybar-firmware).

## Layout

```
busybar-apps/
├── emulator/         pixel-accurate BUSY Bar emulator (node emulator/emu.mjs <app-dir>)
├── kit/
│   ├── new-app.sh    scaffold an app + copy the shared kit into it
│   └── shared/       copied into every app's shared/ (imported as @shared/*)
├── tools/bbshot.mjs  screenshot a real device: node tools/bbshot.mjs out.png --addr <bar-ip> [--ascii]
└── <app>/            one folder per app (busy-tools project; src/main.ts is the entry)
```

Scaffold: `./kit/new-app.sh <dir> gg.tk.<name> "<Name>" "<description>"` (run from `busybar-apps/`).
Re-run it any time to refresh `shared/` from the kit (it never touches `src/`).
**Do not edit an app's `shared/*.ts` kit files** — they are overwritten. Put app code in `src/`.

## The look

`shared/look.ts` holds what the apps have in common: a full-screen `backdrop()` in a `tint()` of the colour of what is
shown, with the data itself as its graph, a small label at `LABEL_Y` and one big value at `VALUE_Y`. The backdrop is a
full-screen bitmap, sent only when it changes: put nothing in it that moves several times a second. `toast()` answers
button presses. Every screen of an app should draw a backdrop, except the loading spinner, which matches the firmware's.

## Develop / test loop

```sh
cd <app> && npm run typecheck                         # must pass
cd .. && node emulator/emu.mjs <app> --script "wait:2500,ascii,shot:/tmp/x.png,cw,wait:300,ascii,ok,start,back,wait:300"
node emulator/emu.mjs <app> --set key=value --offline --mock mock.mjs --script "..."
node emulator/emu.mjs <app>                            # interactive web UI on http://localhost:7272 (--port N)
```

- Script steps: `wait:<ms>`, `ok`, `start`, `back`, `cw`, `ccw` (short presses / encoder clicks), `long:<key>`,
  `press:<key>`, `release:<key>`, `shotback:<file.png>` (back display), `set:key=value` (edit a setting while running),
  `takeover:<ms>` (another app takes the screen), `shot:<file.png>`, `ascii` (prints the screen; `#` bright, `+` mid, `-` dim).
- Exit code is 1 on an uncaught exception / unhandled rejection. The summary line shows draws, API calls, remote calls.
- `--mock <file.mjs>`: `export default (url, {method, headers, body}) => Response | plainObject(json) | null(pass-through)`.
  Use it to test error states, rate limits, and services you have no account for.
- Settings default to `src/appmeta/settings.json` defaults; override with `--set`.
- The emulator rasterizes with the firmware's own fonts and was calibrated pixel-for-pixel against the device.
  Animations (`.anim`) and stock `.image` files are drawn as placeholders — prefer PNGs in `src/images/`
  or XPM via `Pixels` so the emulator shows them.
- Real device (only if asked): `npm run build && npx busy-cli app install --addr <bar-ip> && npx busy-cli app run --addr <bar-ip>`.

## Hardware & display

- Front display: **72 × 16 RGB LEDs**. Back display: 160×80, 16 greys; pass `display: "back"`
  to a `Frame` builder. The firmware's status bar covers x ≥ 148. With nothing drawn there it mirrors the front.
- Controls: encoder wheel (`encoder`, `delta` ±1), encoder press (`ok`), big red `start` button, `back` button.
- Events: `press`, `release`, `short`, `long`, `repeat` for buttons. **Use `short` for taps**, `long` for holds.
- **Back short = quit** (convention in every app). **Long Back is reserved** by the firmware (force-quit) and never delivered.
- Colours are `#RRGGBBAA`. Black is "off" (LEDs) — dark colours look dim, not grey. Use saturated colours.

### Fonts (name → pixel facts)

| font | cap height | line box (ascent/descent) | notes |
|---|---|---|---|
| `tiny` | 4–5 | 5/-1 | very small, uppercase-ish |
| `small` | 5 | 7/-2 | the workhorse for 2-line layouts |
| `normal` | 7 | 9/-2 | |
| `condensed` | 7 | 9/-2 | narrower `normal` |
| `bold` | 7 | 9/-2 | |
| `large` | 9 | 11/-2 | |
| `extra_large` | 10 | 12/-2 | **uppercase only** (lowercase renders as caps) |
| `global` | 7 | 8/-3 | Lana Pixel, wide charset |
| `superscript` | 5 | 9/-2 | blocky digits; the firmware countdown uses it |

Text placement (calibrated): the text box is `textWidth × (ascent − descent)`; with default `top_left`, `y` is the
top of the box and glyph tops sit at `y + ascent − capHeight` (e.g. `small` at y=0 has caps on rows 2–6; `normal` at
y=0 → rows 2–8). Anchors: `x − {0, ⌊w/2⌋, w}` for left/mid/right, same for top/mid/bottom.
Two lines of `small`: y=0 and y=8 (caps rows 2–6 and 10–14). Use `ascii` in the emulator to check pixel rows.

**Only printable ASCII** (0x20–0x7E) is accepted in text. One `é`, `°`, `€`, `’` makes the **whole draw request
fail with 400**. Run every network string through `ascii()` from `@shared/text`.

`width()` / `fit()` measure with the firmware metrics, but **the build only bundles metrics for fonts written as
`font: "<literal>"` in `src/`**. If a font name is computed, register it explicitly:
`import { registerFontMaps } from "@busy-app/busy-lib"; import { normal } from "@busy-app/busy-lib/fonts"; registerFontMaps(normal);`

### Elements (`Frame` builders in `@shared/frame`)

`text`, `rect` (fill solid/gradient, border, radius), `xpm` (pixel art from `Pixels`), `image` (PNG in `src/images/`,
path `"images/x.png"`), `countdown` (firmware-ticked timer to a unix time — free animation with no requests),
`stockAnimation` (e.g. `shared/spinner_front_8x8.anim`). Make your own looping effects (pulses, spinners) with
`tools/anim.mjs` → `encodeAnim()` into `src/animations/`, and draw them with `f.put({type:"animation", path, loop:true, …})`:
the firmware animates them with zero requests (see `netcloud/design/make-pulse.mjs`). The emulator plays app `.anim` files. Text with `width` clips — **and the text box becomes that wide with the text left-aligned inside it** (verified on hardware), so `align: "top_mid"` + `width` does not centre short text; only set `width` when the text overflows. Add `scroll` (px/minute, e.g. 900)
to marquee long text **on the device, without any requests**. `z` orders overlaps.

Stock assets (`stock_path`, the firmware uses only the file name after the last `/`):
- sounds: `shared/calendar_event_starts.snd`, `shared/calendar_reminder_ends.snd`, `shared/volume_change.snd`
- animations (72x16 unless noted): `shared/spinner_front_8x8.anim`, `meeting_72x16`, `on_air_72x16`, `coding_72x16`,
  `dnd_72x16`, `lunch_72x16`, `flow_72x16`, `wave_invitation_72x16`, `azuki_16x16`, `calendar_event_16x16` …
- images: `shared/dt_coffee.image`, `dt_heart_red.image`, `dt_football.image`, `dt_basketball.image`,
  `dt_emoji_happy.image`, `dt_moon_1.image`, `checkmark_front_8x8.image`, `error_front_8x8.image`, `info_front_8x8.image` …

## Runtime (JerryScript, not Node/browser)

Available: `console`, `fetch`, `Request`, `Response`, `Headers`, `URL`, timers, `localStorage`, `listen`, `Promise`,
`JSON`, `Date` (local time follows the device timezone).
**Not available:** `URLSearchParams` (use `qs()` from `@shared/net`), `AbortController` (stub only — use
`withTimeout()`), `TextEncoder/Decoder`, `atob/btoa`, `Intl` / `toLocaleString` formatting, `structuredClone`.
The emulator removes these too, so if it runs in the emulator it won't hit a missing global on the device.

- Heap: `heap_size_kib` in the manifest (default 128, max 512). The fetched body is buffered and parsed **into the
  JS heap** — keep remote responses small (aim < 40 KB; use API params to trim; raise heap to 256–512 if needed).
- Device fetch: 5 s inactivity timeout, max ~12 request headers, HTTPS works (firmware CA bundle).
- The app lives while a listener, timer or fetch is pending. Quit = release everything: use `Lifecycle` (owns timers +
  input listener; `stop()` is safe from the input handler) and `Screen.stop()`.
- Drawing: `Screen` keeps one request in flight and sends only changed elements (diffed by id). Call `paint()`
  whenever state changes. The device answers a draw in ~20–60 ms; games can do ~8–12 fps by keeping frames tiny
  (move a few `rect`s or one small `xpm`, not a full-screen bitmap every tick).
- `Screen` recovers by itself when another app takes the display, and retries every 1-5 s while draws are refused.
- Poll remote data on human time scales (`poll()` in `@shared/net` backs off on errors). Never tight-loop.
- Painting is slow on the bar: a full-screen bitmap takes 0.4 s or more to build, against 40 ms for a frame that reuses it.
  So keep the bitmap and put what moves with the wheel on top as a `rect` or a small `xpm` (see `agile/src/front.ts`).
  Use `Frame.bitmap()` for a big one on the back display: it does not keep a second copy.
- Parsing JSON takes many times its size in heap: 14 KB of it overflows the default 128 KiB. Read bigger answers in
  pieces, as `agile/src/tariff.ts` and `transit/src/stream.ts` do.
- Running out of heap stops **all** apps until the bar is restarted by hand. Check a new app's peak in BUSY's own
  emulator before it goes on a bar.
- `localStorage` persists small values per app (each `setItem` rewrites flash — keep writes rare).
- Settings: declared in `src/appmeta/settings.json` (types: boolean, integer, string (max_length ≤ 255, `sensitive`),
  enum, color, time, geolocation, group). Apps can only **read** them (`loadSettings()` in `@shared/settings`).
  **On the bar people can only edit booleans, integers and enums.** Strings, colours, times and locations are edited
  in the bar's web page (`http://<bar-ip>` > Apps) or over the HTTP API. So: prefer an enum where a list will do, and
  when a string is required, show `new Setup(app, screen, manifest.name, "Add your username")` from `@shared/setup`
  (front: what and where; back: QR code to the page).
  `watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); })` applies edits while the app runs;
  `reset()` puts the module-level state back to its initial values.
- Allowed device endpoints from apps: apps/settings (GET own), display/draw, display/brightness, audio/play,
  audio/volume, busy/* (GET/PUT: the BUSY focus timer snapshot), name, time*, wifi/status, version, status*, storage
  (sandboxed to /ext/data). Anything else is 403.

## App checklist

- [ ] `npm run typecheck` and `npm run build` pass; manifest `id` = `gg.tk.<name>`, `api_version` `27.12.0`.
- [ ] First frame appears immediately (loading state), errors render on screen (never a blank screen).
- [ ] Every setting is a list, number or switch, or has a setup screen when it is required text.
- [ ] Offline / API error / empty-config states handled and readable on 72×16 (`--offline`, `--mock`).
- [ ] Back (short) quits cleanly: the emulator prints `app exited (nothing keeps it alive)`.
- [ ] All network text goes through `ascii()`; numbers never truncated (shrink font instead).
- [ ] Controls are discoverable and consistent: encoder = browse, OK = primary action/toggle, Start = refresh/act.
- [ ] Icons: write `design/icon.json` and run `node tools/make-icon.mjs <app> <app>/design/icon.json` (8×8 colour front, 11×11 grey back).
- [ ] App README.md says what it does, its settings, controls, and data source.
