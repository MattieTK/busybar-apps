// Follower Count: up to four social/creator counters with today's change and milestone parties.
//
//   [logo]  torvalds  +12 <- whose count, and the change since the day's first reading
//           330,088       <- the count: full with separators when it fits, else 330K
//
// The background is the network's colour, and the count's own graph once there are a few hours of it.
//
// Encoder: previous/next counter - OK: pause/resume auto-rotate - Start: refresh now - Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import type { DeviceFont } from "@shared/device";
import { playAudio } from "@shared/device";
import { poll } from "@shared/net";
import { loadSettings, watchSettings, bool, num, str } from "@shared/settings";
import { Setup } from "@shared/setup";
import { backdrop, LABEL_Y, spread, tint, toast as drawToast, VALUE_Y, type Page } from "@shared/look";
import { compact, width } from "@shared/text";
import { C, loading } from "@shared/ui";
import { registerFontMaps } from "@busy-app/busy-lib";
import { bold, condensed, normal, small } from "@busy-app/busy-lib/fonts";
import { fetchCount, parseAccount, type Counter, type Keys } from "./sources.ts";
import { logo } from "./logos.ts";
import { record, trend } from "./store.ts";

registerFontMaps(bold);
registerFontMaps(condensed);
registerFontMaps(normal);
registerFontMaps(small);

const APP = manifest.id;
const DEFAULTS = {
  source_1: "github", account_1: "",
  source_2: "bsky", account_2: "",
  source_3: "mastodon", account_3: "",
  source_4: "youtube", account_4: "",
  youtube_api_key: "",
  github_token: "",
  rotate_seconds: 8,
  refresh_minutes: 10,
  celebrate: true,
};

/** Brand-ish colour per source, for the background and the LED during a celebration. */
const LED: Record<Counter["kind"], string> = {
  github: "#FFFFFFFF", repo: "#FFB400FF", bsky: "#1185FEFF", mastodon: "#6364FFFF", youtube: "#FF1A1AFF", npm: "#CB3837FF", codeberg: "#2185D0FF",
};

const CONFETTI = ["#FF3B30", "#FFB000", "#34C759", "#64D2FF", "#FF375F", "#BF5AF2", "#FFFFFF"];

let counters: Counter[] = [];
let badSpecs: string[] = [];
let setup: Setup | null = null;
let deltas: Record<string, number> = {};
let index = 0;
let paused = false;
let started = false;
let toast = "";
let party: { counter: Counter; milestone: number; frame: number; bits: Array<{ x: number; y: number; v: number; c: string; w: number }> } | null = null;

