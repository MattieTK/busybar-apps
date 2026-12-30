// Asks the helper computer for a test and follows it. The bar can't measure a line itself: its own
// Wi-Fi link moves about 2 to 6 Mbps.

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
