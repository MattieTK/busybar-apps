// A mock of the BUSY Bar HTTP API, as seen from inside a JS app (http://localhost/api/...).
// Only the JS-app allowlist from api_root.c is reachable; responses mirror a real device
// (firmware 1.6.2, API 29.1.0).
import fs from "node:fs";
import path from "node:path";

export const API_VERSION = "29.1.0";

/** Priority of a running JS app: a drawing needs at least this much to be shown. */
const APP_PRIORITY = 50;

// [path, match, methods] — copied from js_apps_api_allowlist in api_root.c
const ALLOW = [
  ["apps/settings", "exact", "GET"],
  ["display/brightness", "exact", "GET POST"],
  ["display/draw", "exact", "POST DELETE"],
  ["audio/play", "exact", "POST DELETE"],
  ["busy", "prefix", "GET PUT"],
  ["name", "exact", "GET"],
  ["audio/volume", "prefix", "GET POST"],
  ["time", "prefix", "GET"],
  ["wifi/status", "exact", "GET"],
  ["version", "exact", "GET"],
  ["access", "exact", "GET"],
  ["transport", "exact", "GET"],
  ["status", "exact", "GET"],
  ["status/device", "exact", "GET"],
  ["status/firmware", "exact", "GET"],
  ["status/system", "exact", "GET"],
  ["status/power", "exact", "GET"],
  ["storage", "prefix", "GET POST DELETE"],
];

const FONTS = ["tiny", "small", "normal", "condensed", "bold", "large", "extra_large", "global", "superscript"];
const TYPES = ["text", "image", "animation", "countdown", "rectangle", "xpmbitmap"];
const ALIGNS = ["top_left", "top_mid", "top_right", "mid_left", "center", "mid_right", "bottom_left", "bottom_mid", "bottom_right"];
const ID_RE = /^[a-zA-Z0-9._-]+$/;
const COLOR_RE = /^#[a-fA-F0-9]{8}$/;

export function isAllowed(apiPath, method) {
  return ALLOW.some(([p, match, methods]) =>
    (match === "exact" ? apiPath === p : apiPath.startsWith(p))
    && methods.split(" ").includes(method));
}

function localIso(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const p = (n) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${p(off / 60)}:${p(off % 60)}`;
}

/** Validates one element the way the firmware does (subset), returning an error string or null. */
export function validateElement(el) {
  if (!el || typeof el !== "object") return "element must be an object";
  if (typeof el.id !== "string" || !ID_RE.test(el.id)) return `invalid element id ${JSON.stringify(el.id)}`;
  if (!TYPES.includes(el.type)) return `element ${el.id}: unknown type ${JSON.stringify(el.type)}`;
  if (el.align !== undefined && !ALIGNS.includes(el.align)) return `element ${el.id}: invalid align ${el.align}`;
  if (el.display !== undefined && !["front", "back"].includes(el.display)) return `element ${el.id}: invalid display`;
  for (const k of ["x", "y"]) if (el[k] !== undefined && (!Number.isInteger(el[k]) || el[k] < -4096 || el[k] > 4095)) return `element ${el.id}: ${k} must be an integer in [-4096, 4095], got ${el[k]}`;
  for (const k of ["color", "border_color"]) if (el[k] !== undefined && !COLOR_RE.test(el[k])) return `element ${el.id}: ${k} must be #RRGGBBAA, got ${el[k]}`;
  if (el.z_index !== undefined && (!Number.isInteger(el.z_index) || el.z_index < 0)) return `element ${el.id}: z_index must be >= 0`;
  if (el.timeout !== undefined && el.display_until !== undefined) return `element ${el.id}: timeout and display_until are mutually exclusive`;
  switch (el.type) {
    case "text":
      if (typeof el.text !== "string" || el.text.length === 0) return `element ${el.id}: text must be a non-empty string`;
      if (!/^[\x20-\x7E]+$/.test(el.text)) return `element ${el.id}: text must be printable ASCII only, got ${JSON.stringify(el.text)}`;
      if (!FONTS.includes(el.font)) return `element ${el.id}: invalid font ${JSON.stringify(el.font)}`;
      break;
    case "rectangle":
      if (!Number.isInteger(el.width) || el.width < 1 || !Number.isInteger(el.height) || el.height < 1) return `element ${el.id}: rectangle needs integer width/height >= 1`;
      if (el.fill_colors && (!Array.isArray(el.fill_colors) || !el.fill_colors.every((c) => COLOR_RE.test(c)))) return `element ${el.id}: fill_colors must be #RRGGBBAA strings`;
      break;
    case "countdown":
      if (typeof el.timestamp !== "string" || !/^[0-9]+$/.test(el.timestamp)) return `element ${el.id}: countdown timestamp must be a numeric string`;
      if (!["time_left", "time_since"].includes(el.direction)) return `element ${el.id}: invalid direction`;
      if (!["when_non_zero", "always"].includes(el.show_hours)) return `element ${el.id}: invalid show_hours`;
      break;
    case "xpmbitmap":
      if (typeof el.data !== "string" || !el.data.startsWith("! XPM2")) return `element ${el.id}: xpm data must start with "! XPM2"`;
      break;
    case "image":
      if (!el.path && !el.stock_path) return `element ${el.id}: image needs path or stock_path`;
      break;
  }
  return null;
}

