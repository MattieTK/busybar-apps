// Countdown: big, friendly countdowns to the days you care about.
//
//   ┌──────────────────────────────────────────┐
//   │ 53   Christmas                          •│
//   │ 53   days 14h                           ·│
//   │ ▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀────── │  progress since the last one
//   └──────────────────────────────────────────┘
//
// Under 24 hours the firmware's own countdown element ticks the seconds on the device (no requests);
// the app itself repaints once a minute. At zero: confetti, a chime and the notification LED.
//
// Encoder: previous/next event · OK: days / weeks / date view · Start: auto-cycle events on/off
// OK (long): preview the celebration · Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { loadSettings, watchSettings, num, str } from "@shared/settings";
import { playAudio } from "@shared/device";
import { ascii, width } from "@shared/text";
import { C } from "@shared/ui";
import type { DeviceFont } from "@shared/device";
import { registerFontMaps } from "@busy-app/busy-lib";
import { small, large, extra_large, bold, normal } from "@busy-app/busy-lib/fonts";
import {
  DAY, HOUR, autoEvents, formatClock, formatDate, occurrence, ordinal, sortOccurrences, userEvent,
  type EventDef, type EventSettings, type Occurrence,
} from "./events.ts";

// Fonts measured at run time with computed names need their metrics bundled explicitly.
registerFontMaps(small);
registerFontMaps(large);
registerFontMaps(extra_large);
registerFontMaps(bold);
registerFontMaps(normal);

const APP = manifest.id;
const CHIME = "shared/calendar_event_starts.snd";

const EMPTY = { name: "", date: "", time: "00:00", repeat: "none" };
const DEFAULTS = {
  auto_events: "when_empty",
  after_event: "since",
  cycle_seconds: 0,
  clock_24h: true,
  event_1: EMPTY as EventSettings,
  event_2: EMPTY as EventSettings,
  event_3: EMPTY as EventSettings,
  event_4: EMPTY as EventSettings,
};

type View = "count" | "weeks" | "date";

// ------------------------------------------------------------------------------------ state
let ready = false;
let defs: EventDef[] = [];
let occs: Occurrence[] = [];
let index = 0;
let selectedKey = "";
let viewIndex = 0;
let clock24 = true;
let hidePast = false;
let seen: Record<string, number> = {};
/** Celebration overlay: which event, when it began. */
let party: { key: string; start: number; until: number } | null = null;
let toast = "";

// ------------------------------------------------------------------------------------ helpers
/** Same colour at a lower alpha ("#RRGGBBAA"). */
const alpha = (c: string, a: number) => c.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, "0").toUpperCase();

function viewsFor(o: Occurrence, now: number): View[] {
  if (o.def.error) return ["count"];
  if (o.phase === "upcoming" && o.at - now >= DAY) return ["count", "weeks", "date"];
  if (o.phase === "past" && now - o.at >= DAY) return ["count", "weeks", "date"];
  return ["count", "date"];
}

function currentView(o: Occurrence, now: number): View {
  const v = viewsFor(o, now);
  return v[viewIndex % v.length]!;
}

/** Big number on the left, picking the largest font it fits. Returns the x where the right column starts. */
function bigNumber(f: Frame, text: string, color: string): number {
  const fonts: Array<[DeviceFont, number]> = [["extra_large", -1], ["large", 0], ["bold", 2]];
  for (const [font, y] of fonts) {
    const w = width(text, font);
    if (w <= 36 || font === "bold") {
      f.text("big", text, 1, y, { font, color });
      return w + 4;
    }
  }
  return 0;
}

/** Name (accent colour) + a detail line, in the column right of the big number. */
function sideLines(f: Frame, x: number, name: string, detail: string, color: string, detailColor: string = C.white): void {
  const room = 70 - x;
  const nameScroll = width(name, "small") > room;
  f.text("name", name, x, -1, { font: "small", color, width: room, ...(nameScroll ? { scroll: 600 } : {}) });
  f.text("detail", detail, x, 5, { font: "small", color: detailColor, width: room });
}

