// Transit: next departures for up to three London stops (TfL Unified API).
//
//   [VIC] Brixton          2m     <- line badge in TfL colours, destination (marquee), minutes
//   [VIC] Brixton          5m        green = leave now, grey = you can't make it on foot
// Each row is tinted in its line's colour.
//
// Encoder: scroll departures - OK: next stop - Start: line status for this stop - Back: quit.
// Predictions refresh every 30 s and count down locally in between.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { HttpError } from "@shared/net";
import { loadSettings, watchSettings, num, str } from "@shared/settings";
import { Setup } from "@shared/setup";
import type { Pixels } from "@shared/pixels";
import { backdrop, GREY, tint, toast as drawToast, TROUBLE, type Page } from "@shared/look";
import { width } from "@shared/text";
import { C, loading } from "@shared/ui";
import { registerFontMaps } from "@busy-app/busy-lib";
import { small } from "@busy-app/busy-lib/fonts";
import type { Board, Departure, LineStatus, Provider } from "./provider.ts";
import { Tfl } from "./tfl.ts";

registerFontMaps(small);

const APP = manifest.id;
const REFRESH_MS = 30_000;
const STATUS_IDLE_MS = 45_000;

const DEFAULTS = {
  stop_1: "", lines_1: "", towards_1: "", walk_1: 0,
  stop_2: "", lines_2: "", towards_2: "", walk_2: 0,
  stop_3: "", lines_3: "", towards_3: "", walk_3: 0,
  app_key: "",
};

interface Stop {
  /** As typed in settings: a name, a bus stop code or an id. */
  query: string;
  /** Empty until `query` is looked up. */
  id: string;
  lines: string[];
  towards: string[];
  walkMs: number;
  name: string;
  board: Board | null;
  fetchedAt: number;
  error: string;
}

let provider: Provider = new Tfl("");
let stops: Stop[] = [];
let current = 0;
/** First visible departure; null = automatic (the first one you can still make). */
let scroll: number | null = null;
let phase: "loading" | "ready" = "loading";
let setup: Setup | null = null;
let toast = "";
let statusView: { lines: LineStatus[]; index: number } | null = null;
let statusLoading = false;

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

// Looking a station up takes several seconds on the bar (interchanges most), so it is done once.
const readStops = (): Array<[string, string]> => {
  try { return JSON.parse(localStorage.getItem("stops") || "[]") as Array<[string, string]>; } catch { return []; }
};
const knownStop = (key: string): string | undefined => readStops().find((s) => s[0] === key)?.[1];
function rememberStop(key: string, id: string): void {
  if (knownStop(key) === id) return;
  const kept = readStops().filter((s) => s[0] !== key).slice(-7);
  localStorage.setItem("stops", JSON.stringify(kept.concat([[key, id]])));
}

/** Departures for the current stop that pass its "towards" filter and haven't left yet. */
function visible(stop: Stop, now: number): Departure[] {
  const deps = stop.board?.departures ?? [];
  return deps.filter((d) => {
    if (d.at < now - 20_000) return false;
    if (stop.lines.length && stop.lines.indexOf(d.line) === -1) return false;
    if (!stop.towards.length) return true;
    const hay = `${d.destination} ${d.platform} ${d.direction}`.toLowerCase();
    return stop.towards.some((t) => hay.indexOf(t) !== -1);
  });
}

function minutesText(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (ms < 45_000) return "due";
  if (m >= 60) return `${Math.floor(m / 60)}h`;
  return `${Math.max(1, m)}m`;
}

/** Centred text that marquees from the left edge only when it does not fit. */
function centered(f: Frame, id: string, text: string, y: number, color: string): void {
  if (width(text, "small") <= 72) f.text(id, text, 36, y, { font: "small", color, align: "top_mid" });
  else f.text(id, text, 0, y, { font: "small", color, width: 72, scroll: 900 });
}

function message(f: Frame, title: string, detail: string, color: string = C.amber): void {
  backdrop(f, { tint: color === C.red ? TROUBLE : GREY });
  centered(f, "msg-1", title, 0, color);
  if (detail) centered(f, "msg-2", detail, 8, C.dim);
}

