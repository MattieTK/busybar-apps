// The look the apps share: a full-screen tint in the colour of what is shown, a small label over one
// big number, and the data itself as the background.
//
// Every screen draws one backdrop() and puts plain text on top. The backdrop is one full-screen bitmap
// that is only sent when it changes, so don't put anything in it that moves several times a second.

import { textWidth } from "@busy-app/busy-lib";
import type { Frame } from "./frame";
import { Pixels } from "./pixels";

/** Rows for text over a backdrop: a "small" label at LABEL_Y, a "bold" or "normal" value at VALUE_Y. */
export const LABEL_Y = -1;
export const VALUE_Y = 6;

/** Shades of one colour: label, then background and graph from the top of the screen down. */
export interface Tint { label: string; back: string[]; fill: string[]; line: string }

const hex2 = (n: number): string => { const s = Math.round(Math.max(0, Math.min(255, n))).toString(16).toUpperCase(); return s.length < 2 ? `0${s}` : s; };
const cache: Record<string, Tint> = {};

/** Shades for any "#RRGGBB" (alpha is ignored). Bright colours are toned down, so white text stays readable. */
export function tint(color: string): Tint {
  const key = color.slice(0, 7);
  if (cache[key]) return cache[key]!;
  const n = parseInt(key.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const light = (0.3 * c[0]! + 0.59 * c[1]! + 0.11 * c[2]!) / 255;
  const k = light > 0.42 ? 0.42 / light : 1;
  const shade = (f: number) => `#${c.map((v) => hex2(v * f * k)).join("")}`;
  const label = `#${c.map((v) => hex2(v + (255 - v) * Math.max(0.3, 0.75 - light))).join("")}FF`;
  return (cache[key] = { label, back: [0.09, 0.12, 0.16, 0.2].map(shade), fill: [0.56, 0.47, 0.38, 0.3].map(shade), line: shade(0.95) });
}

export const GREY: Tint = { label: "#9A9A9AFF", back: ["#0A0A0A", "#0E0E0E", "#121212", "#161616"], fill: ["#3A3A3A", "#323232", "#2A2A2A", "#222222"], line: "#4A4A4A" };
/** Something is wrong: grey, with an amber label. */
export const TROUBLE: Tint = { ...GREY, label: "#FFB000FF" };

export interface Area {
  tint: Tint;
  /** 0-1 per column. Shorter than the area while the data is still coming in: its end gets a bright edge. */
  graph?: number[];
  /** Highest row the graph reaches; 6 keeps it below the labels. */
  top?: number;
  /** Columns behind numbers, [from, to): the outline steps back there, so digits stay clean. */
  quiet?: Array<[number, number]>;
}

/** Fills `w` columns from `x0` with the tint and its graph. */
export function area(p: Pixels, x0: number, w: number, a: Area): void {
  const t = a.tint, top = a.top ?? 6;
  for (let y = 0; y < 16; y++) p.rect(x0, y, w, 1, t.back[y >> 2]!);
  if (!a.graph) return;
  let before = -1;
  const n = Math.min(w, a.graph.length);
  for (let i = 0; i < n; i++) {
    const high = Math.round(15 - Math.max(0, Math.min(1, a.graph[i]!)) * (15 - top));
    for (let y = high + 1; y < 16; y++) p.set(x0 + i, y, t.fill[y >> 2]!);
    // Join steep steps, so the outline stays one line.
    const from = before < 0 ? high : before < high ? before + 1 : before > high ? before - 1 : high;
    const quiet = (a.quiet ?? []).some(([l, r]) => x0 + i >= l && x0 + i < r);
    for (let y = Math.min(from, high); y <= Math.max(from, high); y++) p.set(x0 + i, y, quiet && y > top ? t.fill[1]! : t.line);
    before = high;
  }
  if (n > 0 && n < w) p.rect(x0 + n - 1, before, 1, 16 - before, top < 0 ? t.line : t.label.slice(0, 7));
}

/** Stretches a series of any length over `columns`, scaled so its lowest value is `floor` and its highest 1. */
export function spread(values: number[], columns: number, floor = 0.08): number[] | undefined {
  if (values.length < 2) return undefined;
  let min = Infinity, max = -Infinity;
  for (const v of values) { if (v < min) min = v; if (v > max) max = v; }
  const span = max - min || 1;
  const out: number[] = [];
  for (let i = 0; i < columns; i++) out.push(floor + (1 - floor) * ((values[Math.round((i / (columns - 1)) * (values.length - 1))]! - min) / span));
  return out;
}

/** A column filled up to `level` (0-1): battery, brightness, progress. */
export function filled(level: number, columns: number): number[] {
  const out: number[] = [];
  for (let i = Math.round(Math.max(0, Math.min(1, level)) * columns); i > 0; i--) out.push(1);
  return out;
}

export interface Page { index: number; count: number; /** Colour of the marker; white by default. */ color?: string }

/** Which page is up: a marker in the last column, which text should leave free. */
export function scrollbar(p: Pixels, page: Page): void {
  if (page.count < 2) return;
  const h = Math.max(2, Math.round(16 / page.count));
  p.rect(71, 0, 1, 16, "#303030");
  p.rect(71, Math.round((page.index * (16 - h)) / (page.count - 1)), 1, h, page.color ?? "#FFFFFF");
}

let lastKey = "";
let lastXpm = "";

/**
 * Draws the background: one area, or a left and a right half. `more` adds sprites on top of it.
 * Painting 1152 pixels takes the bar a while, so an unchanged background without `more` is reused.
 */
export function backdrop(f: Frame, areas: Area | [Area, Area], page?: Page, more?: (p: Pixels) => void): void {
  const key = more ? "" : JSON.stringify([areas, page]);
  if (key && key === lastKey) { f.backdrop(lastXpm); return; }
  const p = new Pixels(72, 16);
  if (Array.isArray(areas)) { area(p, 0, 36, areas[0]); area(p, 36, 36, areas[1]); }
  else area(p, 0, 72, areas);
  if (more) more(p);
  if (page) scrollbar(p, page);
  lastKey = key;
  lastXpm = p.toXpm();
  f.backdrop(lastXpm);
}

/** A short answer to a button press, over whatever is on screen. */
export function toast(f: Frame, text: string, color = "#FFFFFFFF"): void {
  if (!text) return;
  f.rect("toast-bg", 0, 0, 72, 16, { fill: "#101014FF", z: 10 });
  if (textWidth(text, "small") <= 72) f.text("toast", text, 36, 4, { font: "small", color, align: "top_mid", z: 11 });
  else f.text("toast", text, 0, 4, { font: "small", color, width: 72, scroll: 1500, scrollStartDelay: 300, z: 11 });
}
