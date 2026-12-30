// What the app looks like: full-screen colour, a caps label over one big number, and the measured speed
// itself as the background. Every screen is one of two scenes: panels() or poster().

import type { Frame } from "@shared/frame";
import { Pixels } from "@shared/pixels";
import type { DeviceFont } from "@shared/device";
import { width } from "@shared/text";

export const TRACE = 36; // samples per graph, one per column of a half

/** Shades of one colour: label, then background and graph from the top of the screen down. */
export interface Tint { label: string; back: string[]; fill: string[]; line: string }

export const ORANGE: Tint = { label: "#FF9A3CFF", back: ["#140800", "#1C0B00", "#241000", "#2C1400"], fill: ["#8A4200", "#743700", "#5C2B00", "#452000"], line: "#D96A00" };
export const PURPLE: Tint = { label: "#C08CFFFF", back: ["#0B0618", "#100822", "#150B2C", "#1A0E36"], fill: ["#56309A", "#482882", "#3A206A", "#2C1852"], line: "#8A55E8" };
export const CYAN: Tint = { label: "#6FE0FFFF", back: ["#001016", "#00161E", "#001C26", "#00222E"], fill: ["#006A86", "#005A72", "#00485C", "#003646"], line: "#00A6CC" };
export const GREY: Tint = { label: "#8A8A8AFF", back: ["#0A0A0A", "#0E0E0E", "#121212", "#161616"], fill: ["#3A3A3A", "#323232", "#2A2A2A", "#222222"], line: "#4A4A4A" };

export interface Panel {
  tint: Tint;
  label: string;
  value: string;
  unit?: string;
  /** Draws an arrow before the label. */
  arrow?: "up" | "down";
  /** 0-1 per column; shorter than the panel while the test is still running. */
  graph?: number[];
  labelColor?: string;
}

const DOWN_ARROW = ["..#..", "..#..", "#.#.#", ".###.", "..#.."];
const UP_ARROW = DOWN_ARROW.slice().reverse();
const ROOM = 33; // for a number and its unit
const TOP = 6; // highest row a graph reaches: below the labels

function area(p: Pixels, x0: number, w: number, tint: Tint, graph: number[] | undefined, numbers: Array<[number, number]> = []): void {
  for (let y = 0; y < 16; y++) p.rect(x0, y, w, 1, tint.back[y >> 2]!);
  if (!graph) return;
  let before = -1;
  const n = Math.min(w, graph.length);
  for (let i = 0; i < n; i++) {
    const top = Math.round(15 - Math.max(0, Math.min(1, graph[i]!)) * (15 - TOP));
    for (let y = top + 1; y < 16; y++) p.set(x0 + i, y, tint.fill[y >> 2]!);
    // Join steep steps, so the outline stays one line.
    const from = before < 0 ? top : before < top ? before + 1 : before > top ? before - 1 : top;
    // Behind the numbers the outline steps back, so digits stay clean.
    const quiet = numbers.some(([a, b]) => x0 + i >= a && x0 + i < b);
    for (let y = Math.min(from, top); y <= Math.max(from, top); y++) p.set(x0 + i, y, quiet && y > TOP ? tint.fill[1]! : tint.line);
    before = top;
  }
  if (n > 0 && n < w) p.rect(x0 + n - 1, before, 1, 16 - before, tint.label.slice(0, 7)); // the moving edge
}

const fitFont = (text: string, room: number): DeviceFont => (width(text, "bold") <= room ? "bold" : width(text, "normal") <= room ? "normal" : "small");

/** Two halves next to each other; `whole` runs the left graph and colour across both. */
export function panels(f: Frame, left: Panel, right: Panel, page?: { index: number; count: number }, whole = false): void {
  const p = new Pixels(72, 16);
  const rightX = page ? 37 : 38;
  const numbers = [[2, left], [rightX, right]].map(([x, s]) => {
    const { value } = s as Panel;
    return [(x as number) - 1, (x as number) + width(value, fitFont(value, ROOM)) + 1] as [number, number];
  });
  area(p, 0, whole ? 72 : 36, left.tint, left.graph, numbers);
  if (!whole) area(p, 36, 36, right.tint, right.graph, numbers);
  const side = (id: string, x: number, s: Panel) => {
    const color = s.labelColor ?? s.tint.label;
    if (s.arrow) p.sprite(x, 0, s.arrow === "up" ? UP_ARROW : DOWN_ARROW, { "#": color.slice(0, 7) });
    f.text(`${id}-l`, s.label, x + (s.arrow ? 7 : 0), -2, { color, z: 1 });
    const font = fitFont(s.value, ROOM);
    f.text(`${id}-v`, s.value, x, 6, { font, color: "#FFFFFFFF", z: 1 });
    const w = width(s.value, font);
    if (s.unit && w + 2 + width(s.unit, "small") <= ROOM) f.text(`${id}-u`, s.unit, x + w + 2, 8, { color: "#FFFFFFB0", z: 1 });
  };
  side("a", 2, left);
  side("b", rightX, right);
  if (page) scrollbar(p, page.index, page.count);
  f.xpm("bg", p.toXpm(), 0, 0);
}

function scrollbar(p: Pixels, index: number, count: number): void {
  p.rect(71, 0, 1, 16, "#303030");
  p.rect(71, Math.round((index * 16) / count), 1, Math.round(16 / count), "#FFFFFF");
}

const ROCKET = [
  "...ooo.........",
  "....ooo........",
  "....WWWWWWW....",
  "..rrWWWWWbWWoo.",
  "ryyrWWWWbbbWooo",
  "..rrwwwwwbwwoo.",
  "....wwwwwww....",
  "....ooo........",
  "...ooo.........",
];
const LIT = { W: "#FFFFFF", w: "#C4C4D0", o: "#FF7A1A", b: "#2E9BFF" };
const COLD = { W: "#8C8C8C", w: "#6A6A6A", o: "#4C4C4C", b: "#2A2A2A" };

/** The rocket with a caps line and a line below: ready, pinging, and everything that can go wrong. */
export function poster(f: Frame, tint: Tint, title: string, detail: string, engine: "off" | "idle" | "on", flicker = false, page?: { index: number; count: number }): void {
  const p = new Pixels(72, 16);
  area(p, 0, 72, tint, undefined);
  if (engine === "on") { // speed lines
    const s = flicker ? 0 : 3;
    p.rect(0 + s, 2, 3, 1, tint.line); p.rect(5 - s, 13, 3, 1, tint.line);
  }
  const flame: Record<string, string> = engine === "on" ? { r: "#FF4A1A", y: flicker ? "#FFFFFF" : "#FFD23C" } : {};
  p.sprite(1, 4, ROCKET, { ...(engine === "off" ? COLD : LIT), ...flame });
  if (page) scrollbar(p, page.index, page.count);
  f.xpm("bg", p.toXpm(), 0, 0);
  const room = page ? 51 : 53;
  f.text("t-1", title, 18, -1, { color: tint.label, z: 1 });
  const wide = width(detail, "small") > room;
  f.text("t-2", detail, 18, 7, { color: "#FFFFFFFF", z: 1, ...(wide ? { width: room, scroll: 900 } : {}) });
}