/**
 * A centred title: bold when it fits, else small, else small and marqueeing. (A clip width makes the
 * text box that wide, which would defeat centring, so it is only set when the text overflows.)
 */
function centered(f: Frame, id: string, text: string, y: number, color: string, room: number, z?: number): void {
  if (width(text, "bold") <= room) { f.text(id, text, 36, y, { font: "bold", color, align: "top_mid", z }); return; }
  if (width(text, "small") <= room) { f.text(id, text, 36, y + 1, { font: "small", color, align: "top_mid", z }); return; }
  f.text(id, text, 36, y + 1, { font: "small", color, align: "top_mid", width: room, scroll: 600, z });
}

/** Progress bar across the bottom: rows 14-15. */
function progress(f: Frame, frac: number, color: string): void {
  const W = 69;
  const fill = Math.max(0, Math.min(W, Math.round(frac * W)));
  f.rect("bar-bg", 0, 14, W, 2, { fill: alpha(color, 0.18) });
  if (fill > 0) f.rect("bar", 0, 14, fill, 2, { fill: color });
  if (fill > 0 && fill < W) f.rect("bar-head", fill - 1, 14, 1, 2, { fill: C.white });
}

/** Vertical page dots in the right-most column. */
function dots(f: Frame): void {
  if (occs.length < 2) return;
  for (let i = 0; i < occs.length; i++) {
    const on = i === index;
    f.rect(`dot-${i}`, 71, 1 + i * 2, 1, 1, { fill: on ? occs[i]!.def.color : C.faint });
  }
}

function ageOf(o: Occurrence): number {
  if (o.def.auto || o.def.repeat !== "yearly" || o.def.kind !== "birthday") return 0;
  const n = new Date(o.at).getFullYear() - o.def.y;
  return n > 0 && n < 200 ? n : 0;
}

// ------------------------------------------------------------------------------------ screens
function drawUpcoming(f: Frame, o: Occurrence, now: number): void {
  const def = o.def;
  const left = o.at - now;
  const view = currentView(o, now);
  const name = def.name;

  if (view === "date") {
    const age = ageOf(o);
    f.text("name", name, 1, -1, { font: "small", color: def.color, width: age ? 51 : 69, ...(width(name, "small") > (age ? 51 : 69) ? { scroll: 600 } : {}) });
    if (age) f.text("age", ordinal(age), 70, -1, { font: "small", color: C.dim, align: "top_right" });
    const midnight = def.h === 0 && def.mi === 0 && def.s === 0;
    const when = `${formatDate(o.at, now)}${midnight ? "" : " " + formatClock(o.at, clock24)}`;
    f.text("detail", when, 1, 5, { font: "small", color: C.white, width: 70 });
  } else if (left < DAY) {
    // The firmware ticks this one: zero requests per second.
    f.text("name", name, 1, -1, { font: "small", color: def.color, width: 70, ...(width(name, "small") > 70 ? { scroll: 600 } : {}) });
    f.countdown("cd", o.at / 1000, 1, 5, { direction: "time_left", showHours: "always", color: C.white });
    const today = new Date(o.at).getDate() === new Date(now).getDate();
    f.text("when", `${today ? "today" : "tmrw"} ${formatClock(o.at, clock24)}`, 70, 5, { font: "small", color: C.dim, align: "top_right" });
  } else {
    const days = Math.floor(left / DAY);
    const hours = Math.floor((left % DAY) / HOUR);
    let big: string, detail: string;
    if (view === "weeks" && days >= 7) {
      const w = Math.floor(days / 7), d = days % 7;
      big = String(w);
      detail = d ? `wk ${d}d` : w === 1 ? "week" : "weeks";
    } else {
      big = String(days);
      detail = days < 10 && hours ? `${days === 1 ? "day" : "days"} ${hours}h` : days === 1 ? "day" : "days";
      if (view === "weeks") detail += " left";
    }
    const x = bigNumber(f, big, C.white);
    sideLines(f, x, name, detail, def.color, C.white);
  }

  const span = o.at - o.from;
  const frac = Number.isFinite(span) && span > 0 ? (now - o.from) / span : 0;
  progress(f, frac, def.color);
}

