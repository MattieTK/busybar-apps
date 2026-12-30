// Now Playing: the track you're scrobbling right now (ListenBrainz or Last.fm).
//
//   playing                                 idle
//   ┌──────────────────────────────┐        ┌──────────────────────────────┐
//   │ ▌▐▌  Song Title (marquee)    │        │ ▁▁▁  Song Title   (dimmed)   │
//   │ ▌▐▌▐ Artist                  │        │      last played 12m ago     │
//   │ -  -  -  <- view dots        │        └──────────────────────────────┘
//   └──────────────────────────────┘
//
// Encoder: title / artist / album view · OK: big-text mode (also stops the equalizer)
// Start: refresh now · Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { HttpError, poll } from "@shared/net";
import { loadSettings, watchSettings, num, str } from "@shared/settings";
import { Setup } from "@shared/setup";
import { C, loading } from "@shared/ui";
import { width } from "@shared/text";
import { lastfmRecent, lbLastListen, lbPlayingNow, SourceError, type Track } from "./sources.ts";

const APP = manifest.id;
const DEFAULTS = { source: "listenbrainz", username: "", lastfm_api_key: "", poll_seconds: 15 };
const EQ_MS = 250; // ~4 fps, only while playing
const VIEWS = ["title", "artist", "album"] as const;

// ---------------------------------------------------------------- state
let source: "listenbrainz" | "lastfm" = "listenbrainz";
let user = "";
let accent = "#EB743B";
let track: Track | null = null;
let status: "loading" | "ok" | "empty" | "error" = "loading";
let setup: Setup | null = null;
let errorText = "";
let view = 0;
let big = false;
let eq = [3, 7, 5];
let eqPhase = 0;
let toast = "";

function ago(at: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - at));
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** "last played 12m ago", or "played 12m ago" when that doesn't fit the 61 px line. */
function lastPlayed(at: number): string {
  const long = `last played ${ago(at)}`;
  return width(long, "small") <= 61 ? long : `played ${ago(at)}`;
}

/** Primary and secondary text for the current view. */
function texts(t: Track): [string, string] {
  const v = VIEWS[view]!;
  if (v === "artist") return [t.artist, t.title];
  if (v === "album") return [t.album || "(no album)", t.artist];
  return [t.title, t.artist];
}

// ---------------------------------------------------------------- drawing
function drawEq(f: Frame, playing: boolean): void {
  for (let i = 0; i < 3; i++) {
    const h = playing ? eq[i]! : 2;
    f.rect(`eq${i}`, i * 3, 14 - h, 2, h, playing ? { fill: "#FFE08AFF", fill2: `${accent}FF`, gradient: "v" } : { fill: "#FFFFFF40" });
    f.rect(`vd${i}`, i * 3, 15, 2, 1, { fill: i === view ? (playing ? `${accent}FF` : C.dim) : "#FFFFFF28" });
  }
}

function draw(f: Frame): void {
  if (setup) { setup.draw(f); return; }
  if (!track) {
    if (status === "loading") { loading(f, source === "lastfm" ? "Asking Last.fm..." : "Asking ListenBrainz..."); return; }
    f.xpm("note", NOTE(status === "error" ? "#FF9F0A" : "#6E6E73"), 0, 4);
    f.text("l1", user, 11, 0, { font: "small", color: C.dim, width: 61, scroll: 600 });
    f.text("l2", status === "error" ? errorText : "No listens yet", 11, 8, { font: "small", color: status === "error" ? C.amber : C.dim, width: 61, scroll: 900 });
    return;
  }

  const t = track;
  const [primary, secondary] = texts(t);
  const playing = t.playing;
  if (big) {
    // One line in the large font, full width: readable from across the room. No animation.
    f.text("big", primary, 0, 1, { font: "large", color: playing ? C.white : "#FFFFFF90", width: 72, scroll: 1200, scrollStartDelay: 1500, scrollRepeatDelay: 2500 });
  } else {
    drawEq(f, playing);
    f.text("l1", primary, 11, -1, { font: "normal", color: playing ? C.white : "#FFFFFF80", width: 61, scroll: 900, scrollStartDelay: 2000, scrollRepeatDelay: 2500 });
    if (playing) f.text("l2", secondary, 11, 8, { font: "small", color: `${accent}FF`, width: 61, scroll: 900, scrollStartDelay: 2500, scrollRepeatDelay: 2500 });
    else f.text("l2", t.at ? lastPlayed(t.at) : "not playing", 11, 8, { font: "small", color: "#FF9F0AA0", width: 61, scroll: 600 });
  }
  if (status === "error") f.rect("stale", big ? 71 : 9, 0, 1, 1, { fill: C.amber });
  if (toast) {
    f.rect("toast-bg", 0, 0, 72, 16, { fill: "#000000E8", z: 10 });
    f.text("toast", toast, 36, 8, { font: "small", color: C.white, align: "center", z: 11 });
  }
}

