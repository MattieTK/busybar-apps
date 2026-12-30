// Fairness check for src/game.ts, run with plain node: node test/bot.test.mjs
// A look-ahead bot decides only once per 100 ms "frame" (what the device shows), choosing between
// doing nothing, a tap jump, a held jump and ducking, by simulating each option ~1.2 s ahead.
// If even this bot dies early, the game is unfair; if an idle player survives, it is too easy.
import { newGame, advance, pressJump, releaseJump, setDuck, onGround, score, DIFFICULTY } from "../src/game.ts";

const clone = (g) => ({ ...g, obstacles: g.obstacles.map((o) => ({ ...o })) });
const OPTIONS = ["none", "tap", "hold", "duck"];

function survives(g0, option, horizon = 1.2) {
  const g = clone(g0);
  if (option === "tap" || option === "hold") { if (!onGround(g)) return false; pressJump(g); }
  if (option === "duck") setDuck(g, true); else setDuck(g, false);
  const releaseAt = g.t + (option === "tap" ? 0.08 : 0.35);
  const end = g.t + horizon;
  while (!g.dead && g.t < end) {
    if ((option === "tap" || option === "hold") && g.jumpHeld && g.t >= releaseAt) releaseJump(g);
    if (option === "duck" && g.t > g0.t + 0.6) setDuck(g, false);
    advance(g, 0.01);
  }
  return !g.dead;
}

function play(seed, diffName, maxT = 240) {
  const g = newGame(seed, DIFFICULTY[diffName]);
  let releaseAt = -1;
  while (!g.dead && g.t < maxT) {
    if (releaseAt < 0 && onGround(g)) {
      const choice = OPTIONS.find((o) => survives(g, o)) ?? "none";
      if (choice === "duck") setDuck(g, true); else setDuck(g, false);
      if (choice === "tap" || choice === "hold") { pressJump(g); releaseAt = g.t + (choice === "tap" ? 0.08 : 0.35); }
    }
    for (let i = 0; i < 10 && !g.dead; i++) {
      if (releaseAt >= 0 && g.t >= releaseAt) { releaseJump(g); releaseAt = -1; }
      advance(g, 0.01);
    }
    if (releaseAt >= 0 && g.t >= releaseAt) { releaseJump(g); releaseAt = -1; }
  }
  return { t: g.t, score: score(g), dead: g.dead };
}

let fails = 0;
for (const diff of ["chill", "normal", "hard"]) {
  const runs = [];
  for (let s = 1; s <= 150; s++) runs.push(play(s * 7919, diff));
  const survived = runs.filter((r) => !r.dead).length;
  const early = runs.filter((r) => r.dead && r.t < 60);
  console.log(`${diff.padEnd(6)} look-ahead bot: survived 240 s in ${survived}/150; died before 60 s in ${early.length}${early.length ? " (at " + early.map((r) => r.t.toFixed(1)).join(", ") + " s)" : ""}`);
  if (early.length > 0) fails++;
}
// An idle player must lose (the game is not trivially safe), but not instantly.
const idle = newGame(42);
while (!idle.dead && idle.t < 60) advance(idle, 0.1);
console.log(`idle player dies at ${idle.t.toFixed(1)} s`);
if (!(idle.t > 2 && idle.t < 10)) fails++;
// Variable jump: a tap hops ~6 px, a hold ~10 px.
for (const hold of [0.04, 0.08, 0.15, 0.4]) {
  const g = newGame(1); let maxH = 0, air = 0; pressJump(g); let released = false;
  for (let i = 0; i < 300; i++) { if (!released && g.t >= hold) { releaseJump(g); released = true; } advance(g, 0.01); maxH = Math.max(maxH, g.h); if (g.h > 0) air += 0.01; }
  console.log(`hold ${hold}s -> apex ${maxH.toFixed(1)} px, airtime ${air.toFixed(2)} s`);
}
console.log(fails ? "FAIL" : "ok");
process.exit(fails ? 1 : 0);
