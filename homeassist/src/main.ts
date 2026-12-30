// Home Assistant: one entity per page, OK toggles it.
//
//   (icon)  Living Room Lamp     <- name (marquee)
//   (icon)  On              70%  <- state, extra on the right
//
// The background is the state's colour (grey: off), filled up to the brightness, position or battery level.
//
// Encoder: previous/next entity · OK: toggle / lock / run · Start: run scene/script/button, else refresh
// Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { HttpError, poll } from "@shared/net";
import { loadSettings, watchSettings, bool, num, str } from "@shared/settings";
import { Setup } from "@shared/setup";
import { backdrop, filled, GREY, LABEL_Y, tint, toast as drawToast, TROUBLE, VALUE_Y } from "@shared/look";
import { fit, width } from "@shared/text";
import { C } from "@shared/ui";
import type { DeviceFont } from "@shared/device";
import { registerFontMaps } from "@busy-app/busy-lib";
import { bold, small } from "@busy-app/busy-lib/fonts";
import { blankEntity, callService, fetchEntity, type Entity, type HaConfig } from "./ha.ts";
import { present, type Action } from "./present.ts";
import { icon } from "./icons.ts";

registerFontMaps(bold);
registerFontMaps(small);

const APP = manifest.id;
const MAX_ENTITIES = 6;
const DEFAULTS = { base_url: "", token: "", entities: "sun.sun", poll_seconds: 10, confirm: true };

/** A 3x3 degree ring drawn next to temperatures (the font has no degree sign). */
const DEGREE = (c: string) => `! XPM2\n3 3 2 1\n. c none\n# c ${c}\n###\n#.#\n###\n`;

// ---------------------------------------------------------------- state
let cfg: HaConfig = { base: "", token: "" };
let entities: Entity[] = [];
let index = 0;
let setup: Setup | null = null;
let globalError = "";
let loaded = false;
let toast = "";
let toastColor: string = C.white;

function describe(err: unknown): string {
  if (err instanceof HttpError) {
    if (err.status === 401 || err.status === 403) return "Token rejected";
    if (err.status === 404) return "Not found";
    if (err.status === 400) return "Bad request";
    return `HA error ${err.status}`;
  }
  const s = err instanceof Error ? err.message : String(err);
  if (/timed out/.test(s)) return "HA timed out";
  return /\.local(:|\/|$)/.test(cfg.base) ? "Can't reach HA (.local? use IP)" : "Can't reach HA";
}

// ---------------------------------------------------------------- drawing
function drawNotice(f: Frame, l1: string, l2: string, color: string): void {
  backdrop(f, { tint: color === C.red ? TROUBLE : tint("#41BDF5") });
  f.xpm("icon", icon("home", color === C.red ? "#FF453A" : "#41BDF5"), 2, 4);
  f.text("name", l1, 13, 0, { font: "small", color: C.white, width: 58, scroll: 600 });
  f.text("value", l2, 13, 8, { font: "small", color, width: 58, scroll: 900, scrollStartDelay: 1200 });
}

