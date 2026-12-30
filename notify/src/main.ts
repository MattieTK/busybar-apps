// Notify: ntfy push messages on the BUSY Bar.
//
//   idle                       message
//   (bell) my-topic            (icon) Deploy done       2m
//          No new messages     main@3f2a1c is live on pr...   <- firmware marquee
//
// The background is the message's priority: blue, amber for high, red for urgent, grey once read.
//
// Encoder: browse history (newest first) · OK: mark read / dismiss · long OK: mark all read
// Start: send "seen" acknowledgement to <topic>-ack (on idle: check now) · Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { HttpError, poll } from "@shared/net";
import { loadSettings, watchSettings, bool, num, str } from "@shared/settings";
import { playAudio } from "@shared/device";
import { backdrop, GREY, tint, toast as drawToast, TROUBLE } from "@shared/look";
import { width } from "@shared/text";
import { C, loading } from "@shared/ui";
import { iconFor } from "./icons.ts";
import { pollMessages, sendAck, type Msg, type NtfyConfig } from "./ntfy.ts";

const APP = manifest.id;
const HISTORY = 10;
const IDLE_RETURN_MS = 30_000;

const DEFAULTS = { server: "https://ntfy.sh", topic: "", token: "", poll_seconds: 15, chime: true };

/** Title colour / LED colour / bell tint per ntfy priority (index 1..5). */
const PRIO_TEXT = ["", "#8E8E93FF", "#7FD8FFFF", "#FFFFFFFF", "#FFB000FF", "#FF453AFF"];
const PRIO_LED = ["", "", "#40C8FFFF", "#0A84FFFF", "#FFB000FF", "#FF0000FF"];
/** Tiny green tick shown on line 1 once a message was acknowledged. */
const ACK_TICK = "! XPM2\n5 5 2 1\n. c none\n# c #30D158\n....#\n...##\n#.##.\n###..\n.#...\n";
const PRIO_TINT = [GREY, GREY, tint("#40C8FF"), tint("#0A84FF"), tint("#FFB000"), tint("#FF2A20")];
const PRIO_BELL = ["", "#8E8E93", "#7FD8FF", "#FFFFFF", "#FFB000", "#FF453A"];

// ---------------------------------------------------------------- state
let cfg: NtfyConfig = { server: DEFAULTS.server, topic: "", token: "" };
let autoTopic = false;
let ready = false;
let history: Msg[] = []; // newest first
let view = -1; // -1 = idle, else index into history
let errorText = "";
let toast = "";
let toastColor: string = C.white;
let flashOn = false;
let flashColor = "";

const unreadCount = () => history.reduce((n, m) => n + (m.read ? 0 : 1), 0);

function age(t: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - t));
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function host(): string {
  return cfg.server.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}

// ---------------------------------------------------------------- drawing
function drawIdle(f: Frame): void {
  const unread = unreadCount();
  backdrop(f, { tint: errorText ? TROUBLE : tint("#0A84FF") });
  f.xpm("icon", iconFor([], errorText ? "#FFB000" : "#5FA8F0"), 1, 5);
  const where = autoTopic ? `${host()}/${cfg.topic}` : cfg.topic;
  f.text("l1", where, 11, 0, { font: "small", color: C.cyan, width: 61, scroll: 720, scrollStartDelay: 2000, scrollRepeatDelay: 2500 });
  let line2: string, color: string = "#FFFFFFB0";
  if (errorText) { line2 = errorText; color = C.amber; }
  else if (unread > 0) { line2 = `${unread} unread - turn`; color = C.white; }
  else if (autoTopic && history.length === 0) line2 = "Send a message here";
  else line2 = "No new messages";
  f.text("l2", line2, 11, 8, { font: "small", color, width: 61, scroll: 720 });
}

function drawMessage(f: Frame, m: Msg): void {
  const p = m.priority;
  backdrop(f, { tint: m.read ? GREY : PRIO_TINT[p]! });
  f.xpm("icon", iconFor(m.tags, PRIO_BELL[p]!), 1, 1);

  // Right of line 1: an amber dot while unread, the age once read.
  let rightW = 5;
  if (m.read) {
    const a = age(m.time);
    rightW = width(a, "small");
    f.text("age", a, 71, 0, { font: "small", color: "#FFFFFF70", align: "top_right" });
  } else f.rect("unread", 67, 2, 4, 4, { fill: C.amber, radius: 1 });
  if (m.acked) { f.xpm("acked", ACK_TICK, 71 - rightW - 6, 2); rightW += 6; }

  const title = m.title || cfg.topic;
  f.text("l1", title, 10, 0, { font: "small", color: m.title ? PRIO_TEXT[p]! : C.dim, width: 71 - 10 - rightW - 2, scroll: 600, scrollStartDelay: 2500 });
  f.text("l2", m.message, 1, 8, { font: "small", color: m.read ? "#FFFFFFC0" : C.white, width: 70, scroll: 900, scrollStartDelay: 1800, scrollRepeatDelay: 2500 });
  if (errorText) f.rect("stale", 9, 0, 1, 1, { fill: C.amber });
}