/** A row's badge and tint, painted into the backdrop: 8 rows high from `y`, the badge `w` wide. */
function paintRow(p: Pixels, line: string, y: number, w: number, faded: boolean): void {
  const bg = provider.style(line).bg.slice(0, 7);
  const t = faded ? GREY : tint(bg === "#000000" ? "#808080" : bg);
  for (let i = 0; i < 8; i++) p.rect(0, y + i, 72, 1, t.back[1 + (i >> 2)]!);
  p.rect(0, y, w, 8, faded ? t.fill[0]! : bg);
}

function badgeText(f: Frame, id: string, line: string, y: number, w: number, faded: boolean): void {
  const s = provider.style(line);
  f.text(id, s.label, Math.floor(w / 2), y, { font: "small", color: faded ? "#FFFFFFA0" : s.fg, align: "top_mid", z: 1 });
}

function drawBoard(f: Frame, stop: Stop, now: number): void {
  const deps = visible(stop, now);
  if (deps.length === 0) {
    if (stop.error && !stop.board) message(f, stop.error, stop.name || stop.query, C.red);
    else if (!stop.board) loading(f, `${stop.name || stop.query}...`);
    else message(f, "No departures", `${stop.name || stop.query}${stop.lines.length || stop.towards.length ? " (filtered)" : ""}`);
    return;
  }
  // Auto scroll: start at the first departure you can still reach on foot, keeping one missed one above.
  let first = 0;
  if (scroll === null) {
    const reachable = deps.findIndex((d) => d.at - now >= stop.walkMs);
    first = reachable === -1 ? Math.max(0, deps.length - 2) : reachable;
  } else first = Math.min(scroll, Math.max(0, deps.length - 1));

  const rows = deps.slice(first, first + 2);
  const right = deps.length > 2 ? 69 : 71; // leave the scroll bar its own column
  let bw = 0;
  for (const d of rows) bw = Math.max(bw, width(provider.style(d.line).label, "small") + 4);
  bw = Math.max(bw, 13);
  const missedAt = (d: Departure) => stop.walkMs > 0 && d.at - now < stop.walkMs;
  const page: Page | undefined = deps.length > 2 ? { index: Math.min(first, deps.length - 2), count: deps.length - 1, color: stop.error ? "#FFB000" : undefined } : undefined;
  backdrop(f, { tint: GREY }, page, (p) => rows.forEach((d, r) => paintRow(p, d.line, r * 8, bw, missedAt(d))));
  rows.forEach((d, r) => {
    const y = r * 8;
    const left = d.at - now;
    const missed = missedAt(d);
    const leaveNow = stop.walkMs > 0 && !missed && left < stop.walkMs + 90_000;
    const mins = minutesText(left);
    const mw = width(mins, "small");
    const tone = missed ? "#FFFFFF60" : C.white;
    badgeText(f, `b${r}`, d.line, y, bw, missed);
    const dx = bw + 2;
    f.text(`d${r}`, d.destination, dx, y, { font: "small", color: tone, width: right - dx - mw - 3, scroll: 600, scrollStartDelay: 2000, scrollRepeatDelay: 3000 });
    f.text(`m${r}`, mins, right, y, { font: "small", color: missed ? "#FFFFFF60" : leaveNow ? C.green : mins === "due" ? C.amber : C.white, align: "top_right" });
  });
  if (rows.length === 1) f.text("end", "last listed", bw + 2, 8, { font: "small", color: C.faint });
  if (stop.error && !page) f.rect("stale", 71, 0, 1, 2, { fill: C.amber });
}

const LEVEL_COLOR: Record<LineStatus["level"], string> = { good: C.green, minor: C.amber, severe: "#FF6A5EFF", closed: "#FFFFFFB0", info: C.cyan };

