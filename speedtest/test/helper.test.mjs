// Checks the helper against a pretend Cloudflare on this computer with a known speed: node --test speedtest/test/
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HELPER = fileURLToPath(new URL("../helper/speedtest-helper.mjs", import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A line of `mbps`, both ways. `refuse(bytes, upload)` answers 429. */
async function pretend(mbps, refuse = () => false) {
  const perMs = (mbps * 1e6) / 8 / 1000;
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const upload = req.method === "POST";
    const bytes = upload ? Number(req.headers["content-length"]) : Number(new URL(req.url, "http://x").searchParams.get("bytes"));
    seen.push(bytes);
    const start = performance.now();
    if (refuse(bytes, upload)) { req.resume(); res.writeHead(429, { "retry-after": "3505" }); return res.end(); }
    if (upload) {
      let got = 0;
      for await (const c of req) { got += c.length; const ahead = got / perMs - (performance.now() - start); if (ahead > 2) await sleep(ahead); }
      res.writeHead(200, { "server-timing": "cfSpeedEdge;dur=0", "cf-meta-colo": "TST" });
      return res.end();
    }
    res.writeHead(200, { "server-timing": "cfSpeedEdge;dur=0", "cf-meta-colo": "TST", "content-length": bytes });
    for (let sent = 0; sent < bytes;) {
      const n = Math.min(65536, bytes - sent);
      sent += n;
      // Wait first: a chunk arrives when its last byte would have.
      const ahead = sent / perMs - (performance.now() - start);
      if (ahead > 2) await sleep(ahead);
      if (!res.write(Buffer.alloc(n))) await once(res, "drain");
    }
    res.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => { server.closeAllConnections(); server.close(); } };
}

function helper(server, ...args) {
  const child = spawn(process.execPath, [HELPER, ...args], { env: { ...process.env, SPEEDTEST_SERVER: server.url } });
  let out = "", err = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (err += d));
  return { child, out: () => out, err: () => err };
}

for (const mbps of [20, 200]) {
  test(`measures a ${mbps} Mbps line`, { concurrency: false }, async () => {
    const server = await pretend(mbps);
    const h = helper(server, "--once");
    const [code] = await once(h.child, "exit");
    server.close();
    assert.equal(code, 0, h.err());
    const [, down, up] = /([\d.]+) Mbps down, ([\d.]+) Mbps up/.exec(h.out()).map(Number);
    console.log(h.out().trim());
    assert.ok(Math.abs(down / mbps - 1) < 0.1, `down ${down}`);
    assert.ok(Math.abs(up / mbps - 1) < 0.1, `up ${up}`);
  });
}

test("keeps what it measured when the limit hits late, then leaves Cloudflare alone", async () => {
  const server = await pretend(2000, (bytes, upload) => !upload && bytes >= 2.5e7);
  const h = helper(server, "--port", "17273");
  while (!h.out().includes("Waiting")) await sleep(20);
  const ask = (path, method, headers = { "x-busy-bar": "gg.tk.speedtest" }) => fetch(`http://127.0.0.1:17273${path}`, { method, headers });
  try {
    assert.equal((await ask("/start", "POST", {})).status, 403, "strangers are refused");
    await ask("/start", "POST");
    let s;
    do { await sleep(100); s = await (await ask("/status", "GET")).json(); } while (!["done", "error"].includes(s.phase));
    assert.equal(s.phase, "done", JSON.stringify(s));
    assert.ok(s.result.down > 100);
    const before = server.seen.length;
    await ask("/start", "POST");
    s = await (await ask("/status", "GET")).json();
    assert.equal(s.error, "Cloudflare rate limit");
    assert.ok(s.wait > 3400 && s.wait <= 3505);
    assert.equal(server.seen.length, before, "no request went out");
  } finally { h.child.kill(); server.close(); }
});

test("an early limit is an error that says how long to wait", async () => {
  const server = await pretend(500, (bytes) => bytes >= 1e7);
  const h = helper(server, "--once");
  const [code] = await once(h.child, "exit");
  server.close();
  assert.equal(code, 1);
  assert.match(h.err(), /rate limit, try again in 59 min/);
});