/** Static "it's on" screen (after the confetti). */
function drawActive(f: Frame, o: Occurrence, now: number): void {
  const def = o.def;
  const view = currentView(o, now);
  sparkles(f, def.color, now, false);
  centered(f, "name", def.name, -1, def.color, 64);
  let line: string;
  if (view === "date") line = `${formatDate(o.at, now)} ${formatClock(o.at, clock24)}`;
  else if (def.kind === "weekend") line = "enjoy it!";
  else {
    const age = ageOf(o);
    line = age ? `happy ${ordinal(age)}!` : now - o.at < HOUR ? "is happening!" : "is today!";
  }
  f.text("detail", line, 36, 7, { font: "small", color: C.white, align: "top_mid" });
}

function drawPast(f: Frame, o: Occurrence, now: number): void {
  const def = o.def;
  const ago = now - o.at;
  const view = currentView(o, now);
  if (view === "date") {
    f.text("name", def.name, 1, -1, { font: "small", color: def.color, width: 70 });
    f.text("detail", `was ${formatDate(o.at, now)}`, 1, 5, { font: "small", color: C.dim, width: 70 });
    return;
  }
  if (ago < DAY) {
    f.text("name", def.name, 1, -1, { font: "small", color: def.color, width: 70 });
    f.countdown("cd", o.at / 1000, 1, 5, { direction: "time_since", showHours: "always", color: C.dim });
    f.text("when", "ago", 70, 5, { font: "small", color: C.dim, align: "top_right" });
    return;
  }
  const days = Math.floor(ago / DAY);
  let big = String(days), detail = days === 1 ? "day since" : "days since";
  if (view === "weeks" && days >= 7) { big = String(Math.floor(days / 7)); detail = `wk ${days % 7}d ago`; }
  const x = bigNumber(f, big, C.dim);
  sideLines(f, x, def.name, detail, def.color, C.dim);
}

function drawError(f: Frame, o: Occurrence): void {
  f.text("name", `Event ${o.def.slot}: ${o.def.name}`, 1, -1, { font: "small", color: C.amber, width: 70, scroll: 600 });
  f.text("detail", `date? ${o.def.error ?? ""}`, 1, 7, { font: "small", color: C.dim, width: 70, scroll: 600 });
}

// ------------------------------------------------------------------------------------ celebration
const CONFETTI = ["#FF3B30FF", "#FFD60AFF", "#30D158FF", "#38D6FFFF", "#FF4FA3FF", "#B57BFFFF", "#FFFFFFFF"];
const N_CONFETTI = 18;

