# NET Cloud

A bespoke BUSY Bar app that follows Cloudflare's stock (**NYSE: NET**) next to an orange pixel-art cloud.

![price](design/screenshots/device-price.png)
![year](design/screenshots/device-year.png)
![details](design/screenshots/device-details.png)

- **Left:** orange cloud (big orange cloud + lighter puff), with the ticker printed on it.
- **Right, top:** the range and the change over it (green/red).
- **Right, bottom:** last price (never truncated; drops the `$` or shrinks if it ever needs to).
- **Behind it:** the price over the chosen range, as a graph across the whole screen.
- A dot in the top left corner **breathes** to show the session: green = market open, amber = pre-market / after hours,
  off = closed. The pulse is a looping `.anim` the firmware plays on its own (no requests); regenerate it with
  `node netcloud/design/make-pulse.mjs`. The price shown is still the regular-session price.

## Controls

| Control | Action |
|---|---|
| Encoder | Chart range 1D → 5D → 1M → 1Y (the range label flashes in orange) |
| OK | Details: day low / high, a range bar with the price marked, session, day change |
| Start | Refresh now |
| Back | Quit |

## Settings

Text fields are edited in the bar's web page (`http://<bar-ip>` > **Apps**). Changes apply within a few seconds.

| Setting | Default | |
|---|---|---|
| Symbol | `NET` | Any Yahoo Finance ticker (the cloud stays orange) |
| Chart range | 1 day | Starting range |
| Blink LED on move (%) | 5 | Blinks the status LED (green/red) and brightens the cloud once when the daily move crosses ±N%. 0 = off |

## Data

Yahoo Finance v8 chart endpoint (keyless), ~8 KB per request. Refreshes every minute while the market is in any
session (pre, regular, after hours) and every 15 minutes when closed; retries after 2 minutes on errors.
Prices are delayed per Yahoo's terms; for personal use.

The cloud is original pixel art in the spirit of the Cloudflare mark — Cloudflare's logo is their trademark.
