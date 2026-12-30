// Runs a built BUSY Bar JS app (bundled scripts/main.js) in a sandbox that mirrors the
// firmware's JerryScript environment (applications/services/js_runner):
//   globals: console, fetch, Request, Response, Headers, URL, setTimeout/setInterval/clear*,
//            localStorage, listen, plus constructor-only stubs AbortController/DOMException/FormData.
//   NOT available on device (and so removed here): Intl, URLSearchParams, TextEncoder/Decoder,
//            atob/btoa, structuredClone, process, require, window, document.
// The app exits when no listener, timer or fetch keeps it alive — same rule as the firmware.
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { MockDevice } from "./mockapi.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const API_LATENCY_MS = 25; // the device's web server is not instant
const REMOTE_TIMEOUT_MS = 15000;

export class AppRuntime extends EventEmitter {
  /**
   * @param {object} o
   * @param {string} o.appDir   built package dir: <id>/ with appmeta/ and scripts/main.js
   * @param {string} o.dataDir  where localStorage + /ext/data storage are kept
   * @param {object} [o.settingsValues] overrides for appmeta/settings.json defaults
   * @param {boolean} [o.offline] simulate Wi-Fi down: remote fetches fail
   * @param {(url:string, init:object)=>Promise<Response>|null} [o.remoteFetch] optional mock for remote URLs
   */
  constructor(o) {
    super();
    this.o = o;
    this.manifest = JSON.parse(fs.readFileSync(path.join(o.appDir, "appmeta", "manifest.json"), "utf8"));
    this.appId = this.manifest.id;
    this.settingsSchema = readJson(path.join(o.appDir, "appmeta", "settings.json"));
    this.settingsDoc = { version: this.settingsSchema?.version ?? 1, values: { ...defaultsOf(this.settingsSchema?.fields || {}), ...(o.settingsValues || {}) } };
    this.device = new MockDevice({
      appId: this.appId, appDir: o.appDir, settingsDoc: this.settingsDoc,
      dataDir: path.join(o.dataDir, "ext_data"), offline: !!o.offline,
      onAudio: (req) => { this.emit("audio", req); this.emit("log", { level: "system", text: req ? `♪ audio/play ${req.path || req.stock_path}` : "♪ audio stopped", t: Date.now() }); }, onChange: () => this.emit("change"),
    });
    this.device.onLed = (color) => {
      this.emit("led", color);
      this.emit("log", { level: "system", text: `● LED blink ${color}`, t: Date.now() });
    };
    this.running = false;
    this.stats = { fetchLocal: 0, fetchRemote: 0, errors: 0, crashes: 0 };
  }

  log(level, ...args) {
    const text = args.map((a) => (typeof a === "string" ? a : safeInspect(a))).join(" ");
    if (level === "error") this.stats.errors++;
    if (/^Uncaught|^Unhandled/.test(text)) this.stats.crashes++;
    this.emit("log", { level, text, t: Date.now() });
  }

  start() {
    if (this.running) this.stop("restart");
    this.running = true;
    this.handles = { timers: new Map(), fetches: 0, listener: null };
    this.nextTimer = 1;
    const ctx = this.buildContext();
    const code = fs.readFileSync(path.join(this.o.appDir, "scripts", "main.js"), "utf8");
    this.emit("log", { level: "system", text: `▶ ${this.manifest.name} (${this.appId} v${this.manifest.version})`, t: Date.now() });
    try {
      vm.runInContext(code, ctx, { filename: `${this.appId}/scripts/main.js` });
    } catch (err) {
      this.log("error", `Uncaught ${err && err.stack ? err.stack : err}`);
    }
    this.checkAlive();
  }

  /** Stops the app (force quit, like a long press of Back). */
  stop(reason = "stopped") {
    if (!this.running) return;
    this.running = false;
    for (const [, t] of this.handles.timers) clearTimeout(t.h), clearInterval(t.h);
    this.handles.timers.clear();
    this.handles.listener = null;
    this.device.clearApp(this.appId);
    this.emit("log", { level: "system", text: `■ app ${reason}`, t: Date.now() });
    this.emit("exit", reason);
  }

  checkAlive() {
    if (!this.running) return;
    clearTimeout(this.aliveTimer);
    this.aliveTimer = setTimeout(() => {
      const h = this.handles;
      if (this.running && h.timers.size === 0 && h.fetches === 0 && !h.listener) this.stop("exited (nothing keeps it alive)");
    }, 0);
  }

  /** Delivers an input event: key in ok|start|back|encoder. */
  input(event) {
    if (!this.running) return false;
    const fn = this.handles.listener;
    if (!fn) return false;
    try { fn(event); } catch (err) { this.log("error", `Uncaught in input handler: ${err && err.stack ? err.stack : err}`); }
    return true;
  }

