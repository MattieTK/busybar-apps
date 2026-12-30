// Two ways to run a test: on a helper computer (measures the internet line) or on the bar itself
// (measures the bar's Wi-Fi link, which is far slower than most lines).

import { HttpError, withTimeout } from "@shared/net";
import manifest from "./appmeta/manifest.json";

export type Phase = "ping" | "down" | "up";
export interface Progress { phase: Phase; /** 0-1 within the phase. */ progress: number; /** Mbps, or the median ms while pinging. */ live: number; /** The newest single ping, ms. */ sample?: number }
export interface Result { /** Mbps. */ down: number; up: number; /** ms. */ ping: number; jitter: number; /** Cloudflare data centre, e.g. "LHR". */ colo: string }
export type Report = (p: Progress) => void;

/** An error with a message made for the screen, and how long Cloudflare wants to be left alone. */
export class TestError extends Error {
  waitMs: number;
  constructor(text: string, waitSeconds = 0) { super(text); this.waitMs = waitSeconds * 1000; }
}
/** The app is quitting; nothing to show. */
export class Cancelled extends Error {}

function percentile(values: number[], p: number): number {
  const s = values.slice().sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  return s[lo]! + ((s[lo + 1] ?? s[lo]!) - s[lo]!) * (i - lo);
}

// ---------------------------------------------------------------- on the helper

interface HelperState { id: number; phase: "idle" | Phase | "done" | "error"; progress: number; live: number; sample?: number; result?: Result; error?: string; /** Seconds. */ wait?: number }

const POLL_MS = 350;

export async function runOnHelper(address: string, report: Report, cancelled: () => boolean): Promise<Result> {
  const ask = async (path: string, method: string): Promise<HelperState> => {
    const res = await withTimeout(fetch(`http://${address}${path}`, { method, headers: { "X-Busy-Bar": manifest.id } }), 5000, "helper");
    if (!res.ok) throw new HttpError(res.status, `helper: HTTP ${res.status}`);
    return (await res.json()) as HelperState;
  };
  let misses = 0;
  let method = "POST";
  for (;;) {
    let s: HelperState | null = null;
    try {
      s = await ask(method === "POST" ? "/start" : "/status", method);
      misses = 0;
    } catch (err) {
      console.warn(`${manifest.id}: ${err instanceof Error ? err.message : String(err)}`);
      // The line under test is busy: let a few answers go missing once the test is running.
      if (method === "POST" || ++misses > 5) throw new TestError(err instanceof HttpError ? "Not a speed test helper" : "Can't reach the helper");
    }
    if (cancelled()) throw new Cancelled();
    // The answer to /start still describes the test before this one.
    if (s && method === "GET") {
      if (s.phase === "done" && s.result) return s.result;
      if (s.phase === "error") throw new TestError(s.error || "Test failed", s.wait);
      if (s.phase === "idle") throw new TestError("Helper restarted");
      report({ phase: s.phase as Phase, progress: s.progress, live: s.live, sample: s.sample });
    }
    method = "GET";
    await new Promise<void>((r) => setTimeout(r, POLL_MS));
  }
}

// ---------------------------------------------------------------- on the bar

// Plain HTTP on purpose: only filler bytes travel, and a TLS handshake takes the bar over a second.
const CLOUDFLARE = "http://speed.cloudflare.com";
const PINGS = 8;
// Three downloads with a redraw in between. Each stays under 1 MB: that much Cloudflare still sends once its rate
// limit has hit.
const DOWN_BYTES = 330_000;
const DOWNLOADS = 3;
// An upload is a string in the script's heap, twice while it is sent. Running out of heap takes every app on
// the bar down until a restart: check the peak in BUSY's emulator before raising this (README).
const UP_BYTES = 40_000;
const UPLOADS = 10;
const DRAW_MS = 350; // a redraw stalls everything else on the bar: let it finish before timing anything
const TRIES = 4; // plain HTTP requests fail with "socket error" about one time in four on firmware 1.6.2
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Reader { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> }
/**
 * Readers stay referenced for as long as the app runs. Firmware 1.6.2 can crash when the garbage collector
 * frees a finished one (busybar-firmware#1229). One small object per test; arrayBuffer() avoids readers but
 * slows down with size, and would measure the processor instead of the link.
 */
const readers: Reader[] = [];

