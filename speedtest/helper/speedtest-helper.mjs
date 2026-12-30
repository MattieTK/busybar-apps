#!/usr/bin/env node
// Runs the internet speed test for the BUSY Bar's Speed Test app.
//
// The bar's own Wi-Fi link tops out around 4 Mbps, so it can't measure a broadband line. This runs on a
// computer in the same network, waits for the bar to ask, tests against speed.cloudflare.com and lets
// the bar follow along. No dependencies: Node 18 or newer.
//
//   node speedtest-helper.mjs --bar 192.168.0.20     fills in the app's "Helper address" on that bar, then waits
//   node speedtest-helper.mjs                        just waits, and prints the address to enter
//   node speedtest-helper.mjs --once                 one test in the terminal, no bar involved
//
//   --port <n>       port to listen on (default 7273)
//   --key <password> the bar's "Password protection" password, if it has one
//
// Steps and maths follow Cloudflare's own library (github.com/cloudflare/speedtest): one request at a
// time, growing sizes until a set takes a second per request, 90th percentile for bandwidth, median for
// latency, server time left out. Sizes stop at 50 MB: Cloudflare keeps 100 MB and up for its own site.
// A test on a fast line moves about 400 MB in all. After several tests in a row Cloudflare refuses
// downloads over 1 MB for about an hour; the helper then waits as long as Cloudflare asks.

import http from "node:http";
import https from "node:https";
import os from "node:os";
import { fileURLToPath } from "node:url";

const APP = "gg.tk.speedtest";
// Fewer large requests than Cloudflare's own page makes: those are what its rate limit counts.
const DOWN = [[1e5, 8], [1e6, 6], [1e7, 4], [2.5e7, 3], [5e7, 2]];
const UP = [[1e5, 6], [1e6, 5], [1e7, 4], [2.5e7, 2], [5e7, 2]];
const SERVER = new URL(process.env.SPEEDTEST_SERVER || "https://speed.cloudflare.com"); // the tests bring their own
const PINGS = 20;
const ENOUGH_SETS = 3; // refused by the rate limit after this many sets: the speed measured so far counts
const LONG_ENOUGH_MS = 1000; // a set whose shortest request takes this long ends its direction
const HEADERS = 1.005; // bytes on the wire per byte of payload
const ABANDONED_MS = 10_000; // the bar stopped asking: stop testing
const STALLED_MS = 15_000;

const percentile = (values, p) => {
  const s = [...values].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return s[lo] + ((s[lo + 1] ?? s[lo]) - s[lo]) * (i - lo);
};

/** Milliseconds the server spent, from its server-timing header. */
function serverTime(headers) {
  let sum = 0;
  for (const m of String(headers["server-timing"] ?? "").matchAll(/(?:^|,\s*)cfSpeed[a-z]*;\s*dur=([0-9.]+)/gi)) sum += Number(m[1]);
  return sum;
}

/** One request. `onBytes` hears about every chunk moved. */
function request(agent, signal, path, uploadBytes, onBytes) {
  return new Promise((resolve, reject) => {
    const upload = uploadBytes > 0;
    let start = 0;
    const req = (SERVER.protocol === "http:" ? http : https).request({ host: SERVER.hostname, port: SERVER.port || undefined, path, agent, signal, method: upload ? "POST" : "GET", headers: upload ? { "content-length": uploadBytes, "content-type": "application/octet-stream" } : {} });
    req.setTimeout(STALLED_MS, () => req.destroy(new Error("Cloudflare stopped answering")));
    req.on("error", reject);
    req.on("response", (res) => {
      const first = performance.now();
      res.on("data", (c) => { if (!upload) onBytes?.(c.length); });
      res.on("error", reject);
      res.on("end", () => {
        if (res.statusCode === 429) return reject(Object.assign(new Error("Cloudflare rate limit"), { limited: true, wait: Number(res.headers["retry-after"]) || 60 }));
        if (res.statusCode !== 200) return reject(new Error(`Cloudflare error ${res.statusCode}`));
        resolve({ headers: res.headers, ttfb: first - start, total: performance.now() - start });
      });
    });
    // The clock starts once there is a connection, so TCP and TLS set-up don't count.
    req.on("socket", (socket) => {
      const go = () => {
        start = performance.now();
        if (!upload) return req.end();
        const chunk = Buffer.alloc(65536);
        let left = uploadBytes;
        const pump = () => {
          while (left > 0) {
            const n = Math.min(left, chunk.length);
            left -= n;
            const more = req.write(n === chunk.length ? chunk : chunk.subarray(0, n), () => onBytes?.(n));
            if (!more) { req.once("drain", pump); return; }
          }
          req.end();
        };
        pump();
      };
      if (socket.connecting) socket.once(SERVER.protocol === "http:" ? "connect" : "secureConnect", go); else go();
    });
  });
}

