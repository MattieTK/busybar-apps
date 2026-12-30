// Drawing for Scores: each half of the screen is a team.
//
//   ARS    * 67'    LIV      <- abbreviations (amber: a followed team) and the clock, final or league
//     2              1       <- scores, or the kick-off time across both
//
import type { Frame } from "@shared/frame";
import type { DeviceFont } from "@shared/device";
import { width, fit } from "@shared/text";
import { backdrop, LABEL_Y, tint, VALUE_Y, type Page, type Tint } from "@shared/look";
import { C } from "@shared/ui";
import type { Game, League, Side } from "./espn.ts";
import { chip, dimmed } from "./teams.ts";

export interface ViewState {
  league: League;
  games: Game[];
  mine: Set<string>;
  index: number;
  detail: boolean;
  pulse: boolean;
  /** Game id -> which side scored ("top" | "bottom" | "both"), while its score flashes. */
  flashing: Map<string, string>;
  clock24: boolean;
  now: number;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function clockText(ms: number, clock24: boolean): string {
  const d = new Date(ms);
  const h = d.getHours(), m = d.getMinutes();
  const mm = (m < 10 ? "0" : "") + m;
  if (clock24) return `${h < 10 ? "0" : ""}${h}:${mm}`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? ":" + mm : ""}${h < 12 ? "am" : "pm"}`;
}

const dayStart = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "15:00" today, "Tmrw 15:00", "Sat 15:00" this week, "14 Nov 15:00" later; TBD when ESPN has no time. */
export function kickoffText(g: Game, now: number, clock24: boolean): string {
  const days = Math.round((dayStart(g.start) - dayStart(now)) / 86400_000);
  const d = new Date(g.start);
  const time = g.timeValid ? clockText(g.start, clock24) : "TBD";
  if (days === 0) return g.timeValid ? time : "Today TBD";
  if (days === 1) return `Tmrw ${time}`;
  if (days > 1 && days < 7) return `${DAYS[d.getDay()]} ${time}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${g.timeValid ? " " + time : ""}`;
}

/** Live status, compact: soccer "67'" / "HT"; US "Q3 4:12", "P2 8:49", "Top 5th". */
export function liveText(g: Game, league: League): string {
  const s = g.status;
  if (s === "STATUS_HALFTIME") return league.soccer ? "HT" : "Half";
  if (s === "STATUS_DELAYED" || s === "STATUS_RAIN_DELAY") return "Delayed";
  if (league.soccer || league.path.startsWith("baseball/")) return g.shortDetail || g.displayClock;
  if (s === "STATUS_END_PERIOD") return g.shortDetail.replace(/^End of /, "End ");
  const p = league.path.startsWith("hockey/") ? (g.period > 3 ? "OT" : `P${g.period}`) : g.period > 4 ? "OT" : `Q${g.period}`;
  return g.displayClock ? `${p} ${g.displayClock}` : g.shortDetail;
}

export function postText(g: Game): string {
  if (g.status === "STATUS_POSTPONED") return "Postponed";
  if (g.status === "STATUS_CANCELED") return "Cancelled";
  if (g.status === "STATUS_ABANDONED") return "Abandoned";
  return g.shortDetail || "Final";
}

/** Centred text that marquees (from the left edge) only when it does not fit. */
export function centered(f: Frame, id: string, text: string, y: number, color: string, font: DeviceFont = "small"): void {
  if (width(text, font) <= 72) f.text(id, text, 36, y, { font, color, align: "top_mid" });
  else f.text(id, text, 0, y, { font, color, width: 72, scroll: 900 });
}

/** A half in the team's colour, bright enough to recognise and dark enough for white digits. */
function field(side: Side, faded: boolean): Tint {
  const { fill } = chip(side);
  const n = parseInt(fill.slice(1, 7), 16);
  const light = (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255;
  const k = (faded ? 0.3 : 0.8) * Math.min(1, 0.45 / light);
  return { ...tint(fill), back: [1, 0.88, 0.76, 0.64].map((s) => dimmed(fill, s * k).slice(0, 7)) };
}

const SCORE_FONTS: DeviceFont[] = ["bold", "condensed", "small"];

function scoreboard(f: Frame, g: Game, v: ViewState, page?: Page): void {
  const post = g.state === "post";
  const decided = post && (g.top.winner || g.bottom.winner);
  const right = page ? 69 : 70;
  const sides = [g.top, g.bottom] as const;
  const noScore = g.state === "pre" || /POSTPONED|CANCELED|ABANDONED|SUSPENDED|FORFEIT/.test(g.status);
  const lost = sides.map((s) => !!decided && !s.winner);
  backdrop(f, [{ tint: field(g.top, lost[0]!) }, { tint: field(g.bottom, lost[1]!) }], page, noScore ? undefined : (p) => p.rect(35, 8, 1, 8, "#000000"));

  let room = right - 2 - 6;
  sides.forEach((s, i) => {
    const mine = v.mine.has(`${g.id}:${i ? "bottom" : "top"}`);
    f.text(`t${i}`, s.abbr, i ? right : 2, LABEL_Y, { font: "small", color: mine ? "#FFD84AFF" : lost[i] ? C.dim : C.white, align: i ? "top_right" : "top_left" });
    room -= width(s.abbr, "small");
  });
  const top = (text: string, color: string) => {
    // Centred between the abbreviations, which differ in width.
    const mid = (2 + width(g.top.abbr, "small") + right - width(g.bottom.abbr, "small")) / 2;
    const t = fit(text, "small", room);
    f.text("status", t, Math.round(mid - width(t, "small") / 2), LABEL_Y, { font: "small", color });
  };
  if (noScore) {
    top(v.league.soccer ? "v" : "at", "#FFFFFFC0");
    centered(f, "when", g.state === "pre" ? kickoffText(g, v.now, v.clock24) : postText(g), 7, C.white);
    return;
  }
  const flash = v.flashing.get(g.id);
  sides.forEach((s, i) => {
    const text = s.score || "0";
    const font = SCORE_FONTS.find((fo) => width(text, fo) <= 32) ?? "small";
    const hot = flash === "both" || flash === (i ? "bottom" : "top");
    f.text(`s${i}`, text, i ? 53 : 18, font === "small" ? 7 : VALUE_Y, { font, color: hot && v.pulse ? "#FFD84AFF" : lost[i] ? "#FFFFFF90" : C.white, align: "top_mid" });
  });
  top(g.state === "in" ? liveText(g, v.league) : postText(g), g.state === "in" ? (v.pulse ? C.white : "#FFFFFFD0") : "#FFFFFFC0");
}

function detailView(f: Frame, g: Game, v: ViewState, page?: Page): void {
  backdrop(f, [{ tint: tint(chip(g.top).fill) }, { tint: tint(chip(g.bottom).fill) }], page);
  const room = page ? 69 : 71;
  const sep = v.league.soccer ? " - " : " @ ";
  const names = g.state === "pre" ? `${g.top.name}${sep}${g.bottom.name}` : `${g.top.name} ${g.top.score}-${g.bottom.score} ${g.bottom.name}`;
  f.text("d-names", names, 1, 0, { font: "small", color: C.white, width: room, scroll: 900 });
  const parts: string[] = [];
  if (g.state === "pre") {
    const d = new Date(g.start);
    parts.push(`${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${g.timeValid ? clockText(g.start, v.clock24) : "TBD"}`);
  } else if (g.state === "in") {
    parts.push(g.situation || g.detail || liveText(g, v.league));
  } else parts.push(g.detail || postText(g));
  if (g.venue) parts.push(g.venue);
  f.text("d-info", parts.join(" - "), 1, 8, { font: "small", color: g.state === "in" ? C.green : C.cyan, width: room, scroll: 900 });
}

export function drawGames(f: Frame, v: ViewState): void {
  const g = v.games[v.index];
  if (!g) return;
  const page = v.games.length > 1 ? { index: v.index, count: v.games.length } : undefined;
  if (v.detail) detailView(f, g, v, page);
  else scoreboard(f, g, v, page);
}
