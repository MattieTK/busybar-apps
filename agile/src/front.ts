// The front display: the coming prices as coloured bars, with one number to read from across the room.

import type { Frame } from "@shared/frame";
import { LABEL_Y, scrollbar, tint, VALUE_Y, type Tint } from "@shared/look";
import { Pixels } from "@shared/pixels";
import { width } from "@shared/text";
import { C } from "@shared/ui";
import { registerFontMaps } from "@busy-app/busy-lib";
import { bold, small } from "@busy-app/busy-lib/fonts";
import { endOf, levelOf, pence, priceAt, stats } from "./plan.ts";
import { COLOR, LENGTHS, VIEWS, type State } from "./state.ts";
import { SLOT } from "./tariff.ts";
import { clock, dayStart, length, nextDay, wait, weekday } from "./time.ts";

registerFontMaps(bold);
registerFontMaps(small);

/** The purple every screen has, from the top down, with pink labels. */
const PURPLE: Tint = { label: "#FF8CE8FF", back: ["#100028", "#150236", "#1B0544", "#210852"], fill: ["#523A9C", "#46308C", "#3C287C", "#32206C"], line: "#7452C4" };
/** Being paid to use power is rare enough to turn the whole screen. */
const PAID: Tint = { ...PURPLE, label: "#8CF6FCFF", back: ["#001C30", "#002840", "#003450", "#004060"] };
const screenFor = (price: number, s: State): Tint => (levelOf(price, s.scale) === "free" ? PAID : PURPLE);

/** Digits: the colour of the price, and near white for an ordinary one. */
function digits(price: number, s: State): string {
  const level = levelOf(price, s.scale);
  return level === "fair" ? "#EFE6FFFF" : tint(COLOR[level]).label;
}

const RIGHT = 70; // the last column is the page marker
const TOP = 7; // bars stay below the labels

interface Chart {
  tint: Tint;
  from: number;
  to: number;
  /** Half-hours before this one are left plain purple. */
  plainUntil?: number;
  /** Columns behind big numbers, [from, to, coloured]: bars are darker there, most of all behind coloured digits. */
  text?: Array<[number, number, boolean]>;
}

let drawn: Array<{ key: string; xpm: string }> = [];

/** Top of the scale: a day with only low prices should look low. */
function peak(s: State, from: number, to: number): number {
  let top = s.scale.export ? 20 : s.scale.dear;
  for (let i = from; i < to; i++) top = Math.max(top, priceAt(s.prices, i) ?? 0);
  return top;
}
const heightOf = (v: number, top: number): number => Math.min(14, Math.round(15 - (Math.max(0, v) / top) * (15 - TOP)));
/** First column of a half-hour, `n` of them across the screen. */
const column = (i: number, n: number): number => Math.ceil((i * (RIGHT + 1)) / n);

/** The last two charts are kept: painting one takes the bar a few hundred milliseconds. */
function chart(f: Frame, s: State, c: Chart): void {
  const key = JSON.stringify([c, s.view, s.prices.start, s.prices.p.length]);
  let hit = drawn.filter((d) => d.key === key)[0];
  if (!hit) {
    const p = new Pixels(72, 16);
    for (let i = 0; i < 4; i++) p.rect(0, i * 4, 72, 4, c.tint.back[i]!);
    const top = peak(s, c.from, c.to), n = c.to - c.from;
    for (let i = 0; i < n; i++) {
      const slot = c.from + i, v = priceAt(s.prices, slot);
      if (v === null) continue;
      const t = slot < (c.plainUntil ?? 0) ? PURPLE : tint(COLOR[levelOf(v, s.scale)]);
      const high = heightOf(v, top), end = column(i + 1, n);
      for (let x = column(i, n); x < end;) {
        // As far as the numbers over it stay the same.
        let behind = 0, to = end;
        for (const [l, r, coloured] of c.text ?? []) {
          if (x >= l && x < r) { behind = coloured ? 2 : 1; to = Math.min(to, r); } else if (x < l) to = Math.min(to, l);
        }
        p.rect(x, high, to - x, 1, behind ? t.fill[behind === 2 ? 2 : 0]! : t.line);
        p.rect(x, high + 1, to - x, 15 - high, behind ? t.fill[3]! : t.fill[1]!);
        x = to;
      }
    }
    scrollbar(p, { index: VIEWS.indexOf(s.view), count: VIEWS.length });
    hit = { key, xpm: p.toXpm() };
    drawn = [hit, ...drawn].slice(0, 2);
  }
  f.backdrop(hit.xpm);
}

