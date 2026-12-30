// Scrobble sources. Both answer with well under 2 KB for one track.
//   ListenBrainz (keyless): /1/user/<user>/playing-now, then /1/user/<user>/listens?count=1 for "last played"
//   Last.fm (API key):      user.getrecenttracks&limit=1 (the now-playing track carries @attr.nowplaying)

import { HttpError, withTimeout, qs } from "@shared/net";
import { ascii } from "@shared/text";

export interface Track {
  title: string;
  artist: string;
  album: string;
  playing: boolean;
  /** Unix seconds when it was scrobbled (0 while playing). */
  at: number;
}

/** A source error with a short on-screen explanation. */
export class SourceError extends Error {
  readonly hint: string;
  constructor(message: string, hint: string) { super(message); this.hint = hint; }
}

/** Non-Latin titles fold to nothing in ASCII; say so instead of showing "?". */
const NON_LATIN = "(non-Latin text)";
const clean = (s: unknown, fallback = NON_LATIN) => (typeof s === "string" && s.trim() ? ascii(s, fallback).slice(0, 120) : "");

async function get<T>(url: string, headers?: Record<string, string>): Promise<{ status: number; body: T | null }> {
  const res = await withTimeout(fetch(url, headers ? { headers } : undefined), 10000, "request");
  let body: T | null = null;
  try { body = (await res.json()) as T; } catch { body = null; }
  return { status: res.status, body };
}

// ---------------------------------------------------------------- ListenBrainz

interface LbMeta { artist_name?: string; track_name?: string; release_name?: string }
interface LbPayload { payload?: { listens?: Array<{ listened_at?: number; track_metadata?: LbMeta }> }; error?: string }

const LB = "https://api.listenbrainz.org/1/user/";

function lbTrack(l: { listened_at?: number; track_metadata?: LbMeta }, playing: boolean): Track {
  const m = l.track_metadata ?? {};
  return { title: clean(m.track_name) || "Unknown track", artist: clean(m.artist_name) || "Unknown artist", album: clean(m.release_name), playing, at: playing ? 0 : l.listened_at ?? 0 };
}

function lbCheck(status: number, body: LbPayload | null, user: string): void {
  if (status === 404) throw new SourceError(`user ${user} not found`, `No ListenBrainz user "${user}"`);
  if (status === 429) throw new SourceError("rate limited", "Rate limited, waiting");
  if (status < 200 || status >= 300) throw new HttpError(status, `ListenBrainz HTTP ${status}${body?.error ? `: ${body.error}` : ""}`);
}

export async function lbPlayingNow(user: string): Promise<Track | null> {
  const { status, body } = await get<LbPayload>(`${LB}${encodeURIComponent(user)}/playing-now`);
  lbCheck(status, body, user);
  const l = body?.payload?.listens?.[0];
  return l ? lbTrack(l, true) : null;
}

export async function lbLastListen(user: string): Promise<Track | null> {
  const { status, body } = await get<LbPayload>(`${LB}${encodeURIComponent(user)}/listens${qs({ count: 1 })}`);
  lbCheck(status, body, user);
  const l = body?.payload?.listens?.[0];
  return l ? lbTrack(l, false) : null;
}

// ---------------------------------------------------------------- Last.fm

interface LfmTrack {
  name?: string;
  artist?: { "#text"?: string; name?: string };
  album?: { "#text"?: string };
  date?: { uts?: string };
  "@attr"?: { nowplaying?: string };
}
interface LfmResponse { recenttracks?: { track?: LfmTrack | LfmTrack[] }; error?: number; message?: string }

const LFM_ERRORS: Record<number, string> = {
  6: "No such Last.fm user",
  10: "Invalid Last.fm API key",
  17: "Last.fm profile is private",
  26: "API key suspended",
  29: "Rate limited, waiting",
};

/** The newest track: now playing if there is one, else the last scrobble. */
export async function lastfmRecent(user: string, apiKey: string): Promise<Track | null> {
  const url = `https://ws.audioscrobbler.com/2.0/${qs({ method: "user.getrecenttracks", user, api_key: apiKey, format: "json", limit: 1 })}`;
  const { status, body } = await get<LfmResponse>(url, { "User-Agent": "BUSY-Bar-NowPlaying/0.1" });
  if (body && typeof body.error === "number") {
    throw new SourceError(`Last.fm error ${body.error}: ${body.message ?? ""}`, LFM_ERRORS[body.error] ?? `Last.fm error ${body.error}`);
  }
  if (status < 200 || status >= 300 || !body) throw new HttpError(status, `Last.fm HTTP ${status}`);
  const raw = body.recenttracks?.track;
  // Last.fm returns an object instead of an array when there is exactly one track.
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const t = list[0];
  if (!t) return null;
  const playing = t["@attr"]?.nowplaying === "true";
  return {
    title: clean(t.name) || "Unknown track",
    artist: clean(t.artist?.["#text"] ?? t.artist?.name) || "Unknown artist",
    album: clean(t.album?.["#text"]),
    playing,
    at: playing ? 0 : parseInt(t.date?.uts ?? "0", 10) || 0,
  };
}
