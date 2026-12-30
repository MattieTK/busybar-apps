#!/usr/bin/env node
// Serves an emulator --mock module as a real HTTP server, so a physical BUSY Bar can talk to it over the LAN.
//   node tools/serve-mock.mjs <mock.mjs> <port> <virtual-origin>
// e.g. node tools/serve-mock.mjs homeassist/test/mock-ha.mjs 8123 http://ha.mock:8123
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
const [modPath, port, origin] = process.argv.slice(2);
const mock = (await import(pathToFileURL(path.resolve(modPath)).href)).default;
http.createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  const headers = {}; for (const [k, v] of Object.entries(req.headers)) headers[k.replace(/(^|-)\w/g, (m) => m.toUpperCase())] = v;
  try {
    const r = await mock(origin + req.url, { method: req.method, headers, body: body || undefined });
    if (!r) { res.writeHead(404); return res.end(); }
    const buf = Buffer.from(await r.arrayBuffer());
    res.writeHead(r.status, { "content-type": r.headers.get("content-type") || "application/json", "content-length": buf.length });
    res.end(buf);
    console.log(`${req.method} ${req.url} -> ${r.status}`);
  } catch (e) { res.writeHead(502); res.end(String(e.message)); console.log(`${req.method} ${req.url} -> error ${e.message}`); }
}).listen(Number(port), "0.0.0.0", () => console.log(`mock ${modPath} on :${port} as ${origin}`));