function drawStatus(f: Frame, sv: { lines: LineStatus[]; index: number }): void {
  const l = sv.lines[sv.index];
  if (!l) { message(f, "No lines", "at this stop"); return; }
  const s = provider.style(l.line);
  const bw = Math.max(13, width(s.label, "small") + 4);
  const many = sv.lines.length > 1;
  const bg = s.bg.slice(0, 7);
  backdrop(f, { tint: tint(bg === "#000000" ? "#808080" : bg) }, many ? { index: sv.index, count: sv.lines.length } : undefined, (p) => p.rect(0, 0, bw, 8, bg));
  badgeText(f, "sbadge", l.line, 0, bw, false);
  f.text("sstatus", l.status, bw + 2, 0, { font: "small", color: LEVEL_COLOR[l.level], width: (many ? 70 : 72) - bw - 2, scroll: 700 });
  f.text("sreason", l.reason || (l.level === "good" ? "No disruptions" : l.name), 1, 8, { font: "small", color: "#FFFFFFB0", width: many ? 69 : 71, scroll: 900, scrollStartDelay: 1200 });
}

function draw(f: Frame): void {
  const now = Date.now();
  if (setup) { setup.draw(f); return; }
  if (statusView) drawStatus(f, statusView);
  else if (statusLoading) loading(f, "Line status...");
  else if (stops[current]) drawBoard(f, stops[current]!, now);
  else loading(f, "Transit...");
  drawToast(f, toast);
}

function errorText(err: unknown, stop: Stop): string {
  if (err instanceof HttpError) {
    if (err.status === 404) return stop.lines.length ? "Unknown stop/line" : "Stop not found";
    if (err.status === 429) return "TfL rate limit";
    return `TfL error ${err.status}`;
  }
  const m = err instanceof Error ? err.message : String(err);
  if (/timed out/.test(m)) return "TfL timed out";
  if (/unreachable|fetch failed|network/i.test(m)) return "No connection";
  return m.slice(0, 32);
}

/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  provider = new Tfl("");
  stops = [];
  current = 0;
  scroll = null;
  phase = "loading";
  setup = null;
  toast = "";
  statusView = null;
  statusLoading = false;
}