/**
 * The whole test. `report({ phase, progress, live })` is called as it goes; progress is 0-1, live in Mbps.
 * Resolves to { down, up, ping, jitter, colo } (Mbps and ms), plus `wait` (seconds) if Cloudflare wants a break.
 */
export async function speedtest(report = () => {}, signal) {
  const agent = new (SERVER.protocol === "http:" ? http : https).Agent({ keepAlive: true, maxSockets: 1 });
  try {
    report({ phase: "ping", progress: 0, live: 0 });
    const pings = [];
    let colo = "";
    let wait = 0;
    await request(agent, signal, "/__down?bytes=0"); // opens the connection
    for (let i = 0; i < PINGS; i++) {
      const r = await request(agent, signal, "/__down?bytes=0");
      colo = String(r.headers["cf-meta-colo"] ?? r.headers.colo ?? colo);
      pings.push(Math.max(0.1, r.ttfb - serverTime(r.headers)));
      report({ phase: "ping", progress: (i + 1) / PINGS, live: percentile(pings, 0.5), sample: pings[i] });
    }
    const jitter = pings.slice(1).reduce((sum, p, i) => sum + Math.abs(p - pings[i]), 0) / (pings.length - 1);

    const direction = async (phase, sets) => {
      const speeds = [];
      // Live speed: bytes moved over the last second or so.
      let moved = [];
      const live = () => {
        const now = performance.now();
        moved = moved.filter((m) => now - m.at < 1000);
        const span = moved.length > 1 ? now - moved[0].at : 0;
        return span > 100 ? (moved.reduce((n, m) => n + m.bytes, 0) * 8) / span / 1000 : 0;
      };
      sets: for (const [s, [bytes, count]] of sets.entries()) {
        let shortest = Infinity;
        for (let i = 0; i < count; i++) {
          let done = 0;
          let last = 0;
          const tell = (n) => {
            done += n;
            const at = performance.now();
            moved.push({ at, bytes: n });
            if (at - last < 100) return;
            last = at;
            report({ phase, progress: (s + (i + done / bytes) / count) / sets.length, live: live() });
          };
          const r = await request(agent, signal, phase === "down" ? `/__down?bytes=${bytes}` : "/__up", phase === "down" ? 0 : bytes, tell)
            .catch((err) => { if (err.limited && s >= ENOUGH_SETS) { wait = err.wait; return null; } throw err; });
          if (!r) break sets;
          const ms = phase === "down" ? r.total - serverTime(r.headers) : r.ttfb;
          if (ms >= 10) speeds.push((bytes * 8 * HEADERS) / ms / 1000);
          shortest = Math.min(shortest, ms);
        }
        if (shortest >= LONG_ENOUGH_MS) break;
      }
      const mbps = percentile(speeds, 0.9);
      report({ phase, progress: 1, live: mbps });
      return mbps;
    };
    const down = await direction("down", DOWN);
    const up = await direction("up", UP);
    return { down, up, ping: percentile(pings, 0.5), jitter, colo, wait };
  } finally {
    agent.destroy();
  }
}

// ---------------------------------------------------------------- for the bar

/** This computer's address in the network the bar is in (or the first LAN address). */
function ownAddress(bar) {
  const all = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
  const prefix = bar?.split(".").slice(0, 3).join(".");
  return all.find((a) => prefix && a.startsWith(`${prefix}.`)) ?? all.find((a) => /^(192\.168|10)\./.test(a)) ?? all[0] ?? "127.0.0.1";
}

