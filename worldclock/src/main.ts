// World Clock: your team's cities at a glance, with day/night and working hours.
//
//   single   ┌─────────────────────────────────────┐
//            │ ☀ Tokyo              22:45         •│
//            │   Tue +1                           ·│
//            │ ▂▂▂▂▂▂▂▂ 24 h timeline: night / day / work hours, now ▌  │
//            └─────────────────────────────────────┘
//   pair     ☀ London        14:05  /  ☾ Tokyo  +1 23:05
//   grid     SFO 06:05  NYC 09:05  /  LON 14:05  TYO 23:05
//
// No Intl on the device: offsets and DST rules are computed in src/zones.ts. Repaints on the minute.
//
// Encoder: next/previous city (or pair) · OK: single / pair / grid · Start: local times <-> UTC offsets
// Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { Pixels } from "@shared/pixels";
import { loadSettings, watchSettings, num, str } from "@shared/settings";
import { width, pad2 } from "@shared/text";
import { C } from "@shared/ui";
import { registerFontMaps } from "@busy-app/busy-lib";
import { small, extra_large, large } from "@busy-app/busy-lib/fonts";
import {
  CITIES, dayDelta, dayPart, deviceTime, formatOffset, localTime, sunElevation,
  type City, type DayPart, type LocalTime,
} from "./zones.ts";

registerFontMaps(small);
registerFontMaps(extra_large);
registerFontMaps(large);

const APP = manifest.id;

const DEFAULTS = {
  city_1: "san_francisco",
  city_2: "new_york",
  city_3: "london",
  city_4: "tokyo",
  clock: "24h",
  view: "pair",
  work_start: 9,
  work_end: 17,
};

type Mode = "single" | "pair" | "grid";
const MODES: Mode[] = ["single", "pair", "grid"];

/** The BUSY Bar's own time zone, as a pseudo-city. */
const HERE: City = { id: "here", name: "Here", code: "LOC", std: 0, rule: "none", lat: NaN, lon: NaN };

const COL = {
  day: "#FFC21AFF",
  twilight: "#FF7A1AFF",
  night: "#8FB4FFFF",
  work: "#30D158FF",
  awake: "#FFFFFFFF",
  asleep: "#8FA0C8FF",
  marker: "#FF4FA3FF",
};

// ------------------------------------------------------------------------------------ state
let cities: City[] = [];
let index = 0;
let mode: Mode = "pair";
let showOffsets = false;
let h12 = false;
let workStart = 9 * 60;
let workEnd = 17 * 60;
let ready = false;
let toast = "";

// ------------------------------------------------------------------------------------ time helpers
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function timeOf(c: City, t: number): LocalTime {
  return c.id === "here" ? deviceTime(t) : localTime(c, t);
}

function partOf(c: City, t: number, lt: LocalTime): DayPart {
  if (c.id === "utc") return "none";
  if (c.id === "here") { // no coordinates: guess from the clock
    const h = lt.h + lt.mi / 60;
    return h >= 7.5 && h < 19 ? "day" : h >= 6.5 && h < 20 ? "twilight" : "night";
  }
  return dayPart(c, t);
}

/** Within working hours on a weekday (city-local). */
function working(lt: LocalTime): boolean {
  if (lt.dow === 0 || lt.dow === 6) return false;
  const m = lt.h * 60 + lt.mi;
  return workStart <= workEnd ? m >= workStart && m < workEnd : m >= workStart || m < workEnd;
}

function timeColor(lt: LocalTime): string {
  if (working(lt)) return COL.work;
  return lt.h >= 7 && lt.h < 23 ? COL.awake : COL.asleep;
}

/** "14:05" / "2:05" + "pm". */
function clock(lt: LocalTime): { time: string; ampm: string } {
  if (!h12) return { time: `${pad2(lt.h)}:${pad2(lt.mi)}`, ampm: "" };
  return { time: `${lt.h % 12 || 12}:${pad2(lt.mi)}`, ampm: lt.h < 12 ? "am" : "pm" };
}

const dayMark = (delta: number) => (delta > 0 ? "+1" : delta < 0 ? "-1" : "");

// ------------------------------------------------------------------------------------ pixel art
const ICONS: Record<Exclude<DayPart, "none"> | "globe", { rows: string[]; colors: Record<string, string> }> = {
  day: { rows: ["#.#.#", ".###.", "#####", ".###.", "#.#.#"], colors: { "#": "#FFC21A" } },
  twilight: { rows: [".....", ".###.", "#####", "=====", "....."], colors: { "#": "#FF7A1A", "=": "#8A2A10" } },
  night: { rows: [".##..", "##..*", "##...", "##...", ".##.."], colors: { "#": "#BFD4FF", "*": "#5A6E99" } },
  globe: { rows: [".###.", "#.#.#", "#####", "#.#.#", ".###."], colors: { "#": "#3D8BFF" } },
};
const iconCache: Record<string, string> = {};
function icon(part: DayPart): string {
  const key = part === "none" ? "globe" : part;
  if (!iconCache[key]) {
    const art = ICONS[key];
    const p = new Pixels(5, 5);
    p.sprite(0, 0, art.rows, art.colors);
    iconCache[key] = p.toXpm();
  }
  return iconCache[key]!;
}

