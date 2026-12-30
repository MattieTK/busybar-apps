// An orange cloud in the style of the Cloudflare mark, drawn as pixel art: a big orange cloud with a lighter
// puff peeking out on the right. 22 x 10 px.

import { Pixels } from "@shared/pixels";

export const CLOUD_W = 22;
export const CLOUD_H = 10;

const ART = [
  "..........OOOOO.......",
  "........OOOOOOOOO.....",
  ".......OOOOOOOOOOO....",
  "...OOO.OOOOOOOOOOOO...",
  "..OOOOOOOOOOOOOOOOO...",
  ".OOOOOOOOOOOOOOOOOOYY.",
  "OOOOOOOOOOOOOOOOOOYYYY",
  "OOOOOOOOOOOOOOOOOOYYYY",
  "OOOOOOOOOOOOOOOOOOYYYY",
  "OOOOOOOOOOOOOOOOOOOYYY",
];

/** `glow` brightens the cloud briefly (used for the LED alert). */
export function cloudXpm(glow = false): string {
  const p = new Pixels(CLOUD_W, CLOUD_H);
  p.sprite(0, 0, ART, glow ? { O: "#FF9A3C", Y: "#FFD27A" } : { O: "#F38020", Y: "#FBAD41" });
  return p.toXpm();
}
