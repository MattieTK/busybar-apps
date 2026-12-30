// Scores data source: ESPN's core v3 "events" API.
//
// The familiar site.api.espn.com scoreboard carries headlines, highlights, leaders and odds for every
// game (NFL Sunday ~215 KB, NBA ~22 KB per game) - far too much for a 128 KiB JS heap. The core v3
// endpoint returns bare events and lets us opt in to just the nested objects we need:
//
//   https://sports.core.api.espn.com/v3/sports/{sport}/{league}/events
//     ?dates=YYYYMMDD&limit=40&enable=competitions(competitors(score,team),status,venue)
//
// That is ~1.8 KB per game with scores, status, venue and team abbreviations + colours
// (NFL Sunday, 12 games: 22 KB; MLB 15 games: 30 KB). `dates` buckets games by US Eastern day.

import { getJson, qs } from "@shared/net";
import { ascii } from "@shared/text";

export interface League {
  /** "<sport>/<league>" as used in the ESPN path, e.g. "soccer/eng.1". */
  path: string;
  label: string;
  /** Soccer: home team first, minute clock. US: away team first, period + clock. */
  soccer: boolean;
  /** Day rollover: US leagues keep last night's results until ~5 AM Eastern. */
  usDay: boolean;
}

const US_LEAGUES = ["football/nfl", "basketball/nba", "basketball/wnba", "baseball/mlb", "hockey/nhl", "soccer/usa.1"];

export function leagueFor(path: string): League | null {
  const m = /^([a-z-]+)\/([a-z0-9.\-]+)$/i.exec(path.trim());
  if (!m) return null;
  const p = `${m[1]!.toLowerCase()}/${m[2]!.toLowerCase()}`;
  return { path: p, label: LABELS[p] ?? m[2]!.toUpperCase(), soccer: m[1] === "soccer", usDay: US_LEAGUES.indexOf(p) !== -1 };
}

const LABELS: Record<string, string> = {
  "soccer/eng.1": "Premier League", "soccer/eng.2": "Championship", "soccer/uefa.champions": "Champions League",
  "soccer/uefa.europa": "Europa League", "soccer/esp.1": "LaLiga", "soccer/ger.1": "Bundesliga", "soccer/ita.1": "Serie A",
  "soccer/fra.1": "Ligue 1", "soccer/sco.1": "Scottish Prem", "soccer/usa.1": "MLS", "football/nfl": "NFL",
  "basketball/nba": "NBA", "basketball/wnba": "WNBA", "baseball/mlb": "MLB", "hockey/nhl": "NHL",
};

export interface Side {
  abbr: string;
  name: string;
  /** Raw ESPN colours, "rrggbb" (may be missing or too dark for LEDs). */
  color: string;
  alt: string;
  score: string;
  winner: boolean;
}

export type State = "pre" | "in" | "post";

export interface Game {
  id: string;
  /** Start time, ms since epoch. */
  start: number;
  /** False when ESPN only knows the date (TBD kickoff). */
  timeValid: boolean;
  state: State;
  /** ESPN status name, e.g. STATUS_HALFTIME, STATUS_POSTPONED. */
  status: string;
  shortDetail: string;
  detail: string;
  period: number;
  displayPeriod: string;
  displayClock: string;
  /** First/second row on screen (soccer: home first; US: away first). */
  top: Side;
  bottom: Side;
  venue: string;
  /** e.g. "2nd & 4 - red zone" (NFL only, when live). */
  situation: string;
}

// ---------------------------------------------------------------- dates

/** US Eastern offset in hours for a UTC instant (DST: 2nd Sunday of March to 1st Sunday of November, 2 AM local). */
function easternOffset(ms: number): number {
  const y = new Date(ms).getUTCFullYear();
  const nthSunday = (month: number, n: number) => {
    const first = new Date(Date.UTC(y, month, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + (n - 1) * 7;
  };
  const dstStart = Date.UTC(y, 2, nthSunday(2, 2), 7); // 2 AM EST = 07:00 UTC
  const dstEnd = Date.UTC(y, 10, nthSunday(10, 1), 6); // 2 AM EDT = 06:00 UTC
  return ms >= dstStart && ms < dstEnd ? -4 : -5;
}

/** YYYYMMDD of the Eastern-time calendar day containing `ms`. */
function easternKey(ms: number): string {
  const d = new Date(ms + easternOffset(ms) * 3600_000);
  const p = (n: number) => (n < 10 ? "0" : "") + n;
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
}

/**
 * The "sports day" to show. European football flips at midnight Eastern (05:00 in London); US leagues
 * keep last night's games until 5 AM Eastern so late finals stay on screen through the evening there.
 */
export function dayKey(league: League, now: number, plusDays = 0): string {
  const shift = league.usDay ? 5 * 3600_000 : 0;
  return easternKey(now - shift + plusDays * 86400_000);
}

/** Parses ESPN's "2026-11-01T18:00Z" (no seconds; Date.parse support varies across runtimes). */
export function parseIso(s: string): number {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d))?/.exec(s || "");
  if (!m) return 0;
  return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, m[6] ? +m[6] : 0);
}

