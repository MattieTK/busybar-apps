# Scores (`gg.tk.scores`)

Live sports scores at a glance on the BUSY Bar. Today's games for one league, with team abbreviations
on halves in the team's own colours, each score below its team and the state between the names: a blinking red
dot and the clock while a game is live, `FT` / `Final/OT` when it's over, or the local kickoff time.
Live games come first, then your teams' games, then upcoming kickoffs, then results.

![live followed team](design/screenshots/live-followed-team.png)
![nfl live](design/screenshots/nfl-live.png)
![final](design/screenshots/device-final.png)
![upcoming](design/screenshots/upcoming.png)
![detail](design/screenshots/detail.png)

## Controls

| Control | Action |
|---|---|
| Encoder | Previous / next game (restarts the auto-rotate timer) |
| OK | Toggle the detail view: full team names + score, live situation (NFL down & distance) or kickoff date, venue |
| Start | Refresh now |
| Back | Quit |

## Screen

- **Team chips**: abbreviation on the team's ESPN colour (lifted so dark navy/maroon still glow on LEDs;
  black kits fall back to the alternate colour). Light colours get black text.
- **Amber outline** on a chip = one of *My teams*.
- **Final**: the losing side's chip is dimmed.
- **Live**: blinking red dot + clock (`67'`, `HT`, `Q3 4:12`, `P2 8:49`, `Top 5th`).
- **Score change** (between two polls of a live game): the score blinks amber for 12 s. If it's one of
  *My teams*, the app jumps to that game and lights the BUSY Bar LED in the scoring team's colour.
- **Upcoming**: `VS` (soccer) / `AT` (US: away team left, home team right) and the kickoff in local time
  (`15:00`, `Tmrw 19:30`, `Sat 17:30`, `14 Nov 20:00`).
- A marker in the last column shows which game you're on. An amber pixel in the corner means refreshes have been
  failing for over a minute and the scores on screen are stale.
- **No games today**: shows the league's next game (looking up to 7 months ahead for the off-season). With
  *Only my teams*, it shows the next game of one of your teams within 10 days, or just the league name if
  there is none in that window.

## Settings

Text fields are edited in the bar's web page (`http://<bar-ip>` > **Apps**). Changes apply within a few seconds.

| Setting | Default | Notes |
|---|---|---|
| League | Premier League | Premier League, EFL Championship, Champions League, Europa League, LaLiga, Bundesliga, Serie A, Ligue 1, Scottish Premiership, MLS, NFL, NBA, WNBA, MLB, NHL |
| My teams | (empty) | Comma-separated abbreviations, e.g. `ARS,LIV` or `KC,PHI`. ESPN's codes are used (`MAN` = Man United, `MNC` = Man City, `WSH` = Washington); `MUN`, `MCI`, `WAS`, `JAC` are accepted as aliases, and words of 4+ letters match team names (`ARSENAL`, `SPURS`). |
| Only my teams | off | Hide games without one of *My teams*. |
| Auto-rotate (seconds) | 8 | 0 = off. Paused while the detail view is open. |
| 24-hour clock | on | Off: `3pm`, `7:30pm`. |
| Other league (advanced) | (empty) | Any ESPN `sport/league` path, overrides *League*, e.g. `soccer/ned.1`, `soccer/por.1`. |

Works out of the box with the defaults (Premier League, all games).

## Data source and sizes

ESPN's keyless **core v3 events API**, which lets the app opt in to only the nested objects it needs:

```
https://sports.core.api.espn.com/v3/sports/{sport}/{league}/events
    ?dates=YYYYMMDD&limit=40&enable=competitions(competitors(score,team),status,venue,situation)
```

The well-known `site.api.espn.com/.../scoreboard` and `site.web.api.espn.com/apis/v2/scoreboard/header`
endpoints embed headlines, highlights, leaders, odds and video for every game and cannot be trimmed.
Uncompressed sizes measured with curl on 2026-11-01/02 (the device does not send `Accept-Encoding`):

| Request | Games | core v3 (this app) | site.api scoreboard | scoreboard/header |
|---|---|---|---|---|
| NFL, Sun 2026-11-01 | 12 | **23.9 KB** | 215 KB | 277 KB (306 KB undated) |
| Premier League, Sat 2026-10-31 | 8 | **15.3 KB** | 93 KB | - |
| Champions League, 2026-11-04 | 9 | **16.3 KB** | 112 KB | - |
| MLS, 2026-11-01 | 6 | **11.3 KB** | 76 KB | - |
| NBA, 2026-11-01 | 4 | **7.9 KB** | 90 KB | 82 KB |
| NHL, 2026-11-01 / 2026-11-03 | 5 / 11 | **9.3 KB / 19.9 KB** | 125 KB (5 games) | - |
| MLB, 2026-08-01 | 15 | **30.7 KB** | - | - |
| Next game, 10-day window, `limit=20`, lean `enable` | 20 | 17.9 KB (EPL), 30.8 KB (NBA) | | |
| Next game, off-season, `limit=1` | 1 | 1.7 KB | | |

About 1.6-2 KB per game, so the largest realistic day (a 15-16 game MLB/NFL slate) stays near 31 KB.
`heap_size_kib` is set to 192 as headroom for parsing that worst case.

`dates` buckets games by **US Eastern** day. The app shows one "sports day": European leagues flip at
midnight Eastern (05:00 in London); US leagues (and MLS) flip at 5 AM Eastern (10:00 in London), so last
night's NBA/NFL finals are still on screen at breakfast in the UK.

**Polling**: every 30 s while any game is live; otherwise every 10 minutes, or 15 s after the next
kickoff if that is sooner (then every 60 s until ESPN flips the game to live). Errors back off
15 s, 30 s, 1 min ... 10 min.

## Limitations

- ESPN's API is undocumented and unofficial; it may change without notice. No key, no rate limit seen.
- The live clock updates only when polled (30 s), it doesn't tick locally.
- One league at a time; a team filter across leagues would need one request per league.
- Detail view has no last-play text (the v3 `situation` only carries down/distance) and no records (the
  `records` object would double the payload).
- Team colours are ESPN's; two teams with near-identical colours (e.g. two reds) are not adjusted beyond
  the outline/positions.
- Days with more than 40 games in a league (college sports) are truncated; college leagues are not offered.
- Verified on a real BUSY Bar (firmware 1.6.2) with live data, and in the emulator (real ESPN data for EPL/NFL/NBA/NHL, mocked live/flash/error states).

## Development

```sh
npm run typecheck && npm run build
cd .. && node emulator/emu.mjs scores --mock scores/test/mock-mixed.mjs --set teams='"ARS"' --script "wait:1500,ascii,cw,ok,start,wait:1500,back"
```

Mocks in `test/`: `mock-mixed.mjs` (live + HT + final + upcoming, a goal on the 2nd poll),
`mock-nfl.mjs` (live with down & distance, OT final), `mock-empty.mjs` (no games, next game in 3 days),
`mock-error.mjs` (HTTP 503).
