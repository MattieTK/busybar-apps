# Speed Test

Internet speed on the BUSY Bar, measured against Cloudflare (`speed.cloudflare.com`): download, upload, ping and jitter.

![on a real bar](design/screenshots/device-result.png)
![result](design/screenshots/result.png)
![running](design/screenshots/running.png)
![ping](design/screenshots/ping.png)
![on its own](design/screenshots/bar.png)

The background is the measurement: each half fills with its speed over time while the test runs. (The first picture is a
real bar and a real line. The others are emulator captures, and the next three show made-up numbers.)

There are two ways to run it, because the bar's own Wi-Fi link moves about 4 Mbps at best and can't show what a
broadband line does:

| | What it measures | Needs |
|---|---|---|
| **With the helper** | Your internet line. A computer runs the test, the bar starts it and shows it live | [`helper/speedtest-helper.mjs`](helper/speedtest-helper.mjs) running on a computer in the same network |
| **On its own** | The bar's own link, labelled **BAR'S WI-FI** in amber so it can't pass for your line | nothing |

## Use the helper

Node 18 or newer, nothing to install. On a computer in the same network, wired if you can:

```sh
node helper/speedtest-helper.mjs --bar <bar-ip>
```

It fills in the app's **Helper address** by itself and waits. Press **Start** on the bar to test.
`--key <password>` if the bar has "Password protection" on, `--port <n>` for another port than 7273, and
`--once` runs one test in the terminal without a bar.

The helper only answers requests that carry the app's own header, so web pages can't start tests.

## Controls

| Control | Action |
|---|---|
| Start | Run a test |
| Encoder | Speeds, ping and jitter, best and average of the last 24, when and through which Cloudflare city |
| Back | Quit |

## Settings

Text fields are edited in the bar's web page (`http://<bar-ip>` > **Apps**). Changes apply within a few seconds.

| Setting | Default | |
|---|---|---|
| Helper address | empty | Filled in by the helper. Empty: the bar tests its own link |
| Test automatically | Off | Every hour, 6 hours or day, while the app is open |

## How it measures

- **Helper:** the steps and maths of [Cloudflare's own library](https://github.com/cloudflare/speedtest), with fewer
  large requests: one request at a time, 100 KB to 50 MB, moving on until a set takes a second per request; 90th
  percentile for speed, median for ping. A test moves up to about 400 MB on a fast line, less on a slow one.
- **On the bar:** 8 pings, 1 MB down, 0.4 MB up; lost connections are retried. Plain HTTP, as only filler bytes
  travel and a TLS handshake takes the bar over a second. Ping is the round trip Cloudflare reports for the bar's
  connection. The screen is only redrawn between requests, because drawing slows the bar's network down.
- **Rate limit:** after several tests in a row Cloudflare refuses downloads over 1 MB for about an hour. The app
  then shows how long to wait, and doesn't ask again before that. A test that got far enough still counts.

## Development

```sh
npm run typecheck && npm run build
node --test test/helper.test.mjs   # the helper against a local server of known speed (about a minute)
cd .. && node emulator/emu.mjs speedtest --mock speedtest/test/mock-speed.mjs --set helper=helper --script "wait:500,start,wait:7000,ascii"
```

**Memory:** an app that runs out of memory stops every JS app until the bar is restarted. Before raising
`UP_BYTES` or `DOWN_BYTES` in `src/engine.ts`, run a test in BUSY's own desktop emulator, which logs the peak when the
app closes: 146 of 256 KB at the last check. The emulator in this repo doesn't measure memory.

`SPEED_MOCK=error|gone|limited|ratelimit` makes the mock fail in those ways. Not affiliated with Cloudflare.