function drawEntity(f: Frame, e: Entity): void {
  const v = present(e);
  const never = e.fetched === 0 && !e.error;
  const iconColor = e.error ? "#6E6E73" : v.iconColor ?? v.color;
  const off = !!e.error || never || v.color === "#6E6E73";
  const look = off ? GREY : tint(v.iconColor ?? v.color);
  // Anything in percent fills the background that far.
  const percent = /^\d+%$/.test(v.extra) ? parseInt(v.extra, 10) : v.unit === "%" ? parseFloat(v.value) : NaN;
  const n = entities.length;
  backdrop(f, { tint: look, graph: off || isNaN(percent) ? undefined : filled(percent / 100, 72), top: -1 }, { index, count: n, color: globalError ? "#FFB000" : undefined });
  f.xpm("icon", icon(e.error ? "question" : v.icon, e.pending ? "#8E8E93" : iconColor), 2, 4);
  const X = 13;
  const right = n > 1 ? 69 : 71;
  f.text("name", e.name, X, LABEL_Y, { font: "small", color: look.label, width: right - X, scroll: 600, scrollStartDelay: 2000, scrollRepeatDelay: 2500 });

  if (e.error) {
    f.text("value", e.error === "Not found" ? "Unknown entity" : e.error, X, 7, { font: "small", color: C.red, width: right - X, scroll: 900 });
    return;
  }
  if (never) { f.text("value", globalError ? "-" : "...", X, VALUE_Y, { font: "bold", color: C.faint }); return; }

  // Value line: value [deg][unit] .......... extra
  const extraW = v.extra ? width(v.extra, "small") + 3 : 0;
  const unitW = v.unit ? width(v.unit, "small") + 1 : 0;
  const degW = v.degree ? 4 : 0;
  const room = right - X - extraW - unitW - degW;
  let font: DeviceFont = "bold";
  let y = VALUE_Y;
  if (width(v.value, "bold") > room) { font = "small"; y = 7; }
  const text = font === "small" && width(v.value, "small") > room && !v.unit ? v.value : fit(v.value, font, room);
  const vw = Math.min(width(text, font), room);
  f.text("value", text, X, y, { font, color: e.pending ? "#FFFFFF80" : C.white, width: room, scroll: 900, scrollStartDelay: 1500 });
  let x = X + vw + 1;
  if (v.degree) { f.xpm("deg", DEGREE(e.pending ? "#6E6E73" : "#FFFFFF"), x, 8); x += degW; }
  if (v.unit) f.text("unit", v.unit, x, 8, { font: "small", color: "#FFFFFFB0" });
  if (v.extra) f.text("extra", v.extra, right, 8, { font: "small", color: v.extraColor === "#6E6E73" ? C.dim : tint(v.extraColor).label, align: "top_right" });
}