const UP = ["..#..", ".###.", "#####"], DOWN = ["#####", ".###.", "..#.."];
const BELL = ["..#..", ".###.", ".###.", "#####", "..#.."];

function sprite(f: Frame, id: string, rows: string[], x: number, y: number, color: string): void {
  const p = new Pixels(rows[0]!.length, rows.length);
  p.sprite(0, 0, rows, { "#": color.slice(0, 7) });
  f.xpm(id, p.toXpm(), x, y);
}

const label = (f: Frame, text: string, color: string): void => f.text("label", text, 2, LABEL_Y, { font: "small", color });
const aside = (f: Frame, text: string, color: string = "#FFFFFFB0"): void => f.text("aside", text, RIGHT, LABEL_Y, { font: "small", color, align: "top_right" });

/** Big numbers left and right, and the columns they take. */
const big = (text: string): number => width(text, "bold");
const onLeft = (text: string, coloured = false): [number, number, boolean] => [1, 3 + big(text), coloured];
const onRight = (text: string, coloured = false): [number, number, boolean] => [RIGHT - big(text) - 1, RIGHT + 1, coloured];
const leftValue = (f: Frame, text: string, color: string = C.white): void => f.text("left", text, 2, VALUE_Y, { font: "bold", color, z: 1 });
const rightValue = (f: Frame, text: string, color: string = C.white): void => f.text("right", text, RIGHT, VALUE_Y, { font: "bold", color, align: "top_right", z: 1 });

function drawNow(f: Frame, s: State): void {
  const { prices: d, now, scale } = s;
  const v = priceAt(d, now)!, price = `${pence(v)}p`;
  const color = screenFor(v, s);
  const next = priceAt(d, now + 1);
  chart(f, s, { tint: color, from: now, to: endOf(d), text: next === null ? [onLeft(price, true)] : [onLeft(price, true), onRight(pence(next), true)] });
  label(f, scale.export ? "EARN" : v < 0 ? "PAID" : "NOW", color.label);
  leftValue(f, price, digits(v, s));
  if (next === null) return;
  const shade = digits(next, s);
  aside(f, clock((now + 1) * SLOT));
  rightValue(f, pence(next), shade);
  const x = RIGHT - big(pence(next)) - 9;
  if (x > 3 + big(price) && Math.abs(next - v) >= 0.05) sprite(f, "trend", next > v ? UP : DOWN, x, 10, shade);
}

/** A half-hour picked with the wheel: its number moves to the side where it does not cover the marker. */
function drawPicked(f: Frame, s: State): void {
  const { prices: d, now, at } = s;
  const v = priceAt(d, at), price = v === null ? "?" : `${pence(v)}p`, t = at * SLOT;
  const n = endOf(d) - now, right = (at - now) / n < 0.5;
  // Only two charts, whatever is picked: the marker goes on top, so the wheel answers at once.
  chart(f, s, { tint: screenFor(priceAt(d, now)!, s), from: now, to: endOf(d), text: [right ? [36, RIGHT + 1, true] : [0, 36, true]] });
  if (v !== null) {
    const x = column(at - now, n), w = Math.max(1, column(at - now + 1, n) - x), high = heightOf(v, peak(s, now, endOf(d)));
    f.rect("mark", x, TOP, w, high - TOP, { fill: "#606060FF" });
    f.rect("mark-bar", x, high, w, 16 - high, { fill: C.white });
  }
  const shade = v === null ? C.dim : digits(v, s);
  const when = dayStart(t) === dayStart(now * SLOT) ? `in ${wait(t - Date.now())}` : weekday(t);
  if (right) { aside(f, clock(t), C.white); rightValue(f, price, shade); } else { label(f, clock(t), C.white); leftValue(f, price, shade); }
  if (right) label(f, when, "#FFFFFFB0"); else aside(f, when);
  if (s.reminder?.from === at) sprite(f, "bell", BELL, right ? RIGHT - width(clock(t), "small") - 7 : 4 + width(clock(t), "small"), 1, C.white);
}

