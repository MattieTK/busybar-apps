# BUSY Bar apps

Thirteen apps for the [BUSY Bar](https://busy.app), the emulator they are tested in, and the small TypeScript kit they
share. They run on the bar itself (JavaScript, no cloud account), and every one has run on a real bar.

| App | id | What it does | Data |
|---|---|---|---|
| [Ticker](ticker/) | `gg.tk.ticker` | Crypto and stock prices with a 24h graph | CoinGecko, Yahoo, CNBC |
| [Countdown](countdown/) | `gg.tk.countdown` | Days until your events, with a celebration at zero | none, works offline |
| [World Clock](worldclock/) | `gg.tk.worldclock` | Your team's cities with work hours, day and night | none, works offline |
| [Bar Dash](bardash/) | `gg.tk.bardash` | An endless runner for a 72×16 screen | none |
| [Notify](notify/) | `gg.tk.notify` | [ntfy](https://ntfy.sh) push messages; Start sends "seen" back | ntfy |
| [Glance for HA](homeassist/) | `gg.tk.homeassist` | Home Assistant: entity states and toggles | your own Home Assistant |
| [Now Playing](nowplaying/) | `gg.tk.nowplaying` | The current track with an equalizer | ListenBrainz or Last.fm |
| [Scores](scores/) | `gg.tk.scores` | Live scores in team colours, 15 leagues | ESPN |
| [Agile Prices](agile/) | `gg.tk.agile` | Octopus Agile electricity prices and the cheapest time to run things | Octopus Energy |
| [Transit](transit/) | `gg.tk.transit` | Next London departures in line colours, with walking time | TfL |
| [Follower Count](followers/) | `gg.tk.followers` | GitHub, Bluesky, Mastodon, YouTube and npm counters | their public APIs |
| [NET Cloud](netcloud/) | `gg.tk.netcloud` | Cloudflare's share price next to an orange cloud | Yahoo |
| [Speed Test](speedtest/) | `gg.tk.speedtest` | Download, upload and ping, measured by a helper on your computer | Cloudflare |

Each folder has a README with controls, settings, data source and limits, and screenshots in `design/screenshots/`
(`device-*.png` are captures from a real bar).

What each app sends, and to whom, is in [PRIVACY.md](PRIVACY.md). `catalog/` in each folder is its listing for the
BUSY Apps Catalog.

## Entering settings

On the bar itself you can only change switches, numbers and lists. Text (usernames, API keys, stop names) is typed
in the page the bar serves: open `http://<bar-ip>` (USB: `http://10.0.4.20`) > **Apps** > the app. Apps that can't
work without such a value (Now Playing, Follower Count, Transit, Glance for HA) say what is missing, and show a QR
code for that page on the back display. Changes apply within a few seconds while the app runs.

## Run them

```sh
cd <app>
npm install
npm run build                                         # dist/<id>.tgz
npx busy-cli app install --addr <bar-ip>              # over Wi-Fi (USB: no --addr)
npx busy-cli app run --addr <bar-ip>
```

Over Wi-Fi, enable **Network → HTTP API → Over Wi-Fi** in the bar's web UI. The bar's address is on its
back display while one of the setup screens is up.

## Emulator

```sh
node emulator/emu.mjs <app>                 # virtual BUSY Bar at http://localhost:7272 (keyboard + mouse wheel)
node emulator/emu.mjs <app> --script "wait:2000,cw,ok,shot:x.png,ascii,back"   # headless
node emulator/emu.mjs <app> --set key=value --offline --mock mock.mjs
node emulator/emu.mjs <app> --script "wait:1000,shotback:b.png,set:username=x,wait:5000,takeover:2000,wait:7000,ascii"
node emulator/test/calibration.test.mjs     # rasterizer vs pixels captured from the real device
```

- Renders with the firmware's own bitmap fonts (parsed from the LVGL `.font` files) and the firmware's placement
  rules. Calibrated against `/api/screen` captures; 7 hardware fixtures pass.
- Runs the app's bundled `main.js` in a sandbox with only the globals the firmware's JerryScript runtime has. It
  enforces the JS-app endpoint allowlist and validates draw requests the way the device does (ASCII-only text,
  colour formats, implicit z-order).
- Animations and stock `.image` assets show as placeholders, and heap limits aren't enforced.

## Firmware behaviours found along the way

These are documented in [kit/README.md](kit/README.md). The kit handles them for you:

- `/api/screen` returns base64 raw pixels, not BMP: front = BGR888 72×16, back = 4-bit grey 160×80 with the left
  pixel in the low nibble (added to [#1063](https://github.com/busy-app/busybar-firmware/issues/1063)).
- Every API response pads `Content-Length` with trailing spaces. That's legal HTTP, but **Node 26's built-in `fetch`
  (undici 8) misparses it and fails on every endpoint** ([nodejs/undici#6135](https://github.com/nodejs/undici/issues/6135));
  Node 24, `node:http` and curl work. Use Node 24 (as busy-tools requires).
- Text must be printable ASCII. One `é` or `°` makes the whole draw request fail with 400.
- A text element with `width` becomes a box of that width, with the text left-aligned inside it, whatever the `align`
  ([#1142](https://github.com/busy-app/busybar-firmware/issues/1142)).
- Elements without `z_index` get an implicit z of 0, 10, 20… counted **per request** (`api_display.c`), then
  sorted with unstable `qsort`. Diffed frames therefore reorder layers unpredictably. The kit gives every element
  a stable explicit z. Reported as [#1141](https://github.com/busy-app/busybar-firmware/issues/1141).
- The firmware `countdown` element uses the `superscript` font and ticks on-device with no requests.
- Another app's drawing is only replaced by a strictly higher priority (equal gets a 409), and taking the screen
  wipes the previous app's elements without telling it. The kit notices within 5 s and redraws.
- `stock_path` only uses the file name after the last `/` (e.g. `shared/calendar_event_starts.snd`).
- JS runtime: no `URLSearchParams`, `TextEncoder`, `atob`/`btoa` or `Intl`; `AbortController` is a stub; fetch
  bodies are parsed into the app heap (128 KiB default) with a 5 s inactivity timeout. `res.arrayBuffer()`
  keeps the bytes outside that heap (Transit uses it for busy stops), but slows down with size: 200 KB takes 2 s. Don't use
  `res.body.getReader()`: up to firmware 1.6.2 the bar can crash when it cleans up a finished reader
  ([#1229](https://github.com/busy-app/busybar-firmware/issues/1229)).
- Plain HTTP downloads fail with "socket error" about one time in four on firmware 1.6.2; HTTPS didn't in 14 tries.
- Running out of heap takes down every JS app, not just yours, until the bar is restarted. The emulator doesn't
  enforce the heap size; BUSY's own desktop emulator does, and logs each app's peak when it closes. Check anything
  that holds big strings there first. Peaks on 2026-12-30 were 58-128 KB.
- The build's font-maps plugin only bundles metrics for `font: "<literal>"` occurrences in `src/`, so computed
  fonts must be registered with `registerFontMaps()`.

## Layout

```
emulator/   pixel-accurate emulator + hardware calibration fixtures
kit/        shared TypeScript kit (copied into each app's shared/), developer guide, scaffolder
tools/      bbshot.mjs (real-device screenshots), make-icon.mjs, serve-mock.mjs (serve an emulator mock on the LAN)
<app>/      one busy-tools project per app
```

## Licence

[MIT](LICENSE). The fonts in `emulator/fonts/` come from the BUSY Bar firmware and are under the
[SIL Open Font License 1.1](emulator/fonts/OFL-1.1.txt) (© 2021 TakWolf, © 2024-2026 Flipper FZCO; LanaPixel © 2020-2023
eishiya). These apps are not made by or affiliated with BUSY, Flipper or the services they show. They were built with
AI help (Claude).
