// Bar Dash game logic: a fixed-timestep simulation with no device dependencies (so a node script can
// play it with a bot, see test/bot.test.mjs). Units: pixels and seconds. Screen rows: 0 top .. 15 bottom;
// the desk surface is row 15, the hero's feet stand on row 14.

export type Kind = "cup" | "stapler" | "pencils" | "cable" | "plane";

export interface Obstacle {
  id: number;
  kind: Kind;
  x: number;
  /** Top row of the sprite. */
  y: number;
  w: number;
  h: number;
  /** Hitbox relative to (x, y): forgiving, smaller than the sprite. */
  hx: number;
  hy: number;
  hw: number;
  hh: number;
  /** Planes fly a little faster than the desk scrolls. */
  speedMul: number;
  passed: boolean;
}

/** Sprite size and forgiving hitbox for each obstacle kind (hit = [dx, dy, w, h]). */
export const SHAPES: Record<Kind, { w: number; h: number; hit: [number, number, number, number]; y?: number; speedMul?: number }> = {
  cup: { w: 6, h: 6, hit: [1, 3, 3, 3] }, // 2 rows of steam and the rim don't hurt
  stapler: { w: 8, h: 3, hit: [1, 1, 6, 2] },
  pencils: { w: 5, h: 7, hit: [1, 1, 3, 6] },
  cable: { w: 13, h: 3, hit: [1, 2, 11, 1] },
  plane: { w: 7, h: 3, hit: [1, 0, 5, 2], y: 9, speedMul: 1.35 },
};

export const HERO_X = 8;
const FEET_ROW = 14;
const GRAVITY = 110; // px/s^2 (floaty on purpose: reads better at ~10 fps)
const JUMP_V = 44; // px/s -> ~9 px apex when held (the hero's head then touches row 0)
const CUT_V = 27; // release early -> ~5.5 px hop
const FAST_FALL = 3.2; // gravity multiplier while OK is held in the air
const BUFFER_S = 0.12; // a jump pressed just before landing still counts
export const STEP = 1 / 100;
/** Airtime of a full jump (s), used to space obstacles. */
const AIRTIME = (2 * JUMP_V) / GRAVITY;

export interface Difficulty {
  start: number;
  ramp: number;
  max: number;
}

export const DIFFICULTY: Record<string, Difficulty> = {
  chill: { start: 20, ramp: 0.25, max: 42 },
  normal: { start: 24, ramp: 0.35, max: 54 },
  hard: { start: 30, ramp: 0.45, max: 64 },
};

export interface Game {
  t: number;
  dist: number;
  speed: number;
  /** Height of the hero's feet above the desk (px, up is positive). */
  h: number;
  vy: number;
  ducking: boolean;
  jumpHeld: boolean;
  buffer: number;
  obstacles: Obstacle[];
  nextSpawn: number;
  nextId: number;
  seed: number;
  dead: boolean;
  /** Obstacles cleared (for a tiny bonus and stats). */
  cleared: number;
  /** Kind of the next obstacle, decided one spawn ahead so the gap before it can be planned. */
  nextKind: Kind | null;
  diff: Difficulty;
}

export function newGame(seed: number, diff: Difficulty = DIFFICULTY.normal!): Game {
  return {
    t: 0, dist: 0, speed: diff.start, h: 0, vy: 0, ducking: false, jumpHeld: false, buffer: 0,
    obstacles: [], nextSpawn: 1.6, nextId: 0, seed: seed >>> 0 || 1, dead: false, cleared: 0, nextKind: null, diff,
  };
}

