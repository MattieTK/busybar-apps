#!/usr/bin/env node
// Capture the BUSY Bar front (or back) display as a scaled PNG.
// usage: node bbshot.mjs out.png [--addr 10.0.4.20] [--display 0|1] [--scale 10]
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { encodePng } from "./png.mjs";
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = args.find((a, i) => !a.startsWith("--") && !(args[i - 1] || "").startsWith("--")) || "screen.png";
const addr = opt("--addr", process.env.BUSY_ADDR || "10.0.4.20");
const display = Number(opt("--display", "0"));
const scale = Number(opt("--scale", "10"));
// The bar pads Content-Length with trailing spaces (Mongoose's mg_http_reply). That's valid HTTP, but Node 26's
// fetch (undici 8) misparses it and rejects every response; Node 24's fetch, node:http and curl are fine.
const body = execFileSync("curl", ["-s", "-m", "5", `http://${addr}/api/screen?display=${display}`]).toString();
const raw = Buffer.from(body.trim(), "base64");
let w = 72, h = 16, rgb = Buffer.from(raw);
// The front frame comes as BGR888; swap to RGB.
if (display === 0) for (let i = 0; i < rgb.length; i += 3) { const t = rgb[i]; rgb[i] = rgb[i + 2]; rgb[i + 2] = t; }
if (display === 1) {
  // Back display: 160x80, 4-bit greyscale, two pixels per byte.
  w = 160; h = 80; rgb = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const nib = (raw[i >> 1] >> ((i & 1) ? 4 : 0)) & 0xf;
    rgb.fill(nib * 17, i * 3, i * 3 + 3);
  }
}
if (args.includes("--ascii")) for (let y = 0; y < h; y++) { let line = ""; for (let x = 0; x < w; x++) { const i = (y * w + x) * 3; line += rgb[i] + rgb[i + 1] + rgb[i + 2] > 120 ? "#" : "."; } console.log(String(y).padStart(2) + " " + line); }
fs.writeFileSync(out, encodePng(rgb, w, h, scale, true));
console.log(`${out} (${w}x${h}, ${raw.length} bytes)`);
