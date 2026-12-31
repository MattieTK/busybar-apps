# Agile Prices

`gg.tk.agile`: what electricity costs now and next on [Octopus Agile](https://octopus.energy/smart/agile/), and the
cheapest time to run the dishwasher or charge the car. No account and no API key.

![now](design/screenshots/now.png)
![a half-hour picked with the wheel](design/screenshots/picked.png)
![the cheapest two hours](design/screenshots/best.png)
![a day](design/screenshots/day.png)
![a negative price](design/screenshots/negative.png)
![a reminder](design/screenshots/reminder.png)

The bars behind the numbers are the half-hours from now to the last published one, each in the colour of its price:

| Colour | Price per kWh |
|---|---|
| cyan, and the whole screen turns blue | 0p or less: you are paid to use power |
| green | cheap: under 15p |
| violet, with white digits | ordinary |
| pink | above the middle of the two limits |
| red | expensive: 35p or more |

Both limits are settings.

## Views

OK goes to the next one, and the app opens with the one you used last.

- **Now**: the price now, and the next one with its start time. Turn the wheel to walk through the coming half-hours;
  after 20 seconds it returns to now.
- **Best**: when to start something that runs for 2 hours, and the average price while it does. Turn the wheel for
  30 minutes up to 8 hours.
- **Day**: lowest, average and highest price today. Turn the wheel for tomorrow, which Octopus publishes at around 4pm.

The back display has the exact numbers: the next three prices, the best start for five lengths side by side, or the
day's lowest and highest with their times.

![back: now](design/screenshots/back-now.png)
![back: best](design/screenshots/back-best.png)
![back: day](design/screenshots/back-day.png)

## Controls

| Control | Action |
|---|---|
| Wheel | Step through half-hours / choose how long it runs / today or tomorrow |
| OK | Next view |
| Start | Remind me at the time on screen: a bell appears, and at that time the bar chimes and shows START. Again: cancel |
| Back | Quit |

Reminders only go off while the app is open.

## Settings

All but the two text fields can be changed on the bar itself. Text is typed in the bar's web page
(`http://<bar-ip>` > **Apps**).

| Setting | Default | |
|---|---|---|
| Region | London | Prices differ per region |
| Postcode | empty | Finds the region for you, and overrides the list. The first half is enough, unless it covers two regions |
| Tariff | Agile (use) | Or Outgoing (export): what you are paid for solar or battery power. There the highest price is best |
| Cheap below / Expensive from | 15p / 35p | Where green ends and red starts. Export has fixed steps: 8p, 14p and 20p |
| Blink the LED when | Price goes to 0 | Or when it gets cheap, or never |
| Chime with the LED | off | |
| Product code | empty | For an older Agile version or another Octopus tariff, e.g. `COSY-22-12-08` or `GO-VAR-22-10-14` |

## Data

[Octopus Energy's public API](https://docs.octopus.energy/rest/guides/endpoints), prices including VAT. Two days are one
request of about 14 KB, read in pieces because parsing it in one go overflows an app's default 128 KB of memory. Published
prices don't change, so they are kept on the bar and the app works offline until they run out. It asks again every 3
hours, and every 5 minutes from 15:45 until tomorrow's prices are there.

Times are UK time, whatever time zone the bar is set to, including the two days a year with 46 or 50 half-hours.

The tariff codes are built in (`src/tariff.ts`). When Octopus replaces Agile with a new version, the product code setting
covers the time until an update.

Not affiliated with Octopus Energy. The little octopus is original pixel art; their logo is their trademark.

## Test

```sh
npm test                                                                  # time and price logic
MOCK=negative node ../emulator/emu.mjs . --mock test/mock-octopus.mjs     # or morning, flat, none, 404, 500, slow
```