/** 1234567 -> "1,234,567" (no Intl on the device). */
function grouped(n: number): string {
  const s = String(Math.round(Math.abs(n)));
  return (n < 0 ? "-" : "") + s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function deltaText(d: number): string {
  if (d === 0) return "+0";
  const a = Math.abs(d);
  return (d > 0 ? "+" : "-") + (a >= 10000 ? compact(a) : grouped(a));
}

/** Biggest legible rendering of a count in `room` px: full number first, compact only if it must. */
function fitCount(n: number, room: number): { text: string; font: DeviceFont } {
  const full = grouped(n), short = compact(n);
  const options: Array<[string, DeviceFont]> = [[full, "bold"], [full, "normal"], [full, "condensed"], [short, "bold"], [short, "normal"], [short, "small"]];
  for (const [text, font] of options) if (width(text, font) <= room) return { text, font };
  return { text: short, font: "small" };
}

function centered(f: Frame, id: string, text: string, y: number, color: string, x0 = 0, w = 72): void {
  if (width(text, "small") <= w) f.text(id, text, x0 + Math.floor(w / 2), y, { font: "small", color, align: "top_mid" });
  else f.text(id, text, x0, y, { font: "small", color, width: w, scroll: 900 });
}

function drawParty(f: Frame): void {
  const p = party!;
  backdrop(f, { tint: tint(LED[p.counter.kind]) });
  f.xpm("logo", logo(p.counter.kind), 2, 3);
  const text = `${p.milestone >= 10000 ? compact(p.milestone) : grouped(p.milestone)}!`;
  const font: DeviceFont = width(text, "bold") <= 58 ? "bold" : "normal";
  f.text("party-n", text, 41, -1, { font, color: p.frame % 4 < 2 ? C.amber : C.white, align: "top_mid" });
  centered(f, "party-l", `${p.counter.label} ${p.counter.unit}`, 8, C.white, 14, 58);
  p.bits.forEach((b, i) => f.rect(`cf${i}`, b.x, Math.floor(b.y), b.w, 1, { fill: b.c + "FF", z: 5 }));
}

function draw(f: Frame): void {
  if (party) { drawParty(f); return; }
  if (setup) { setup.draw(f); return; }
  if (counters.length === 0) { loading(f, "Counting..."); return; }
  const c = counters[index]!;
  if (!started && c.value === null && !c.error) { loading(f, "Counting..."); return; }
  const t = tint(LED[c.kind]);
  const page: Page | undefined = counters.length > 1 ? { index, count: counters.length, color: paused ? "#FFB000" : undefined } : undefined;
  const right = page ? 69 : 71;
  const X = 15;
  const room = right - X;
  if (c.value === null) {
    backdrop(f, { tint: t }, page);
    f.text("label", c.label, X, LABEL_Y, { font: "small", color: t.label, width: room, scroll: 900 });
    f.text("err", c.error || "Loading...", X, 7, { font: "small", color: c.error ? C.amber : C.dim, width: room, scroll: 900 });
  } else {
    const fit = fitCount(c.value, room);
    backdrop(f, { tint: t, graph: spread(trend(c.key), 72), quiet: [[0, X + width(fit.text, fit.font) + 1]] }, page);
    f.text("count", fit.text, X, fit.font === "small" ? 7 : VALUE_Y, { font: fit.font, color: C.white });
    const d = deltas[c.key] ?? 0;
    const dt = d ? deltaText(d) : "";
    const dw = dt ? width(dt, "small") + 3 : 0;
    f.text("delta", dt, right, LABEL_Y, { font: "small", color: d > 0 ? C.green : C.red, align: "top_right" });
    f.text("label", c.label, X, LABEL_Y, { font: "small", color: t.label, width: room - dw, scroll: 600, scrollStartDelay: 2500 });
    if (c.error) f.rect("stale", 0, 15, 2, 1, { fill: C.amber });
  }
  f.xpm("logo", logo(c.kind), 2, 3);
  drawToast(f, toast);
}

/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  counters = [];
  badSpecs = [];
  setup = null;
  deltas = {};
  index = 0;
  paused = false;
  started = false;
  toast = "";
  party = null;
}