export class MockDevice {
  constructor({ appId, appDir, settingsDoc, dataDir, offline = false, log = () => {}, onAudio = () => {}, onChange = () => {} }) {
    this.appId = appId;
    this.appDir = appDir;
    this.settingsDoc = settingsDoc; // { version, values }
    this.dataDir = dataDir;
    this.offline = offline;
    this.log = log;
    this.onAudio = onAudio;
    this.onChange = onChange;
    this.elements = new Map(); // "app/id" -> element (with __created)
    this.owner = null; // { app, priority } of whoever has the screen; one app at a time (canvas.c)
    this.brightness = "auto";
    this.volume = 100;
    this.busy = { snapshot: { type: "NOT_STARTED", busy_bar_settings: { theme: "busy", show_work_phase_only: false, trigger_smart_home: true } }, snapshot_timestamp_ms: Date.now() };
    this.drawCount = 0;
    fs.mkdirSync(dataDir, { recursive: true });
  }

  /** Front-display elements currently alive, dropping expired ones. */
  liveElements(display = "front", now = Date.now()) {
    const out = [];
    for (const [k, el] of this.elements) {
      if (el.__expires && now >= el.__expires) { this.elements.delete(k); continue; }
      if ((el.display || "front") === display) out.push(el);
    }
    return out;
  }

  /** Another app draws over this one for `ms`, wiping its elements without telling it. */
  takeover(ms, priority = 80) {
    this.elements.clear();
    this.owner = { app: "someone.else", priority };
    this.elements.set("someone.else/t", { id: "t", type: "text", text: "Taken over", font: "small", x: 36, y: 4, align: "top_mid", __created: Date.now(), __expires: Date.now() + ms });
    this.onChange();
  }

  clearApp(app) {
    for (const k of [...this.elements.keys()]) if (k.startsWith(app + "/")) this.elements.delete(k);
    this.onChange();
  }