async function tellBar(bar, key, address) {
  const url = `http://${bar}/api/apps/settings?app_id=${APP}`;
  const headers = { "content-type": "application/json", ...(key ? { "X-API-Token": key } : {}) };
  const get = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
  if (!get.ok) throw new Error(get.status === 404 ? "the Speed Test app isn't installed on it" : `HTTP ${get.status} ${await get.text()}`);
  const doc = await get.json();
  const put = await fetch(url, { method: "PUT", headers, body: JSON.stringify({ version: doc.version, values: { ...doc.values, helper: address } }), signal: AbortSignal.timeout(5000) });
  if (!put.ok) throw new Error(`HTTP ${put.status} ${await put.text()}`);
}

function serve(port) {
  let state = { id: 0, phase: "idle", progress: 0, live: 0 };
  let asked = 0;
  let limitedUntil = 0;
  const waitLeft = () => Math.max(0, Math.ceil((limitedUntil - Date.now()) / 1000));
  const run = async () => {
    const id = state.id + 1;
    if (waitLeft()) { state = { id, phase: "error", progress: 0, live: 0, error: "Cloudflare rate limit", wait: waitLeft() }; return; }
    const stop = new AbortController();
    const watch = setInterval(() => { if (Date.now() - asked > ABANDONED_MS) stop.abort(); }, 1000);
    state = { id, phase: "ping", progress: 0, live: 0 };
    console.log("Testing...");
    try {
      const result = await speedtest((s) => { state = { id, ...s }; }, stop.signal);
      limitedUntil = Date.now() + result.wait * 1000;
      state = { id, phase: "done", progress: 1, live: 0, result };
      console.log(line(result));
    } catch (err) {
      const error = stop.signal.aborted ? "Stopped" : /ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONNREFUSED/.test(String(err?.code)) ? "No internet" : String(err?.message ?? err);
      if (err?.limited) limitedUntil = Date.now() + err.wait * 1000;
      state = { id, phase: "error", progress: 0, live: 0, error, wait: waitLeft() };
      console.error(`Failed: ${error}${waitLeft() ? `, try again in ${Math.ceil(waitLeft() / 60)} min` : ""}`);
    } finally { clearInterval(watch); }
  };
  const server = http.createServer((req, res) => {
    const answer = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    // A custom header keeps web pages from starting tests: browsers ask first, and nothing here says yes.
    if (req.headers["x-busy-bar"] !== APP) return answer(403, { error: "for the BUSY Bar Speed Test app" });
    asked = Date.now();
    const running = ["ping", "down", "up"].includes(state.phase);
    if (req.method === "POST" && req.url === "/start") { if (!running) void run(); return answer(200, state); }
    if (req.method === "GET" && req.url === "/status") return answer(200, state);
    answer(404, { error: "not found" });
  });
  return new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, () => resolve(server)); });
}

const line = (r) => `${r.down.toFixed(1)} Mbps down, ${r.up.toFixed(1)} Mbps up, ${r.ping.toFixed(1)} ms ping, ${r.jitter.toFixed(1)} ms jitter (${r.colo})`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  if (args.includes("--once")) {
    try {
      const result = await speedtest((s) => process.stderr.write(`\r${s.phase.padEnd(5)}${String(Math.round(s.progress * 100)).padStart(4)}%  ${s.live.toFixed(1)}          `));
      console.log(`\n${line(result)}`);
    } catch (err) { console.error(`\n${err.message}${err.wait ? `, try again in ${Math.ceil(err.wait / 60)} min` : ""}`); process.exit(1); }
  } else {
    const port = Number(opt("--port") ?? 7273);
    const bar = opt("--bar");
    await serve(port);
    const address = `${ownAddress(bar)}:${port}`;
    console.log(`Waiting for the bar at ${address}`);
    if (bar) {
      try { await tellBar(bar, opt("--key"), address); console.log(`The Speed Test app on ${bar} now uses this computer. Press Start on the bar.`); }
      catch (err) { console.error(`Couldn't set up the bar at ${bar}: ${err.message}\nEnter ${address} as "Helper address" in http://${bar} > Apps > Speed Test instead.`); }
    } else console.log(`Enter that as "Helper address" in http://<bar-ip> > Apps > Speed Test, or restart with --bar <bar-ip>.`);
  }
}