function main(): void {
  const screen = new Screen(APP, draw);
  let keys: Keys = { youtube: "", github: "" };
  let rotateMs = DEFAULTS.rotate_seconds * 1000;
  let refreshMs = DEFAULTS.refresh_minutes * 60_000;
  let celebrate = true;
  let rotateTimer: ReturnType<typeof setInterval> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let partyTimer: ReturnType<typeof setInterval> | undefined;
  let stopPoll: () => void = () => {};
  let lastManual = 0;
  const queue: Array<{ counter: Counter; milestone: number }> = [];

  const flash = (text: string, ms = 1000) => {
    toast = text;
    app.clearTimeout(toastTimer);
    toastTimer = app.timeout(() => { toast = ""; screen.paint(); }, ms);
    screen.paint();
  };

  const startRotate = () => {
    app.clearInterval(rotateTimer);
    rotateTimer = undefined;
    if (rotateMs > 0 && !paused && counters.length > 1) {
      rotateTimer = app.interval(() => { if (!party) { index = (index + 1) % counters.length; screen.paint(); } }, rotateMs);
    }
  };

  /** Confetti: 22 one-pixel streamers falling for 4 s at ~8 fps (only moved rects are sent). */
  const nextParty = () => {
    const item = queue.shift();
    if (!item) return;
    const bits = [];
    for (let i = 0; i < 22; i++) {
      bits.push({ x: Math.floor(Math.random() * 72), y: -Math.random() * 16, v: 0.6 + Math.random() * 1.2, c: CONFETTI[i % CONFETTI.length]!, w: Math.random() < 0.3 ? 2 : 1 });
    }
    party = { ...item, frame: 0, bits };
    index = Math.max(0, counters.indexOf(item.counter));
    playAudio({ application_name: APP, stock_path: "shared/calendar_event_starts.snd" });
    console.info(`${APP}: milestone ${item.milestone} for ${item.counter.key}`);
    screen.paint(LED[item.counter.kind]);
    partyTimer = app.interval(() => {
      const p = party!;
      p.frame++;
      for (const b of p.bits) {
        b.y += b.v;
        if (b.y > 16) { b.y = -1 - Math.random() * 4; b.x = Math.floor(Math.random() * 72); }
      }
      if (p.frame >= 32) {
        app.clearInterval(partyTimer);
        partyTimer = undefined;
        party = null;
        screen.frame.invalidate(); // resend the normal screen in full after the confetti
        screen.paint();
        if (queue.length) app.timeout(nextParty, 400);
        return;
      }
      screen.paint();
    }, 125);
  };

  const refresh = async (): Promise<void> => {
    let ok = 0;
    const keysList = counters.map((c) => c.key);
    for (const c of counters) {
      try {
        const v = await fetchCount(c, keys);
        if (app.stopped) return;
        c.value = v;
        c.error = "";
        c.updatedAt = Date.now();
        const r = record(c.key, v, keysList);
        deltas[c.key] = r.delta;
        if (r.milestone && celebrate) queue.push({ counter: c, milestone: r.milestone });
        ok++;
      } catch (err) {
        if (app.stopped) return;
        c.error = err instanceof Error ? err.message : String(err);
        console.error(`${APP}: ${c.key}: ${c.error}`);
      }
      screen.paint();
    }
    started = true;
    screen.paint();
    if (queue.length && !party) nextParty();
    if (ok === 0) throw new Error("all counters failed");
  };

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    if (party) {
      // Any key ends the party early.
      if (e.key === "encoder" || e.action === "short") { party.frame = 31; }
      return;
    }
    if (e.key === "encoder" && counters.length > 0) {
      index = (index + e.delta + counters.length) % counters.length;
      startRotate();
      screen.paint();
      return;
    }
    if (e.key === "ok" && e.action === "short" && counters.length > 1) {
      paused = !paused;
      startRotate();
      flash(paused ? "Rotation paused" : "Rotation on");
      return;
    }
    if (e.key === "start" && e.action === "short" && counters.length > 0) {
      // GitHub allows 60 unauthenticated requests an hour: don't let a finger burn through them.
      if (Date.now() - lastManual < 30_000) { flash("Just refreshed"); return; }
      lastManual = Date.now();
      flash("Refreshing...", 700);
      stopPoll();
      stopPoll = poll(refresh, refreshMs, () => screen.paint());
    }
  });

  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    const v = s as Record<string, unknown>;
    keys = { youtube: str(v.youtube_api_key).trim(), github: str(v.github_token).trim() };
    rotateMs = Math.max(0, Math.min(120, num(v.rotate_seconds, 8))) * 1000;
    refreshMs = Math.max(5, Math.min(240, num(v.refresh_minutes, 10))) * 60_000;
    celebrate = bool(v.celebrate, true);
    const seen: Record<string, true> = {};
    for (let i = 1; i <= 4; i++) {
      const account = str(v[`account_${i}`]).trim();
      if (!account) continue;
      const c = parseAccount(str(v[`source_${i}`]), account);
      if (typeof c === "string") { badSpecs.push(c); continue; }
      if (seen[c.key]) continue;
      seen[c.key] = true;
      counters.push(c);
    }
    if (badSpecs.length) console.warn(`${APP}: ignored: ${badSpecs.join("; ")}`);
    if (badSpecs.length && counters.length) flash(`Skipped: ${badSpecs.join("; ")}`, 4500);
    if (counters.length === 0) setup = new Setup(app, screen, manifest.name, badSpecs[0] ?? "Add an account");
    screen.paint();
    if (setup) return;
    stopPoll = poll(refresh, refreshMs, () => screen.paint());
    app.onStop(() => stopPoll());
    startRotate();
  });
}

main();
