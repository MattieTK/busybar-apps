// Streams a top-level JSON array and hands over one parsed element at a time.
//
// Busy interchanges (King's Cross, Oxford Circus at rush hour) can return 100+ predictions of ~1 KB
// each. `res.json()` would parse the whole body into the 128 KiB JS heap at once; here the bytes stay
// outside that heap (`arrayBuffer()`), each array element is cut out and parsed on its own, and only the
// fields the caller keeps stay alive.
//
// Not `res.body.getReader()`: up to firmware 1.6.2 the bar can crash when it cleans up a finished reader
// (busybar-firmware#1229), which an app that polls all day runs into sooner or later.

import { HttpError, withTimeout } from "@shared/net";

/** UTF-8 bytes -> string, carrying an incomplete trailing sequence over to the next chunk. */
class Utf8 {
  private carry: number[] = [];

  decode(bytes: Uint8Array): string {
    let all: ArrayLike<number> = bytes;
    if (this.carry.length) {
      const merged = new Uint8Array(this.carry.length + bytes.length);
      merged.set(this.carry, 0);
      merged.set(bytes, this.carry.length);
      all = merged;
      this.carry = [];
    }
    // Hold back a multi-byte sequence cut by the chunk boundary.
    let end = all.length;
    for (let back = 1; back <= 3 && end - back >= 0; back++) {
      const b = all[end - back]!;
      if ((b & 0xc0) === 0x80) continue; // continuation byte
      const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
      if (need > back) {
        for (let i = end - back; i < end; i++) this.carry.push(all[i]!);
        end -= back;
      }
      break;
    }
    const parts: string[] = [];
    let run: number[] = [];
    for (let i = 0; i < end; i++) {
      const b = all[i]!;
      let cp = b;
      if (b >= 0xf0) { cp = ((b & 7) << 18) | ((all[i + 1]! & 63) << 12) | ((all[i + 2]! & 63) << 6) | (all[i + 3]! & 63); i += 3; }
      else if (b >= 0xe0) { cp = ((b & 15) << 12) | ((all[i + 1]! & 63) << 6) | (all[i + 2]! & 63); i += 2; }
      else if (b >= 0xc0) { cp = ((b & 31) << 6) | (all[i + 1]! & 63); i += 1; }
      if (cp > 0xffff) { cp -= 0x10000; run.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff)); }
      else run.push(cp);
      if (run.length >= 512) { parts.push(String.fromCharCode.apply(null, run)); run = []; }
    }
    if (run.length) parts.push(String.fromCharCode.apply(null, run));
    return parts.join("");
  }
}

/**
 * Incremental splitter: feed text, get complete top-level array elements (objects) back as strings.
 * Tracks string literals and brace depth with a regex jump table rather than a per-char loop.
 */
export class ArraySplitter {
  private buf = "";
  private pos = 0;
  private depth = 0; // 0 = outside the array, 1 = inside it, 2+ = inside an element
  private inStr = false;
  private start = -1;

  feed(text: string, emit: (json: string) => void): void {
    // Keep only the unfinished element (or nothing) from the previous chunk.
    if (this.start >= 0) { this.buf = this.buf.slice(this.start) + text; this.pos -= this.start; this.start = 0; }
    else { this.buf = text; this.pos = 0; }
    const special = /["\\{}\[\]]/g;
    const inString = /["\\]/g;
    const s = this.buf;
    while (this.pos < s.length) {
      const re = this.inStr ? inString : special;
      re.lastIndex = this.pos;
      const m = re.exec(s);
      if (!m) { this.pos = s.length; break; }
      const i = m.index;
      const ch = s.charCodeAt(i);
      if (ch === 92) { // backslash: skip the escaped char (it may be in the next chunk)
        if (i + 1 >= s.length) { this.pos = i; break; }
        this.pos = i + 2;
        continue;
      }
      this.pos = i + 1;
      if (ch === 34) { this.inStr = !this.inStr; continue; }
      if (ch === 123 || ch === 91) { // { [
        if (this.depth === 1 && ch === 123) this.start = i;
        this.depth++;
      } else { // } ]
        this.depth--;
        if (this.depth === 1 && ch === 125 && this.start >= 0) {
          emit(s.slice(this.start, i + 1));
          this.start = -1;
        }
      }
    }
    if (this.start < 0) { this.buf = ""; this.pos = 0; }
  }
}

const SLICE = 4096;

/** GETs `url` and hands its text to `onText` in slices, letting the app draw in between. Return false to stop. */
async function readText(url: string, timeoutMs: number, onText: (text: string) => boolean | void): Promise<void> {
  const res = await withTimeout(fetch(url), timeoutMs, url);
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} for ${url}`);
  const bytes = new Uint8Array(await withTimeout(res.arrayBuffer(), timeoutMs, url));
  const utf8 = new Utf8();
  for (let at = 0; at < bytes.length; at += SLICE) {
    if (onText(utf8.decode(bytes.subarray(at, at + SLICE))) === false) return;
    await new Promise<void>((r) => setTimeout(r, 0));
  }
}

/**
 * GETs `url` and returns the text before `marker`, without keeping the rest: for the few fields at the
 * front of a document too big for the JS heap.
 */
export async function readUntil(url: string, marker: string, timeoutMs = 12000): Promise<string> {
  let text = "";
  await readText(url, timeoutMs, (part) => {
    const from = Math.max(0, text.length - marker.length);
    text += part;
    const end = text.indexOf(marker, from);
    if (end < 0) return true;
    text = text.slice(0, end);
    return false;
  });
  return text;
}

/** GETs a JSON array and calls `onItem` for each element. Throws HttpError on non-2xx, or when the body is not an array. */
export async function streamArray(url: string, onItem: (item: unknown) => void, timeoutMs = 12000): Promise<number> {
  const split = new ArraySplitter();
  let count = 0;
  let sawArray = false;
  const emit = (json: string) => {
    count++;
    try { onItem(JSON.parse(json)); } catch { /* skip a malformed element */ }
  };
  await readText(url, timeoutMs, (text) => {
    if (!sawArray) {
      const t = text.replace(/^\s+/, "");
      if (t.length) {
        sawArray = true;
        if (t.charAt(0) !== "[") throw new Error(t.charAt(0) === "{" ? "TfL returned an error" : "unexpected response");
      }
    }
    split.feed(text, emit);
  });
  return count;
}