  buildContext() {
    const self = this;
    const h = this.handles;
    const fmt = (level) => (...a) => self.log(level, ...a);
    const sandbox = {
      console: { log: fmt("log"), info: fmt("info"), warn: fmt("warn"), error: fmt("error"), debug: fmt("debug") },
      URL, Request, Response, Headers,
    };
    // Timers: tracked so we know when the app has nothing left to do.
    const addTimer = (fn, ms, args, repeat) => {
      if (typeof fn !== "function") throw new TypeError("callback must be a function");
      const id = this.nextTimer++;
      const run = () => {
        if (!self.running) return;
        if (!repeat) h.timers.delete(id);
        try { fn(...args); } catch (err) { self.log("error", `Uncaught in timer: ${err && err.stack ? err.stack : err}`); }
        self.checkAlive();
      };
      const handle = repeat ? setInterval(run, Math.max(1, ms | 0)) : setTimeout(run, Math.max(0, ms | 0));
      h.timers.set(id, { h: handle, repeat });
      return id;
    };
    const clearTimer = (id) => {
      const t = h.timers.get(id);
      if (t) { clearTimeout(t.h); clearInterval(t.h); h.timers.delete(id); self.checkAlive(); }
    };
    sandbox.setTimeout = (fn, ms, ...a) => addTimer(fn, ms, a, false);
    sandbox.setInterval = (fn, ms, ...a) => addTimer(fn, ms, a, true);
    sandbox.clearTimeout = clearTimer;
    sandbox.clearInterval = clearTimer;

    sandbox.listen = (type, handler) => {
      if (type !== "input") throw new TypeError(`listen: unknown event type ${type}`);
      if (typeof handler !== "function") throw new TypeError("listen: handler must be a function");
      if (h.listener) throw new TypeError("listen: a handler is already attached");
      h.listener = handler;
      let bound = true;
      return () => { if (bound && h.listener === handler) { h.listener = null; bound = false; self.checkAlive(); } };
    };

    sandbox.fetch = (input, init = {}) => {
      const url = typeof input === "string" ? input : input.url;
      const method = (init.method || (typeof input === "object" && input.method) || "GET").toUpperCase();
      h.fetches++;
      const done = () => { h.fetches--; self.checkAlive(); };
      return self.doFetch(url, method, init, input).then((r) => { done(); return r; }, (e) => { done(); throw e; });
    };

    sandbox.localStorage = this.makeLocalStorage();
    for (const name of ["AbortController", "DOMException", "FormData"]) {
      sandbox[name] = function () { if (!new.target) throw new TypeError(`${name} is a constructor`); };
    }
    const ctx = vm.createContext(sandbox, { name: this.appId });
    vm.runInContext("delete globalThis.Intl; delete globalThis.SharedArrayBuffer; delete globalThis.WebAssembly;", ctx);
    return ctx;
  }

  async doFetch(url, method, init, input) {
    let u;
    try { u = new URL(url); } catch { throw new TypeError(`fetch: invalid URL ${url}`); }
    let body = init.body;
    if (body === undefined && typeof input === "object" && input.body != null) body = await new Response(input.body).text();
    if (LOCAL_HOSTS.has(u.hostname)) {
      this.stats.fetchLocal++;
      await sleep(API_LATENCY_MS);
      if (!this.running) throw new TypeError("fetch: app stopped");
      const apiPath = u.pathname.replace(/^\/api\/?/, "");
      if (!u.pathname.startsWith("/api/")) return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
      const res = this.device.handle(method, apiPath, u.searchParams, typeof body === "string" ? body : body == null ? "" : String(body));
      if (res.status >= 400) this.log("warn", `[api] ${method} /api/${apiPath}${u.search} -> ${res.status} ${JSON.stringify(res.body)}`);
      const payload = Buffer.isBuffer(res.body) ? res.body : JSON.stringify(res.body);
      return new Response(payload, { status: res.status, headers: { "content-type": res.contentType || "application/json" } });
    }
    this.stats.fetchRemote++;
    if (this.o.offline) { await sleep(200); throw new TypeError("fetch failed: network unreachable (emulated offline)"); }
    const t0 = Date.now();
    try {
      const mocked = this.o.remoteFetch && (await this.o.remoteFetch(url, { method, headers: init.headers, body }));
      const res = mocked || (await fetch(url, { method, headers: init.headers, body, signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS) }));
      const buf = Buffer.from(await res.arrayBuffer());
      this.emit("log", { level: "net", text: `${method} ${url} -> ${res.status} (${buf.length} B, ${Date.now() - t0} ms)${buf.length > 48 * 1024 ? "  ⚠ large body: the device parses it into a small JS heap" : ""}`, t: Date.now() });
      return new Response(buf, { status: res.status, headers: res.headers });
    } catch (err) {
      this.emit("log", { level: "net", text: `${method} ${url} -> FAILED ${err.message}`, t: Date.now() });
      throw new TypeError(`fetch failed: ${err.message}`);
    }
  }

  makeLocalStorage() {
    const file = path.join(this.o.dataDir, "localStorage.json");
    let store = readJson(file) || {};
    const save = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(store, null, 1)); };
    return {
      get length() { return Object.keys(store).length; },
      key: (i) => Object.keys(store)[i] ?? null,
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => { store[String(k)] = String(v); save(); },
      removeItem: (k) => { delete store[k]; save(); },
      clear: () => { store = {}; save(); },
    };
  }
}

export function defaultsOf(fields) {
  const out = {};
  for (const [k, f] of Object.entries(fields)) out[k] = f.type === "group" ? defaultsOf(f.fields || {}) : f.default;
  return out;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function safeInspect(v) {
  if (v instanceof Error || (v && typeof v === "object" && "stack" in v && "message" in v)) return v.stack || v.message;
  try { return JSON.stringify(v); } catch { return String(v); }
}
