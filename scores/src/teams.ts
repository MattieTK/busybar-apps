// Team colours on LEDs and the "my teams" filter.

import type { Game, Side } from "./espn.ts";

const rgb = (hex: string): [number, number, number] | null => {
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  const n = parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const hex2 = (n: number) => (n < 16 ? "0" : "") + Math.round(n).toString(16).toUpperCase();

/** How well a colour shows on black LEDs: brightness of the strongest channel, penalising grey. */
function visibility(c: [number, number, number]): number {
  return Math.max(c[0], c[1], c[2]);
}

/**
 * An LED-friendly ink for a team: the more visible of primary/alternate, lifted so its strongest
 * channel is bright (navy 002a5c -> 0076FF). Near-black or near-white greys fall back to white.
 */
export function ink(s: Side): string {
  const a = rgb(s.color), b = rgb(s.alt);
  let c = a && visibility(a) >= 70 ? a : b && visibility(b) > (a ? visibility(a) : -1) ? b : a;
  if (!c) return "#FFFFFFFF";
  const max = Math.max(c[0], c[1], c[2]);
  const min = Math.min(c[0], c[1], c[2]);
  if (max < 40 || max - min < 40) return "#FFFFFFFF"; // black / grey / white: plain white
  const k = 255 / max;
  c = [c[0] * k, c[1] * k, c[2] * k];
  return `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}FF`;
}

/**
 * Fill colour for a team "chip": the team's own colour, lifted just enough to glow on LEDs
 * (max channel >= 150). Black/near-black primaries use the alternate colour or a neutral grey.
 */
export function chip(s: Side): { fill: string; text: string } {
  let c = rgb(s.color);
  if (!c || Math.max(c[0], c[1], c[2]) < 35) {
    const b = rgb(s.alt);
    c = b && Math.max(b[0], b[1], b[2]) >= 35 ? b : [70, 70, 70];
  }
  const max = Math.max(c[0], c[1], c[2]);
  if (max < 150) { const k = 150 / max; c = [c[0] * k, c[1] * k, c[2] * k]; }
  const lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
  return { fill: `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}FF`, text: lum > 0.62 ? "#000000FF" : "#FFFFFFFF" };
}

/** Same colour at a lower brightness (for the losing side of a final, or upcoming games). */
export function dimmed(color: string, factor: number): string {
  const c = rgb(color.slice(1, 7));
  if (!c) return color;
  return `#${hex2(c[0] * factor)}${hex2(c[1] * factor)}${hex2(c[2] * factor)}FF`;
}

/** Colour distance, for spotting two teams that would look identical (ARS v LIV, both red). */
export function close(x: string, y: string): boolean {
  const a = rgb(x.slice(1, 7)), b = rgb(y.slice(1, 7));
  if (!a || !b) return false;
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 90;
}

// ESPN's soccer abbreviations differ from the ones fans type; accept both.
const ALIASES: Record<string, string> = { MUN: "MAN", MUFC: "MAN", MCI: "MNC", MCFC: "MNC", NFFC: "NFO", WAS: "WSH", JAC: "JAX" };

export function parseTeams(s: string): string[] {
  return s.split(/[,;\s]+/).map((t) => t.trim().toUpperCase()).filter(Boolean).slice(0, 12);
}

function sideMatches(side: Side, token: string): boolean {
  const abbr = side.abbr.toUpperCase();
  if (abbr === token || abbr === ALIASES[token]) return true;
  // Longer tokens may be a team name: "ARSENAL", "SPURS"... (ascii names, case-insensitive)
  return token.length >= 4 && side.name.toUpperCase().indexOf(token) !== -1;
}

export function sideIsMine(side: Side, teams: string[]): boolean {
  for (const t of teams) if (sideMatches(side, t)) return true;
  return false;
}

export function isMine(g: Game, teams: string[]): boolean {
  return sideIsMine(g.top, teams) || sideIsMine(g.bottom, teams);
}
