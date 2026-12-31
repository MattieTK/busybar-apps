# Transit (`gg.tk.transit`)

Next departures for up to three London stops on the BUSY Bar, from the TfL Unified API. Each row is a
line badge in the official TfL colour, the destination (scrolling if long) and the minutes to go. With
your walking time set, departures you can no longer make are greyed out and the ones to **leave now**
for turn green; the board starts at the first train or bus you can still catch.

![rush hour tube](design/screenshots/rush-hour-tube.png)
![tube](design/screenshots/device-tube.png)
![line status](design/screenshots/line-status.png)

## Controls

| Control | Action |
|---|---|
| Encoder | Scroll departures (returns to the automatic position after 20 s) |
| OK | Next stop (shows the stop name for a moment) |
| Start | Line status for the lines at this stop, worst first; encoder browses lines; OK or Start closes (auto-closes after 45 s) |
| Back | Quit |

## Screen

- **Badge**: Tube lines (`BAK CEN CIR DIS H&C JUB MET NOR PIC VIC W&C`), Elizabeth line (`ELZ`), DLR,
  the six Overground lines (`LIB LIO MIL SUF WEA WIN`), Trams, IFS Cloud Cable Car, buses (route number on
  bus red). Northern is black on the map, which is "off" on LEDs, so it gets a white badge with black text.
- **Minutes**: `due` (amber, under 45 s), `3m`, `12m`, `1h`. Green = leave now (within 90 s of your walk
  time), grey = you can't make it.
- A marker in the last column shows the scroll position when there are more than two departures.
- An amber pixel bottom-right means the last refresh failed and the times are counting down from older data.
- Line status: green Good Service, amber Minor Delays / Special Service, red Severe Delays / Suspended, grey
  Service Closed; the second row scrolls TfL's reason text.

## Settings

Stops are typed in the bar's web page (`http://<bar-ip>` > **Apps**); until there is one, the bar shows `Add a stop` and a QR code
for that page on its back display. Changes apply within a few seconds.

| Setting | Default | Notes |
|---|---|---|
| Stop 1 | (empty) | A station name (`Brixton`), the 5-digit code on a bus stop sign (`77368`), or a NaPTAN id. |
| Stop 1: lines | (empty) | Optional filter, e.g. `victoria,central`, `25,N25`, `Elizabeth line`, `Hammersmith & City`. Uses TfL's server-side `/Line/{ids}/Arrivals/{stop}` (smaller responses). |
| Stop 1: towards | (empty) | Optional words matched against destination, platform and direction, e.g. `Brixton`, `Southbound`, `Platform 2`; comma = any of them. |
| Stop 1: walk (minutes) | 0 | 0 turns the walking logic off. |
| Stops 2 and 3 (+ lines/towards/walk) | (empty) | Optional. |
| TfL app key | (empty) | Optional, sensitive. Keyless works; a free key from api-portal.tfl.gov.uk raises the rate limit. |

## Finding stops

`GET /StopPoint/Search?query=` (~0.5 KB) finds rail stations first, then bus stops. A name shared by several bus stops
gives the first match, so use the code on the sign for buses. Interchanges come back as a "hub" (`HUBVIC`) with no
departures of its own; the app reads which station inside it serves which lines from the start of the hub's record and
picks the one matching your line filter, else the Tube, then Elizabeth line/Overground, DLR, tram. The result is kept
in `localStorage`. On the bar the first lookup of an interchange took about 13 s in total, later starts about 9 s.

## Data source and sizes

- Departures: `GET https://api.tfl.gov.uk/StopPoint/{id}/Arrivals` (or `/Line/{lines}/Arrivals/{id}` with a
  line filter). Each prediction is ~0.95 KB of JSON. Measured 2026-11-02 (night, so quiet):
  Oxford Circus Tube 1.9 KB (2 predictions), Oxford Circus bus stop RG 7.6-8.5 KB (8-9), Great Titchfield St
  bus stop 10.3 KB (11), `/Line/159,12/Arrivals/490000173RG` 0.9 KB.
  A rush-hour interchange can return 100+ predictions (~100 KB+), so the app never parses the
  whole body: it takes the raw bytes with `res.arrayBuffer()` (kept outside the JS heap), cuts out one
  prediction object at a time, parses it, keeps 6 small fields and drops the rest, holding at most the 40 soonest departures.
  Tested with a synthetic 76-prediction / 73.9 KB rush-hour body (with escaped quotes and multi-byte
  UTF-8) and King's Cross live (72 KB, after a 209 KB lookup). Peak heap in BUSY's emulator: 125 KiB, so the limit is 192.
- Line status: `GET https://api.tfl.gov.uk/Line/{ids}/Status`, ~1.3 KB per line (3 Tube lines: 4.1 KB;
  7 bus routes: 19.9 KB), at most 8 lines, only when you press Start.
- Refresh every 30 s for the stop on screen only (other stops are fetched when you switch to them, reused
  if under 20 s old). TfL gives `timeToStation` in seconds; the app converts it to an arrival time on the
  device clock and counts down locally (repaint every 5 s; only changed text is sent). Errors back off
  15 s ... 5 min; an unknown stop/line (HTTP 404) retries every 5 min.

Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016 and Geomni UK Map data © and
database rights 2019. Not affiliated with or endorsed by TfL.

## Other providers

The screen talks to a small `Provider` interface (`src/provider.ts`: `departures()`, `status()`,
`style()`, `normaliseLine()`, `resolve()`); `src/tfl.ts` is the only implementation. Another city
(MTA, Transport for NSW, a GTFS-realtime proxy...) can be added as a new class plus a `provider` enum
setting in `main.ts`; the streaming parser in `src/stream.ts` is provider-neutral.

## Limitations

- London only (TfL). National Rail stations (`910G...`) only show TfL-run services (Overground, Elizabeth
  line); TfL's API has no National Rail departures.
- Tube predictions are arrival times at the platform, not departures; "due" can mean "at the platform".
- The stop name comes from the predictions, so a stop with no departures shows what you typed.
- Line status lists only lines seen in the current predictions (or the line filter).
- Verified on a real BUSY Bar (firmware 1.6.2) with live departures at Brixton; rush-hour, error (503), rate-limit
  (429), offline and unknown-stop states in the emulator.

## Development

```sh
npm run typecheck && npm run build
cd .. && node emulator/emu.mjs transit --mock transit/test/mock-rush.mjs --set stop_1=940GZZLUOXC --script "wait:2000,ascii,cw,start,wait:800,ascii,ok,ok,wait:2000,ascii,back"
```

Mocks in `test/`: `mock-rush.mjs` (busy Oxford Circus + disrupted lines),
`mock-error.mjs` (503), `mock-ratelimit.mjs` (429).
