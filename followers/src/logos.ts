// 10x10 source glyphs, drawn for this app (simplified, not the services' artwork), as XPM via Pixels.

import { Pixels } from "@shared/pixels";
import type { Kind } from "./sources.ts";

// A cat-eared face: "GitHub user".
const ART: Record<Kind, { rows: string[]; colors: Record<string, string> }> = {
  github: {
    colors: { w: "#F0F0F0" },
    rows: [
      "..........",
      ".w......w.",
      ".ww....ww.",
      ".wwwwwwww.",
      "wwwwwwwwww",
      "ww..ww..ww",
      "wwwwwwwwww",
      "wwwww.wwww",
      ".wwwwwwww.",
      "..wwwwww..",
    ],
  },
  // A five-point star: "repo stars".
  repo: {
    colors: { y: "#FFC400", o: "#FF9500" },
    rows: [
      "....yy....",
      "....yy....",
      "...yyyy...",
      "yyyyyyyyyy",
      ".yyyyyyyy.",
      "..yyyyyy..",
      "..yyyyyy..",
      ".yyyoyyyy.",
      ".yyo..oyy.",
      ".yo....oy.",
    ],
  },
  // A butterfly: Bluesky.
  bsky: {
    colors: { b: "#1185FE", l: "#5AB0FF" },
    rows: [
      "..........",
      "bb......bb",
      "bbb....bbb",
      "lbbb..bbbl",
      "lbbbbbbbbl",
      ".lbbbbbbl.",
      "..bbbbbb..",
      ".bbb..bbb.",
      ".bb....bb.",
      "..........",
    ],
  },
  // A speech bubble with an "m": Mastodon.
  mastodon: {
    colors: { p: "#6364FF", w: "#FFFFFF" },
    rows: [
      ".pppppppp.",
      "pppppppppp",
      "ppwwpwwppp",
      "ppwpwpwppp",
      "ppwpwpwppp",
      "ppwpwpwppp",
      "pppppppppp",
      ".ppppppppp",
      "......ppp.",
      "..........",
    ],
  },
  // A rounded red screen with a play triangle: YouTube.
  youtube: {
    colors: { r: "#FF1A1A", w: "#FFFFFF" },
    rows: [
      "..........",
      ".rrrrrrrr.",
      "rrrrrrrrrr",
      "rrrrwrrrrr",
      "rrrrwwrrrr",
      "rrrrwwwrrr",
      "rrrrwwrrrr",
      "rrrrwrrrrr",
      "rrrrrrrrrr",
      ".rrrrrrrr.",
    ],
  },
  // A red block with an "n": npm downloads.
  npm: {
    colors: { r: "#CB3837", w: "#FFFFFF" },
    rows: [
      "..........",
      "..........",
      "rrrrrrrrrr",
      "rwwwwwrrrr",
      "rwrrrwrrrr",
      "rwrrrwrrrr",
      "rwrrrwrrrr",
      "rrrrrrrrrr",
      "..........",
      "..........",
    ],
  },
  // A blue mountain: Codeberg.
  codeberg: {
    colors: { b: "#2185D0", l: "#6FB7F0" },
    rows: [
      "..........",
      "....l.....",
      "....bl....",
      "...bbl....",
      "...bbbl...",
      "..bbbbl...",
      "..bbbbbl..",
      ".bbbbbbl..",
      ".bbbbbbbl.",
      "bbbbbbbbbl",
    ],
  },
};

const cache: Partial<Record<Kind, string>> = {};

export function logo(kind: Kind): string {
  const hit = cache[kind];
  if (hit) return hit;
  const a = ART[kind];
  const p = new Pixels(10, 10);
  p.sprite(0, 0, a.rows, a.colors);
  return (cache[kind] = p.toXpm());
}
