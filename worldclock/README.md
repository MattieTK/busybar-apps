# World Clock

`gg.tk.worldclock`: the time in up to four cities for remote teams, with day/night and working
hours at a glance, on the BUSY Bar's 72x16 front display.

![pair](design/screenshots/device-pair.png)
![grid](design/screenshots/device-grid.png)
![single tokyo](design/screenshots/single-tokyo.png)
![single 12h mumbai](design/screenshots/single-12h-mumbai.png)

## What it does

Three views (OK cycles them):

- **Two cities** (default): each half shows its city's sky (day, dusk or stars), the city name, a `+1`/`-1` day
  marker (relative to the BUSY Bar's own date) and the time.
- **All cities**: a 2x2 grid of three-letter codes and times. The code's colour shows daylight (amber =
  day, orange = twilight, blue = night). A short amber line over the code means the city is a day ahead
  (`+1`); a line under it means a day behind (`-1`).
- **One city, large**: a big clock, the name, the weekday with its day marker, and a 24-hour timeline
  along the bottom (20 minutes per pixel). Its lower row shows night, twilight and day for that city
  today; the upper row is the city's working hours in green; a white tick marks now.

Times are coloured **green during working hours** (Mon-Fri, city-local, default 9-17), white while
people are probably awake, and dim blue at night (23:00-07:00).

Day/night comes from the sun's real elevation at each city's coordinates (a small solar almanac). So
it follows the seasons: Sydney at 19:30 is light in January and dark in July.

## Controls

| Control | Action |
| --- | --- |
| Encoder | Next / previous city (one-city view) or pair (two-city view, slides one city at a time) |
| OK (short) | Change view: one city → two cities → all cities |
| Start (short) | Switch between local times and UTC offsets (e.g. `UTC+5:45`) |
| Back (short) | Quit |

## Settings

| Setting | Default | Notes |
| --- | --- | --- |
| `city_1` | San Francisco | One of 30 options (see below) or "This BUSY Bar's time zone" |
| `city_2` | New York | Same list plus `(none)` |
| `city_3` | London | Same list plus `(none)` |
| `city_4` | Tokyo | Same list plus `(none)` |
| `clock` | `24h` | `24h` or `12h` (`2:05p` in the compact views, `2:05 pm` in the large one) |
| `view` | `pair` | View at launch: `single`, `pair` or `grid` |
| `work_start` / `work_end` | 9 / 17 | Working hours (whole hours, city-local, Mon-Fri). A start after the end wraps past midnight |

Cities (west to east): Honolulu, Anchorage, San Francisco/LA, Denver, Chicago, Mexico City, New York/Toronto,
Santiago, St. John's (-3:30), Sao Paulo, UTC, London, Lagos, Berlin/Paris/Madrid, Athens, Cairo,
Johannesburg, Istanbul, Moscow, Nairobi, Dubai, Mumbai/Delhi (+5:30), Kathmandu (+5:45), Bangkok,
Singapore, Shanghai/Beijing/Hong Kong, Tokyo/Seoul, Adelaide (+9:30/+10:30), Sydney/Melbourne, Auckland.
Firmware enums allow at most 32 options. The list has 30 cities, plus "This BUSY Bar" and "(none)".
Duplicate picks are shown once.

## How time is computed (no Intl on the device)

`src/zones.ts` stores each city's standard UTC offset and one of these DST rules, evaluated on the UTC
instant from `Date.now()`:

| Rule | Cities | Daylight time |
| --- | --- | --- |
| `us` | Anchorage, SF, Denver, Chicago, New York, St. John's | 2nd Sun Mar 02:00 → 1st Sun Nov 02:00 local |
| `eu` | London, Berlin, Athens | last Sun Mar 01:00 UTC → last Sun Oct 01:00 UTC |
| `au` | Adelaide, Sydney | 1st Sun Oct 02:00 → 1st Sun Apr 03:00 local |
| `nz` | Auckland | last Sun Sep 02:00 → 1st Sun Apr 03:00 local |
| `cl` | Santiago | Sunday after the 1st Saturday of Sep → same in Apr (00:00 local) |
| `eg` | Cairo | last Fri Apr 00:00 → last Thu Oct 24:00 local |
| none | everyone else (incl. Mexico City, Sao Paulo: no DST since 2022/2019) | — |

"This BUSY Bar" uses the device's own local time (`new Date()`, the device time zone).

`npm test` runs `test/dst.test.mjs` with plain node. It checks every rule's 2026 transitions one
minute either side, the half- and quarter-hour zones, and solar sanity cases. It also sweeps every city every 30 minutes
from 2025 to 2028 against node's IANA database: 2,103,918 checks, 0 failures.

## Data source

None. No network. Everything is computed on the device. The app repaints once a minute, aligned to the
minute boundary (`Lifecycle.aligned`). Each repaint sends only the elements that changed.

## Limitations

- The DST rules are today's rules. If a country changes its law, the table in `src/zones.ts` needs an
  update (as with any tz database).
- One city stands for each zone: "Chicago" is also right for Dallas, but Phoenix (no DST) and similar
  exceptions are not in the list.
- Working hours are Mon-Fri everywhere. Sun-Thu or Mon-Sat work weeks are not modelled.
- Day/night for "This BUSY Bar" (no coordinates) is guessed from the clock: day 07:30-19:00.
- The emulator and device both repaint on the minute. Seconds are not shown.