  /** @returns {{status:number, body:any, contentType?:string}} */
  handle(method, apiPath, query, bodyText) {
    method = method.toUpperCase();
    if (!isAllowed(apiPath, method)) {
      return { status: 403, body: { error: `Forbidden: ${method} /api/${apiPath} is not available to JS apps`, code: 403 } };
    }
    const json = () => { try { return bodyText ? JSON.parse(bodyText) : {}; } catch { return undefined; } };
    const ok = { status: 200, body: { result: "OK" } };
    const bad = (error) => ({ status: 400, body: { error, code: 400 } });

    switch (`${method} ${apiPath}`) {
      case "POST display/draw": {
        const req = json();
        if (!req) return bad("Invalid JSON");
        if (typeof req.application_name !== "string" || !/^[a-zA-Z0-9._-]{1,63}$/.test(req.application_name)) return bad("Invalid application_name");
        if (!Array.isArray(req.elements) || req.elements.length === 0) return bad("elements must be a non-empty array");
        if (req.priority !== undefined && (!Number.isInteger(req.priority) || req.priority < 1 || req.priority > 100)) return bad("priority must be in [1, 100]");
        for (const el of req.elements) { const e = validateElement(el); if (e) return bad(e); }
        const now = Date.now();
        // Who has the screen (canvas_draw_rejected): the same app may redraw at an equal priority, another needs a higher one.
        this.liveElements("front", now);
        if (this.elements.size === 0) this.owner = null;
        const priority = req.priority ?? 50;
        const mine = !this.owner || this.owner.app === req.application_name;
        const current = Math.max(APP_PRIORITY, this.owner?.priority ?? 0);
        if (mine ? priority < current : priority <= current) return { status: 409, body: { error: "Not drawn due to low priority", code: 409 } };
        if (!mine) this.elements.clear();
        this.owner = { app: req.application_name, priority };
        // Firmware rule (api_display.c): an element without z_index gets 0, 10, 20… counted per request.
        let implicitZ = 0;
        for (const el of req.elements) {
          const key = `${req.application_name}/${el.id}`;
          const prev = this.elements.get(key);
          const copy = { ...el };
          if (el.z_index === undefined) { copy.__z = implicitZ; implicitZ += 10; } else copy.__z = el.z_index;
          // Scrolling restarts only when the text itself changes.
          copy.__created = prev && prev.text === el.text && prev.type === el.type ? prev.__created : now;
          if (el.timeout) copy.__expires = now + el.timeout * 1000;
          else if (el.display_until) copy.__expires = Number(el.display_until) * 1000;
          this.elements.set(key, copy);
        }
        this.drawCount++;
        if (req.led_notification_color) this.onLed && this.onLed(req.led_notification_color);
        this.onChange();
        return ok;
      }
      case "DELETE display/draw": {
        const req = json() || {};
        const app = req.application_name || query.get("application_name");
        const ids = req.element_ids;
        this.liveElements();
        if (this.elements.size === 0) this.owner = null;
        if (app && this.owner?.app !== app) return bad("this application_name is currently not displaying anything");
        if (ids && !ids.every((id) => this.elements.has(`${this.owner?.app}/${id}`))) return bad("one of element_ids is non-existent");
        for (const [k, el] of [...this.elements]) {
          const [kApp, kId] = [k.slice(0, k.indexOf("/")), k.slice(k.indexOf("/") + 1)];
          if (app && kApp !== app) continue;
          if (ids && !ids.includes(kId)) continue;
          this.elements.delete(k);
        }
        this.onChange();
        return ok;
      }
      case "GET display/brightness": return { status: 200, body: { value: String(this.brightness) } };
      case "POST display/brightness": {
        const v = query.get("value");
        if (!v || !(v === "auto" || (/^\d+$/.test(v) && +v <= 100))) return bad("value must be 'auto' or 0..100");
        this.brightness = v; this.onChange(); return ok;
      }
      case "POST audio/play": {
        const req = json();
        if (!req || !req.application_name || !(req.path || req.stock_path)) return bad("application_name and path or stock_path are required");
        if (req.path && !fs.existsSync(path.join(this.appDir, req.path))) return { status: 404, body: { error: `Audio file not found: ${req.path}`, code: 404 } };
        this.onAudio(req); return ok;
      }
      case "DELETE audio/play": this.onAudio(null); return ok;
      case "GET audio/volume": return { status: 200, body: { volume: this.volume } };
      case "POST audio/volume": {
        const v = Number(query.get("volume"));
        if (!Number.isFinite(v) || v < 0 || v > 100) return bad("volume must be 0..100");
        this.volume = v; return ok;
      }
      case "GET busy/snapshot": return { status: 200, body: this.busy };
      case "PUT busy/snapshot": {
        const req = json(); if (!req || !req.snapshot) return bad("snapshot required");
        this.busy = req; this.onChange(); return ok;
      }
      case "GET name": return { status: 200, body: { name: "BUSY Bar (emulator)" } };
      case "GET time": return { status: 200, body: { timestamp: localIso() } };
      case "GET time/timezone": {
        const off = -new Date().getTimezoneOffset();
        const p = (n) => String(Math.floor(Math.abs(n))).padStart(2, "0");
        return { status: 200, body: { name: Intl.DateTimeFormat().resolvedOptions().timeZone.split("/").pop(), offset: `${off >= 0 ? "+" : "-"}${p(off / 60)}:${p(off % 60)}`, abbr: "LOC" } };
      }
      case "GET wifi/status":
        return { status: 200, body: this.offline ? { state: "disconnected" } : { state: "connected", ssid: "Emulator", security: "WPA2", rssi: -40, ip_config: { ip_method: "dhcp", ip_type: "ipv4", address: "192.168.100.123" } } };
      case "GET version": return { status: 200, body: { api_semver: API_VERSION } };
      case "GET access": return { status: 200, body: { mode: "enabled", key_valid: false } };
      case "GET transport": return { status: 200, body: { type: "wifi" } };
      case "GET status/power": return { status: 200, body: { state: "discharging", battery_charge: 87, battery_voltage: 4050, battery_current: 0, usb_voltage: 0 } };
      case "GET status/firmware": return { status: 200, body: { version: "1.6.2-emu", target: 22, branch: "emulator", build_date: "2026-10-26" } };
      case "GET status/system": return { status: 200, body: { api_semver: API_VERSION, uptime: "00d 00h 10m 00s", auto_update_enabled: true } };
      case "GET status/device": return { status: 200, body: { serial_number: "EMULATOR", otp_model: "BB.1" } };
      case "GET status": return { status: 200, body: { system: { api_semver: API_VERSION } } };
      case "GET apps/settings": {
        if (query.get("app_id") !== this.appId) return { status: 403, body: { error: "Forbidden: app_id must match the running app", code: 403 } };
        return { status: 200, body: this.settingsDoc };
      }
    }
    if (apiPath.startsWith("storage/")) return this.storage(method, apiPath.slice(8), query, bodyText);
    if (apiPath.startsWith("busy/profiles/")) return { status: 200, body: { title: "busy", sort_order: -1, id: "00000000-0000-0000-0000-000000000000", timer_settings: { type: "INFINITE" }, busy_bar_settings: {}, profile_timestamp_ms: Date.now() } };
    return { status: 404, body: { error: "Not found", code: 404 } };
  }

