// The back display (160x80 grey): exact numbers and a chart with a time axis, for whoever sits behind the bar.

import type { Frame } from "@shared/frame";
import { best, endOf, pence, priceAt, stats } from "./plan.ts";
import { LENGTHS, type State } from "./state.ts";
import { REGIONS, SLOT } from "./tariff.ts";
import { clock, dayStart, hourOf, length, nextDay, wait, weekday } from "./time.ts";

// Nothing here measures text: the tables for that would cost the app 15 KB of memory.
const W = 146; // the firmware's status bar covers the rest
const WHITE = "#FFFFFFFF", MID = "#B0B0B0FF", DIM = "#808080FF";

type Font = "tiny" | "small" | "extra_large";
const left = (f: Frame, id: string, text: string, x: number, y: number, color = WHITE, font: Font = "small"): void => f.text(id, text, x, y, { font, color, display: "back" });
const right = (f: Frame, id: string, text: string, x: number, y: number, color = WHITE, font: Font = "small"): void => f.text(id, text, x, y, { font, color, display: "back", align: "top_right" });

let lastKey = "";
let lastXpm = "";
/** Row of the chart that is up: each view has its own. */
let held = -1;
let hours: Array<[string, number]> = [];

/** Bars for [from, to) with a line under them, `height` tall; `lit` ones are white. A label every six hours. */
function chart(f: Frame, s: State, y: number, height: number, from: number, to: number, lit: [number, number], hold: boolean): void {
  const n = to - from, step = Math.max(1, Math.min(8, Math.floor(W / n)));
  const key = [from, to, lit[0], lit[1], height, s.prices.start, s.prices.p.length, s.scale.export].join();
  // With `hold`, the last chart will do for now.
  if (key !== lastKey && !(hold && held === y)) {
    let top = 1, low = 0;
    for (let i = from; i < to; i++) { const v = priceAt(s.prices, i) ?? 0; top = Math.max(top, v); low = Math.min(low, v); }
    // Negative prices hang below the line.
    const scale = (height - 1) / (top - low), line = Math.round(top * scale);
    const rows: Array<[number, number]> = [];
    for (let i = from; i < to; i++) {
      const v = priceAt(s.prices, i), h = v === null ? 0 : Math.max(1, Math.round(Math.abs(v) * scale));
      rows.push(v !== null && v < 0 ? [line + 1, line + h] : [line - h, line - 1]);
    }
    // Written out row by row: a pixel canvas this size would take a third of the app's memory.
    const gap = step > 2 ? "." : "", bar = (c: string) => c.repeat(gap ? step - 1 : step) + gap;
    const none = bar("."), grey = bar("g"), white = bar("w"), base = "l".repeat(n * step);
    const lines = ["! XPM2", `${n * step} ${height} 4 1`, ". c none", "g c #707070", "w c #FFFFFF", "l c #404040"];
    for (let r = 0; r < height; r++) {
      if (r === line) { lines.push(base); continue; }
      const row: string[] = [];
      for (let i = 0; i < n; i++) row.push(r < rows[i]![0] || r > rows[i]![1] ? none : from + i >= lit[0] && from + i < lit[1] ? white : grey);
      lines.push(row.join(""));
    }
    lastKey = key;
    held = y;
    hours = [];
    for (let i = from; i < to; i++) {
      const t = i * SLOT, x = 1 + (i - from) * step;
      if (i % 2 === 0 && hourOf(t) % 6 === 0 && x < W - 10) hours.push([clock(t).slice(0, 2), x]);
    }
    lastXpm = lines.join("\n") + "\n";
  }
  f.bitmap(`b-chart${y}`, lastXpm, 1, y, "back");
  for (const [text, x] of hours) left(f, `b-h${x}`, text, x, y + height, DIM, "tiny");
}

