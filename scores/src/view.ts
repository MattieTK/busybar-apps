// Drawing for Scores. 72x16:
//
//   ARS   2-1   LIV      <- team abbreviations in team colours (normal), score (bold) in the middle
//   ~~~                  <- amber underline under a followed team (row 9)
//      * 67'             <- status (small): live clock with a pulsing red dot / FT / kickoff time
//   . . o . .            <- which game (row 15)

import type { Frame } from "@shared/frame";
import type { DeviceFont } from "@shared/device";
import { width, fit } from "@shared/text";
import { C, pageDots } from "@shared/ui";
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

function statusLine(f: Frame, g: Game, v: ViewState): void {
  if (g.state === "in") {
    const t = fit(liveText(g, v.league), "small", 60);
    const w = width(t, "small") + 4;
    const x0 = 36 - Math.floor(w / 2);
    f.rect("live-dot", x0, 10, 2, 2, { fill: v.pulse ? C.red : "#FF3B3060" });
    f.text("status", t, x0 + 4, 7, { font: "small", color: C.white });
    return;
  }
  const t = g.state === "pre" ? kickoffText(g, v.now, v.clock24) : postText(g);
  centered(f, "status", t, 7, g.state === "pre" ? C.cyan : C.dim);
}

const SCORE_FONTS: DeviceFont[] = ["bold", "condensed", "small"];

/** A team "chip": abbreviation on a rounded block of the team colour; amber outline = followed team. */
function teamChip(f: Frame, id: string, side: Side, right: boolean, mine: boolean, faded: boolean): number {
  const c = chip(side);
  const w = width(side.abbr, "normal") + 3;
  const x = right ? 72 - w : 0;
  const fill = faded ? dimmed(c.fill, 0.4) : c.fill;
  f.rect(`${id}-bg`, x, 0, w, 9, { fill, radius: 1, border: mine ? C.amber : undefined });
  f.text(`${id}-t`, side.abbr, x + 2, -1, { font: "normal", color: faded && c.text !== "#000000FF" ? "#FFFFFFA0" : c.text, z: 1 });
  return w;
}

function scoreboard(f: Frame, g: Game, v: ViewState): void {
  const post = g.state === "post";
  const decided = post && (g.top.winner || g.bottom.winner);
  const wl = teamChip(f, "l", g.top, false, v.mine.has(g.id + ":top"), decided && !g.top.winner);
  const wr = teamChip(f, "r", g.bottom, true, v.mine.has(g.id + ":bottom"), decided && !g.bottom.winner);

  const room = 72 - wl - wr - 4;
  const mid = wl + 2 + Math.floor(room / 2);
  const noScore = g.state === "pre" || /POSTPONED|CANCELED|ABANDONED|SUSPENDED|FORFEIT/.test(g.status);
  if (noScore) {
    f.text("vs", v.league.soccer ? "VS" : "AT", mid, 1, { font: "tiny", color: C.dim, align: "top_mid" });
  } else {
    const flash = v.flashing.get(g.id);
    const text = `${g.top.score || "0"}-${g.bottom.score || "0"}`;
    const font = SCORE_FONTS.find((fo) => width(text, fo) <= room) ?? "small";
    const y = font === "small" ? 0 : -1;
    const color = flash ? (v.pulse ? C.amber : C.white) : post ? "#FFFFFFB0" : C.white;
    f.text("score", text, mid, y, { font, color, align: "top_mid" });
  }
  statusLine(f, g, v);
}

function detailView(f: Frame, g: Game, v: ViewState): void {
  const sep = v.league.soccer ? " - " : " @ ";
  const names = g.state === "pre" ? `${g.top.name}${sep}${g.bottom.name}` : `${g.top.name} ${g.top.score}-${g.bottom.score} ${g.bottom.name}`;
  f.text("d-names", names, 0, 0, { font: "small", color: C.white, width: 72, scroll: 900 });
  const parts: string[] = [];
  if (g.state === "pre") {
    const d = new Date(g.start);
    parts.push(`${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${g.timeValid ? clockText(g.start, v.clock24) : "TBD"}`);
  } else if (g.state === "in") {
    parts.push(g.situation || g.detail || liveText(g, v.league));
  } else parts.push(g.detail || postText(g));
  if (g.venue) parts.push(g.venue);
  f.text("d-info", parts.join(" - "), 0, 8, { font: "small", color: g.state === "in" ? C.green : C.cyan, width: 72, scroll: 900 });
}

export function drawGames(f: Frame, v: ViewState): void {
  const g = v.games[v.index];
  if (!g) return;
  if (v.detail) detailView(f, g, v);
  else scoreboard(f, g, v);
  if (v.games.length <= 30) pageDots(f, v.index, v.games.length, 15);
}
