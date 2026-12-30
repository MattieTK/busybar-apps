// Emulator --mock for Notify. Pick a scenario with NTFY_MOCK=<name>:
//   burst     a canned topic with messages of every priority, odd tags, non-ASCII, a long body,
//             garbage lines and keepalives (served once; later polls return nothing new)
//   auth      401 for everything (bad / missing token)
//   ratelimit 429
//   down      500
//   slow      never answers within the app's 10 s timeout
// POSTs (acks) are logged and answered like ntfy does.
const mode = process.env.NTFY_MOCK || "burst";
let served = false;

const now = () => Math.floor(Date.now() / 1000);
const line = (o) => JSON.stringify(o);

export default async function mock(url, { method, headers, body }) {
  const u = new URL(url);
  if (method === "POST") {
    console.error(`[mock-ntfy] POST ${u.pathname} headers=${JSON.stringify(headers)} body=${JSON.stringify(body)}`);
    if (mode === "auth") return new Response('{"code":40101,"http":401,"error":"unauthorized"}', { status: 401 });
    return { id: "ackack123456", time: now(), event: "message", topic: u.pathname.slice(1), message: body };
  }
  if (mode === "auth") return new Response('{"code":40101,"http":401,"error":"unauthorized"}', { status: 401 });
  if (mode === "ratelimit") return new Response('{"code":42901,"http":429,"error":"limit reached"}', { status: 429 });
  if (mode === "down") return new Response("<html>502 Bad Gateway</html>", { status: 500 });
  if (mode === "slow") { await new Promise((r) => setTimeout(r, 12000)); return { }; }
  // burst
  if (served) return new Response("", { status: 200, headers: { "content-type": "application/x-ndjson" } });
  served = true;
  const t = now();
  const lines = [
    line({ id: "keepalive001", time: t - 400, event: "keepalive", topic: "x" }),
    line({ id: "m00000000001", time: t - 300, event: "message", topic: "x", message: "Backup completed in 4m12s", title: "Nightly backup", priority: 2, tags: ["floppy_disk"] }),
    "this is not json {",
    line({ id: "m00000000002", time: t - 200, event: "message", topic: "x", message: "Température du salon: 27°C – fenêtre ouverte? “Check” it…", title: "Capteur ☀️ salon", priority: 3, tags: ["thermometer", "warning"] }),
    line({ id: "m00000000003", time: t - 100, event: "message", topic: "x", message: "x".repeat(5000), priority: 1 }),
    line({ id: "m00000000004", time: t - 50, event: "message", topic: "x", title: "🎉🎉🎉", message: "Release v2.0 shipped to all users. Thanks everyone for the hard work on this one!", priority: 4, tags: ["tada"] }),
    line({ id: "m00000000005", time: t - 5, event: "message", topic: "x", attachment: { name: "camera-front.jpg", url: "https://example.com/x.jpg" }, priority: 5, tags: ["rotating_light"], title: "Motion at front door" }),
  ];
  return new Response(lines.join("\n") + "\n", { status: 200, headers: { "content-type": "application/x-ndjson" } });
}