// ---------------------------------------------------------------- fetch

interface RawTeam { abbreviation?: string; shortDisplayName?: string; displayName?: string; name?: string; location?: string; color?: string; alternateColor?: string }
interface RawCompetitor { homeAway?: string; winner?: boolean; team?: RawTeam; score?: { displayValue?: string } }
interface RawStatus { displayClock?: string; period?: number; displayPeriod?: string; type?: { name?: string; state?: string; detail?: string; shortDetail?: string } }
interface RawCompetition { date?: string; timeValid?: boolean; status?: RawStatus; venue?: { fullName?: string; address?: { city?: string } }; situation?: { down?: number; distance?: number; isRedZone?: boolean }; competitors?: RawCompetitor[] }
interface RawEvent { id?: string; date?: string; timeValid?: boolean; competitions?: RawCompetition[] }
interface RawPage { count?: number; items?: RawEvent[] }

const BASE = "https://sports.core.api.espn.com/v3/sports";
const FULL = "competitions(competitors(score,team),status,venue,situation)";
const LEAN = "competitions(competitors(team),status)";

function side(c: RawCompetitor | undefined): Side {
  const t = c?.team ?? {};
  return {
    abbr: ascii(t.abbreviation ?? t.shortDisplayName ?? "?").slice(0, 4).toUpperCase(),
    name: ascii(t.shortDisplayName ?? t.displayName ?? t.name ?? t.abbreviation ?? "?"),
    color: (t.color ?? "").replace("#", ""),
    alt: (t.alternateColor ?? "").replace("#", ""),
    score: c?.score?.displayValue !== undefined ? ascii(c.score.displayValue, "0") : "",
    winner: c?.winner === true,
  };
}

const ORD = ["", "1st", "2nd", "3rd", "4th"];

function toGame(e: RawEvent, league: League): Game | null {
  const c = e.competitions?.[0];
  if (!c || !e.id) return null;
  const comps = c.competitors ?? [];
  const home = comps.find((x) => x.homeAway === "home") ?? comps[0];
  const away = comps.find((x) => x.homeAway === "away") ?? comps[1];
  const st = c.status ?? {};
  const state = (st.type?.state === "in" || st.type?.state === "post" ? st.type.state : "pre") as State;
  let situation = "";
  const s = c.situation;
  if (state === "in" && s && s.down && s.down > 0) {
    situation = `${ORD[s.down] ?? s.down + "th"} & ${s.distance ?? "?"}${s.isRedZone ? " - red zone" : ""}`;
  }
  const venue = c.venue?.fullName ? ascii(c.venue.fullName) + (c.venue.address?.city ? ", " + ascii(c.venue.address.city) : "") : "";
  return {
    id: e.id,
    start: parseIso(c.date ?? e.date ?? ""),
    timeValid: (c.timeValid ?? e.timeValid) !== false,
    state,
    status: st.type?.name ?? "",
    shortDetail: ascii(st.type?.shortDetail ?? "", ""),
    detail: ascii(st.type?.detail ?? "", ""),
    period: st.period ?? 0,
    displayPeriod: ascii(st.displayPeriod ?? "", ""),
    displayClock: ascii(st.displayClock ?? "", ""),
    top: side(league.soccer ? home : away),
    bottom: side(league.soccer ? away : home),
    venue,
    situation,
  };
}

async function page(league: League, dates: string, limit: number, enable: string): Promise<Game[]> {
  const url = `${BASE}/${league.path}/events${qs({ dates, limit, enable })}`;
  const data = await getJson<RawPage>(url, undefined, 12000);
  const out: Game[] = [];
  for (const e of data.items ?? []) {
    const g = toGame(e, league);
    if (g) out.push(g);
  }
  return out;
}

/** Today's games (one sports day). */
export function fetchDay(league: League, now: number): Promise<Game[]> {
  return page(league, dayKey(league, now), 40, FULL);
}

/**
 * The next game after today: first in the next 10 days (matching `want`, if given), else the
 * league's next game in the coming 7 months (covers the off-season) with a 1-item request.
 */
export async function fetchNext(league: League, now: number, want?: (g: Game) => boolean): Promise<Game | null> {
  const from = dayKey(league, now, 1);
  const soon = await page(league, `${from}-${dayKey(league, now, 10)}`, 20, LEAN);
  const hit = soon.find((g) => g.start > now && (!want || want(g)));
  if (hit) return hit;
  if (soon.length > 0) return want ? null : soon[0] ?? null;
  const later = await page(league, `${from}-${dayKey(league, now, 210)}`, 1, LEAN);
  return later[0] ?? null;
}