function backNow(f: Frame, s: State, hold: boolean): void {
  const { prices: d, at, now } = s;
  const t = at * SLOT;
  left(f, "b-when", `${at === now ? "Now" : `${weekday(t)} ${clock(t)}`}, p/kWh`, 2, 11, MID);
  const price = priceAt(d, at);
  const digits = price === null ? "?" : pence(price);
  left(f, "b-price", digits, 2, 20, WHITE, "extra_large"); // this font has no small letters
  for (let i = 1; i <= 3; i++) {
    const v = priceAt(d, at + i);
    if (v === null) break;
    left(f, `b-t${i}`, clock((at + i) * SLOT), 84, 2 + i * 9, MID);
    right(f, `b-v${i}`, `${pence(v)}p`, W, 2 + i * 9);
  }
  chart(f, s, 40, 32, now, endOf(d), [at, at + 1], hold);
}

/** The lengths around the chosen one, with when to start and what it costs. */
function backBest(f: Frame, s: State): void {
  const first = Math.max(0, Math.min(LENGTHS.length - 5, s.length - 2));
  right(f, "b-c1", "start", 66, 11, DIM);
  right(f, "b-c2", "wait", 104, 11, DIM);
  right(f, "b-c3", "average", W, 11, DIM);
  for (let i = 0; i < 5; i++) {
    const slots = LENGTHS[first + i]!, y = 21 + i * 11, on = first + i === s.length, color = on ? "#000000FF" : MID;
    const w = on ? s.best : best(s.prices, s.now, slots, s.scale.export);
    if (on) f.rect("b-on", 0, y, W + 1, 11, { fill: WHITE, display: "back", z: 0 });
    const cell = (id: string, text: string, x: number) => f.text(`b-${id}${i}`, text, x, y + 1, { font: "small", color, display: "back", align: "top_right", z: 1 });
    f.text(`b-l${i}`, length(slots), 3, y + 1, { font: "small", color, display: "back", z: 1 });
    if (!w) { cell("s", "-", 66); continue; }
    cell("s", w.from === s.now ? "now" : clock(w.from * SLOT), 66);
    if (w.from !== s.now) cell("w", wait(w.from * SLOT - Date.now()), 104);
    cell("a", `${pence(w.avg)}p`, W - 2);
  }
}

function backDay(f: Frame, s: State): void {
  const from = s.tomorrow ? nextDay(s.now * SLOT) : dayStart(s.now * SLOT);
  const a = from / SLOT, b = nextDay(from) / SLOT, day = stats(s.prices, a, b);
  if (!day) { left(f, "b-none", "Octopus publishes tomorrow's", 2, 30, MID); left(f, "b-none2", "prices at around 4pm.", 2, 40, MID); return; }
  left(f, "b-lo", `Low ${pence(day.low)}p`, 2, 11);
  right(f, "b-lot", clock(day.lowAt * SLOT), 72, 11, MID);
  left(f, "b-hi", `High ${pence(day.high)}p`, 2, 20);
  right(f, "b-hit", clock(day.highAt * SLOT), 72, 20, MID);
  right(f, "b-avl", "Average", W, 11, MID);
  right(f, "b-av", `${pence(day.avg)}p`, W, 20);
  chart(f, s, 33, 39, a, b, s.tomorrow ? [a, b] : [s.now, b], false);
}

export function drawBack(f: Frame, s: State, hold: boolean): void {
  f.rect("b-bg", 0, 0, 148, 80, { fill: "#000000FF", display: "back" });
  const day = `${weekday((s.tomorrow ? nextDay(s.now * SLOT) : s.now * SLOT))} prices`;
  left(f, "b-title", s.view === "now" ? s.tariff : s.view === "best" ? (s.scale.export ? "Best time to export" : "Cheapest time") : day, 2, 0, WHITE);
  right(f, "b-region", REGIONS[s.region] ?? "", W, 0, DIM);
  if (s.view === "now") backNow(f, s, hold);
  else if (s.view === "best") backBest(f, s);
  else backDay(f, s);
}
