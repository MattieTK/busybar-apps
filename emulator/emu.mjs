#!/usr/bin/env node
// BUSY Bar emulator for JS apps.
//
//   node emu.mjs <app-project-dir> [options]
//
// Interactive (default): builds the app, runs it and serves a virtual BUSY Bar at http://localhost:7272
// Headless: add --script "<steps>" to drive it and take screenshots, then exit.
//
// Options
//   --port <n>            web UI port (default 7272)
//   --no-build            use the existing .emu/build output instead of rebuilding
//   --offline             simulate no Wi-Fi: remote fetch fails, wifi/status = disconnected
//   --set key=value       override a setting (repeatable; value parsed as JSON when possible)
//   --mock <module.mjs>   intercept remote fetches: default export (url, {method,headers,body}) =>
//                         Response | object (sent as JSON) | null (pass through to the network)
//   --script "<steps>"    headless run; comma-separated steps:
//                           wait:<ms>  ok  start  back  cw  ccw  (short presses)
//                           long:<key>  press:<key>  release:<key>
//                           shot:<file.png>   ascii   (print the screen as text)
//                           shotback:<file.png>       (the 160x80 back display)
//                           set:key=value             (edit a setting while the app runs)
//                           takeover:<ms>             (another app draws over this one)
//   --scale <n>           screenshot scale (default 10)
//   --quiet               headless: don't echo app logs
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { AppRuntime } from "./lib/runtime.js";
import { rasterize, Framebuffer } from "./lib/raster.js";
import { loadFonts } from "./lib/fonts-node.js";
import { decodePng, encodePng } from "./lib/png.js";
import { decodeAnim } from "../tools/anim.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- args
const argv = process.argv.slice(2);
const flags = { mock: null, port: 7272, build: true, offline: false, set: {}, script: null, scale: 10, quiet: false };
let projectDir = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--port") flags.port = Number(argv[++i]);
  else if (a === "--no-build") flags.build = false;
  else if (a === "--offline") flags.offline = true;
  else if (a === "--mock") flags.mock = path.resolve(argv[++i]);
  else if (a === "--quiet") flags.quiet = true;
  else if (a === "--scale") flags.scale = Number(argv[++i]);
  else if (a === "--script") flags.script = argv[++i];
  else if (a === "--set") { const [k, ...v] = argv[++i].split("="); flags.set[k] = parseValue(v.join("=")); }
  else if (a === "--help" || a === "-h") { console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 24).map((l) => l.replace(/^\/\/ ?/, "")).join("\n")); process.exit(0); }
  else projectDir = path.resolve(a);
}
if (!projectDir) { console.error("usage: node emu.mjs <app-project-dir> [--script steps] [--set k=v] [--offline]"); process.exit(2); }
function parseValue(v) { try { return JSON.parse(v); } catch { return v; } }

// ---------------------------------------------------------------- build
const emuDir = path.join(projectDir, ".emu");
const buildDir = path.join(emuDir, "build");
function build() {
  const t0 = Date.now();
  const r = spawnSync("npx", ["busy-cli", "build", "--emit", "dir", "--bundle", "--no-minify", "--out", buildDir], { cwd: projectDir, encoding: "utf8" });
  if (r.status !== 0) {
    console.error(r.stdout, r.stderr);
    throw new Error("build failed");
  }
  console.error(`[emu] built in ${Date.now() - t0} ms`);
}
function findAppDir() {
  const entries = fs.existsSync(buildDir) ? fs.readdirSync(buildDir, { withFileTypes: true }).filter((d) => d.isDirectory()) : [];
  if (!entries.length) throw new Error(`no build output in ${buildDir}`);
  return path.join(buildDir, entries[0].name);
}

// ---------------------------------------------------------------- runtime
let mockFetch = null;
if (flags.mock) {
  const mod = await import(flags.mock + "?t=" + Date.now());
  const fn = mod.default;
  mockFetch = async (url, init) => {
    const r = await fn(url, init);
    if (r == null) return null;
    if (r instanceof Response) return r;
    return new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } });
  };
}
const fonts = loadFonts();
const imageCache = new Map();
let appDir, runtime;
const logs = [];
const clients = new Set();
function broadcast(type, data) { const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(msg); }

function images(p) {
  if (!p) return null;
  const file = p.startsWith("shared/") ? null : path.join(appDir, p);
  if (!file || !fs.existsSync(file) || !file.endsWith(".png")) return null;
  if (!imageCache.has(file)) { try { imageCache.set(file, decodePng(fs.readFileSync(file))); } catch { imageCache.set(file, null); } }
  return imageCache.get(file);
}

const animCache = new Map();
function anims(p) {
  if (!p || p.startsWith("shared/")) return null;
  const file = path.join(appDir, p);
  if (!animCache.has(file)) {
    try { animCache.set(file, decodeAnim(fs.readFileSync(file))); }
    catch (e) { animCache.set(file, null); if (runtime) runtime.log("warn", `[emu] ${p}: ${e.message} (drawn as placeholder)`); }
  }
  return animCache.get(file);
}