function draw(f: Frame): void {
  if (setup) { setup.draw(f); return; }
  if (!loaded) drawNotice(f, "Home Assistant", "Connecting...", C.dim);
  else if (globalError && entities.every((e) => e.fetched === 0)) drawNotice(f, globalError, globalError === "Token rejected" ? "Check the token in settings" : cfg.base.replace(/^https?:\/\//, ""), C.red);
  else drawEntity(f, entities[index]!);
  drawToast(f, toast, toastColor);
}

// ---------------------------------------------------------------- app
/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  cfg = { base: "", token: "" };
  entities = [];
  index = 0;
  setup = null;
  globalError = "";
  loaded = false;
  toast = "";
  toastColor = C.white;
}

function main(): void {
  const screen = new Screen(APP, draw);
  let pollMs = 10_000;
  let confirmLocks = true;
  let stopPoll: () => void = () => {};
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let confirmFor = "";
  let confirmUntil = 0;
  let background = 0;
  const inflight = new Set<string>();

  const flash = (text: string, color: string = C.white, ms = 1200) => {
    toast = text; toastColor = color;
    app.clearTimeout(toastTimer);
    toastTimer = app.timeout(() => { toast = ""; screen.paint(); }, ms);
    screen.paint();
  };

  /** Fetches one entity; entity-level problems (404) stay on that page, connection problems are thrown. */
  const refresh = async (e: Entity) => {
    if (inflight.has(e.id)) return;
    inflight.add(e.id);
    try {
      await fetchEntity(cfg, e);
      globalError = "";
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) { e.error = "Not found"; e.fetched = Date.now(); }
      else throw err;
    } finally {
      inflight.delete(e.id);
    }
  };

  /** One poll: the visible entity, plus one background entity in turn (at most 2 requests). */
  const tick = async () => {
    if (!loaded) {
      for (const e of entities) { if (app.stopped) return; await refresh(e); screen.paint(); }
      loaded = true;
      screen.paint();
      return;
    }
    const cur = entities[index]!;
    await refresh(cur);
    if (entities.length > 1) {
      background = (background + 1) % entities.length;
      if (background === index) background = (background + 1) % entities.length;
      await refresh(entities[background]!);
    }
    if (!app.stopped) screen.paint();
  };

  const startPolling = () => {
    stopPoll();
    stopPoll = poll(tick, pollMs, (err) => {
      globalError = describe(err);
      loaded = true;
      console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);
      screen.paint();
    });
  };

  /** Re-reads an entity a moment after a service call, and again later for slow devices (covers, locks). */
  const followUp = (e: Entity, delays: number[]) => {
    for (const d of delays) {
      app.timeout(() => {
        refresh(e).then(() => { e.pending = false; screen.paint(); }, (err) => { e.pending = false; globalError = describe(err); screen.paint(); });
      }, d);
    }
  };

  const perform = (e: Entity, a: Action) => {
    if (e.pending) return;
    const prev = e.state;
    e.pending = true;
    if (a.predict) e.state = a.predict;
    flash(`${a.label}...`, C.white, 1500);
    console.log(`${APP}: ${a.domain}.${a.service} ${e.id}`);
    callService(cfg, a.domain, a.service, e.id).then(
      () => {
        if (a.run) { e.pending = false; flash(e.domain === "scene" ? "Scene activated" : "Done", C.green, 1000); }
        followUp(e, a.domain === "cover" || a.domain === "lock" ? [700, 3000, 8000] : [600, 2500]);
      },
      (err) => {
        e.state = prev; e.pending = false;
        console.error(`${APP}: service failed: ${err instanceof Error ? err.message : String(err)}`);
        flash(describe(err) === "Not found" ? "Service not found" : describe(err), C.red, 1800);
      },
    );
  };

  const primary = (fromStart: boolean) => {
    const e = entities[index];
    if (!e || e.error || e.fetched === 0) return false;
    const a = present(e).action;
    if (!a || (fromStart && !a.run)) return false;
    if (a.confirm && confirmLocks && !(confirmFor === e.id && Date.now() < confirmUntil)) {
      confirmFor = e.id; confirmUntil = Date.now() + 4000;
      flash(a.confirm, C.amber, 4000);
      return true;
    }
    confirmFor = "";
    perform(e, a);
    return true;
  };

  const app = new Lifecycle((ev) => {
    if (ev.key === "back" && ev.action === "short") { stopPoll(); screen.stop(); app.stop(); return; }
    if (setup || !loaded) return;
    if (ev.key === "encoder" && entities.length > 1) {
      index = (index + ev.delta + entities.length) % entities.length;
      confirmFor = "";
      if (toast) { toast = ""; app.clearTimeout(toastTimer); }
      screen.paint();
      const e = entities[index]!;
      if (Date.now() - e.fetched > 5000) refresh(e).then(() => screen.paint(), (err) => { globalError = describe(err); screen.paint(); });
      return;
    }
    if (ev.key === "ok" && ev.action === "short") {
      if (!primary(false)) {
        const e = entities[index];
        flash(e && !e.error && e.fetched ? "Nothing to toggle" : "Refreshing...", C.dim, 900);
        if (!e || e.error || !e.fetched) startPolling();
      }
      return;
    }
    if (ev.key === "start" && ev.action === "short") {
      if (!primary(true)) { flash("Refreshing...", C.white, 800); startPolling(); }
    }
  });

  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    let base = str(s.base_url).trim().replace(/\/+$/, "").replace(/\/api$/, "");
    if (base && !/^https?:\/\//i.test(base)) base = `http://${base}`;
    cfg = { base, token: str(s.token).trim() };
    pollMs = Math.max(5, Math.min(300, num(s.poll_seconds, 10))) * 1000;
    confirmLocks = bool(s.confirm, true);
    const ids = str(s.entities, DEFAULTS.entities).split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter((x) => /^[a-z_]+\.[a-z0-9_]+$/.test(x)).slice(0, MAX_ENTITIES);
    entities = ids.map(blankEntity);
    const missing = !cfg.base ? "Add your server URL" : !cfg.token ? "Add an access token" : entities.length === 0 ? "Add entity ids" : "";
    if (missing) setup = new Setup(app, screen, manifest.name, missing);
    screen.paint();
    if (setup) return;
    startPolling();
    app.onStop(() => stopPoll());
  });
}

main();