  /** Storage API, sandboxed to /ext/data -> dataDir. */
  storage(method, op, query, bodyText) {
    const resolve = (p) => {
      if (!p || !(p === "/ext/data" || p.startsWith("/ext/data/")) || p.includes("..")) return null;
      return path.join(this.dataDir, p.slice("/ext/data".length));
    };
    const p = resolve(query.get("path"));
    const deny = { status: 403, body: { error: "Forbidden: JS apps can only access /ext/data", code: 403 } };
    try {
      if (method === "GET" && op === "read") {
        if (!p) return deny;
        if (!fs.existsSync(p)) return { status: 404, body: { error: "File not found", code: 404 } };
        return { status: 200, body: fs.readFileSync(p), contentType: "application/octet-stream" };
      }
      if (method === "GET" && op === "list") {
        if (!p) return deny;
        if (!fs.existsSync(p)) return { status: 404, body: { error: "Not found", code: 404 } };
        const list = fs.readdirSync(p, { withFileTypes: true }).map((d) => d.isDirectory() ? { type: "dir", name: d.name } : { type: "file", name: d.name, size: fs.statSync(path.join(p, d.name)).size });
        return { status: 200, body: { list } };
      }
      if (method === "GET" && op === "status") return { status: 200, body: { total: 1 << 30, free: 1 << 29 } };
      if (method === "POST" && op === "write") {
        if (!p) return deny;
        fs.mkdirSync(path.dirname(p), { recursive: true });
        if (query.get("append") === "true") fs.appendFileSync(p, bodyText ?? ""); else fs.writeFileSync(p, bodyText ?? "");
        return { status: 200, body: { result: "OK" } };
      }
      if (method === "POST" && op === "mkdir") { if (!p) return deny; fs.mkdirSync(p, { recursive: true }); return { status: 200, body: { result: "OK" } }; }
      if (method === "DELETE" && op === "remove") { if (!p) return deny; fs.rmSync(p, { recursive: true, force: true }); return { status: 200, body: { result: "OK" } }; }
    } catch (err) {
      return { status: 500, body: { error: String(err.message), code: 500 } };
    }
    return { status: 404, body: { error: "Not found", code: 404 } };
  }
}
