// World Clock: your team's cities at a glance, with day/night and working hours.
//
//   single   Tokyo            22:45      over a 24 h line: night / day / work hours, now
//   pair     London   | Tokyo  +1        each half has its city's sky: day, dusk or stars
//            14:05    | 23:05
//   grid     SFO 06:05  NYC 09:05  /  LON 14:05  TYO 23:05
//
// The time is green in working hours and dimmed while people sleep.
// No Intl on the device: offsets and DST rules are computed in src/zones.ts. Repaints on the minute.
//
// Encoder: next/previous city (or pair) · OK: single / pair / grid · Start: local times <-> UTC offsets
// Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { backdrop, GREY, LABEL_Y, toast as drawToast, TROUBLE, VALUE_Y, type Page, type Tint } from "@shared/look";
import { Pixels } from "@shared/pixels";
import { loadSettings, watchSettings, num, str } from "@shared/settings";
import { width, pad2 } from "@shared/text";
import { C } from "@shared/ui";
import { registerFontMaps } from "@busy-app/busy-lib";
import { bold, small, extra_large, large } from "@busy-app/busy-lib/fonts";
import {
  CITIES, dayDelta, dayPart, deviceTime, formatOffset, localTime, sunElevation,
  type City, type DayPart, type LocalTime,
} from "./zones.ts";

registerFontMaps(bold);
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
  work: "#7DFFA0FF",
  awake: "#FFFFFFFF",
  asleep: "#A9B8E8FF",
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
/** The sky over a city, from the top of the screen down. */
const SKY: Record<DayPart, Tint> = {
  day: { ...GREY, label: "#CFE8FFFF", back: ["#0C3A70", "#124A88", "#19599C", "#2168AE"] },
  twilight: { ...GREY, label: "#FFD9B0FF", back: ["#241344", "#4A1D4C", "#7C3140", "#A34E28"] },
  night: { ...GREY, label: "#B9C8FFFF", back: ["#04061A", "#070A24", "#0A0F30", "#0D143C"] },
  none: { ...GREY, label: "#64D2FFFF", back: ["#06141A", "#081A22", "#0A202A", "#0C2632"] },
};
const STARS: Array<[number, number]> = [[5, 9], [13, 14], [20, 8], [26, 13], [31, 2], [33, 10], [17, 1], [9, 4]];

/** Stars and the sun, moon or globe for one part of the screen. */
function heavens(p: Pixels, part: DayPart, x: number, w: number, icon?: [number, number]): void {
  if (part === "night") for (let left = x; left < x + w; left += 36) for (const [sx, sy] of STARS) p.set(left + sx, sy, "#4A5890");
  if (!icon) return;
  const art = ICONS[part === "none" ? "globe" : part];
  p.sprite(icon[0], icon[1], art.rows, art.colors);
}

/**
 * Adds the city's day to the bottom two rows (20 minutes per pixel): bottom row daylight (night / twilight /
 * day from the sun's elevation), top row working hours, and a marker for now.
 */
function timeline(p: Pixels, c: City, t: number, lt: LocalTime): void {
  const nowMin = lt.h * 60 + lt.mi;
  const midnight = t - nowMin * 60_000;
  const weekend = lt.dow === 0 || lt.dow === 6;
  for (let x = 0; x < 71; x++) {
    const m = x * 20 + 10;
    let col: string;
    if (c.id === "utc" || c.id === "here") {
      const h = m / 60;
      col = h >= 7.5 && h < 19 ? "#C89A20" : h >= 6.5 && h < 20 ? "#A04A90" : "#3048A0";
    } else {
      const e = sunElevation(c.lat, c.lon, midnight + m * 60_000);
      col = e > 4 ? "#C89A20" : e > -6 ? "#A04A90" : "#3048A0";
    }
    p.set(x, 15, col);
    const inWork = workStart <= workEnd ? m >= workStart && m < workEnd : m >= workStart || m < workEnd;
    if (inWork && !weekend) p.set(x, 14, "#30B050");
  }
  const mx = Math.min(70, Math.floor(nowMin / 20));
  p.set(mx, 14, "#FFFFFF");
  p.set(mx, 15, "#FFFFFF");
}

// ------------------------------------------------------------------------------------ screens
/** Full name if it fits in `room`, else the short one, else the code. */
function nameFor(c: City, room: number): string {
  for (const n of [c.name, c.short]) if (n && width(n, "small") <= room) return n;
  return c.code;
}