/** Cheap deterministic pseudo-random in [0,1) for particle i, channel k. */
const rnd = (i: number, k: number) => {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Falling confetti (animated) or a few fixed twinkles (static). */
function sparkles(f: Frame, color: string, now: number, animated: boolean): void {
  if (!animated) {
    const pts: Array<[number, number, string]> = [[2, 2, color], [4, 11, C.white], [1, 7, color], [67, 2, color], [69, 9, C.white], [66, 13, color]];
    pts.forEach(([x, y, c], i) => f.rect(`tw-${i}`, x, y, 1, 1, { fill: c }));
    return;
  }
  const t = now / 1000;
  for (let i = 0; i < N_CONFETTI; i++) {
    const speed = 6 + rnd(i, 1) * 10; // px per second
    const x = Math.floor(rnd(i, 0) * 72 + Math.sin(t * 3 + i) * 1.5);
    const y = Math.floor(((t * speed + rnd(i, 2) * 20) % 20) - 2);
    const c = CONFETTI[i % CONFETTI.length]!;
    f.rect(`cf-${i}`, x, y, i % 3 === 0 ? 2 : 1, 1, { fill: c });
  }
}

function drawParty(f: Frame, o: Occurrence, now: number): void {
  const def = o.def;
  sparkles(f, def.color, now, true);
  const flash = Math.floor((now - (party?.start ?? now)) / 400) % 2 === 0;
  centered(f, "name", def.name, -1, flash ? C.white : def.color, 72, 2);
  const age = ageOf(o);
  f.text("detail", def.kind === "weekend" ? "it's the weekend!" : age ? `happy ${ordinal(age)}!` : "it's time!", 36, 7, { font: "small", color: flash ? def.color : C.white, align: "top_mid", z: 2 });
}

// ------------------------------------------------------------------------------------ frame
function draw(f: Frame): void {
  const now = Date.now();
  if (!ready) {
    f.text("loading", "Countdown", 36, 4, { font: "small", color: C.dim, align: "top_mid" });
    return;
  }
  if (occs.length === 0) {
    f.text("name", "No events", 36, -1, { font: "small", color: C.amber, align: "top_mid" });
    f.text("detail", "add some in settings", 36, 7, { font: "small", color: C.dim, align: "top_mid" });
    return;
  }
  const o = occs[index]!;
  if (party && party.key === o.def.key && now < party.until) drawParty(f, o, now);
  else if (o.def.error) drawError(f, o);
  else if (o.phase === "upcoming") drawUpcoming(f, o, now);
  else if (o.phase === "active") drawActive(f, o, now);
  else drawPast(f, o, now);
  dots(f);
  if (toast) {
    f.rect("toast-bg", 0, 0, 72, 16, { fill: "#000000E8", z: 10 });
    f.text("toast", toast, 36, 4, { font: "small", color: C.white, align: "top_mid", z: 11 });
  }
}

// ------------------------------------------------------------------------------------ app
function loadSeen(): void {
  try { seen = JSON.parse(localStorage.getItem("seen") ?? "{}") as Record<string, number>; } catch { seen = {}; }
}

/** Remembers when each one-off event was first seen (its progress bar start). Writes only on change. */
function updateSeen(now: number): void {
  const next: Record<string, number> = {};
  let changed = false;
  for (const d of defs) {
    if (d.auto || d.error || d.repeat !== "none") continue;
    next[d.key] = seen[d.key] ?? now;
    if (seen[d.key] === undefined) changed = true;
  }
  if (Object.keys(seen).length !== Object.keys(next).length) changed = true;
  seen = next;
  if (changed) {
    try { localStorage.setItem("seen", JSON.stringify(seen)); } catch (err) { console.error(`${APP}: ${String(err)}`); }
  }
}

/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  ready = false;
  defs = [];
  occs = [];
  index = 0;
  selectedKey = "";
  viewIndex = 0;
  clock24 = true;
  hidePast = false;
  seen = {};
  party = null;
  toast = "";
}