/**
 * The city's day as a 72 x 2 strip (20 minutes per pixel): bottom row daylight (night / twilight /
 * day from the sun's elevation), top row working hours, and a marker for now.
 */
function timeline(c: City, t: number, lt: LocalTime): string {
  const p = new Pixels(72, 2);
  const nowMin = lt.h * 60 + lt.mi;
  const midnight = t - nowMin * 60_000;
  const weekend = lt.dow === 0 || lt.dow === 6;
  for (let x = 0; x < 72; x++) {
    const m = x * 20 + 10;
    let col: string;
    if (c.id === "utc" || c.id === "here") {
      const h = m / 60;
      col = h >= 7.5 && h < 19 ? "#6A4C00" : h >= 6.5 && h < 20 ? "#4A1E5A" : "#0C1E5C";
    } else {
      const e = sunElevation(c.lat, c.lon, midnight + m * 60_000);
      col = e > 4 ? "#6A4C00" : e > -6 ? "#4A1E5A" : "#0C1E5C";
    }
    p.set(x, 1, col);
    const inWork = workStart <= workEnd ? m >= workStart && m < workEnd : m >= workStart || m < workEnd;
    if (inWork && !weekend) p.set(x, 0, "#1E8C3C");
  }
  const mx = Math.min(71, Math.floor(nowMin / 20));
  p.set(mx, 0, "#FFFFFF");
  p.set(mx, 1, "#FFFFFF");
  return p.toXpm();
}

// ------------------------------------------------------------------------------------ screens
/** Full name if it fits in `room`, else the short one. */
function nameFor(c: City, room: number): string {
  return width(c.name, "small") <= room || !c.short ? c.name : c.short;
}

function drawSingle(f: Frame, c: City, t: number, here: LocalTime): void {
  const lt = timeOf(c, t);
  const { time, ampm } = clock(lt);
  const right = cities.length > 1 ? 69 : 71;
  const ampmW = ampm ? width(ampm, "small") + 1 : 0;
  // Biggest clock that leaves room for the name on the left.
  const fullName = width(c.name, "small");
  const font = right - (width(time, "extra_large") + ampmW) - 3 >= Math.min(fullName, 30) ? "extra_large" : "large";
  const tw = width(time, font);
  const timeX = right - ampmW;
  f.text("time", time, timeX, font === "extra_large" ? -1 : 0, { font, color: timeColor(lt), align: "top_right" });
  if (ampm) f.text("ampm", ampm, right, 4, { font: "small", color: C.dim, align: "top_right" });

  const leftW = timeX - tw - 3;
  const name = nameFor(c, leftW);
  f.text("name", name, 1, -1, { font: "small", color: C.white, width: leftW, ...(width(name, "small") > leftW ? { scroll: 600 } : {}) });

  f.xpm("icon", icon(partOf(c, t, lt)), 1, 7);
  if (showOffsets) {
    f.text("info", `UTC${formatOffset(lt.offset)}`, 8, 5, { font: "small", color: C.cyan, width: leftW - 7 });
  } else {
    const info = DOW[lt.dow]!;
    f.text("info", info, 8, 5, { font: "small", color: C.dim });
    const mark = dayMark(dayDelta(lt, here));
    if (mark) f.text("mark", mark, 8 + width(info, "small") + 3, 5, { font: "small", color: C.amber });
  }
  f.xpm("timeline", timeline(c, t, lt), 0, 14);

  if (cities.length > 1) {
    for (let i = 0; i < cities.length; i++) f.rect(`dot-${i}`, 71, 1 + i * 2, 1, 1, { fill: i === index ? C.white : C.faint });
  }
}

/** One row of the pair view: icon, name, day marker, time. */
function pairRow(f: Frame, row: number, c: City, t: number, here: LocalTime): void {
  const y = row * 8;
  const lt = timeOf(c, t);
  f.xpm(`p${row}-icon`, icon(partOf(c, t, lt)), 1, y + 2);
  let value: string, valueColor: string;
  if (showOffsets) {
    value = c.id === "here" ? `UTC${formatOffset(lt.offset)}` : formatOffset(lt.offset);
    valueColor = C.cyan;
  } else {
    const { time, ampm } = clock(lt);
    value = time + (ampm ? ampm[0] : "");
    valueColor = timeColor(lt);
  }
  const vw = width(value, "small");
  f.text(`p${row}-time`, value, 71, y, { font: "small", color: valueColor, align: "top_right" });
  const mark = showOffsets ? "" : dayMark(dayDelta(lt, here));
  let nameRoom = 71 - vw - 3 - 7;
  if (mark) {
    const mw = width(mark, "small");
    f.text(`p${row}-mark`, mark, 71 - vw - 2, y, { font: "small", color: C.amber, align: "top_right" });
    nameRoom -= mw + 2;
  }
  const name = nameFor(c, nameRoom);
  f.text(`p${row}-name`, name, 7, y, { font: "small", color: C.white, width: nameRoom, ...(width(name, "small") > nameRoom ? { scroll: 600 } : {}) });
}

