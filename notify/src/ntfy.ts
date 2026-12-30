// ntfy client for the device runtime: polling (NDJSON) and publishing.
//
//   GET  {server}/{topic}/json?poll=1&since=<id|latest|unix>   -> one JSON object per line
//   POST {server}/{topic}-ack  (Title / Tags headers, plain-text body)
//
// Only `event: "message"` lines matter. Messages are trimmed as soon as they are parsed so the
// heap holds a few hundred bytes per message, not the raw payload.

import { HttpError, withTimeout } from "@shared/net";
import { ascii } from "@shared/text";

export interface Msg {
  id: string;
  /** Unix seconds (server clock). */
  time: number;
  title: string;
  message: string;
  /** 1 (min) .. 5 (max/urgent); ntfy's default is 3. */
  priority: number;
  /** Raw ntfy tags, ASCII only (emoji short codes like "warning", "tada"). */
  tags: string[];
  read: boolean;
  acked: boolean;
}

/** Longest message text kept per entry; the bar scrolls it, nobody reads 4 KB on a 72 px screen. */
const MAX_TEXT = 280;

export interface NtfyConfig {
  server: string;
  topic: string;
  /** "tk_..." access token, or "user:password" for basic auth; empty for public topics. */
  token: string;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 of an ASCII string (btoa does not exist on the device). */
export function base64(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i += 3) {
    const a = s.charCodeAt(i) & 255, b = i + 1 < s.length ? s.charCodeAt(i + 1) & 255 : -1, c = i + 2 < s.length ? s.charCodeAt(i + 2) & 255 : -1;
    const n = (a << 16) | ((b < 0 ? 0 : b) << 8) | (c < 0 ? 0 : c);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + (b < 0 ? "=" : B64[(n >> 6) & 63]!) + (c < 0 ? "=" : B64[n & 63]!);
  }
  return out;
}

function authHeaders(cfg: NtfyConfig): Record<string, string> {
  const t = cfg.token.trim();
  if (!t) return {};
  // ntfy tokens start with "tk_"; anything with a colon is treated as user:password.
  if (t.indexOf(":") > 0 && !/^tk_/.test(t)) return { Authorization: `Basic ${base64(t)}` };
  return { Authorization: `Bearer ${t}` };
}

export function topicUrl(cfg: NtfyConfig, suffix = ""): string {
  return `${cfg.server.replace(/\/+$/, "")}/${encodeURIComponent(cfg.topic)}${suffix}`;
}

/** Parses one NDJSON line into a trimmed Msg, or null for keepalives/other events/garbage. */
export function parseLine(line: string): Msg | null {
  if (line.length < 2) return null;
  let o: { id?: unknown; time?: unknown; event?: unknown; title?: unknown; message?: unknown; priority?: unknown; tags?: unknown; attachment?: { name?: unknown } };
  try { o = JSON.parse(line); } catch { return null; }
  if (!o || o.event !== "message" || typeof o.id !== "string") return null;
  const tags: string[] = [];
  if (Array.isArray(o.tags)) for (const t of o.tags) if (typeof t === "string" && tags.length < 4) tags.push(ascii(t, "").toLowerCase().slice(0, 24));
  let text = typeof o.message === "string" ? o.message : "";
  if (!text && o.attachment && typeof o.attachment.name === "string") text = `Attachment: ${o.attachment.name}`;
  const p = typeof o.priority === "number" ? Math.round(o.priority) : 3;
  return {
    id: o.id.slice(0, 16),
    time: typeof o.time === "number" ? o.time : 0,
    title: typeof o.title === "string" ? ascii(o.title, "").slice(0, 80) : "",
    message: ascii(text.slice(0, MAX_TEXT * 2), "(empty message)").slice(0, MAX_TEXT),
    priority: p >= 1 && p <= 5 ? p : 3,
    tags,
    read: false,
    acked: false,
  };
}

/**
 * Fetches cached messages newer than `since` (a message id, "latest", "12h" or unix seconds).
 * Returns them oldest first, keeping only the newest `keep`.
 */
export async function pollMessages(cfg: NtfyConfig, since: string, keep: number): Promise<Msg[]> {
  const url = `${topicUrl(cfg, "/json")}?poll=1&since=${encodeURIComponent(since)}`;
  const res = await withTimeout(fetch(url, { headers: authHeaders(cfg) }), 10000, "ntfy poll");
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}`);
  const body = await res.text();
  const out: Msg[] = [];
  let start = 0;
  while (start < body.length) {
    let end = body.indexOf("\n", start);
    if (end === -1) end = body.length;
    const m = parseLine(body.slice(start, end).trim());
    if (m) { out.push(m); if (out.length > keep) out.shift(); }
    start = end + 1;
  }
  return out;
}

/** Publishes the acknowledgement for `m` to {topic}-ack. */
export async function sendAck(cfg: NtfyConfig, m: Msg, device: string): Promise<void> {
  const what = m.title || m.message;
  const body = `Seen on ${device}: ${what.length > 120 ? what.slice(0, 117) + "..." : what} (ref ${m.id})`;
  const headers: Record<string, string> = { ...authHeaders(cfg), Title: "Acknowledged", Tags: "white_check_mark", "Content-Type": "text/plain" };
  const res = await withTimeout(fetch(topicUrl(cfg, "-ack"), { method: "POST", headers, body }), 10000, "ntfy ack");
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}`);
}
