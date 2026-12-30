# Bar Dash

`gg.tk.bardash`: an original endless-runner for the BUSY Bar's 72x16 strip. Stickie, a sticky note
with little legs, dashes along your desk. Hop the coffee mugs, staplers, pencil cups and USB cables,
and slide under the paper planes.

![title](design/screenshots/title.png)
![jump](design/screenshots/jump.png)
![new best](design/screenshots/new-best.png)
![game over](design/screenshots/game-over.png)

## How it plays

- **Start = jump.** Hold it for a higher jump: a quick tap hops about 5-6 px, a held press reaches
  about 9 px. Pencil cups need a longer press. A press just before landing is buffered, so it still
  counts.
- **OK = slide** (hold it). Stickie flattens under paper planes. Holding OK in the air drops you fast.
- The desk speeds up over time. Score = distance + 5 per obstacle cleared, shown top right; it flashes
  amber at every 100.
- The first 10 seconds bring only mugs and staplers, widely spaced. Pencil cups join after 10 s, cables
  after 18 s and planes after 25 s.
- Hitboxes are smaller than the sprites (steam, mug rims, pencil tips and plane wings don't hurt).
- Game over: Stickie gets dizzy (x eyes). If you beat your best you get the score in cycling rainbow
  colours, "NEW BEST!", confetti, a chime and the notification LED.
- The best score is kept per difficulty in `localStorage` (`best_normal` etc.). It is written once per
  game, only when beaten.

## Controls

| Where | Control | Action |
| --- | --- | --- |
| Title | Start | Play |
| Title | OK / encoder | Cycle the hint line (how to play, best score) |
| Playing | Start (press / hold / release) | Jump; the height depends on how long you hold |
| Playing | OK (hold) | Slide; in the air, drop fast |
| Playing | Encoder (turn) | Pause |
| Paused | OK, Start or encoder | Resume |
| Game over | Start | Play again (ignored for the first 0.8 s, so a panicked jump doesn't skip the result) |
| Game over | OK | Back to the title |
| Anywhere | Back (short) | Quit |

## Settings

| Setting | Default | Notes |
| --- | --- | --- |
| `difficulty` | `normal` | `chill` (20 → 42 px/s), `normal` (24 → 54 px/s), `hard` (30 → 64 px/s) |
| `sound` | `true` | Chime on a new best (the only sound: each sound is an HTTP request) |

## Performance model

Every draw is an HTTP request that the device answers in about 20-60 ms, and the kit `Screen` keeps one in flight.

- The simulation (`src/game.ts`) runs on a **fixed 10 ms timestep** fed by `Date.now()` deltas, capped
  at 0.5 s per frame. Dropped frames never change the physics or make a jump unfair.
- Frames go out every 80 ms. One emulator session made 191 draws in about 26 s: two games of 6.6 s
  and 4.1 s, plus the title and game-over screens. `Screen` coalesces frames when the device is
  still busy.
- Each frame sends only what moved: the hero sprite (a small XPM), the 1-3 obstacle XPMs, the score
  and three 2x1 wood-grain rects. Obstacles reuse 5 slot ids and park off-screen when unused, so no
  clear requests are sent during play. There is no full-screen bitmap.
- Sprites are converted to XPM once at start-up (`src/sprites.ts`).
- On the title and game-over screens the loop slows to 250 ms, then to 1 s.

## Fairness test

`npm test` runs `test/bot.test.mjs`. In it, a look-ahead bot that decides only once every 100 ms
(the device frame rate) plays 150 seeded games per difficulty for 240 s. All 450 games survive. The spawner
always leaves enough clear desk for a full jump at the current speed, plus extra room before a paper
plane, because planes fly faster than the desk. The test also checks that an idle player loses (at
about 4 s), and it prints the tap and hold jump heights.

## Data source

None. No network. All art is original pixel art made for this app.

## Limitations

- The emulator answers draws in about 25 ms. On a real device, frame rate and input latency depend on
  how busy the bar is. This was not measured on hardware.
- Input latency is one frame or more: a jump starts in the simulation immediately, and appears on the next frame.
- No in-game sound effects (each would cost a request). There is only the new-best chime.
- Turning the encoder pauses the game, so a bump of the wheel pauses it too.
