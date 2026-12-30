// Bar Dash: Stickie the sticky note dashes across your desk, hopping over mugs, staplers, pencil cups
// and cables and sliding under paper planes.
//
//   ┌──────────────────────────────────────────┐
//   │                                     128 │
//   │        ▖▖                                │
//   │  ▓▓   (mug)        ▄▄ (stapler)    ✈     │
//   │▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀│  desk
//   └──────────────────────────────────────────┘
//
// Start: jump (hold for higher) · OK: slide (hold; in the air: drop fast) · Encoder: pause · Back: quit.
//
// Performance model: every draw is an HTTP request the device answers in ~20-60 ms and Screen keeps
// one in flight. The simulation runs on a fixed 10 ms timestep fed by Date.now() deltas, so it stays
// fair when frames are dropped; frames go out at ~12 fps and only carry the few sprites that moved.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { loadSettings, watchSettings, bool, str } from "@shared/settings";
import { playAudio } from "@shared/device";
import { C } from "@shared/ui";
import { DIFFICULTY, HERO_X, advance, newGame, onGround, pressJump, releaseJump, score, setDuck, type Game } from "./game.ts";
import { HERO, NIGHT, NOTHING, OBSTACLE } from "./sprites.ts";

const APP = manifest.id;
const DEFAULTS = { difficulty: "normal", sound: true };

const PLAY_MS = 80; // ~12 fps target; the Screen drops frames the device can't take
const IDLE_MS = 250;
const SLOTS = 5; // obstacle sprite ids, reused round-robin (at most ~4 fit on screen)
const DESK = "#7A4A20FF";
const GRAIN = "#C08048FF";
const RAINBOW = ["#FF3B30FF", "#FF9F0AFF", "#FFD60AFF", "#30D158FF", "#38D6FFFF", "#B57BFFFF"];

type State = "title" | "play" | "paused" | "dying" | "over";

let state: State = "title";
let game: Game = newGame(1);
let difficulty = "normal";
let sound = true;
let best = 0;
let newBest = false;
let lastScore = 0;
let stateAt = 0;
let hintIndex = 0;

const HINTS = ["START to dash", "OK: slide", "hold START: high", "best"];

function readBest(): number {
  const v = Number(localStorage.getItem(`best_${difficulty}`) ?? "0");
  return Number.isFinite(v) ? v : 0;
}

// ------------------------------------------------------------------------------------ drawing
function desk(f: Frame, scroll: number): void {
  f.rect("desk", 0, 15, 72, 1, { fill: DESK });
  // Wood grain specks scroll with the desk: a speed cue even when no obstacle is on screen.
  for (let i = 0; i < 3; i++) {
    const x = (((i * 24 + 7 - Math.floor(scroll)) % 72) + 72) % 72;
    f.rect(`grain-${i}`, x, 15, 2, 1, { fill: GRAIN });
  }
}

function heroSprite(g: Game, now: number): { data: string; top: number } {
  const feet = 14 - Math.round(g.h);
  if (state === "dying" || state === "over") return { data: HERO.dazed, top: feet - 5 };
  if (g.ducking && onGround(g)) return { data: Math.floor(g.dist / 4) % 2 ? HERO.duckA : HERO.duckB, top: feet - 2 };
  if (!onGround(g)) return { data: g.vy > 0 ? HERO.jump : HERO.fall, top: feet - 5 };
  const phase = state === "play" ? Math.floor(g.dist / 5) : Math.floor(now / 250);
  return { data: phase % 2 ? HERO.runA : HERO.runB, top: feet - 5 };
}

function drawWorld(f: Frame, now: number): void {
  const g = game;
  desk(f, g.dist);
  const slots: Array<{ data: string; x: number; y: number }> = [];
  for (let i = 0; i < SLOTS; i++) slots.push({ data: NOTHING, x: -8, y: 0 });
  for (const o of g.obstacles) slots[o.id % SLOTS] = { data: OBSTACLE[o.kind], x: Math.round(o.x), y: o.y };
  slots.forEach((s, i) => f.xpm(`ob-${i}`, s.data, s.x, s.y));

  const blink = state === "dying" && Math.floor((now - stateAt) / 120) % 2 === 1;
  const hero = heroSprite(g, now);
  if (!blink) f.xpm("hero", hero.data, HERO_X, hero.top, 2);

  const sc = score(g);
  // Flash the score amber for a moment at every 100 points.
  const milestone = state === "play" && sc >= 100 && sc % 100 < 6;
  f.text("score", String(sc), 71, -1, { font: "small", color: milestone ? C.amber : "#FFFFFFC0", align: "top_right" });
}

function drawTitle(f: Frame, now: number): void {
  desk(f, 0);
  f.xpm("hero", heroSprite(game, now).data, 3, 9, 2);
  f.text("title", "BAR DASH", 12, -1, { font: "bold", color: "#FFD60AFF" });
  const hint = HINTS[hintIndex % HINTS.length]!;
  const text = hint === "best" ? `best ${best}` : hint;
  f.text("hint", text, 12, 7, { font: "small", color: hint === "best" ? C.amber : "#FFFFFFC0" });
}