/** An 8x8 note in `color`, for empty screens. */
function NOTE(color: string): string {
  const c = color.slice(0, 7);
  return `! XPM2\n8 8 2 1\n. c none\n# c ${c}\n...#####\n...#####\n...#...#\n...#...#\n...#...#\n.###.###\n####.###\n.##...#.\n`;
}

// ---------------------------------------------------------------- app
/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  source = "listenbrainz";
  user = "";
  accent = "#EB743B";
  track = null;
  status = "loading";
  setup = null;
  errorText = "";
  view = 0;
  big = false;
  eq = [3, 7, 5];
  eqPhase = 0;
  toast = "";
}

function main(): void {
  const screen = new Screen(APP, draw);
  let anim: ReturnType<typeof setInterval> | undefined;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let stopPoll: () => void = () => {};
  let pollMs = 15_000;
  let apiKey = "";
  let lastListen: Track | null = null;
  let lastListenAt = 0;
  let wasPlaying = false;

  const flash = (text: string, ms = 900) => {
    toast = text;
    app.clearTimeout(toastTimer);
    toastTimer = app.timeout(() => { toast = ""; screen.paint(); }, ms);
    screen.paint();
  };

  /** Bar heights: three phase-shifted waves plus a little noise, eased toward the target. */
  const stepEq = () => {
    eqPhase++;
    for (let i = 0; i < 3; i++) {
      const wave = Math.sin(eqPhase * (0.9 + i * 0.37) + i * 2.1) * 0.5 + 0.5;
      const target = 2 + Math.round(wave * 8 + Math.random() * 3);
      eq[i] = Math.max(1, Math.min(12, Math.round((eq[i]! + target * 2) / 3)));
    }
    screen.paint();
  };

  /** The equalizer runs only while something is playing and big mode is off. */
  const updateAnim = () => {
    const want = !!track && track.playing && !big;
    if (want && anim === undefined) anim = app.interval(stepEq, EQ_MS);
    else if (!want && anim !== undefined) { app.clearInterval(anim); anim = undefined; }
  };

  const check = async () => {
    let t: Track | null;
    if (source === "lastfm") t = await lastfmRecent(user, apiKey);
    else {
      t = await lbPlayingNow(user);
      if (!t) {
        // Nothing playing: show the last listen. Re-read it when playback just stopped, else at most once a minute.
        if (wasPlaying || !lastListenAt || Date.now() - lastListenAt > 60_000) {
          lastListen = await lbLastListen(user);
          lastListenAt = Date.now();
        }
        t = lastListen;
      }
    }
    if (app.stopped) return;
    wasPlaying = !!t && t.playing;
    const changed = !track || !t || track.title !== t.title || track.artist !== t.artist || track.playing !== t.playing;
    if (changed && t) console.log(`${APP}: ${t.playing ? "playing" : "last played"}: ${t.artist} - ${t.title}`);
    track = t;
    status = t ? "ok" : "empty";
    errorText = "";
    updateAnim();
    screen.paint();
  };

  const startPolling = () => {
    stopPoll();
    stopPoll = poll(check, pollMs, (err) => {
      status = "error";
      if (err instanceof SourceError) errorText = err.hint;
      else if (err instanceof HttpError) errorText = `${source === "lastfm" ? "Last.fm" : "ListenBrainz"} error ${err.status}`;
      else errorText = /timed out/.test(String(err)) ? "Server timed out" : "Offline, retrying";
      console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);
      updateAnim();
      screen.paint();
    });
  };

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { stopPoll(); screen.stop(); app.stop(); return; }
    if (setup) return;
    if (e.key === "encoder") {
      view = (view + e.delta + VIEWS.length) % VIEWS.length;
      screen.paint();
      return;
    }
    if (e.key === "ok" && e.action === "short") {
      big = !big;
      updateAnim();
      screen.paint();
      return;
    }
    if (e.key === "start" && e.action === "short") { flash("Refreshing...", 700); startPolling(); }
  });

  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    source = str(s.source) === "lastfm" ? "lastfm" : "listenbrainz";
    accent = source === "lastfm" ? "#E31B23" : "#EB743B";
    user = str(s.username).trim().replace(/^@/, "");
    apiKey = str(s.lastfm_api_key).trim();
    pollMs = Math.max(10, Math.min(300, num(s.poll_seconds, 15))) * 1000;
    const missing = !user ? `Add ${source === "lastfm" ? "Last.fm" : "ListenBrainz"} username` : source === "lastfm" && !apiKey ? "Add Last.fm API key" : "";
    if (missing) { setup = new Setup(app, screen, manifest.name, missing); screen.paint(); return; }
    screen.paint();
    startPolling();
    app.onStop(() => stopPoll());
    // "12m ago" stays honest: repaint on the minute (only changed text is sent).
    app.aligned(() => { if (track && !track.playing) screen.paint(); }, 60_000);
  });
}

main();
