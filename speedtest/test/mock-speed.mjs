// Pretends to be the helper (http://helper:7273) and Cloudflare, for the emulator's --mock.
// SPEED_MOCK: (default) a 940/110 Mbps line · error: the test fails · gone: no helper there · ratelimit: Cloudflare says 429 to the bar · limited: … to the helper
const MODE = process.env.SPEED_MOCK || "";
let started = 0;
export default async function (url) {
  if (url.includes("speed.cloudflare.com")) return MODE === "ratelimit" ? new Response("", { status: 429, headers: { "retry-after": "3505" } }) : null;
  if (!url.startsWith("http://helper:7273")) return null;
  if (MODE === "gone") throw new Error("connect ECONNREFUSED");
  if (url.endsWith("/start")) { started = Date.now(); return { id: 1, phase: "ping", progress: 0, live: 0 }; }
  const t = (Date.now() - started) / 1000;
  if (MODE === "error" && t > 1) return { id: 1, phase: "error", progress: 0, live: 0, error: "No internet" };
  if (MODE === "limited") return { id: 1, phase: "error", progress: 0, live: 0, error: "Cloudflare rate limit", wait: 3505 };
  if (t < 1) return { id: 1, phase: "ping", progress: t, live: 8.4, sample: 8.4 + 2 * Math.sin(t * 40) };
  if (t < 3) return { id: 1, phase: "down", progress: (t - 1) / 2, live: Math.min(1, (t - 0.8) * 1.5) * (880 + 60 * Math.sin(t * 9)) };
  if (t < 5) return { id: 1, phase: "up", progress: (t - 3) / 2, live: Math.min(1, (t - 2.8) * 2) * (104 + 8 * Math.sin(t * 11)) };
  return { id: 1, phase: "done", progress: 1, live: 0, result: { down: 941.3, up: 110.2, ping: 8.4, jitter: 0.9, colo: "LHR" } };
}