function main(): void {
  const screen = new Screen(APP, draw);
  let autoMode = "when_empty";
  let userDefs: EventDef[] = [];
  let cycleMs = 0;
  let cycling = false;
  let cycleTimer: ReturnType<typeof setInterval> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let zeroTimer: ReturnType<typeof setTimeout> | undefined;
  let partyTimer: ReturnType<typeof setInterval> | undefined;
  const lastPhase = new Map<string, string>();

  const flash = (text: string) => {
    toast = text;
    app.clearTimeout(toastTimer);
    toastTimer = app.timeout(() => { toast = ""; screen.paint(); }, 900);
    screen.paint();
  };

  const select = (i: number) => {
    if (occs.length === 0) return;
    index = ((i % occs.length) + occs.length) % occs.length;
    selectedKey = occs[index]!.def.key;
  };

  const startParty = (key: string, withSound: boolean, ms = 8000) => {
    const i = occs.findIndex((o) => o.def.key === key);
    if (i < 0) return;
    select(i);
    const now = Date.now();
    party = { key, start: now, until: now + ms };
    console.log(`${APP}: celebrating ${occs[i]!.def.name}${withSound ? " (chime)" : ""}`);
    if (withSound) playAudio({ application_name: APP, stock_path: CHIME });
    app.clearInterval(partyTimer);
    partyTimer = app.interval(() => {
      if (!party || Date.now() >= party.until) {
        party = null;
        app.clearInterval(partyTimer);
        partyTimer = undefined;
      }
      screen.paint();
    }, 125);
    screen.paint(occs[i]!.def.color);
  };

  /** Recomputes every occurrence, keeps the selection, schedules the next zero, fires celebrations. */
  const recompute = (initial = false) => {
    const now = Date.now();
    const autos = autoMode === "always" || (autoMode === "when_empty" && userDefs.length === 0) ? autoEvents(now, userDefs) : [];
    defs = [...userDefs, ...autos];
    let list = defs.map((d) => occurrence(d, now, seen[d.key]));
    if (hidePast) list = list.filter((o) => o.phase !== "past" || o.def.error);
    occs = sortOccurrences(list);
    const found = occs.findIndex((o) => o.def.key === selectedKey);
    select(found >= 0 ? found : 0);

    // Celebrate transitions upcoming -> active (or, at launch, something that started minutes ago).
    let celebrate: Occurrence | undefined;
    for (const o of occs) {
      const before = lastPhase.get(o.def.key);
      if (o.phase === "active" && !o.def.error && ((before === "upcoming") || (initial && now - o.at < 15 * 60_000))) celebrate ??= o;
      lastPhase.set(o.def.key, o.phase);
    }

    // Land exactly on the next zero, rather than up to a minute late.
    app.clearTimeout(zeroTimer);
    zeroTimer = undefined;
    const nextZero = occs.filter((o) => o.phase === "upcoming" && !o.def.error).reduce((m, o) => Math.min(m, o.at), Infinity);
    if (nextZero - now < 61_000) zeroTimer = app.timeout(() => { recompute(); }, Math.max(0, nextZero - now) + 20);

    if (celebrate) startParty(celebrate.def.key, !initial, initial ? 5000 : 10_000);
    else screen.paint();
  };

  const startCycle = () => {
    app.clearInterval(cycleTimer);
    cycleTimer = undefined;
    if (cycling) cycleTimer = app.interval(() => { if (!party && occs.length > 1) { select(index + 1); screen.paint(); } }, cycleMs || 8000);
  };

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    if (!ready) return;
    if (e.key === "encoder") {
      party = null;
      select(index + e.delta);
      startCycle();
      screen.paint();
      return;
    }
    if (e.key === "ok" && e.action === "short") {
      if (party) { party = null; screen.paint(); return; }
      const o = occs[index];
      if (!o) return;
      viewIndex = (viewIndex + 1) % 6; // 6 = lcm of the 2- and 3-view cycles
      const v = currentView(o, Date.now());
      flash(v === "date" ? "Date" : v === "weeks" ? "Weeks" : o.phase === "upcoming" && o.at - Date.now() >= DAY ? "Days" : "Countdown");
      return;
    }
    if (e.key === "ok" && e.action === "long") {
      const o = occs[index];
      if (o && !o.def.error) startParty(o.def.key, true, 6000);
      return;
    }
    if (e.key === "start" && e.action === "short") {
      cycling = !cycling;
      startCycle();
      flash(cycling ? "Auto-cycle on" : "Auto-cycle off");
    }
  });

  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    autoMode = str(s.auto_events, "when_empty");
    hidePast = str(s.after_event, "since") === "hide";
    clock24 = s.clock_24h !== false;
    cycleMs = Math.max(0, num(s.cycle_seconds, 0)) * 1000;
    cycling = cycleMs > 0;
    const groups = [s.event_1, s.event_2, s.event_3, s.event_4];
    userDefs = [];
    groups.forEach((g, i) => {
      const def = userEvent(i + 1, g as EventSettings | undefined);
      if (def) userDefs.push({ ...def, name: ascii(def.name, `Event ${i + 1}`) });
    });
    loadSeen();
    defs = userDefs;
    updateSeen(Date.now());
    ready = true;
    recompute(true);
    startCycle();
    app.aligned(() => recompute(), 60_000);
  }).catch((err: unknown) => {
    console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);
  });
}

main();
