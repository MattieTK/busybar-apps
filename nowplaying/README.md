# Now Playing

Shows what you're listening to on the BUSY Bar: Spotify, Apple Music, YouTube Music, Plex, Navidrome, or any
player that scrobbles to **ListenBrainz** or **Last.fm**. While a track plays you get the title and artist
(scrolled by the device itself) over an animated equalizer that fills the screen. When playback stops, the last track stays
up, dimmed, with "last played 12m ago".

![playing](design/screenshots/device-playing.png)
![album](design/screenshots/device-album.png)
![idle](design/screenshots/device-idle.png)
![big](design/screenshots/device-big.png)


**Spotify, for free:** link Spotify to a free [ListenBrainz](https://listenbrainz.org) account (Settings > Music services)
and enter that username here. Last.fm works too, but since December 2026 it only gives API keys to paying Pro members.

## Setup

1. Make your player scrobble:
   - **ListenBrainz** (free, open, no key needed): create an account at listenbrainz.org, then connect Spotify
     in *Settings > Music services*, or use a scrobbler such as Web Scrobbler, Pano Scrobbler, or your
     server's built-in support (Navidrome, Jellyfin, Plex via plugins).
   - **Last.fm:** connect Spotify/Apple Music in Last.fm settings, or use any Last.fm scrobbler. Then create a
     free API key at <https://www.last.fm/api/account/create> (any name and description are fine).
2. Open `http://<bar-ip>` > **Apps** > **Now Playing** (the bar's back display shows a QR code for it), choose **Source**, enter your **Username**, and for Last.fm paste the **API key**.

Until then the bar shows `Add ListenBrainz username`, `Add Last.fm username` or `Add Last.fm API key`. Changes apply
within a few seconds.

## Controls

| Control | Action |
|---|---|
| Encoder | switch the big line between **title**, **artist** and **album**. A marker in the last column shows which view is active. |
| OK (short) | toggle **big mode**: one line in the large font across the whole screen, readable from across the room. The equalizer stops in big mode, so the app only redraws when the track changes. |
| Start (short) | refresh now |
| Back (short) | quit |

## What you see

| State | Screen |
|---|---|
| Playing | full-width equalizer (about 3 frames/s) in the source's colour (orange for ListenBrainz, red for Last.fm), big line in white, the other field below in the source colour |
| Not playing | flat grey bars, big line dimmed, `last played 12m ago` (or `played 2h ago` when the long form doesn't fit) in dim amber, updated each minute |
| No listens | `No listens yet` |
| Error with no data yet | the reason in amber: `No ListenBrainz user "x"`, `Invalid Last.fm API key`, `No such Last.fm user`, `Last.fm profile is private`, `Rate limited, waiting`, `Offline, retrying`, `Server timed out`, `ListenBrainz error 500` |
| Error after data was shown | the last track stays up, with an amber pixel in the top-left of the text area (top-right in big mode) |

Titles are folded to ASCII (`Björk` becomes `Bjork`, `Sigur Rós` becomes `Sigur Ros`). Titles in non-Latin
scripts, which can't be shown on the bar, read `(non-Latin text)`.

## Settings

| Setting | Default | |
|---|---|---|
| Source | ListenBrainz | `listenbrainz` or `lastfm` |
| Username | *(empty)* | your username on that service |
| Last.fm API key | *(empty, sensitive)* | only used for Last.fm |
| Check every (seconds) | 15 | 10-300 |

## Data sources

- **ListenBrainz** (keyless): `GET https://api.listenbrainz.org/1/user/<user>/playing-now` each poll (about
  0.6 KB). When nothing is playing, `GET .../listens?count=1` (about 1-2 KB) gives the last listen and its
  time. That second call happens only right after playback stops, or at most once a minute while idle.
- **Last.fm:** `GET https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=<user>&api_key=<key>&format=json&limit=1`
  (about 1.5 KB). A track with `@attr.nowplaying="true"` is playing; otherwise `date.uts` gives "last played".
  Single-track responses, where Last.fm returns an object instead of an array, are handled.

Errors back off (5 s, then doubling up to 10 min) and recover on their own. Start retries right away.

## Limitations

- Shows what the scrobbling service knows, so it lags the player by one poll interval plus however long
  your scrobbler takes to report "now playing". Some scrobblers only send now-playing after a few seconds,
  and some never do: those show only "last played".
- ListenBrainz keeps a now-playing entry until the track's duration has passed, so pausing doesn't show as
  stopped right away.
- No album art (the 72x16 screen can't show it meaningfully), no playback control (these APIs are read-only).
- The equalizer is decorative, not driven by audio.
- Tested live against real ListenBrainz users (playing and idle). Last.fm was tested only with
  `test/mock-np.mjs`, because there was no API key available during development. A real Last.fm call with an
  invalid key was checked by hand to return `{"error":10}` with HTTP 403, which the app shows as
  `Invalid Last.fm API key`.

## Development

```sh
npm run typecheck && npm run build
node ../emulator/emu.mjs . --set username=<active ListenBrainz user> --script "wait:2500,ascii,cw,ascii,ok,ascii,back,wait:300"
NP_MOCK=lfm-playing node ../emulator/emu.mjs . --mock test/mock-np.mjs --set source=lastfm --set username=x --set lastfm_api_key=k --script "..."
```

Mock scenarios (`NP_MOCK=`): `lfm-playing`, `lfm-idle`, `lfm-empty`, `lfm-badkey`, `lfm-nouser`, `lfm-private`,
`lfm-ratelimit`, `lfm-garbage`, `lb-transition` (playing, then stops), `lb-empty`, `lb-404`, `lb-500`,
`lb-nonascii`. Active ListenBrainz users for live tests are easy to find with
`curl -X POST https://listenbrainz.org/recent/`.
