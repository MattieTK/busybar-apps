#!/usr/bin/env node
// Makes the two app icons from ASCII art.
//   node tools/make-icon.mjs <app-dir> icon.json
// icon.json: { "palette": {"#": "#FF3B30", "o": "#FFFFFF"}, "front": [8 rows of 8 chars], "back": [11 rows of 11 chars] }
// "." or " " = transparent/black. front -> RGBA PNG 8x8; back -> greyscale+alpha PNG 11x11 (luma of the palette colour).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
const [appDir, spec] = process.argv.slice(2);
const icon = JSON.parse(fs.readFileSync(spec, "utf8"));
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
function png(rows, size, grey) {
  if (rows.length !== size || rows.some((r) => [...r].length !== size)) throw new Error(`icon must be ${size}x${size}`);
  const ch = grey ? 2 : 4;
  const raw = Buffer.alloc((size * ch + 1) * size);
  rows.forEach((row, y) => [...row].forEach((c, x) => {
    const hex = icon.palette[c];
    const o = y * (size * ch + 1) + 1 + x * ch;
    if (!hex || c === "." || c === " ") return;
    const n = parseInt(hex.slice(1, 7), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    if (grey) { raw[o] = Math.round(0.299 * r + 0.587 * g + 0.114 * b); raw[o + 1] = 255; }
    else { raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; }
  }));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = grey ? 4 : 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const meta = path.join(appDir, "src", "appmeta");
fs.writeFileSync(path.join(meta, "icon_front_8x8.png"), png(icon.front, 8, false));
fs.writeFileSync(path.join(meta, "icon_back_11x11.png"), png(icon.back, 11, true));
console.log(`icons written to ${meta}`);
