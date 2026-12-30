// Scores: live sports scores at a glance (ESPN core v3 API, keyless).
//
// Encoder: browse games - OK: details (names, venue, situation) - Start: refresh now - Back: quit.
// Polls every 30 s while a game is live, otherwise every 10 min (and right after the next kickoff).

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { HttpError } from "@shared/net";
import { loadSettings, watchSettings, bool, num, str } from "@shared/settings";
import { C, loading } from "@shared/ui";
import { registerFontMaps } from "@busy-app/busy-lib";
import { bold, condensed, normal, small } from "@busy-app/busy-lib/fonts";
import { fetchDay, fetchNext, leagueFor, type Game } from "./espn.ts";
import { ink, isMine, parseTeams, sideIsMine } from "./teams.ts";
import { centered, drawGames, kickoffText, type ViewState } from "./view.ts";

// Fonts measured at run time with computed names need their metrics bundled explicitly.
registerFontMaps(bold);
registerFontMaps(condensed);
registerFontMaps(normal);
registerFontMaps(small);

const APP = manifest.id;
const DEFAULTS = { league: "soccer/eng.1", custom_league: "", teams: "", only_my_teams: false, rotate_seconds: 8, clock_24h: true };

const LIVE_MS = 30_000;
const IDLE_MS = 10 * 60_000;

const newView = (): ViewState => ({
  league: leagueFor(DEFAULTS.league)!,
  games: [],
  mine: new Set(),
  index: 0,
  detail: false,
  pulse: true,
  flashing: new Map(),
  clock24: true,
  now: Date.now(),
});
const view = newView();

let status: "loading" | "ok" | "error" | "config" = "loading";
let errorText = "";
let lastOk = 0;
let teams: string[] = [];
let onlyMine = false;
/** Shown when there are no games today. */
let nextGame: Game | null = null;
let toast = "";

function errorMessage(err: unknown): string {
  if (err instanceof HttpError) return err.status === 404 || err.status === 400 ? "League not found" : `ESPN error ${err.status}`;
  const m = err instanceof Error ? err.message : String(err);
  if (/timed out/.test(m)) return "ESPN timed out";
  if (/unreachable|failed|network/i.test(m)) return "No connection";
  return m.slice(0, 40);
}

/** One or two centred lines (the kit's message() left-aligns: its width box is what gets centred). */
function message(f: Frame, title: string, detail: string, color: string = C.amber): void {
  centered(f, "msg-1", title, 0, color);
  centered(f, "msg-2", detail, 8, C.dim);
}

function draw(f: Frame): void {
  view.now = Date.now();
  if (status === "config") {
    message(f, "Unknown league", errorText);
  } else if (view.games.length > 0) {
    drawGames(f, view);
    // Stale data: amber corner pixel once refreshes have been failing for a minute.
    if (status === "error" && view.now - lastOk > 60_000) f.rect("stale", 71, 15, 1, 1, { fill: C.amber });
  } else if (status === "loading") {
    loading(f, `${view.league.label}...`);
  } else if (status === "error") {
    message(f, errorText || "No connection", `${view.league.label} - retrying`, C.red);
  } else {
    const who = onlyMine && teams.length ? `No ${teams.slice(0, 2).join("/")} game today` : "No games today";
    const next = nextGame
      ? `Next: ${nextGame.top.abbr} ${view.league.soccer ? "-" : "@"} ${nextGame.bottom.abbr} ${kickoffText(nextGame, view.now, view.clock24)}`
      : view.league.label;
    message(f, who, next);
  }
  if (toast) {
    f.rect("toast-bg", 0, 0, 72, 16, { fill: "#000000FF", z: 10 });
    f.text("toast", toast, 36, 4, { font: "small", color: C.white, align: "top_mid", z: 11 });
  }
}

/** Live first (followed teams first), then followed teams' games, then upcoming by kickoff, then finals. */
function rank(g: Game, mine: boolean): number {
  if (g.state === "in") return mine ? 0 : 1;
  if (mine) return g.state === "pre" ? 2 : 3;
  return g.state === "pre" ? 4 : 5;
}

/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  status = "loading";
  errorText = "";
  lastOk = 0;
  teams = [];
  onlyMine = false;
  nextGame = null;
  toast = "";
  Object.assign(view, newView());
}