function draw(f: Frame): void {
  if (!ready) { loading(f, "Connecting..."); return; }
  if (view >= 0 && history[view]) drawMessage(f, history[view]!);
  else drawIdle(f);
  if (flashOn) f.rect("flash", 0, 0, 72, 16, { border: flashColor, borderWidth: 1, z: 5 });
  drawToast(f, toast, toastColor);
}

// ---------------------------------------------------------------- app
/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  cfg = { server: DEFAULTS.server, topic: "", token: "" };
  autoTopic = false;
  ready = false;
  history = [];
  view = -1;
  errorText = "";
  toast = "";
  toastColor = C.white;
  flashOn = false;
  flashColor = "";
}

function main(): void {
  const screen = new Screen(APP, draw);
  let chime = true;
  let pollMs = 15_000;
  let lastId = "";
  let lastTime = 0;
  let startedAt = Math.floor(Date.now() / 1000);
  let deviceName = "BUSY Bar";
  let first = true;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let flashTimer: ReturnType<typeof setInterval> | undefined;
  let stopPoll: () => void = () => {};
  let acking = false;

  const flash = (text: string, color: string = C.white, ms = 1100) => {
    toast = text; toastColor = color;
    app.clearTimeout(toastTimer);
    toastTimer = app.timeout(() => { toast = ""; screen.paint(); }, ms);
    screen.paint();
  };

  /** After a while without input, leave history and show the newest unread message, or idle. */
  const armIdleReturn = () => {
    app.clearTimeout(idleTimer);
    idleTimer = app.timeout(() => {
      const u = history.findIndex((m) => !m.read);
      view = u;
      screen.paint();
    }, IDLE_RETURN_MS);
  };

  /** A few blinks of a coloured frame for high/urgent messages: a single element toggled, no redraw loop. */
  const attention = (color: string, blinks: number) => {
    app.clearInterval(flashTimer);
    let n = blinks * 2;
    flashColor = color;
    flashTimer = app.interval(() => {
      flashOn = !flashOn && n > 1;
      if (--n <= 0) { flashOn = false; app.clearInterval(flashTimer); flashTimer = undefined; }
      screen.paint();
    }, 280);
  };

  const persist = () => {
    try { localStorage.setItem("last", JSON.stringify({ topic: cfg.topic, id: lastId, time: lastTime })); } catch (e) { console.error(`${APP}: localStorage ${String(e)}`); }
  };

  const arrived = (fresh: Msg[], alert: boolean) => {
    // fresh is oldest first; history is newest first.
    for (const m of fresh) {
      if (m.time < lastTime || history.some((h) => h.id === m.id)) continue;
      if (!alert) m.read = true;
      history.unshift(m);
      lastId = m.id;
      lastTime = m.time;
    }
    if (history.length > HISTORY) history.length = HISTORY;
  };

  const check = async () => {
    const since = lastId || (first ? "latest" : String(startedAt - 30));
    const fresh = await pollMessages(cfg, since, HISTORY);
    if (app.stopped) return;
    const hadStored = lastId !== "";
    const before = lastId;
    // First run without a stored id: what is already on the server is history, not news.
    arrived(fresh, !(first && !hadStored));
    first = false;
    errorText = "";
    if (lastId !== before) {
      persist();
      const newest = history[0]!;
      if (!newest.read) {
        view = 0;
        app.clearTimeout(idleTimer);
        const led = PRIO_LED[newest.priority]!;
        const sound = chime && newest.priority >= 3;
        console.log(`${APP}: new message ${newest.id} p${newest.priority} led=${led || "none"}${sound ? " chime" : ""}`);
        screen.paint(led || undefined);
        if (sound) playAudio({ application_name: APP, stock_path: "shared/calendar_reminder_ends.snd" });
        if (newest.priority >= 4) attention(PRIO_LED[newest.priority]!, newest.priority === 5 ? 4 : 2);
        return;
      }
    }
    screen.paint();
  };

  const describe = (err: unknown): string => {
    if (err instanceof HttpError) {
      if (err.status === 401 || err.status === 403) return "Access denied: check token";
      if (err.status === 429) return "Rate limited, waiting";
      return `Server error ${err.status}`;
    }
    const s = err instanceof Error ? err.message : String(err);
    if (/timed out/.test(s)) return `${host()} timed out`;
    return `Offline: can't reach ${host()}`;
  };

  const startPolling = () => {
    stopPoll();
    stopPoll = poll(check, pollMs, (err) => {
      errorText = describe(err);
      console.error(`${APP}: poll failed: ${err instanceof Error ? err.message : String(err)}`);
      ready = true;
      screen.paint();
    });
  };

  const ack = () => {
    const m = history[view];
    if (!m || acking) return;
    acking = true;
    flash("Sending ack...", C.white, 4000);
    sendAck(cfg, m, deviceName).then(
      () => { m.acked = true; m.read = true; flash("Ack sent", C.green); },
      (err) => { console.error(`${APP}: ack failed: ${err instanceof Error ? err.message : String(err)}`); flash(err instanceof HttpError && (err.status === 401 || err.status === 403) ? "Ack denied (token?)" : "Ack failed", C.red, 1600); },
    ).then(() => { acking = false; });
  };

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { stopPoll(); screen.stop(); app.stop(); return; }
    if (!ready) return;
    if (e.key === "encoder") {
      const n = history.length + 1; // idle + messages
      view = ((view + 1 + e.delta) % n + n) % n - 1;
      if (view >= 0) armIdleReturn(); else app.clearTimeout(idleTimer);
      screen.paint();
      return;
    }
    if (e.key === "ok" && e.action === "short") {
      const m = history[view];
      if (!m) { flash("Checking...", C.white, 700); startPolling(); return; }
      m.read = true;
      // Next unread (older first in reading order), else back to idle.
      view = history.findIndex((h) => !h.read);
      screen.paint();
      return;
    }
    if (e.key === "ok" && e.action === "long") {
      for (const m of history) m.read = true;
      view = -1;
      flash("All marked read", C.green);
      return;
    }
    if (e.key === "start" && e.action === "short") {
      if (view >= 0) ack();
      else { flash("Checking...", C.white, 700); startPolling(); }
    }
  });

  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    let topic = str(s.topic).trim().replace(/^\/+|\/+$/g, "");
    if (!topic) {
      // No topic configured: make up an unguessable one, keep it, and show it on the bar.
      topic = localStorage.getItem("autoTopic") || "";
      if (!/^busy-[a-z0-9]{10}$/.test(topic)) {
        let r = "";
        for (let i = 0; i < 10; i++) r += "abcdefghijkmnpqrstuvwxyz23456789"[Math.floor(Math.random() * 32)];
        topic = `busy-${r}`;
        localStorage.setItem("autoTopic", topic);
      }
      autoTopic = true;
    }
    cfg = { server: str(s.server, DEFAULTS.server).trim() || DEFAULTS.server, topic, token: str(s.token) };
    if (!/^https?:\/\//i.test(cfg.server)) cfg.server = `https://${cfg.server}`;
    chime = bool(s.chime, true);
    pollMs = Math.max(5, Math.min(600, num(s.poll_seconds, 15))) * 1000;

    try {
      const saved = JSON.parse(localStorage.getItem("last") || "null") as { topic?: string; id?: string; time?: number } | null;
      if (saved && saved.topic === topic && typeof saved.id === "string") { lastId = saved.id; lastTime = typeof saved.time === "number" ? saved.time : 0; }
    } catch { /* corrupt entry: start fresh */ }
    startedAt = Math.floor(Date.now() / 1000);
    ready = true;
    screen.paint();
    startPolling();
    app.onStop(() => stopPoll());
    // Keep the "2m" ages honest: repaint on the minute (only sends what changed).
    app.aligned(() => screen.paint(), 60_000);
  });

  // Device name for the acknowledgement text ("Seen on Matt's BUSY Bar").
  const addr = __BUSY_ADDR__;
  fetch(`${/^https?:\/\//i.test(addr) ? addr : `http://${addr}`}/api/name`).then((r) => (r.ok ? r.json() : null)).then((j: { name?: string } | null) => {
    if (j && typeof j.name === "string" && j.name) deviceName = j.name.replace(/[^\x20-\x7E]/g, "").slice(0, 32) || deviceName;
  }).catch(() => { /* keep default */ });
}

main();