function drawBest(f: Frame, s: State): void {
  const w = s.best, name = `BEST ${length(LENGTHS[s.length]!)}`;
  if (!w) {
    chart(f, s, { tint: PURPLE, from: s.now, to: s.now });
    label(f, name, PURPLE.label);
    f.text("note", "Not known yet", 2, 7, { font: "small", color: C.dim });
    return;
  }
  const start = w.from === s.now ? "NOW" : clock(w.from * SLOT), avg = `${pence(w.avg)}p`;
  const end = endOf(s.prices), n = end - s.now, top = peak(s, s.now, end);
  chart(f, s, { tint: screenFor(w.avg, s), from: s.now, to: end, plainUntil: end, text: [[0, 36, true], [40, RIGHT + 1, true]] });
  // The window itself goes on top of the plain chart, so the wheel answers at once.
  const x0 = column(w.from - s.now, n), x1 = Math.max(x0 + 1, column(w.from - s.now + w.slots, n));
  const p = new Pixels(x1 - x0, 16 - TOP);
  for (let i = w.from; i < w.from + w.slots; i++) {
    const v = priceAt(s.prices, i)!, t = tint(COLOR[levelOf(v, s.scale)]), high = heightOf(v, top) - TOP;
    const x = column(i - s.now, n) - x0, width = column(i - s.now + 1, n) - x0 - x;
    p.rect(x, high, width, 1, t.fill[0]!);
    p.rect(x, high + 1, width, 15 - TOP - high, t.fill[3]!);
  }
  p.rect(0, 15 - TOP, x1 - x0, 1, "#FFFFFF");
  f.xpm("window", p.toXpm(), x0, TOP);
  label(f, name, screenFor(w.avg, s).label);
  leftValue(f, start);
  rightValue(f, avg, digits(w.avg, s));
  if (w.from === s.now) return;
  const text = `in ${wait(w.from * SLOT - Date.now())}`;
  aside(f, text);
  if (s.reminder?.from === w.from) sprite(f, "bell", BELL, RIGHT - width(text, "small") - 7, 1, C.white);
}

function drawDay(f: Frame, s: State): void {
  const from = s.tomorrow ? nextDay(s.now * SLOT) : dayStart(s.now * SLOT);
  const a = from / SLOT, b = nextDay(from) / SLOT;
  const day = stats(s.prices, a, b);
  if (!day) {
    chart(f, s, { tint: PURPLE, from: a, to: b });
    label(f, "TOMORROW", PURPLE.label);
    f.text("note", "Out around 4pm", 2, 7, { font: "small", color: C.dim });
    return;
  }
  chart(f, s, { tint: PURPLE, from: a, to: b, plainUntil: s.now, text: [onLeft(pence(day.low), true), onRight(pence(day.high), true)] });
  // "TOMORROW" and the average don't fit side by side.
  label(f, s.tomorrow ? weekday(from).toUpperCase() : "TODAY", PURPLE.label);
  aside(f, `avg ${pence(day.avg)}`);
  leftValue(f, pence(day.low), digits(day.low, s));
  rightValue(f, pence(day.high), digits(day.high, s));
}

export function drawFront(f: Frame, s: State): void {
  if (s.view === "now" && s.at !== s.now) drawPicked(f, s);
  else if (s.view === "now") drawNow(f, s);
  else if (s.view === "best") drawBest(f, s);
  else drawDay(f, s);
}

const OCTOPUS = [
  "...####...",
  "..######..",
  ".########.",
  ".##o##o##.",
  ".##o##o##.",
  ".########.",
  "..######..",
  ".########.",
  "##.#..#.##",
  "#..#..#..#",
  "..##..##..",
];

/** The first screen, until the prices are there. */
export function drawLoading(f: Frame): void {
  const p = new Pixels(72, 16);
  for (let i = 0; i < 4; i++) p.rect(0, i * 4, 72, 4, PURPLE.back[i]!);
  p.sprite(3, 3, OCTOPUS, { "#": "#FF48D8", o: "#100028" });
  f.backdrop(p.toXpm());
  f.text("label", "AGILE", 18, LABEL_Y, { font: "small", color: PURPLE.label });
  f.text("note", "Getting prices", 18, 7, { font: "small", color: "#FFFFFFB0" });
}

/** A reminder going off: fills the screen until a button is pressed. */
export function drawReminder(f: Frame, s: State, r: { from: number; slots: number }): void {
  const avg = stats(s.prices, r.from, r.from + r.slots)?.avg ?? null;
  const pink = tint(COLOR.high);
  const p = new Pixels(72, 16);
  for (let i = 0; i < 4; i++) p.rect(0, i * 4, 72, 4, pink.fill[i]!);
  p.sprite(3, 3, OCTOPUS, { "#": "#FFFFFF", o: "#7A1068" });
  f.backdrop(p.toXpm());
  f.text("label", avg === null ? clock(r.from * SLOT) : `${length(r.slots)} at ${pence(avg)}p`, 17, LABEL_Y, { font: "small", color: "#FFFFFFFF" });
  f.text("left", "START", 17, VALUE_Y, { font: "bold", color: C.white, z: 1 });
}
