// A tiny QR encoder for one job: "HTTP://<ip>" on the bar's back display.
//
// Upper-case URLs fit QR's alphanumeric mode, so the longest IPv4 address (22 characters) still fits
// version 1 (21x21 modules, level L, 25 characters): big modules on an 80 px screen, one data block,
// no alignment pattern, no version info. Schemes and hosts are case-insensitive, so phones open it as is.

const SIZE = 21;
const DATA_WORDS = 19;
const EC_WORDS = 7;
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
/** Format bits for level L, mask 0 (BCH-protected, already XORed with the spec's mask). */
const FORMAT = 0x77c4;

/** Reed-Solomon remainder over GF(256), polynomial 0x11d. */
function errorCorrection(data: number[]): number[] {
  const mul = (a: number, b: number): number => {
    let r = 0;
    for (; b; b >>= 1) { if (b & 1) r ^= a; a = a & 0x80 ? (a << 1) ^ 0x11d : a << 1; }
    return r;
  };
  // Generator (x - 1)(x - 2)...(x - 2^6), leading 1 left out.
  let gen = [1];
  for (let i = 0, root = 1; i < EC_WORDS; i++, root = mul(root, 2)) {
    const next = gen.concat(0);
    for (let j = 0; j < gen.length; j++) next[j + 1]! ^= mul(gen[j]!, root);
    gen = next;
  }
  const rem = data.concat(new Array<number>(EC_WORDS).fill(0));
  for (let i = 0; i < data.length; i++) {
    const f = rem[i]!;
    if (f) for (let j = 0; j < gen.length; j++) rem[i + j]! ^= mul(gen[j]!, f);
  }
  return rem.slice(data.length);
}

/** Encodes up to 25 characters of 0-9 A-Z space $%*+-./: as rows of "#" (dark) and "." (light). */
export function qr(text: string): string[] {
  const s = text.toUpperCase();
  if (s.length > 25) throw new Error("qr: text too long");
  let bits = "";
  const push = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits += (v >> i) & 1; };
  push(2, 4); // alphanumeric mode
  push(s.length, 9);
  for (let i = 0; i < s.length; i += 2) {
    const a = ALPHABET.indexOf(s.charAt(i));
    const b = i + 1 < s.length ? ALPHABET.indexOf(s.charAt(i + 1)) : 0;
    if (a < 0 || b < 0) throw new Error("qr: unsupported character");
    if (i + 1 < s.length) push(a * 45 + b, 11); else push(a, 6);
  }
  bits += "0000".slice(0, Math.min(4, DATA_WORDS * 8 - bits.length));
  while (bits.length % 8) bits += "0";
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8), 2));
  for (let pad = 0xec; data.length < DATA_WORDS; pad ^= 0xec ^ 0x11) data.push(pad);
  const words = data.concat(errorCorrection(data));

  // -1 = still free; function patterns first, then data zigzags through what is left.
  const m: number[][] = [];
  for (let y = 0; y < SIZE; y++) m.push(new Array<number>(SIZE).fill(-1));
  const finder = (cx: number, cy: number) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      m[y]![x] = d === 2 || d === 4 ? 0 : 1;
    }
  };
  finder(3, 3); finder(SIZE - 4, 3); finder(3, SIZE - 4);
  for (let i = 8; i < SIZE - 8; i++) { m[6]![i] = 1 - (i % 2); m[i]![6] = 1 - (i % 2); }
  for (let i = 0; i < 15; i++) {
    const bit = (FORMAT >> i) & 1;
    // First copy around the top-left finder, second split between the other two.
    if (i < 6) m[i]![8] = bit; else if (i < 8) m[i + 1]![8] = bit; else if (i === 8) m[8]![7] = bit; else m[8]![14 - i] = bit;
    if (i < 8) m[8]![SIZE - 1 - i] = bit; else m[SIZE - 15 + i]![8] = bit;
  }
  m[SIZE - 8]![8] = 1; // always dark

  let n = 0;
  for (let right = SIZE - 1; right > 0; right -= 2) {
    if (right === 6) right = 5; // skip the vertical timing column
    const up = ((right + 1) & 2) === 0;
    for (let v = 0; v < SIZE; v++) {
      const y = up ? SIZE - 1 - v : v;
      for (let x = right; x > right - 2; x--) {
        if (m[y]![x] !== -1) continue;
        const bit = n < words.length * 8 ? (words[n >> 3]! >> (7 - (n & 7))) & 1 : 0;
        m[y]![x] = bit ^ ((x + y) % 2 === 0 ? 1 : 0); // mask 0
        n++;
      }
    }
  }
  return m.map((row) => row.map((v) => (v ? "#" : ".")).join(""));
}

/** The code as an XPM2 bitmap (black on transparent), `scale` pixels per module. */
export function qrXpm(text: string, scale: number): string {
  const rows = qr(text);
  const w = SIZE * scale;
  let out = `! XPM2\n${w} ${w} 2 1\n. c none\n# c #000000\n`;
  for (const row of rows) {
    let line = "";
    for (const ch of row) line += ch.repeat(scale);
    out += `${line}\n`.repeat(scale);
  }
  return out;
}