function main(): void {
  const screen = new Screen(APP, draw);
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let statusTimer: ReturnType<typeof setTimeout> | undefined;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let failures = 0;

  const flash = (text: string, ms = 1400) => {
    toast = text;
    app.clearTimeout(toastTimer);
    toastTimer = app.timeout(() => { toast = ""; screen.paint(); }, ms);
    screen.paint();
  };

  const schedule = (ms: number) => {
    app.clearTimeout(pollTimer);
    pollTimer = app.timeout(() => void refresh(), ms);
  };

  const refresh = async (): Promise<void> => {
    const stop = stops[current];
    if (!stop || busy || app.stopped) return;
    busy = true;
    app.clearTimeout(pollTimer);
    try {
      if (!stop.id) {
        const key = `${stop.query}|${stop.lines.join(",")}`;
        const id = knownStop(key) ?? await provider.resolve(stop.query, stop.lines);
        if (app.stopped) return;
        if (!id) throw new HttpError(404, `no stop matches "${stop.query}"`);
        stop.id = id;
        rememberStop(key, id);
        console.log(`${APP}: "${stop.query}" is ${id}`);
      }
      const board = await provider.departures({ stop: stop.id, lines: stop.lines });
      if (app.stopped) return;
      stop.board = board;
      if (board.stopName) stop.name = board.stopName;
      stop.error = "";
      stop.fetchedAt = Date.now();
      failures = 0;
      schedule(REFRESH_MS);
    } catch (err) {
      if (app.stopped) return;
      stop.error = errorText(err, stop);
      console.error(`${APP}: ${stop.query}: ${err instanceof Error ? err.message : String(err)}`);
      failures++;
      // 404 is a settings problem: retry slowly. Otherwise back off 15 s, 30 s, 60 s ... 5 min.
      const notFound = err instanceof HttpError && err.status === 404;
      schedule(notFound ? 5 * 60_000 : Math.min(5 * 60_000, 15_000 * Math.pow(2, failures - 1)));
    } finally {
      busy = false;
      screen.paint();
      if (stops[current] !== stop) void refresh(); // switched stops meanwhile
    }
  };

  const closeStatus = () => {
    statusView = null;
    statusLoading = false;
    app.clearTimeout(statusTimer);
    screen.paint();
  };

  const touchStatus = () => {
    app.clearTimeout(statusTimer);
    statusTimer = app.timeout(closeStatus, STATUS_IDLE_MS);
  };

  const openStatus = async () => {
    const stop = stops[current];
    if (!stop) return;
    // Lines at this stop: the line filter, else whatever is in the predictions.
    const lines: string[] = stop.lines.slice();
    for (const d of stop.board?.departures ?? []) if (lines.indexOf(d.line) === -1) lines.push(d.line);
    if (lines.length === 0) { flash("No lines known yet"); return; }
    statusLoading = true;
    screen.paint();
    try {
      const st = await provider.status(lines);
      if (app.stopped || !statusLoading) return;
      // Worst first, so disruptions are what you see.
      const order = { severe: 0, minor: 1, info: 2, closed: 3, good: 4 };
      st.sort((a, b) => order[a.level] - order[b.level]);
      statusView = { lines: st, index: 0 };
      statusLoading = false;
      touchStatus();
      screen.paint();
    } catch (err) {
      if (app.stopped) return;
      statusLoading = false;
      console.error(`${APP}: status: ${err instanceof Error ? err.message : String(err)}`);
      flash(errorText(err, stop));
    }
  };

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    if (phase !== "ready") return;
    if (statusView || statusLoading) {
      if (e.key === "encoder" && statusView && statusView.lines.length > 0) {
        statusView.index = (statusView.index + e.delta + statusView.lines.length) % statusView.lines.length;
        touchStatus();
        screen.paint();
      } else if ((e.key === "ok" || e.key === "start") && e.action === "short") closeStatus();
      return;
    }
    const stop = stops[current];
    if (e.key === "encoder" && stop) {
      const n = visible(stop, Date.now()).length;
      if (n === 0) return;
      const now = Date.now();
      const auto = visible(stop, now).findIndex((d) => d.at - now >= stop.walkMs);
      const base = scroll ?? (auto === -1 ? Math.max(0, n - 2) : auto);
      scroll = Math.max(0, Math.min(n - 1, base + e.delta));
      // Drift back to the automatic view after a while.
      app.clearTimeout(scrollTimer);
      scrollTimer = app.timeout(() => { scroll = null; screen.paint(); }, 20_000);
      screen.paint();
      return;
    }
    if (e.key === "ok" && e.action === "short" && stops.length > 0) {
      current = (current + 1) % stops.length;
      scroll = null;
      const next = stops[current]!;
      flash(stops.length > 1 ? `${current + 1}/${stops.length} ${next.name || next.query}` : next.name || next.query, 2200);
      // Reuse a fresh board; otherwise fetch now.
      if (Date.now() - next.fetchedAt > 20_000) void refresh();
      else schedule(REFRESH_MS - (Date.now() - next.fetchedAt));
      return;
    }
    if (e.key === "start" && e.action === "short") void openStatus();
  });

  // Count down between refreshes: minutes only change every few seconds, and only changed text is sent.
  app.interval(() => { if (!toast) screen.paint(); }, 5000);
  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    provider = new Tfl(str(s.app_key));
    const raw = [1, 2, 3].map((i) => ({
      query: str((s as Record<string, unknown>)[`stop_${i}`]).trim(),
      lines: list(str((s as Record<string, unknown>)[`lines_${i}`])).map((l) => provider.normaliseLine(l)),
      towards: list(str((s as Record<string, unknown>)[`towards_${i}`])).map((t) => t.toLowerCase()),
      walk: num((s as Record<string, unknown>)[`walk_${i}`], 0),
    }));
    stops = raw.filter((r) => r.query).map((r) => ({
      query: r.query, id: "", lines: r.lines, towards: r.towards, walkMs: Math.max(0, Math.min(60, r.walk)) * 60_000,
      name: "", board: null, fetchedAt: 0, error: "",
    }));
    if (stops.length === 0) {
      setup = new Setup(app, screen, manifest.name, "Add a stop");
      screen.paint();
      return;
    }
    phase = "ready";
    screen.paint();
    void refresh();
  });
}

main();