/** One cell of the 2x2 grid: code coloured by daylight, time coloured by working hours. */
function gridCell(f: Frame, slot: number, c: City, t: number, here: LocalTime): void {
  const x = slot % 2 === 0 ? 0 : 37;
  const y = slot < 2 ? 0 : 8;
  const lt = timeOf(c, t);
  const part = partOf(c, t, lt);
  const codeColor = part === "day" ? COL.day : part === "twilight" ? COL.twilight : part === "night" ? COL.night : C.cyan;
  f.text(`g${slot}-code`, c.code, x + 1, y, { font: "small", color: codeColor });
  let value: string, color: string;
  if (showOffsets) { value = formatOffset(lt.offset); color = C.cyan; }
  else {
    const { time, ampm } = clock(lt);
    // 12-hour suffix only when it fits next to the code (the code colour still tells day from night).
    value = ampm && width(time + ampm[0], "small") <= 33 - width(c.code, "small") ? time + ampm[0] : time;
    color = timeColor(lt);
  }
  f.text(`g${slot}-time`, value, x + 35, y, { font: "small", color, align: "top_right" });
  const d = showOffsets ? 0 : dayDelta(lt, here);
  // A tiny day marker: an amber tick above (+1) or below (-1) the code.
  if (d !== 0) f.rect(`g${slot}-day`, x + 1, d > 0 ? y + 1 : y + 7, width(c.code, "small") - 1, 1, { fill: C.amber });
}

function draw(f: Frame): void {
  if (!ready) {
    f.text("loading", "World Clock", 36, 4, { font: "small", color: C.dim, align: "top_mid" });
    return;
  }
  if (cities.length === 0) {
    f.text("msg1", "No cities", 36, 0, { font: "small", color: C.amber, align: "top_mid" });
    f.text("msg2", "pick in settings", 36, 8, { font: "small", color: C.dim, align: "top_mid" });
    return;
  }
  const t = Date.now();
  const here = deviceTime(t);
  const n = cities.length;
  const m: Mode = n === 1 ? "single" : mode;
  if (m === "single") drawSingle(f, cities[index % n]!, t, here);
  else if (m === "pair") {
    pairRow(f, 0, cities[index % n]!, t, here);
    pairRow(f, 1, cities[(index + 1) % n]!, t, here);
  } else {
    for (let i = 0; i < Math.min(4, n); i++) gridCell(f, i, cities[i]!, t, here);
  }
  if (toast) {
    f.rect("toast-bg", 0, 0, 72, 16, { fill: "#000000E8", z: 10 });
    f.text("toast", toast, 36, 4, { font: "small", color: C.white, align: "top_mid", z: 11 });
  }
}

// ------------------------------------------------------------------------------------ app
/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  cities = [];
  index = 0;
  mode = "pair";
  showOffsets = false;
  h12 = false;
  workStart = 9 * 60;
  workEnd = 17 * 60;
  ready = false;
  toast = "";
}

function main(): void {
  const screen = new Screen(APP, draw);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  const flash = (text: string) => {
    toast = text;
    app.clearTimeout(toastTimer);
    toastTimer = app.timeout(() => { toast = ""; screen.paint(); }, 900);
    screen.paint();
  };

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    if (!ready || cities.length === 0) return;
    if (e.key === "encoder") {
      if (mode === "grid" || cities.length < 2) return;
      index = (index + e.delta + cities.length) % cities.length;
      screen.paint();
    } else if (e.key === "ok" && e.action === "short") {
      if (cities.length < 2) { flash("Add more cities"); return; }
      mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length]!;
      flash(mode === "single" ? "One city" : mode === "pair" ? "Two cities" : "All cities");
    } else if (e.key === "start" && e.action === "short") {
      showOffsets = !showOffsets;
      flash(showOffsets ? "UTC offsets" : "Local times");
    }
  });

  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    const ids = [s.city_1, s.city_2, s.city_3, s.city_4].map((v) => str(v, "none"));
    cities = [];
    for (const id of ids) {
      const c = id === "here" ? HERE : CITIES.find((x) => x.id === id);
      if (c && cities.indexOf(c) === -1) cities.push(c);
    }
    h12 = str(s.clock, "24h") === "12h";
    const v = str(s.view, "pair");
    mode = v === "single" || v === "grid" ? v : "pair";
    workStart = Math.max(0, Math.min(23, num(s.work_start, 9))) * 60;
    workEnd = Math.max(0, Math.min(24, num(s.work_end, 17))) * 60;
    ready = true;
    screen.paint();
    app.aligned(() => screen.paint(), 60_000);
  }).catch((err: unknown) => console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`));
}

main();