function createRuntime() {
  if (flags.build) build();
  appDir = findAppDir();
  imageCache.clear();
  animCache.clear();
  const userSettingsFile = path.join(emuDir, "settings.json");
  const saved = fs.existsSync(userSettingsFile) ? JSON.parse(fs.readFileSync(userSettingsFile, "utf8")) : {};
  runtime = new AppRuntime({ appDir, dataDir: path.join(emuDir, "data"), settingsValues: { ...saved, ...flags.set }, offline: flags.offline, remoteFetch: mockFetch });
  runtime.on("log", (l) => {
    logs.push(l); if (logs.length > 500) logs.shift();
    broadcast("log", l);
    if (flags.script && !flags.quiet) console.error(`[${l.level}] ${l.text}`);
  });
  runtime.on("audio", (req) => broadcast("audio", req));
  runtime.on("led", (c) => broadcast("led", c));
  runtime.on("exit", () => broadcast("state", stateInfo()));
  return runtime;
}

const fb = new Framebuffer();
const fbBack = new Framebuffer(160, 80);
function frame(now = Date.now()) {
  return rasterize(runtime.device.liveElements("front", now), { fonts, images, anims, now, onError: (el, err) => runtime.log("warn", `[emu] cannot draw ${el.id}: ${err.message}`) }, fb);
}
/** The back display in 4-bit grey. The firmware mirrors the front there until something is drawn on it. */
function backFrame(now = Date.now()) {
  const f = rasterize(runtime.device.liveElements("back", now), { fonts, images, anims, now, onError: (el, err) => runtime.log("warn", `[emu] cannot draw ${el.id}: ${err.message}`) }, fbBack);
  for (let i = 0; i < f.rgb.length; i += 3) {
    const bar = (i / 3) % 160 >= 148; // the firmware's status bar
    f.rgb.fill(bar ? 0 : Math.round((0.299 * f.rgb[i] + 0.587 * f.rgb[i + 1] + 0.114 * f.rgb[i + 2]) / 17) * 17, i, i + 3);
  }
  return f;
}
function stateInfo() {
  return {
    app: runtime.manifest, running: runtime.running, brightness: runtime.device.brightness,
    settingsSchema: runtime.settingsSchema, settings: runtime.settingsDoc.values, offline: flags.offline,
    elements: runtime.device.liveElements("front").length, backElements: runtime.device.liveElements("back").map(({ __created, __expires, ...e }) => e),
  };
}

