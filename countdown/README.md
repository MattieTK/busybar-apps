# Countdown

`gg.tk.countdown`: big, friendly countdowns to the days you care about (holidays, launches, trips,
birthdays) for the BUSY Bar's 72x16 front display.

![days](design/screenshots/days.png)
![under 24h](design/screenshots/under-24h.png)
![valentines](design/screenshots/device-valentines.png)
![celebration](design/screenshots/celebration.png)

## What it does

- Shows the soonest event: a big number of days on the left, the event name (in its own colour) and the
  unit on the right. The screen fills with the event's colour from the left as the day comes closer.
- The fill runs from the end of the previous occurrence (last birthday, last Christmas, last
  payday) to the next one. For a one-off event it starts the day the app first saw the event.
- Under 24 hours the app switches to the firmware's `countdown` element (HH:MM:SS). The device ticks it,
  so no request is sent per second. The app itself repaints once a minute, aligned to the minute
  boundary, and sets one timer to land exactly on zero.
- At zero you get confetti (about 10 s), the stock chime `shared/calendar_event_starts.snd` and the
  notification LED in the event's colour. For the rest of that day the event says "is today!" (or
  "happy 30th!" for a birthday with a birth year). After that:
  - yearly and monthly events roll over to the next occurrence;
  - one-off events show "N days since" (or are hidden, if you choose that in settings).
- Zero configuration: if no events are set, it shows automatic events computed on the device: the
  **Weekend** (Friday 17:00; "enjoy it!" until Monday), the **next holiday** (Valentine's Day, Easter,
  Halloween or Christmas, whichever is soonest) and **New Year**.
- Events are sorted with what is happening now first, then the soonest upcoming, then past events,
  then events whose settings are invalid. A marker in the last column shows which event is
  selected.

## Controls

| Control | Action |
| --- | --- |
| Encoder | Previous / next event |
| OK (short) | Change the unit view: days, weeks + days, exact date. Under 24 hours it switches between the countdown and the date |
| OK (long) | Play the celebration for this event (with the chime) |
| Start (short) | Auto-cycle through the events on/off (every `cycle_seconds`, or 8 s) |
| Back (short) | Quit |

## Settings

Names, dates and times are typed in the bar's web page (`http://<bar-ip>` > **Apps**); the bar itself can only change the lists,
numbers and switches.

| Setting | Default | Notes |
| --- | --- | --- |
| `auto_events` | `when_empty` | Automatic weekend/holiday/New Year events: `when_empty`, `always` or `never` |
| `event_1` … `event_4` | empty | A group each: `name` (max 32 chars), `date` (`YYYY-MM-DD`), `time` (`HH:MM`, default 00:00), `repeat` (`none`, `yearly`, `monthly`) |
| `after_event` | `since` | What a one-off event shows after its day: `since` (days since) or `hide` |
| `cycle_seconds` | `0` | Auto-cycle interval. 0 means it stays on the soonest event (Start still toggles cycling, at 8 s) |
| `clock_24h` | `true` | 24-hour or am/pm times in the date and "today 17:00" labels |

The date is checked strictly, so a bad month or a day that does not exist (for example `2026-02-30`)
appears as an amber hint card, e.g. "Event 4: Bad one / date? no such day". A name without a date
shows "date? set a date". For yearly events the year in the date is the first one: for a birthday,
use the birth year to get "60th" in the date view and "happy 60th!" on the day. Feb 29 falls back to
Feb 28 in other years. A monthly event on the 31st falls on the last day of shorter months.

The colour comes from keywords in the name: birthday/anniversary is pink, trip/flight/vacation is cyan,
launch/release/deadline is amber, Christmas is green, otherwise it uses the slot colour.

## Data source

None. Everything is computed on the device from its local clock (`new Date()`, device time zone).
There are no network requests, so the app works offline. The holiday dates, including Easter
(Gregorian computus), are calculated in code. `localStorage` holds one small key, `seen`: the first-seen
time of each one-off event. It is written only when the set of events changes.

## Limitations

- The automatic holidays are a small, international set. Regional holidays (Thanksgiving, Diwali,
  Lunar New Year and so on) are not included; add them as events.
- "Days" means whole 24-hour periods left (53 days 14 h shows as 53), not calendar "sleeps".
- The notification LED colour is sent with the first celebration frame. If a draw is already in flight at
  that moment, the LED request is dropped (the kit `Screen` coalesces frames).
- Settings changes apply within a few seconds. Event names and dates are text: enter them in the bar's web page (`http://<bar-ip>` > **Apps**).

## Development

```sh
npm run typecheck && npm run build
cd .. && node emulator/emu.mjs countdown --script "wait:800,ascii,cw,ok,wait:1000,ascii,back,wait:300"
node emulator/emu.mjs countdown --set 'event_1={"name":"Ship it","date":"2026-11-02","time":"12:00:00","repeat":"none"}' --script "..."
```

Source: `src/events.ts` (date maths, holidays, sorting; it has no device dependencies) and `src/main.ts` (screens and lifecycle).
