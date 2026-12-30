// Speed Test: download, upload and ping of your internet line, measured against Cloudflare's network.
//
//   ┌────────────────────────────────┐
//   │ v DOWN         ^ UP            │   the background of each half is its speed over time
//   │ 928 Mb         125 Mb          │
//   └────────────────────────────────┘
//
// A computer in the same network measures (helper/speedtest-helper.mjs); the bar starts it and shows it.
//
// Start: run a test - Encoder: speeds / ping / history / about - Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { getWifiAddress } from "@shared/device";
import { loadSettings, watchSettings, str } from "@shared/settings";
import { ascii } from "@shared/text";
import { C, loading } from "@shared/ui";
import { registerFontMaps } from "@busy-app/busy-lib";
import { bold, normal, small } from "@busy-app/busy-lib/fonts";
import { GREY, TROUBLE } from "@shared/look";
import { CYAN, ORANGE, PURPLE, panels, poster, TRACE, type Panel } from "./scenes.ts";
import { Cancelled, runOnHelper, TestError, type Progress, type Result } from "./engine.ts";

registerFontMaps(bold);
registerFontMaps(normal);
registerFontMaps(small);

const APP = manifest.id;
const DEFAULTS = { helper: "", repeat: "off" };
const HELPER_PORT = 7273;
const HISTORY = 24;
const PAGES = ["speeds", "ping", "history", "about"] as const;

interface Entry { down: number; up: number; ping: number; jitter: number; colo: string; at: number; /** Graphs of the newest test, one digit per column. */ downs?: string; ups?: string; pings?: string }

let ready = false;
/** host:port, or "" until a helper has filled it in. */
let helper = "";
let results: Entry[] = []; // oldest first
let page = 0;
let running: Progress | null = null;
/** Readings of the running test, one per graph column. */
let trace: Record<Progress["phase"], number[]> = { ping: [], down: [], up: [] };
let downSoFar = 0;
let flicker = false;
let error = "";
/** The bar's own address, for the setup screen. */
let address = "";
/** Cloudflare refused: no tests before this time. */
let retryAt = 0;

/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  ready = false;
  helper = "";
  results = [];
  page = 0;
  running = null;
  error = "";
  retryAt = 0;
}

// ---------------------------------------------------------------- numbers
function speed(mbps: number): string {
  return mbps >= 99.95 ? String(Math.round(mbps)) : mbps >= 9.95 ? mbps.toFixed(1) : mbps.toFixed(2);
}
const millis = (ms: number): string => (ms >= 10 ? String(Math.round(ms)) : ms.toFixed(1));

