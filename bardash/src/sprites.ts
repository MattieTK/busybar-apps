// Original pixel art for Bar Dash. Each sprite becomes an XPM2 string once, at start-up, and is then
// reused by id, so a frame only carries a sprite's data when it changes.

import { Pixels } from "@shared/pixels";
import type { Kind } from "./game.ts";

const PAL: Record<string, string> = {
  y: "#FFD60A", // sticky-note yellow
  d: "#A88400", // its folded corner
  l: "#FF8A3D", // little legs
  m: "#FF4FA3", // mouth / cheeks
  w: "#F2F2F2", // mug, plane, plug
  r: "#FF3B30", // red mug band / stapler
  s: "#5A5A5A", // steam
  k: "#8A8A8A", // stapler base
  b: "#3D8BFF", // pen / cable
  c: "#7F93AA", // pencil cup
  C: "#B8C7D9", // pencil cup highlight
  p: "#FF9F0A", // pencil
  x: "#FF3B30", // dazed eyes
  g: "#30D158", // highlighter
};

function xpm(rows: string[]): string {
  const p = new Pixels(rows[0]!.length, rows.length);
  p.sprite(0, 0, rows, PAL);
  return p.toXpm();
}

// Stickie: a sticky note with legs. 5 x 6 standing (body 5 x 4), 7 x 3 sliding.
const BODY = ["yyyyd", "y.y.y", "yymyy", "yyyyy"];
export const HERO = {
  runA: xpm([...BODY, ".l.l.", "l...l"]),
  runB: xpm([...BODY, ".l.l.", ".l.l."]),
  jump: xpm([...BODY, "l...l", "....."]),
  fall: xpm([...BODY, ".l.l.", "....."]),
  duckA: xpm(["yyyy.yd", "yyyyyyy", "l.l.l.."]),
  duckB: xpm(["yyyy.yd", "yyyyyyy", ".l.l.l."]),
  dazed: xpm(["yyyyd", "yxyxy", "yymyy", "yyyyy", ".l.l.", "l...l"]),
};

export const OBSTACLE: Record<Kind, string> = {
  cup: xpm([".s..s.", "..s..s", "wwwww.", "wrrrww", "wwwwww", ".www.."]),
  stapler: xpm([".rrrrrrr", "rrrrrrrr", "kkkkkkkk"]),
  pencils: xpm(["p..g.", "p.bg.", "p.bg.", "ccccc", "cCCCc", "ccccc", "ccccc"]),
  cable: xpm(["...........ww", "bbbbbbbbbbbww"]),
  plane: xpm(["......w", "wwwwwww", "..www.."]),
};

/** A blank 1x1 sprite parked off-screen for unused obstacle slots. */
export const NOTHING = xpm(["."]);