function drawSingle(f: Frame, c: City, t: number, here: LocalTime): void {
  const lt = timeOf(c, t);
  const { time, ampm } = clock(lt);
  const right = cities.length > 1 ? 69 : 71;
  const part = partOf(c, t, lt);
  const sky = SKY[part];
  const ampmW = ampm ? width(ampm, "small") + 1 : 0;
  // Biggest clock that leaves room for the name on the left.
  const fullName = width(c.name, "small");
  const font = right - (width(time, "extra_large") + ampmW) - 5 >= Math.min(fullName, 36) ? "extra_large" : "large";
  const tw = width(time, font);
  const timeX = right - ampmW;
  backdrop(f, { tint: sky }, { index: index % cities.length, count: cities.length }, (p) => { heavens(p, part, 0, 72, [2, 7]); timeline(p, c, t, lt); });
  f.text("time", time, timeX, font === "extra_large" ? 0 : 1, { font, color: timeColor(lt), align: "top_right" });
  if (ampm) f.text("ampm", ampm, right, 4, { font: "small", color: C.dim, align: "top_right" });

  const leftW = timeX - tw - 4;
  const name = nameFor(c, leftW);
  f.text("name", name, 2, -1, { font: "small", color: sky.label, width: leftW, ...(width(name, "small") > leftW ? { scroll: 600 } : {}) });

  if (showOffsets) {
    f.text("info", `UTC${formatOffset(lt.offset)}`, 9, 5, { font: "small", color: C.cyan, width: leftW - 7 });
  } else {
    const info = DOW[lt.dow]!;
    f.text("info", info, 9, 5, { font: "small", color: C.dim });
    const mark = dayMark(dayDelta(lt, here));
    if (mark && 9 + width(info, "small") + 3 + width(mark, "small") <= leftW + 2) f.text("mark", mark, 9 + width(info, "small") + 3, 5, { font: "small", color: C.amber });
  }
}

/** Two cities, one per half: name over time, each under its own sky. */
function drawPair(f: Frame, pair: [City, City], t: number, here: LocalTime, page: Page): void {
  const part = pair.map((c) => partOf(c, t, timeOf(c, t)));
  const X = [2, 38];
  const icons = [false, false];
  pair.forEach((c, i) => {
    const x = X[i]!, end = i ? 70 : 35;
    const lt = timeOf(c, t);
    const sky = SKY[part[i]!];
    const mark = dayMark(dayDelta(lt, here));
    // Top right: the day difference, else a sun or moon where it fits.
    const markW = mark ? width(mark, "small") + 2 : 0;
    const name = nameFor(c, end - x - markW);
    if (mark) f.text(`p${i}-mark`, mark, end, LABEL_Y, { font: "small", color: "#FFC84AFF", align: "top_right" });
    else icons[i] = width(name, "small") + 7 <= end - x;
    f.text(`p${i}-name`, name, x, LABEL_Y, { font: "small", color: sky.label });
    if (showOffsets) { f.text(`p${i}-time`, formatOffset(lt.offset), x, VALUE_Y, { font: "bold", color: C.white }); return; }
    const { time, ampm } = clock(lt);
    f.text(`p${i}-time`, time, x, VALUE_Y, { font: "bold", color: timeColor(lt) });
    // Without room for it, the sky still tells morning from evening.
    const after = x + width(time, "bold") + 2;
    if (ampm && after + width(ampm[0]!, "small") <= end) f.text(`p${i}-ampm`, ampm[0]!, after, 8, { font: "small", color: sky.label });
  });
  backdrop(f, [{ tint: SKY[part[0]!] }, { tint: SKY[part[1]!] }], page, (p) => {
    heavens(p, part[0]!, 0, 36, icons[0] ? [30, 1] : undefined);
    heavens(p, part[1]!, 36, 35, icons[1] ? [65, 1] : undefined);
  });
}

/** One cell of the 2x2 grid: code coloured by daylight, time coloured by working hours. */
function gridCell(f: Frame, slot: number, c: City, t: number, here: LocalTime): void {
  const x = slot % 2 === 0 ? 0 : 37;
  const y = slot < 2 ? 0 : 8;
  const lt = timeOf(c, t);
  const part = partOf(c, t, lt);
  const codeColor = part === "day" ? "#FFE08AFF" : part === "twilight" ? COL.twilight : part === "night" ? COL.night : C.cyan;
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
    backdrop(f, { tint: GREY });
    f.text("loading", "World Clock", 36, 4, { font: "small", color: C.dim, align: "top_mid" });
    return;
  }
  if (cities.length === 0) {
    backdrop(f, { tint: TROUBLE });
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
    drawPair(f, [cities[index % n]!, cities[(index + 1) % n]!], t, here, { index: index % n, count: n });
  } else {
    backdrop(f, { tint: GREY }, undefined, (p) => {
      for (let i = 0; i < Math.min(4, n); i++) {
        const { back } = SKY[partOf(cities[i]!, t, timeOf(cities[i]!, t))];
        for (let y = 0; y < 8; y++) p.rect(i % 2 ? 36 : 0, y + (i < 2 ? 0 : 8), 36, 1, back[y >> 1]!);
      }
    });
    for (let i = 0; i < Math.min(4, n); i++) gridCell(f, i, cities[i]!, t, here);
  }
  drawToast(f, toast);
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