/** mulberry32: small deterministic PRNG kept in the game state. */
function rand(g: Game): number {
  g.seed = (g.seed + 0x6d2b79f5) >>> 0;
  let t = g.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const score = (g: Game) => Math.floor(g.dist / 3) + g.cleared * 5;

export const onGround = (g: Game) => g.h <= 0 && g.vy <= 0;

export function pressJump(g: Game): void {
  g.jumpHeld = true;
  if (g.dead) return;
  if (onGround(g)) {
    g.vy = JUMP_V;
    g.h = 0.01;
  } else {
    g.buffer = BUFFER_S;
  }
}

export function releaseJump(g: Game): void {
  g.jumpHeld = false;
  if (g.vy > CUT_V) g.vy = CUT_V;
}

export function setDuck(g: Game, on: boolean): void {
  g.ducking = on;
}

function pick(g: Game): Kind {
  const t = g.t;
  // The first 10 seconds only bring low, friendly obstacles.
  const table: Array<[Kind, number]> = [["cup", 3], ["stapler", 3]];
  if (t > 10) table.push(["pencils", 2]);
  if (t > 18) table.push(["cable", 2]);
  if (t > 25) table.push(["plane", 2]);
  let total = 0;
  for (const [, w] of table) total += w;
  let r = rand(g) * total;
  for (const [k, w] of table) { if ((r -= w) < 0) return k; }
  return "cup";
}

function spawn(g: Game): void {
  const kind = g.nextKind ?? pick(g);
  const next = pick(g);
  g.nextKind = next;
  const s = SHAPES[kind];
  g.obstacles.push({
    id: g.nextId++, kind, x: 73, y: s.y ?? FEET_ROW + 1 - s.h, w: s.w, h: s.h,
    hx: s.hit[0], hy: s.hit[1], hw: s.hit[2], hh: s.hit[3], speedMul: s.speedMul ?? 1, passed: false,
  });
  // Gap in seconds: generous at first, tightening with time, but always enough clear desk to land
  // and take off again (full-jump airtime plus the obstacle's width at the current speed).
  const t = g.t;
  const base = t < 10 ? 2.0 : Math.max(0.9, 1.6 - (t - 10) * 0.012);
  let gap = base + rand(g) * (t < 10 ? 0.8 : 0.9);
  gap = Math.max(gap, AIRTIME + (s.w + 8) / g.speed);
  // A plane flies faster than the desk scrolls and closes in on the obstacle before it: leave room to
  // clear that obstacle, land, and then slide under the plane.
  if (next === "plane") gap = Math.max(gap, 1.4 + (s.w + 40) / g.speed);
  g.nextSpawn = gap;
}

/** The hero's hitbox in screen pixels: [x0, y0, x1, y1] inclusive. */
export function heroBox(g: Game): [number, number, number, number] {
  const feet = FEET_ROW - Math.round(g.h);
  if (g.ducking && onGround(g)) return [HERO_X + 1, feet - 2, HERO_X + 5, feet];
  return [HERO_X + 1, feet - 4, HERO_X + 3, feet];
}

function collides(g: Game, o: Obstacle): boolean {
  const [ax0, ay0, ax1, ay1] = heroBox(g);
  const bx0 = Math.round(o.x) + o.hx, by0 = o.y + o.hy, bx1 = bx0 + o.hw - 1, by1 = by0 + o.hh - 1;
  return ax0 <= bx1 && ax1 >= bx0 && ay0 <= by1 && ay1 >= by0;
}

function step(g: Game, dt: number): void {
  g.t += dt;
  g.speed = Math.min(g.diff.max, g.diff.start + g.t * g.diff.ramp);
  g.dist += g.speed * dt;

  // Hero.
  if (!onGround(g)) {
    const grav = GRAVITY * (g.ducking ? FAST_FALL : 1);
    g.vy -= grav * dt;
    g.h += g.vy * dt;
    if (g.h <= 0) {
      g.h = 0;
      g.vy = 0;
      if (g.buffer > 0) {
        g.buffer = 0;
        g.vy = JUMP_V;
        g.h = 0.01;
        if (!g.jumpHeld) g.vy = CUT_V;
      }
    }
  }
  if (g.buffer > 0) g.buffer -= dt;

  // Obstacles.
  for (const o of g.obstacles) {
    o.x -= g.speed * o.speedMul * dt;
    if (!o.passed && o.x + o.w < HERO_X) { o.passed = true; g.cleared++; }
  }
  while (g.obstacles.length && g.obstacles[0]!.x + g.obstacles[0]!.w < -1) g.obstacles.shift();
  g.nextSpawn -= dt;
  if (g.nextSpawn <= 0) spawn(g);

  for (const o of g.obstacles) {
    if (collides(g, o)) { g.dead = true; return; }
  }
}

/**
 * Advances the simulation by `elapsed` seconds of wall-clock time in fixed steps, so the game plays
 * the same whether the device draws 5 or 15 frames a second. Returns the unused remainder.
 */
export function advance(g: Game, elapsed: number): number {
  let acc = Math.min(elapsed, 0.5); // a long stall (screen taken over) must not teleport the hero
  while (acc >= STEP && !g.dead) {
    step(g, STEP);
    acc -= STEP;
  }
  return acc;
}