function drawOver(f: Frame, now: number): void {
  const t = now - stateAt;
  desk(f, 0);
  f.xpm("hero", HERO.dazed, 3, 9, 2);
  const color = newBest ? RAINBOW[Math.floor(t / 150) % RAINBOW.length]! : C.white;
  f.text("big", String(lastScore), 12, -1, { font: "bold", color });
  // Second line alternates between the result and how to play again.
  const showHint = t > 2500 && Math.floor(t / 2000) % 2 === 1;
  const line = showHint ? "START: again" : newBest ? "NEW BEST!" : `best ${best}`;
  f.text("line", line, 12, 7, { font: "small", color: showHint ? "#FFFFFFC0" : newBest ? "#FFD60AFF" : C.amber });
  if (newBest && t < 4000) {
    for (let i = 0; i < 8; i++) {
      const x = (i * 23 + 11) % 72;
      const y = Math.floor(((t / 1000) * (5 + (i % 3) * 3) + i * 5) % 16);
      f.rect(`cf-${i}`, x, y, 1, 1, { fill: RAINBOW[i % RAINBOW.length]! });
    }
  }
}

function draw(f: Frame): void {
  const now = Date.now();
  f.backdrop(NIGHT);
  if (state === "title") drawTitle(f, now);
  else if (state === "over") drawOver(f, now);
  else {
    drawWorld(f, now);
    if (state === "paused") {
      f.rect("pause-bg", 18, 3, 36, 9, { fill: "#000000E0", border: C.dim, z: 5 });
      f.text("pause", "PAUSED", 36, 3, { font: "small", color: C.white, align: "top_mid", z: 6 });
    }
  }
}

// ------------------------------------------------------------------------------------ app
/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  state = "title";
  game = newGame(1);
  difficulty = "normal";
  sound = true;
  best = 0;
  newBest = false;
  lastScore = 0;
  stateAt = 0;
  hintIndex = 0;
}

function main(): void {
  const screen = new Screen(APP, draw);
  let loop: ReturnType<typeof setInterval> | undefined;
  let last = Date.now();
  let carry = 0;

  const setLoop = (ms: number) => {
    app.clearInterval(loop);
    loop = app.interval(tick, ms);
  };

  const goto = (s: State) => {
    state = s;
    stateAt = Date.now();
    setLoop(s === "play" || s === "dying" ? PLAY_MS : s === "over" ? 150 : IDLE_MS);
  };

  const startGame = () => {
    game = newGame(Date.now(), DIFFICULTY[difficulty] ?? DIFFICULTY.normal);
    last = Date.now();
    carry = 0;
    newBest = false;
    goto("play");
    screen.paint();
  };

  const gameOver = () => {
    lastScore = score(game);
    newBest = lastScore > best;
    if (newBest) {
      best = lastScore;
      try { localStorage.setItem(`best_${difficulty}`, String(best)); } catch (err) { console.error(`${APP}: ${String(err)}`); }
      if (sound) playAudio({ application_name: APP, stock_path: "shared/calendar_event_starts.snd" });
    }
    console.log(`${APP}: game over, score ${lastScore}${newBest ? " (new best)" : ""}, ${game.t.toFixed(1)} s`);
    goto("over");
    screen.paint(newBest ? "#FFD60AFF" : undefined);
  };

  function tick(): void {
    const now = Date.now();
    if (state === "play") {
      carry = advance(game, (now - last) / 1000 + carry);
      last = now;
      if (game.dead) { goto("dying"); }
    } else if (state === "dying") {
      if (now - stateAt > 900) { gameOver(); return; }
    } else if (state === "over") {
      if (now - stateAt > 6000) setLoop(1000); // settle down once the flourish is over
    } else if (state === "title") {
      if (Math.floor(now / 2000) !== Math.floor((now - IDLE_MS) / 2000)) hintIndex++;
    }
    screen.paint();
  }

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    const k = e.key, a = e.action;
    switch (state) {
      case "title":
        if (k === "start" && (a === "short" || a === "long")) startGame();
        else if ((k === "ok" && a === "short") || k === "encoder") { hintIndex++; screen.paint(); }
        break;
      case "play":
        if (k === "start" && a === "press") pressJump(game);
        else if (k === "start" && a === "release") releaseJump(game);
        else if (k === "ok" && a === "press") setDuck(game, true);
        else if (k === "ok" && a === "release") setDuck(game, false);
        else if (k === "encoder") {
          releaseJump(game);
          setDuck(game, false);
          goto("paused");
          screen.paint();
        }
        break;
      case "paused":
        if ((k === "start" || k === "ok") && a === "short" || k === "encoder") {
          last = Date.now(); // no time passes while paused
          goto("play");
          screen.paint();
        }
        break;
      case "over":
        if (Date.now() - stateAt < 800) break; // don't restart from a panicked jump press
        if (k === "start" && (a === "short" || a === "long")) startGame();
        else if (k === "ok" && a === "short") { goto("title"); screen.paint(); }
        break;
      default:
        break;
    }
  });

  goto("title");
  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    const d = str(s.difficulty, "normal");
    difficulty = DIFFICULTY[d] ? d : "normal";
    sound = bool(s.sound, true);
    best = readBest();
    screen.paint();
  }).catch((err: unknown) => console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`));
}

main();
