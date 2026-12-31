# Follower Count (`gg.tk.followers`)

A creator/social stats counter for the BUSY Bar. Up to four counters (GitHub followers or repo stars,
Bluesky, Mastodon, YouTube subscribers, npm weekly downloads, Codeberg), each with a small pixel logo,
the number as big as fits, and today's change (`+12` green, `-3` red). Crossing a round number
(100, 200, 500, 1K, 2K, 5K, 10K ...) throws a party: pixel confetti, the stock chime and the LED in the
source's colour.

![github](design/screenshots/device-github.png)
![mastodon](design/screenshots/device-mastodon.png)
![bluesky](design/screenshots/bluesky.png)
![milestone party](design/screenshots/milestone-party.png)

## Controls

| Control | Action |
|---|---|
| Encoder | Previous / next counter (restarts the rotate timer) |
| OK | Pause / resume auto-rotate (the active dot turns amber while paused) |
| Start | Refresh now (at most once per 30 s, to spare GitHub's 60 requests/hour) |
| Back | Quit |
| Any key during a celebration | End it early |

## Screen

- Left: the source glyph (drawn for this app as 10x10 pixel art, not the services' logos):
  cat face = GitHub user, star = GitHub repo, butterfly = Bluesky, purple bubble = Mastodon,
  red play button = YouTube, red block = npm, blue mountain = Codeberg.
- Bottom: the count, full with separators (`35,485,687`) in the biggest font that fits, else compact (`245M`).
- Top: whose count it is (scrolls if long) and the change since the day's first reading.
- Right edge: a marker for which counter is up. Behind it all: the source's colour, and the count's last hours as a graph.
- A counter that has never loaded shows its error (`Account not found`, `Rate limited, waiting`,
  `Needs YouTube API key`, `No connection`); a counter with an older value and a failed refresh keeps the
  value and shows an amber pixel under the logo.

## Settings

| Setting | Default | Notes |
|---|---|---|
| Counter 1-4: source | GitHub, Bluesky, Mastodon, YouTube | A list, also editable on the bar |
| Counter 1-4: account | (empty) | Typed in the bar's web page (`http://<bar-ip>` > **Apps**), see below. Empty counters are skipped |
| Auto-rotate (seconds) | 8 | 0 = off |
| Refresh every (minutes) | 10 | 5-240 |
| Milestone celebrations | on | |
| YouTube API key | (empty) | Sensitive. Only for `youtube:` counters. |
| GitHub token (optional) | (empty) | Sensitive. Raises GitHub's limit from 60 to 5,000 requests/hour. |

With no account set, the bar shows `Add an account` and a QR code for that page on its back display. Changes apply
within a few seconds. The account is your name on that service (`octocat`, `owner/repo`, `me.bsky.social`,
`me@mastodon.social`, `@mychannel`), a pasted profile link, or one of the full specs below; links and specs override
the source list. Invalid ones are skipped and listed in a scrolling note at start-up.

| Spec | Counts | Endpoint | Measured size |
|---|---|---|---|
| `github:torvalds` | followers | `api.github.com/users/{u}` | 1.2 KB |
| `github:owner/repo` | stars | `api.github.com/repos/{o}/{r}` | 6.4 KB |
| `bsky:bsky.app` (`bsky:name` = `name.bsky.social`) | followers | `public.api.bsky.app/xrpc/app.bsky.actor.getProfile` | 2.3 KB |
| `mastodon:user@instance` | followers | `{instance}/api/v1/accounts/lookup?acct=user` | 2.1 KB |
| `youtube:UC...` or `youtube:@handle` | subscribers | YouTube Data API v3 `channels?part=statistics` with `fields=items(statistics(subscriberCount,hiddenSubscriberCount))` | not measured (no key); a few hundred bytes with `fields=` |
| `npm:package` | downloads last week | `api.npmjs.org/downloads/point/last-week/{pkg}` | 0.1 KB |
| `codeberg:user` | followers | `codeberg.org/api/v1/users/{u}` | 0.6 KB |

All keyless except YouTube. Requests run one after another every refresh (4 counters x 6/hour = 24
requests/hour at the default, inside GitHub's unauthenticated 60/hour even if all four are GitHub).
Failures back off (2.5 min, then doubling up to 10 min) when every counter fails.

## Daily change and milestones

One small `localStorage` entry holds, per counter, the day's first reading (the baseline for `+12`)
and the highest milestone already reached. It is written only when something new must be remembered:
the first reading of each counter each day, a newly configured counter, or a milestone. The first time a
counter is seen, its current milestone is recorded without a party (no celebrating history), and the
milestone never goes down, so a count wobbling around 1,000 celebrates once.

## Limitations

- "Today" starts at the first reading after local midnight, not at midnight itself; if the app isn't
  running, the change shown is since it was first opened that day.
- Bluesky and Mastodon counts are as reported by the user's server/AppView and may lag.
- YouTube rounds public subscriber counts (3 significant figures), so its daily change moves in steps.
- The celebration plays the stock `calendar_event_starts` chime; the LED colour and the chime are not
  rendered by the emulator (the chime shows up in its log as `audio/play`).
- Verified on a real BUSY Bar (firmware 1.6.2) with live data, and in the emulator: real GitHub/Bluesky/Mastodon/npm/Codeberg data, mocked YouTube,
  milestone, rate-limit, not-found and offline states.

## Development

```sh
npm run typecheck && npm run build
cd .. && node emulator/emu.mjs followers --mock followers/test/mock-milestone.mjs --set account_1=busy-app/busybar-firmware --set rotate_seconds=0 --script "wait:1500,start,wait:1300,ascii,wait:4000,back"
```

Mocks in `test/`: `mock-milestone.mjs` (repo crosses 1,000 stars on the 2nd refresh; YouTube and npm
values), `mock-ratelimit.mjs` (GitHub 403, others 500), `mock-notfound.mjs` (404/400 everywhere).
Delete `followers/.emu/data` to reset the emulator's localStorage.