function ago(at: number): string {
  const m = Math.floor((Date.now() - at) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  return m < 48 * 60 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`;
}

// ---------------------------------------------------------------- drawing
/** Graph columns as one digit each, to keep the stored results small. */
const pack = (values: number[], n: number): string => {
  const top = Math.max(...values, 0.001);
  let out = "";
  for (let i = 0; i < n; i++) out += Math.round((9 * (values[Math.floor((i * values.length) / n)] ?? 0)) / top);
  return out;
};
const unpack = (s: string | undefined): number[] | undefined => (s ? s.split("").map((c) => Number(c) / 9) : undefined);
const relative = (values: number[]): number[] => { const top = Math.max(...values, 0.001); return values.map((v) => v / top); };

const sides = (down: Partial<Panel>, up: Partial<Panel>): [Panel, Panel] => [
  { tint: ORANGE, arrow: "down", label: "DOWN", value: "-", unit: "Mb", ...down },
  { tint: PURPLE, arrow: "up", label: "UP", value: "-", unit: "Mb", ...up },
];

/** No helper yet: what to do, in short on the front and in full on the back. */
function drawSetup(f: Frame): void {
  poster(f, ORANGE, "SPEED TEST", "Run the helper on your computer: see the back", "idle");
  const back = "back" as const;
  f.rect("su-bg", 0, 0, 148, 80, { fill: C.black, display: back });
  const lines: Array<[string, number, string]> = [
    ["A computer measures your line,", 2, C.white], ["this bar starts and shows it.", 12, C.white],
    ["Get the helper (free, needs Node):", 28, C.dim], ["github.com/MattieTK/busybar-apps", 38, C.white],
    [address ? "Then run it with:" : "Then run it with this bar's address", 54, C.dim], [address ? `--bar ${address}` : "after --bar", 64, C.white],
  ];
  lines.forEach(([text, y, color], i) => f.text(`su-${i}`, text, 3, y, { color, display: back, width: 143, scroll: 600 }));
}

function drawRunning(f: Frame, r: Progress): void {
  if (r.phase === "ping") { poster(f, CYAN, "PING", r.live > 0 ? `${millis(r.live)} ms` : "...", "on", flicker); return; }
  const value = r.live > 0 ? speed(r.live) : "...";
  const [d, u] = r.phase === "down"
    ? sides({ value, graph: relative(trace.down) }, { tint: GREY, labelColor: GREY.label, unit: "" })
    : sides({ value: speed(downSoFar), graph: relative(trace.down) }, { value, graph: relative(trace.up) });
  panels(f, d, u);
}

/** Title and explanation per error. */
function problem(): [string, string] {
  if (retryAt > Date.now()) return ["RATE LIMIT", `Wait ${Math.ceil((retryAt - Date.now()) / 60_000)} min`];
  if (error === "No internet") return ["NO INTERNET", "Start: retry"];
  if (error === "Can't reach the helper") return ["NO HELPER", `Start speedtest-helper.mjs on ${helper.split(":")[0]!}`];
  if (error === "Not a speed test helper") return ["BAD ADDRESS", `Something else answers at ${helper}`];
  return ["TEST FAILED", `${error} - Start: retry`];
}

function draw(f: Frame): void {
  if (!ready) { loading(f, "Speed Test"); return; }
  if (!helper) { drawSetup(f); return; }
  if (running) { drawRunning(f, running); return; }
  if (error) { const [title, detail] = problem(); poster(f, TROUBLE, title, detail, "off"); return; }
  const last = results[results.length - 1];
  if (!last) { poster(f, ORANGE, "SPEED TEST", "Press Start", "idle"); return; }
  const at = { index: page, count: PAGES.length };
  const p = PAGES[page]!;
  if (p === "speeds") {
    const [d, u] = sides({ value: speed(last.down), graph: unpack(last.downs) }, { value: speed(last.up), graph: unpack(last.ups) });
    panels(f, d, u, at);
  } else if (p === "ping") {
    panels(f, { tint: CYAN, label: "PING", value: millis(last.ping), unit: "ms", graph: unpack(last.pings) }, { tint: CYAN, label: "JITTER", value: millis(last.jitter), unit: "ms" }, at, true);
  } else if (p === "history") {
    const downs = results.map((r) => r.down);
    const graph = results.length > 1 ? unpack(pack(downs, 72)) : undefined;
    const average = downs.reduce((a, b) => a + b, 0) / downs.length;
    panels(f, { tint: ORANGE, label: "BEST", value: speed(Math.max(...downs)), unit: "Mb", graph }, { tint: ORANGE, label: `AVG OF ${downs.length}`, value: speed(average), unit: "Mb" }, at, true);
  } else poster(f, ORANGE, ago(last.at).toUpperCase(), `via ${last.colo ? ascii(last.colo) : "Cloudflare"}`, "idle", false, at);
}

// ---------------------------------------------------------------- app
const STORE = "line";

function readResults(): Entry[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORE) || "[]") as Entry[];
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function main(): void {
  const screen = new Screen(APP, draw);
  let repeatMs = 0;
  let repeatTimer: ReturnType<typeof setTimeout> | undefined;

  const scheduleRepeat = () => {
    app.clearTimeout(repeatTimer);
    if (!repeatMs) return;
    const last = results[results.length - 1];
    const due = last ? Math.max(5000, last.at + repeatMs - Date.now()) : 5000;
    repeatTimer = app.timeout(() => void run(), due);
  };

  const run = async (): Promise<void> => {
    if (running || !ready || !helper) return;
    if (retryAt > Date.now()) { error = "Cloudflare rate limit"; screen.paint(); return; }
    app.clearTimeout(repeatTimer);
    error = "";
    running = { phase: "ping", progress: 0, live: 0 };
    trace = { ping: [], down: [], up: [] };
    downSoFar = 0;
    screen.paint();
    const report = (p: Progress) => {
      if (app.stopped) return;
      running = p;
      flicker = !flicker;
      if (p.phase === "ping") { if (p.sample) trace.ping.push(p.sample); }
      else if (p.live > 0) {
        // Columns up to here that have no reading yet get this one.
        const line = trace[p.phase];
        for (const end = Math.max(1, Math.round(p.progress * TRACE)); line.length < end;) line.push(p.live);
        if (p.phase === "down") downSoFar = p.live;
        else while (trace.down.length && trace.down.length < TRACE) trace.down.push(downSoFar);
      }
      screen.paint();
    };
    const cancelled = () => app.stopped;
    try {
      const r: Result = await runOnHelper(helper, report, cancelled);
      if (app.stopped) return;
      const round = (n: number) => Math.round(n * 100) / 100;
      for (const old of results) { delete old.downs; delete old.ups; delete old.pings; }
      const graph = (values: number[], n: number) => (values.length > 1 ? pack(values, n) : undefined);
      results.push({ down: round(r.down), up: round(r.up), ping: round(r.ping), jitter: round(r.jitter), colo: r.colo, at: Date.now(), downs: graph(trace.down, TRACE), ups: graph(trace.up, TRACE), pings: graph(trace.ping, 72) });
      results = results.slice(-HISTORY);
      localStorage.setItem(STORE, JSON.stringify(results));
      console.log(`${APP}: ${speed(r.down)} down ${speed(r.up)} up ${millis(r.ping)} ms`);
      page = 0;
      running = null;
      screen.paint(C.green);
      scheduleRepeat();
    } catch (err) {
      if (app.stopped || err instanceof Cancelled) return;
      console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);
      error = err instanceof TestError ? ascii(err.message) : "Test failed";
      if (err instanceof TestError && err.waitMs) retryAt = Date.now() + err.waitMs;
      running = null;
      screen.paint();
      if (repeatMs) repeatTimer = app.timeout(() => void run(), Math.max(10 * 60_000, retryAt - Date.now() + 5000));
    }
  };

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    if (running) return;
    if (e.key === "start" && e.action === "short") { void run(); return; }
    if (e.key === "encoder" && results.length > 0) {
      error = "";
      page = (page + e.delta + PAGES.length) % PAGES.length;
      screen.paint();
    }
  });

  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    helper = str(s.helper).trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    if (helper && helper.indexOf(":") === -1) helper += `:${HELPER_PORT}`;
    repeatMs = (Number(str(s.repeat)) || 0) * 3_600_000;
    results = readResults();
    ready = true;
    screen.paint();
    if (!helper) {
      localStorage.removeItem("bar"); // results of the bar's own link, from version 0.1.0
      void getWifiAddress().then((a) => { address = a || ""; screen.paint(); }).catch(() => {});
      return;
    }
    scheduleRepeat();
    app.aligned(() => { if (!running) screen.paint(); }, 60_000); // "5m ago"
  });
}

main();
