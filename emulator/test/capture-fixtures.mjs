// Draws each calibration case on a real BUSY Bar and stores the captured pixels as a fixture.
// usage: node test/capture-fixtures.mjs [addr]
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const addr = process.argv[2] || process.env.BUSY_ADDR || "10.0.4.20";
const sh = (...a) => execFileSync("curl", ["-s", "-m", "5", ...a]).toString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = JSON.parse(fs.readFileSync(new URL("./cases.json", import.meta.url)));
const out = [];
for (const c of cases) {
  sh("-X", "DELETE", `http://${addr}/api/display/draw?application_name=calib`);
  const now = Date.now();
  const els = c.elements.map((e) => (e.type === "countdown" ? { ...e, timestamp: String(Math.floor(now / 1000) + e.offset) } : e));
  sh("-X", "POST", `http://${addr}/api/display/draw`, "-H", "content-type: application/json",
    "-d", JSON.stringify({ application_name: "calib", priority: 100, elements: els.map(({ offset, ...e }) => e) }));
  await sleep(400);
  const raw = Buffer.from(sh(`http://${addr}/api/screen?display=0`).trim(), "base64");
  const rows = [];
  for (let y = 0; y < 16; y++) { let l = ""; for (let x = 0; x < 72; x++) { const i = (y * 72 + x) * 3; l += raw[i] + raw[i + 1] + raw[i + 2] > 120 ? "#" : "."; } rows.push(l); }
  out.push({ name: c.name, now, elements: els, rows });
  console.log(c.name); rows.forEach((r) => console.log("  " + r));
}
sh("-X", "DELETE", `http://${addr}/api/display/draw?application_name=calib`);
fs.writeFileSync(new URL("./fixtures.json", import.meta.url), JSON.stringify(out, null, 1));
