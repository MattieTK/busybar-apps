// Text helpers. The display only accepts printable ASCII (0x20–0x7E): anything else makes the
// whole draw request fail with HTTP 400, so every string from the network must go through ascii().

import { textWidth } from "@busy-app/busy-lib";
import type { DeviceFont } from "./device";

const MAP: Record<string, string> = {
  "à": "a", "á": "a", "â": "a", "ã": "a", "ä": "a", "å": "a", "æ": "ae", "ç": "c", "è": "e", "é": "e", "ê": "e", "ë": "e",
  "ì": "i", "í": "i", "î": "i", "ï": "i", "ñ": "n", "ò": "o", "ó": "o", "ô": "o", "õ": "o", "ö": "o", "ø": "o", "ù": "u",
  "ú": "u", "û": "u", "ü": "u", "ý": "y", "ÿ": "y", "ß": "ss", "ł": "l", "ś": "s", "ź": "z", "ż": "z", "ć": "c", "ń": "n",
  "č": "c", "š": "s", "ž": "z", "ř": "r", "ě": "e", "ů": "u", "ğ": "g", "ı": "i", "ş": "s", "œ": "oe",
  "‘": "'", "’": "'", "‚": "'", "“": "\"", "”": "\"", "„": "\"", "–": "-", "—": "-", "…": "...", "•": "*", "·": "-",
  "€": "EUR", "£": "GBP", "¥": "JPY", "°": "o", "×": "x", "™": "TM", "©": "(c)", "®": "(R)", " ": " ",
};

/** Folds a string to printable ASCII; unknown characters are dropped. Never returns an empty string. */
export function ascii(s: string, fallback = "?"): string {
  let out = "";
  for (const ch of String(s)) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) { out += ch; continue; }
    if (ch === "\n" || ch === "\t" || ch === "\r") { out += " "; continue; }
    const lower = ch.toLowerCase();
    const m = MAP[ch] ?? MAP[lower];
    if (m !== undefined) out += ch !== lower ? m.toUpperCase() : m;
  }
  out = out.replace(/\s+/g, " ").trim();
  return out.length ? out : fallback;
}

/** Pixel width of `s` in `font` (same metrics as the firmware). */
export function width(s: string, font: DeviceFont): number {
  return textWidth(s, font);
}

/** Truncates `s` with "..." (or nothing) so it fits `max` pixels. */
export function fit(s: string, font: DeviceFont, max: number, ellipsis = ""): string {
  if (textWidth(s, font) <= max) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (textWidth(s.slice(0, mid) + ellipsis, font) <= max) lo = mid; else hi = mid - 1;
  }
  return s.slice(0, lo) + ellipsis;
}

/** 1234567 -> "1.23M", 12345 -> "12.3K". */
export function compact(n: number): string {
  const a = Math.abs(n);
  const f = (v: number, s: string) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)).replace(/\.?0+$/, "") + s;
  if (a >= 1e12) return f(n / 1e12, "T");
  if (a >= 1e9) return f(n / 1e9, "B");
  if (a >= 1e6) return f(n / 1e6, "M");
  if (a >= 1e4) return f(n / 1e3, "K");
  return String(Math.round(n));
}

export const pad2 = (n: number) => (n < 10 ? "0" : "") + n;
