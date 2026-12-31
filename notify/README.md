# Notify

Shows push messages from [ntfy](https://ntfy.sh) on the BUSY Bar. Anything that can make an HTTP request can
send one: `curl`, a cron job, a CI pipeline, Home Assistant, IFTTT, or the ntfy phone app.

```sh
curl -d "Lunch is ready" ntfy.sh/<your-topic>
curl -H "Title: Deploy finished" -H "Tags: white_check_mark" -d "main@3f2a1c is live" ntfy.sh/<your-topic>
curl -H "Title: Server down" -H "Priority: 5" -H "Tags: rotating_light" -d "db-1 not responding" ntfy.sh/<your-topic>
```

When a message comes in, the bar blinks its LED in the priority colour, plays a short chime, and shows the
title with the message scrolling below it. The last 10 messages stay in memory so you can scroll back through them.

![message](design/screenshots/message.png)
![urgent](design/screenshots/urgent.png)
![idle](design/screenshots/idle.png)
![offline](design/screenshots/offline.png)

## Setup

1. Pick a topic. **ntfy topics are public**: anyone who knows the name can read and post. Use something
   unguessable like `matt-desk-7f3k9q2x`, not `matt` or `alerts`.
   - If you leave **Topic** empty, the app generates a random topic (`busy-xxxxxxxxxx`) on first start,
     keeps it, and shows it on the idle screen as `ntfy.sh/busy-...`. You can use that one as is.
2. Enter the topic in the bar's web page (`http://<bar-ip>` > **Apps**). The bar itself can't edit text.
3. Send a message to it: `curl -d "hello" ntfy.sh/<topic>`, or subscribe to the same topic in the ntfy phone app
   and post from there.
4. Self-hosted ntfy: set **Server** to your URL (e.g. `https://ntfy.example.com`) and, for protected topics,
   set **Access token** to an ntfy token (`tk_...`) or `user:password`.

Settings changes apply within a few seconds.

## Controls

| Control | Idle screen | Message screen |
|---|---|---|
| Encoder | browse history (newest first) | next/previous message, back to idle |
| OK (short) | check now | mark read: go to the next unread message, or idle |
| OK (long) | mark all read | mark all read |
| Start (short) | check now | send a "seen" acknowledgement (see below) |
| Back (short) | quit | quit |

After 30 s without input while browsing, the screen returns to the newest unread message, or the idle screen.

## What you see

- **Line 1:** a tag icon, the title (coloured by priority), and on the right an amber dot while unread, or the
  age (`now`, `5m`, `2h`) once read. Messages without a title show the topic name in grey instead.
  A green tick means you acknowledged the message.
- **Line 2:** the message, scrolled by the device itself (no redraw loop).
- **Priority** (`Priority:` header, 1-5):

  | priority | title colour | LED blink | chime | extra |
  |---|---|---|---|---|
  | 1 min | grey | none | no | |
  | 2 low | light blue | light blue | no | |
  | 3 default | white | blue | yes | |
  | 4 high | amber | amber | yes | 2 frame blinks |
  | 5 urgent | red | red | yes | 4 frame blinks |

- **Tag icons** (`Tags:` header, first recognised tag wins): `warning`; `rotating_light`/`sos` (siren);
  `white_check_mark`/`heavy_check_mark`/`+1` (check); `tada`/`partying_face` (confetti); `x`/`no_entry`/`skull`
  (red cross); `fire`; `information_source`/`bulb`; `heart`; `email`/`envelope`; `package`; `rocket`; `bell`.
  Messages with any other tag get a bell in the priority colour.
- **Idle:** the topic in blue and `No new messages`, or `N unread - turn` when unread messages are waiting. If
  the server can't be reached, the bell turns amber and line 2 says why (`Offline: can't reach ntfy.sh`,
  `Access denied: check token`, `Rate limited, waiting`, `Server error 500`). On a message screen an amber pixel
  next to the icon means the last check failed.

## Acknowledgements (Start)

Start on a message publishes a reply to **`<topic>-ack`** on the same server:

```
Title: Acknowledged
Tags:  white_check_mark
Body:  Seen on <device name>: <title or message> (ref <message id>)
```

Whoever sent the alert can subscribe to `<topic>-ack` (phone app, or `curl -s ntfy.sh/<topic>-ack/json`) to see
that someone at the desk saw it. Acks go to a separate topic so the bar doesn't pick up its own replies. On
protected servers the token needs write access to `<topic>-ack`.

## Settings

| Setting | Default | |
|---|---|---|
| Topic | *(empty)* | Topic to watch. Empty means a random topic generated on the device and shown on screen. |
| Server | `https://ntfy.sh` | ntfy server URL. |
| Access token | *(empty, sensitive)* | `tk_...` token (sent as Bearer) or `user:password` (sent as Basic auth). |
| Check every (seconds) | 15 | Poll interval, 5-300. ntfy.sh's free tier allows this easily. |
| Chime on new message | on | Plays `calendar_reminder_ends` for priority 3 and up. |

## Data source and how it works

The app polls `GET {server}/{topic}/json?poll=1&since=<last message id>`. The response is NDJSON (one JSON
object per line), and only `event: "message"` lines are used. Each message is trimmed to the fields shown (text up
to 280 characters, folded to ASCII) as soon as it is parsed. The last message id is saved in `localStorage`
(one small write per batch of new messages), so a restart doesn't replay old messages. Only messages that arrived
while the app was closed are announced. On the very first start it loads the latest cached message as already
read, with no alert.

## Limitations

- Polling, not streaming: a message shows up within one poll interval (15 s by default). The device's fetch has
  a 5 s inactivity timeout, so ntfy's long-lived streaming endpoints can't be used.
- History lives in memory only and is empty after a restart (apart from messages that arrived while it was closed).
- The display only does ASCII: accents are folded (`é` becomes `e`), and emoji or non-Latin text is dropped. A
  title made only of emoji falls back to the topic name.
- Attachments, click actions, action buttons, icons and Markdown are not shown. An attachment-only message shows
  its file name.
- ntfy.sh keeps messages for 12 h, so messages older than that are never fetched.
- Settings can't be written by apps, so the auto-generated topic is stored in the app's `localStorage` and not
  shown in the settings screen. Read it from the idle screen.

## Development

```sh
npm run typecheck && npm run build
node ../emulator/emu.mjs . --set topic=my-test-topic --set poll_seconds=5 --script "wait:8000,ascii,start,wait:1500,ascii,back,wait:300"
NTFY_MOCK=burst node ../emulator/emu.mjs . --mock test/mock-ntfy.mjs --set topic=mocktopic --script "..."
```

`test/mock-ntfy.mjs` has the scenarios `burst` (all priorities, odd tags, non-ASCII, a 5000-character body,
garbage lines), `auth` (401), `ratelimit` (429), `down` (500) and `slow` (timeout).
