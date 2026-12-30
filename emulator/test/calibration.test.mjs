// Compares the emulator rasterizer against pixels captured from a real BUSY Bar
// (fixtures.json, produced by capture-fixtures.mjs). Gradient fills are compared loosely
// because the device dithers/thresholds them differently.
import fs from "node:fs";
import { rasterize } from "../lib/raster.js";
import { loadFonts } from "../lib/fonts-node.js";
const fonts = loadFonts();
const fixtures = JSON.parse(fs.readFileSync(new URL("./fixtures.json", import.meta.url)));
const ascii = (fb) => Array.from({ length: 16 }, (_, y) => Array.from({ length: 72 }, (_, x) => {
  const i = (y * 72 + x) * 3; return fb.rgb[i] + fb.rgb[i + 1] + fb.rgb[i + 2] > 120 ? "#" : ".";
}).join(""));
let failed = 0;
for (const f of fixtures) {
  // The countdown may have ticked between drawing and capturing: accept any nearby second.
  let best = null;
  for (const dt of [0, 1000, -1000]) {
    // Same rule as the device / MockDevice: implicit z 0, 10, 20… for elements without z_index.
    let implicitZ = 0;
    const els = f.elements.map((e) => ({ ...e, __z: e.z_index ?? ((implicitZ += 10) - 10) }));
    const got = ascii(rasterize(els, { fonts, now: f.now + dt }));
    const diff = got.reduce((n, row, y) => n + [...row].filter((c, x) => c !== f.rows[y][x]).length, 0);
    if (!best || diff < best.diff) best = { got, diff };
  }
  const tolerance = f.name.includes("rounded") ? 40 : 0;
  if (best.diff <= tolerance) console.log(`ok   ${f.name}${best.diff ? ` (${best.diff}px within tolerance)` : ""}`);
  else {
    failed++;
    console.log(`FAIL ${f.name}: ${best.diff} px differ`);
    best.got.forEach((l, i) => console.log(" " + String(i).padStart(2), l, l === f.rows[i] ? "" : "<> " + f.rows[i]));
  }
}
process.exit(failed ? 1 : 0);