function main(): void {
  const screen = new Screen(APP, draw);
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let rotateTimer: ReturnType<typeof setInterval> | undefined;
  let pulseTimer: ReturnType<typeof setInterval> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let inFlight = false;
  let rotateMs = DEFAULTS.rotate_seconds * 1000;
  const scores = new Map<string, string>();

  const flash = (text: string, ms = 1000) => {
    toast = text;
    app.clearTimeout(toastTimer);
    toastTimer = app.timeout(() => { toast = ""; screen.paint(); }, ms);
    screen.paint();
  };

  const restartRotate = () => {
    app.clearInterval(rotateTimer);
    rotateTimer = undefined;
    if (rotateMs > 0 && !view.detail && view.games.length > 1) {
      rotateTimer = app.interval(() => { view.index = (view.index + 1) % view.games.length; paint(); }, rotateMs);
    }
  };

  /** The red dot next to a live clock blinks once a second, only while a live game is on screen. */
  const updatePulse = () => {
    const showingLive = view.games[view.index]?.state === "in" && !view.detail;
    if (showingLive && pulseTimer === undefined) {
      pulseTimer = app.interval(() => { view.pulse = !view.pulse; screen.paint(); }, 1000);
    } else if (!showingLive && pulseTimer !== undefined) {
      app.clearInterval(pulseTimer);
      pulseTimer = undefined;
      view.pulse = true;
    }
  };

  const paint = (led?: string) => { updatePulse(); screen.paint(led); };

  const schedule = (ms: number) => {
    app.clearTimeout(pollTimer);
    pollTimer = app.timeout(() => void refresh(), ms);
  };

  /** Next poll: 30 s while live; else 10 min, or just after the next kickoff if that comes sooner. */
  const nextDelay = (): number => {
    const now = Date.now();
    if (view.games.some((g) => g.state === "in")) return LIVE_MS;
    let d = IDLE_MS;
    for (const g of view.games) {
      if (g.state === "pre" && g.timeValid && g.start > now) d = Math.min(d, g.start - now + 15_000);
      // Kicked off but ESPN has not flipped it to live yet: check again soon.
      if (g.state === "pre" && g.timeValid && g.start <= now && now - g.start < 3 * 3600_000) d = Math.min(d, LIVE_MS * 2);
    }
    return Math.max(LIVE_MS, d);
  };

  const applyGames = (fresh: Game[]) => {
    const mineIds = new Set<string>();
    const keyed: Array<{ g: Game; r: number }> = [];
    let ledColor: string | undefined;
    let jumpTo: string | undefined;
    for (const g of fresh) {
      const top = sideIsMine(g.top, teams);
      const bottom = sideIsMine(g.bottom, teams);
      if (top) mineIds.add(g.id + ":top");
      if (bottom) mineIds.add(g.id + ":bottom");
      const mine = top || bottom;
      if (onlyMine && teams.length > 0 && !mine) continue;
      keyed.push({ g, r: rank(g, mine) });

      // Score changes: flash the score; for followed teams also jump to the game and light the LED.
      const now = `${g.top.score}-${g.bottom.score}`;
      const before = scores.get(g.id);
      scores.set(g.id, now);
      if (before !== undefined && before !== now && g.state === "in") {
        const [bt, bb] = before.split("-");
        const side = bt !== g.top.score && bb !== g.bottom.score ? "both" : bt !== g.top.score ? "top" : "bottom";
        view.flashing.set(g.id, side);
        app.timeout(() => { view.flashing.delete(g.id); paint(); }, 12_000);
        if (mine) {
          jumpTo = g.id;
          ledColor = ink(side === "bottom" ? g.bottom : g.top);
        }
      }
    }
    keyed.sort((a, b) => a.r - b.r || (a.r === 5 ? b.g.start - a.g.start : a.g.start - b.g.start));
    const selected = view.games[view.index]?.id;
    view.games = keyed.map((k) => k.g);
    view.mine = mineIds;
    const keep = view.games.findIndex((g) => g.id === (jumpTo ?? selected));
    view.index = keep >= 0 ? keep : 0;
    if (view.games.length === 0) view.detail = false;
    return ledColor;
  };

  const refresh = async (): Promise<void> => {
    if (inFlight || app.stopped) return;
    inFlight = true;
    app.clearTimeout(pollTimer);
    try {
      const fresh = await fetchDay(view.league, Date.now());
      if (app.stopped) return;
      const led = applyGames(fresh);
      if (view.games.length === 0) {
        const want = onlyMine && teams.length ? (g: Game) => isMine(g, teams) : undefined;
        try { nextGame = await fetchNext(view.league, Date.now(), want); } catch (err) { console.warn(`${APP}: next game: ${errorMessage(err)}`); }
      } else nextGame = null;
      if (app.stopped) return;
      status = "ok";
      lastOk = Date.now();
      failures = 0;
      restartRotate();
      if (led) console.info(`${APP}: score change, LED ${led}`);
      paint(led);
      schedule(nextDelay());
    } catch (err) {
      if (app.stopped) return;
      failures++;
      errorText = errorMessage(err);
      status = err instanceof HttpError && (err.status === 404 || err.status === 400) && view.games.length === 0 ? "config" : "error";
      if (status === "config") errorText = `${view.league.path} not on ESPN`;
      console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);
      paint();
      // Back off: 15 s, 30 s, 1 min ... 10 min.
      schedule(Math.min(IDLE_MS, 15_000 * Math.pow(2, failures - 1)));
    } finally {
      inFlight = false;
    }
  };

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    if (e.key === "encoder" && view.games.length > 0) {
      view.index = (view.index + e.delta + view.games.length) % view.games.length;
      restartRotate();
      paint();
      return;
    }
    if (e.key === "ok" && e.action === "short" && view.games.length > 0) {
      view.detail = !view.detail;
      restartRotate();
      paint();
      return;
    }
    if (e.key === "start" && e.action === "short") {
      if (status === "config") return;
      flash("Refreshing...", 700);
      void refresh();
    }
  });

  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    const custom = str(s.custom_league).trim();
    const chosen = custom || str(s.league, DEFAULTS.league);
    const league = leagueFor(chosen);
    teams = parseTeams(str(s.teams));
    onlyMine = bool(s.only_my_teams);
    rotateMs = Math.max(0, Math.min(120, num(s.rotate_seconds, DEFAULTS.rotate_seconds))) * 1000;
    view.clock24 = bool(s.clock_24h, true);
    if (!league) {
      status = "config";
      errorText = `"${chosen.slice(0, 24)}" - use sport/league`;
      paint();
      return; // nothing to poll; Back still quits
    }
    view.league = league;
    paint();
    void refresh();
  });
}

main();
