// 7x7 pixel icons for common ntfy tags. Unknown tags fall back to a bell in the priority colour.

import { Pixels } from "@shared/pixels";

interface Icon { rows: string[]; colors: Record<string, string> }

const Y = "#FFC400", G = "#30D158", R = "#FF3B30", W = "#FFFFFF", B = "#0A84FF", O = "#FF8A00", P = "#FF2D92", C = "#40E0FF", K = "#000000";

const ICONS: Record<string, Icon> = {
  warning: { colors: { y: Y, k: K }, rows: [
    "...y...",
    "..yky..",
    "..yky..",
    ".yykyy.",
    ".yyyyy.",
    "yyykyyy",
    "yyyyyyy"] },
  check: { colors: { g: G }, rows: [
    ".......",
    "......g",
    ".....gg",
    "g...gg.",
    "gg.gg..",
    ".ggg...",
    "..g...."] },
  tada: { colors: { o: O, p: P, c: C, y: Y }, rows: [
    "....p.y",
    "..c....",
    ".....c.",
    "o.y.p..",
    "oo.....",
    "ooo..y.",
    "oooo..."] },
  siren: { colors: { r: R, w: W, y: Y }, rows: [
    "y..y..y",
    ".......",
    "..rrr..",
    ".rrwrr.",
    ".rwrrr.",
    ".rrrrr.",
    "wwwwwww"] },
  cross: { colors: { r: R }, rows: [
    "rr...rr",
    ".rr.rr.",
    "..rrr..",
    "...r...",
    "..rrr..",
    ".rr.rr.",
    "rr...rr"] },
  fire: { colors: { r: R, o: O, y: Y }, rows: [
    "...r...",
    "..rr...",
    "..rrr.r",
    ".rrorrr",
    "rrooorr",
    "rroyorr",
    ".rryyr."] },
  info: { colors: { b: B, w: W }, rows: [
    ".bbbbb.",
    "bbbwbbb",
    "bbbbbbb",
    "bbwwbbb",
    "bbbwbbb",
    "bbwwwbb",
    ".bbbbb."] },
  heart: { colors: { p: P }, rows: [
    ".......",
    ".pp.pp.",
    "ppppppp",
    "ppppppp",
    ".ppppp.",
    "..ppp..",
    "...p..."] },
  mail: { colors: { w: W, c: C }, rows: [
    ".......",
    "ccccccc",
    "cwcccwc",
    "ccwcwcc",
    "cccwccc",
    "ccccccc",
    "......."] },
  package: { colors: { o: "#C8843C", y: Y }, rows: [
    ".......",
    "ooooooo",
    "oooyooo",
    "oooyooo",
    "oooyooo",
    "ooooooo",
    "......."] },
  rocket: { colors: { w: W, b: C, o: O }, rows: [
    "....www",
    "...wwbw",
    "..wwwww",
    "w.wwww.",
    ".www...",
    ".ow....",
    "o.o...."] },
  bell: { colors: { x: W }, rows: [
    "...x...",
    "..xxx..",
    ".xxxxx.",
    ".xxxxx.",
    ".xxxxx.",
    "xxxxxxx",
    "...x..."] },
};

/** ntfy tag -> icon name. Tags are emoji short codes; these are the common ones scripts send. */
const TAGS: Record<string, string> = {
  warning: "warning", rotating_light: "siren", sos: "siren", rotating_lights: "siren",
  white_check_mark: "check", heavy_check_mark: "check", ballot_box_with_check: "check", check: "check", ok: "check", "+1": "check",
  tada: "tada", partying_face: "tada", confetti_ball: "tada", birthday: "tada",
  x: "cross", no_entry: "cross", no_entry_sign: "cross", skull: "cross", stop_sign: "cross", rotating_cross: "cross", "-1": "cross",
  fire: "fire", information_source: "info", info: "info", bulb: "info",
  heart: "heart", red_heart: "heart", sparkling_heart: "heart",
  email: "mail", envelope: "mail", incoming_envelope: "mail", mailbox: "mail", e_mail: "mail",
  package: "package", truck: "package",
  rocket: "rocket", bell: "bell", loudspeaker: "bell", mega: "bell",
};

const cache = new Map<string, string>();

/** XPM for the first recognised tag, else a bell tinted `fallbackColor` ("#RRGGBB"). */
export function iconFor(tags: string[], fallbackColor: string): string {
  let name = "";
  for (const t of tags) if (TAGS[t]) { name = TAGS[t]!; break; }
  const key = name || `bell:${fallbackColor}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const icon = ICONS[name || "bell"]!;
  const p = new Pixels(7, 7);
  p.sprite(0, 0, icon.rows, name ? icon.colors : { x: fallbackColor });
  const xpm = p.toXpm();
  if (cache.size > 16) cache.clear();
  cache.set(key, xpm);
  return xpm;
}

/** True when one of the tags maps to an icon (those tags are not repeated as text). */
export function hasIcon(tags: string[]): boolean {
  for (const t of tags) if (TAGS[t]) return true;
  return false;
}