/** Runs `job` until it works. Only a lost connection is worth another try. */
async function retry<T>(job: () => Promise<T>, cancelled: () => boolean): Promise<T> {
  for (let left = TRIES; ; left--) {
    try { return await job(); }
    catch (err) {
      if (cancelled()) throw new Cancelled();
      if (left <= 1 || err instanceof Cancelled || (err instanceof TestError && err.message !== "No internet")) throw err;
      await pause(200);
    }
  }
}

async function get(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try { res = await withTimeout(fetch(CLOUDFLARE + path, init), 20_000, "Cloudflare"); }
  catch (err) { throw new TestError(/timed out/.test(String(err)) ? "Cloudflare timed out" : "No internet"); }
  if (res.status === 429) throw new TestError("Cloudflare rate limit", Number(res.headers.get("retry-after")) || 60);
  if (!res.ok) throw new TestError(`Cloudflare error ${res.status}`);
  return res;
}

export async function runOnBar(report: Report, cancelled: () => boolean): Promise<Result> {
  // Every request opens a new connection here, so timing one would count that too. Cloudflare reports
  // the round trip its end saw while the connection opened; that is the ping.
  const pings: number[] = [];
  const empties: number[] = []; // ms for a request without a body
  let colo = "";
  report({ phase: "ping", progress: 0, live: 0 });
  for (let i = 0; i < PINGS; i++) {
    await pause(DRAW_MS);
    const res = await retry(async () => {
      const start = Date.now();
      const answer = await get("/__down?bytes=0");
      empties.push(Date.now() - start);
      return answer;
    }, cancelled);
    await res.text().catch(() => ""); // the headers are what counts
    if (cancelled()) throw new Cancelled();
    colo = res.headers.get("cf-meta-colo") || res.headers.get("colo") || colo;
    const rtt = /[?&]rtt=(\d+)/.exec(res.headers.get("server-timing") || "");
    if (rtt) pings.push(Number(rtt[1]) / 1000);
    report({ phase: "ping", progress: (i + 1) / PINGS, live: pings.length ? percentile(pings, 0.5) : 0, sample: pings[pings.length - 1] });
  }
  if (pings.length < 2) throw new TestError("No ping from Cloudflare");
  const ping = percentile(pings, 0.5);
  let jitter = 0;
  for (let i = 1; i < pings.length; i++) jitter += Math.abs(pings[i]! - pings[i - 1]!) / (pings.length - 1);

  const mbps = (bytes: number, ms: number) => (bytes * 8) / Math.max(1, ms) / 1000;

  report({ phase: "down", progress: 0, live: 0 });
  let bytes = 0;
  let took = 0;
  for (let i = 0; i < DOWNLOADS; i++) {
    await pause(DRAW_MS);
    const ms = await retry(async () => {
      const res = await get(`/__down?bytes=${DOWN_BYTES}`);
      const reader = (res as unknown as { body: { getReader(): Reader } }).body.getReader();
      readers.push(reader);
      const start = Date.now();
      let got = 0;
      const drain = async () => { for (;;) { const part = await reader.read(); if (part.done || !part.value) return; got += part.value.length; } };
      try { await withTimeout(drain(), 20_000, "download"); } catch { throw new TestError("No internet"); }
      if (got < DOWN_BYTES) throw new TestError("No internet");
      return Date.now() - start;
    }, cancelled);
    if (cancelled()) throw new Cancelled();
    bytes += DOWN_BYTES;
    took += ms;
    report({ phase: "down", progress: (i + 1) / DOWNLOADS, live: mbps(DOWN_BYTES, ms) });
  }
  const down = mbps(bytes, took);

  // An upload can't be watched while it runs, so the gauge moves once per request.
  const up: number[] = [];
  const filler = "0".repeat(UP_BYTES);
  report({ phase: "up", progress: 0, live: 0 });
  for (let i = 0; i < UPLOADS; i++) {
    await pause(DRAW_MS);
    const ms = await retry(async () => {
      const start = Date.now();
      const res = await get("/__up", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: filler });
      const took = Date.now() - start;
      await res.text().catch(() => "");
      return took;
    }, cancelled);
    if (cancelled()) throw new Cancelled();
    up.push(mbps(UP_BYTES, ms - percentile(empties, 0.5)));
    report({ phase: "up", progress: (i + 1) / UPLOADS, live: up[i]! });
  }
  return { down, up: percentile(up, 0.5), ping, jitter, colo };
}