// ---------------------------------------------------------------- input (press/short/long/repeat/release like the firmware)
const LONG_MS = 500, REPEAT_MS = 150;
const held = new Map();
function keyDown(key) {
  if (key === "cw" || key === "ccw") { runtime.input({ key: "encoder", action: key === "cw" ? "clockwise" : "counterclockwise", delta: key === "cw" ? 1 : -1 }); return; }
  if (held.has(key)) return;
  const st = { long: false, timers: [] };
  held.set(key, st);
  runtime.input({ key, action: "press" });
  st.timers.push(setTimeout(() => {
    st.long = true;
    if (key === "back") { runtime.stop("force-quit (long Back)"); return; } // reserved by firmware
    runtime.input({ key, action: "long" });
    st.timers.push(setInterval(() => runtime.input({ key, action: "repeat" }), REPEAT_MS));
  }, LONG_MS));
}
function keyUp(key) {
  const st = held.get(key);
  if (!st) return;
  st.timers.forEach((t) => (clearTimeout(t), clearInterval(t)));
  held.delete(key);
  if (!st.long) runtime.input({ key, action: "short" });
  runtime.input({ key, action: "release" });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function tap(key) { keyDown(key); await sleep(40); keyUp(key); }
async function hold(key) { keyDown(key); await sleep(LONG_MS + 60); keyUp(key); }

// ---------------------------------------------------------------- output helpers
function screenshot(file, f = frame(), gap = true) {
  fs.writeFileSync(file, encodePng(Buffer.from(f.rgb), f.w, f.h, flags.scale, gap));
  console.error(`[emu] screenshot -> ${file}`);
}
function ascii() {
  const f = frame();
  const rows = [];
  for (let y = 0; y < 16; y++) {
    let l = "";
    for (let x = 0; x < 72; x++) { const i = (y * 72 + x) * 3; const s = f.rgb[i] + f.rgb[i + 1] + f.rgb[i + 2]; l += s > 380 ? "#" : s > 120 ? "+" : s > 30 ? "-" : "."; }
    rows.push(l);
  }
  console.log(rows.join("\n"));
}

// ---------------------------------------------------------------- headless
async function runScript(script) {
  createRuntime();
  runtime.start();
  for (const raw of script.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [cmd, arg] = raw.split(/:(.*)/s);
    if (cmd === "wait") await sleep(Number(arg));
    else if (["ok", "start", "back", "cw", "ccw"].includes(cmd)) { await tap(cmd); await sleep(60); }
    else if (cmd === "long") { await hold(arg); await sleep(60); }
    else if (cmd === "press") keyDown(arg);
    else if (cmd === "release") keyUp(arg);
    else if (cmd === "shot") screenshot(path.resolve(arg));
    else if (cmd === "shotback") screenshot(path.resolve(arg), backFrame(), false);
    else if (cmd === "set") { const [k, ...v] = arg.split("="); runtime.settingsDoc.values[k] = parseValue(v.join("=")); }
    else if (cmd === "takeover") runtime.device.takeover(Number(arg));
    else if (cmd === "ascii") ascii();
    else console.error(`[emu] unknown step ${raw}`);
  }
  const s = runtime.stats;
  console.error(`[emu] done: running=${runtime.running} draws=${runtime.device.drawCount} api=${s.fetchLocal} remote=${s.fetchRemote} console.errors=${s.errors} uncaught=${s.crashes}`);
  runtime.stop("end of script");
  process.exit(s.crashes ? 1 : 0);
}

// ---------------------------------------------------------------- web UI
function serve() {
  createRuntime();
  runtime.start();
  const STATIC = { "/": "public/index.html" };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const body = await new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });
    const json = (o, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (u.pathname === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      clients.add(res); req.on("close", () => clients.delete(res));
      res.write(`event: state\ndata: ${JSON.stringify(stateInfo())}\n\n`);
      for (const l of logs.slice(-200)) res.write(`event: log\ndata: ${JSON.stringify(l)}\n\n`);
      return;
    }
    if (u.pathname === "/key" && req.method === "POST") {
      const { key, type } = JSON.parse(body || "{}");
      if (type === "down") keyDown(key); else if (type === "up") keyUp(key); else await tap(key);
      return json({ ok: true });
    }
    if (u.pathname === "/restart" && req.method === "POST") {
      const rebuild = u.searchParams.get("rebuild") === "1";
      runtime.stop("restarted");
      const prevBuild = flags.build; flags.build = rebuild;
      try { createRuntime(); runtime.start(); } catch (e) { return json({ error: e.message }, 500); } finally { flags.build = prevBuild; }
      broadcast("state", stateInfo());
      return json({ ok: true });
    }
    if (u.pathname === "/settings" && req.method === "POST") {
      const values = JSON.parse(body || "{}");
      fs.mkdirSync(emuDir, { recursive: true });
      fs.writeFileSync(path.join(emuDir, "settings.json"), JSON.stringify(values, null, 2));
      Object.assign(runtime.settingsDoc.values, values); // apps notice by themselves (watchSettings)
      broadcast("state", stateInfo());
      return json({ ok: true });
    }
    if (u.pathname === "/offline" && req.method === "POST") {
      flags.offline = u.searchParams.get("on") === "1";
      runtime.stop("restarted"); const pb = flags.build; flags.build = false; createRuntime(); runtime.start(); flags.build = pb;
      broadcast("state", stateInfo());
      return json({ ok: true });
    }
    if (u.pathname === "/state") return json(stateInfo());
    if (u.pathname === "/screenshot.png") {
      const f = frame();
      res.writeHead(200, { "content-type": "image/png" });
      return res.end(encodePng(Buffer.from(f.rgb), f.w, f.h, Number(u.searchParams.get("scale") || 10), true));
    }
    if (u.pathname === "/back.png") {
      const f = backFrame();
      res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
      return res.end(encodePng(Buffer.from(f.rgb), f.w, f.h, 3, false));
    }
    const file = STATIC[u.pathname];
    if (file) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(fs.readFileSync(path.join(HERE, file))); }
    res.writeHead(404); res.end("not found");
  });
  server.listen(flags.port, () => console.error(`[emu] ${runtime.manifest.name} running — open http://localhost:${flags.port}`));

  // Push frames at up to 20 fps, only when pixels change.
  let last = "", lastBack = "";
  setInterval(() => {
    if (!clients.size) return;
    const f = frame();
    const b64 = Buffer.from(f.rgb).toString("base64");
    const back = runtime.device.liveElements("back").map((e) => JSON.stringify(e)).join();
    if (back !== lastBack) { lastBack = back; broadcast("state", stateInfo()); }
    if (b64 !== last) { last = b64; broadcast("frame", { rgb: b64, brightness: runtime.device.brightness }); }
  }, 50);
}

// Promise rejections the app never handles surface here; on the device they are logged, not fatal.
process.on("unhandledRejection", (err) => { if (runtime) runtime.log("error", `Unhandled promise rejection: ${err && err.stack ? err.stack : err}`); else console.error(err); });

if (flags.script) runScript(flags.script).catch((e) => { console.error(e); process.exit(1); });
else serve();
