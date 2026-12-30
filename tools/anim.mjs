// Encoder for the BUSY Bar ".anim" format ("bicycle1"; see firmware lib/anim_file/anim_file_format.h and
// scripts/seq2anim.py). Writes every frame as a raw keyframe with a fully-white mask: the simplest valid
// encoding — fine for small sprites. The firmware plays and loops it on-device, with no requests from the app.
//
//   encodeAnim({ width, height, fps, frames: [Uint8Array rgba(w*h*4)], mode: "rgb888"|"argb8888", sections: [{name,start,end}] })

const HEADER_LEN = 34; // "<8s BBBB HHBB II II" = 8 + 4 + 6 + 8 + 8

export function encodeAnim({ width, height, fps, frames, mode = "rgb888", sections = [] }) {
  if (width < 1 || height < 1 || width > 255 || height > 255) throw new Error("anim: size must be 1..255");
  const bpp = mode === "argb8888" ? 4 : 3;
  const all = [{ name: "default", start: 0, end: frames.length - 1 }, ...sections];

  // Frames: header "<BHH" = (pixelEncoding | maskEncoding << 4), mask bit count, pixel byte count; then pixels.
  const RAW = 0, FULLY_WHITE = 1;
  const encoded = frames.map((rgba) => {
    if (rgba.length !== width * height * 4) throw new Error("anim: frame size mismatch");
    const px = Buffer.alloc(width * height * bpp);
    for (let i = 0, o = 0; i < rgba.length; i += 4, o += bpp) {
      px[o] = rgba[i + 2]; px[o + 1] = rgba[i + 1]; px[o + 2] = rgba[i]; // BGR(A)
      if (bpp === 4) px[o + 3] = rgba[i + 3];
    }
    const h = Buffer.alloc(5);
    h[0] = RAW | (FULLY_WHITE << 4);
    h.writeUInt16LE(0, 1);
    h.writeUInt16LE(px.length, 3);
    return Buffer.concat([h, px]);
  });

  const sectionBufs = all.map((s) => Buffer.concat([Buffer.alloc(12), Buffer.from(s.name + "\0", "utf8")]));
  const sectionsLen = sectionBufs.reduce((n, b) => n + b.length, 0);
  const offsets = [];
  let offs = HEADER_LEN + sectionsLen;
  for (const f of encoded) { offsets.push(offs); offs += f.length; }
  all.forEach((s, i) => {
    sectionBufs[i].writeUInt32LE(s.start, 0);
    sectionBufs[i].writeUInt32LE(s.end, 4);
    sectionBufs[i].writeUInt32LE(offsets[s.start], 8);
  });

  const header = Buffer.alloc(HEADER_LEN);
  header.write("bicycle1", 0, "ascii");
  header[8] = 0; header[9] = width; header[10] = height; header[11] = mode === "argb8888" ? 2 : 0;
  header.writeUInt16LE(0, 12); // max mask length (bits)
  header.writeUInt16LE(width * height * bpp, 14); // max pixel length
  header[16] = fps; header[17] = 0;
  header.writeUInt32LE(sectionsLen, 18);
  header.writeUInt32LE(encoded.reduce((n, f) => n + f.length, 0), 22);
  header.writeUInt32LE(all.length, 26);
  header.writeUInt32LE(frames.length, 30);
  return Buffer.concat([header, ...sectionBufs, ...encoded]);
}

/** Decodes the subset the emulator needs: raw/RLE-free pixels with full, empty or bitmap masks. */
export function decodeAnim(buf) {
  if (buf.toString("ascii", 0, 8) !== "bicycle1") throw new Error("not a bicycle1 anim");
  const width = buf[9], height = buf[10], mode = buf[11], fps = buf[16];
  const sectionsLen = buf.readUInt32LE(18), frameCount = buf.readUInt32LE(30);
  const bpp = mode === 2 ? 4 : mode === 0 ? 3 : 0;
  if (!bpp) throw new Error("gray4 anims not supported by the emulator");
  let o = HEADER_LEN + sectionsLen;
  const frames = [];
  let cur = new Uint8ClampedArray(width * height * 4);
  for (let f = 0; f < frameCount; f++) {
    const enc = buf[o], maskBits = buf.readUInt16LE(o + 1), pxLen = buf.readUInt16LE(o + 3);
    const pxEnc = enc & 15, maskEnc = enc >> 4;
    if (pxEnc !== 0) throw new Error("compressed anim frames not supported by the emulator");
    const maskBytes = maskEnc === 4 ? Math.ceil(maskBits / 8) : maskEnc >= 2 ? Math.ceil(maskBits / 8) : 0;
    if (maskEnc === 2 || maskEnc === 3) throw new Error("RLE anim masks not supported by the emulator");
    const mask = buf.subarray(o + 5, o + 5 + maskBytes);
    const px = buf.subarray(o + 5 + maskBytes, o + 5 + maskBytes + pxLen);
    const next = new Uint8ClampedArray(cur);
    let p = 0;
    for (let i = 0; i < width * height; i++) {
      const present = maskEnc === 1 || (maskEnc === 4 && (mask[i >> 3] & (128 >> (i & 7))));
      if (!present) continue;
      next[i * 4] = px[p + 2]; next[i * 4 + 1] = px[p + 1]; next[i * 4 + 2] = px[p]; next[i * 4 + 3] = bpp === 4 ? px[p + 3] : 255;
      p += bpp;
    }
    frames.push(next);
    cur = next;
    o += 5 + maskBytes + pxLen;
  }
  return { width, height, fps, frames };
}
