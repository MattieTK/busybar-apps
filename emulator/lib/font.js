// Parser for the BUSY Bar ".font" files, which are LVGL binary fonts
// (lv_font_conv --format bin): chunks "head", "cmap", "loca", "glyf", optional "kern".
// Isomorphic: works in Node and in the browser. Takes an ArrayBuffer / Uint8Array.

class BitReader {
  constructor(bytes, offset) { this.b = bytes; this.pos = offset * 8; }
  read(n) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.b[this.pos >> 3];
      const bit = (byte >> (7 - (this.pos & 7))) & 1;
      v = (v << 1) | bit;
      this.pos++;
    }
    return v >>> 0;
  }
  readSigned(n) {
    const v = this.read(n);
    return n > 0 && v & (1 << (n - 1)) ? v - (1 << n) : v;
  }
}

export function parseFont(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  const chunks = {};
  for (let o = 0; o + 8 <= bytes.length;) {
    const size = dv.getUint32(o, true);
    if (size < 8) break;
    chunks[tag(o + 4)] = o;
    o += size;
  }
  const h = chunks.head + 8;
  const head = {
    version: dv.getUint32(h, true),
    tables: dv.getUint16(h + 4, true),
    fontSize: dv.getUint16(h + 6, true),
    ascent: dv.getUint16(h + 8, true),
    descent: dv.getInt16(h + 10, true),
    typoAscent: dv.getUint16(h + 12, true),
    typoDescent: dv.getInt16(h + 14, true),
    typoLineGap: dv.getUint16(h + 16, true),
    minY: dv.getInt16(h + 18, true),
    maxY: dv.getInt16(h + 20, true),
    defaultAdvance: dv.getUint16(h + 22, true),
    kerningScale: dv.getUint16(h + 24, true),
    indexToLocFormat: bytes[h + 26],
    glyphIdFormat: bytes[h + 27],
    advanceWidthFormat: bytes[h + 28],
    bpp: bytes[h + 29],
    xyBits: bytes[h + 30],
    whBits: bytes[h + 31],
    advanceWidthBits: bytes[h + 32],
    compression: bytes[h + 33],
    subpixels: bytes[h + 34],
  };

  // cmap: code point -> glyph id
  const cmapStart = chunks.cmap;
  const subCount = dv.getUint32(cmapStart + 8, true);
  const ranges = [];
  for (let i = 0; i < subCount; i++) {
    const s = cmapStart + 12 + i * 16;
    ranges.push({
      dataOffset: dv.getUint32(s, true),
      rangeStart: dv.getUint32(s + 4, true),
      rangeLength: dv.getUint16(s + 8, true),
      glyphIdStart: dv.getUint16(s + 10, true),
      entries: dv.getUint16(s + 12, true),
      format: bytes[s + 14],
    });
  }
  function glyphId(cp) {
    for (const r of ranges) {
      if (cp < r.rangeStart || cp >= r.rangeStart + r.rangeLength) continue;
      const rel = cp - r.rangeStart;
      const data = cmapStart + r.dataOffset;
      if (r.format === 2) return r.glyphIdStart + rel; // format0 tiny
      if (r.format === 0) { const d = bytes[data + rel]; return d ? r.glyphIdStart + d : 0; }
      // sparse formats: list of u16 code point deltas
      for (let k = 0; k < r.entries; k++) {
        if (dv.getUint16(data + k * 2, true) === rel) {
          if (r.format === 3) return r.glyphIdStart + k; // sparse tiny
          return r.glyphIdStart + dv.getUint16(data + r.entries * 2 + k * 2, true); // sparse full
        }
      }
    }
    return 0;
  }

  // loca: glyph id -> offset in glyf
  const locaStart = chunks.loca;
  const locaCount = dv.getUint32(locaStart + 8, true);
  const locaOffset = (id) => head.indexToLocFormat === 0
    ? dv.getUint16(locaStart + 12 + id * 2, true)
    : dv.getUint32(locaStart + 12 + id * 4, true);
  const glyfStart = chunks.glyf;

  const cache = new Map();
  function glyph(id) {
    if (cache.has(id)) return cache.get(id);
    if (id <= 0 || id >= locaCount) { cache.set(id, null); return null; }
    const r = new BitReader(bytes, glyfStart + locaOffset(id));
    let adv = r.read(head.advanceWidthBits === 0 ? 0 : head.advanceWidthBits);
    if (head.advanceWidthBits === 0) adv = head.defaultAdvance;
    if (head.advanceWidthFormat === 1) adv = adv / 16; // FP12.4
    const ofsX = r.readSigned(head.xyBits);
    const ofsY = r.readSigned(head.xyBits);
    const w = r.read(head.whBits);
    const hh = r.read(head.whBits);
    const maxV = (1 << head.bpp) - 1;
    const px = new Uint8Array(w * hh);
    if (head.compression === 0) {
      for (let i = 0; i < w * hh; i++) px[i] = Math.round((r.read(head.bpp) / maxV) * 255);
    } else {
      // LVGL RLE (+ optional XOR prefilter for compression==1)
      decompressRle(r, px, w, hh, head.bpp, head.compression === 1, maxV);
    }
    const g = { advance: adv, ofsX, ofsY, w, h: hh, px };
    cache.set(id, g);
    return g;
  }

  return {
    head,
    ascent: head.ascent,
    descent: head.descent,
    lineHeight: head.ascent - head.descent,
    glyphFor(ch) {
      const cp = ch.codePointAt(0);
      return glyph(glyphId(cp)) || glyph(glyphId(0x3f)); // fall back to "?"
    },
    textWidth(text) {
      let w = 0;
      for (const ch of text) { const g = this.glyphFor(ch); if (g) w += g.advance; }
      return Math.round(w);
    },
  };
}

function decompressRle(r, out, w, h, bpp, prefilter, maxV) {
  // Port of lv_font_fmt_txt.c rle decoder.
  let state = "single", prev = 0, count = 0;
  const readPx = () => {
    if (state === "single") {
      const v = r.read(bpp);
      if (v === prev) {
        state = "repeat"; count = 1;
      } else prev = v;
      return v;
    }
    if (state === "repeat") {
      const bit = r.read(1);
      count++;
      if (bit === 1) {
        if (count === 11) { state = "counter"; count = r.read(6); if (count === 0) state = "single"; else count--; }
        return prev;
      }
      prev = r.read(bpp); state = "single"; return prev;
    }
    // counter
    if (count > 0) { count--; return prev; }
    prev = r.read(bpp); state = "single"; return prev;
  };
  const line = new Uint8Array(w), prevLine = new Uint8Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) line[x] = readPx();
    if (prefilter && y > 0) for (let x = 0; x < w; x++) line[x] ^= prevLine[x];
    for (let x = 0; x < w; x++) { out[y * w + x] = Math.round((line[x] / maxV) * 255); prevLine[x] = line[x]; }
  }
}
