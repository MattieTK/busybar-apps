// Common screens and colours.

import type { Frame } from "./frame";
import { backdrop, GREY } from "./look";
import { registerFontMaps, textWidth } from "@busy-app/busy-lib";
import { small } from "@busy-app/busy-lib/fonts";

// shared/ is not scanned by the build's font-maps plugin, so the font measured here is registered explicitly.
registerFontMaps(small);

export const C = {
  white: "#FFFFFFFF",
  dim: "#FFFFFF80",
  faint: "#FFFFFF40",
  red: "#FF3B30FF",
  green: "#34C759FF",
  amber: "#FFB000FF",
  blue: "#0A84FFFF",
  cyan: "#64D2FFFF",
  purple: "#BF5AF2FF",
  pink: "#FF375FFF",
  black: "#000000FF",
} as const;

/** Spinner + text, placed like the firmware's own app loader so nothing jumps on hand-over. */
export function loading(f: Frame, text: string): void {
  f.stockAnimation("ui-spinner", "shared/spinner_front_8x8.anim", 0, 4);
  f.text("ui-loading", text, 10, 3, { font: "small", color: C.white, width: 62, scroll: 600, scrollStartDelay: 400, scrollRepeatDelay: 800 });
}

/** A one- or two-line message (errors, empty states), centred; lines too wide for the screen scroll. */
export function message(f: Frame, title: string, detail?: string, color: string = C.amber): void {
  // A clip width makes the text box that wide and left-aligns inside it (verified on hardware),
  // so only long lines get one: short lines stay centred.
  const line = (id: string, text: string, y: number, c: string) => {
    if (textWidth(text, "small") <= 72) f.text(id, text, 36, y, { font: "small", color: c, align: "top_mid" });
    else f.text(id, text, 0, y, { font: "small", color: c, width: 72, scroll: 900 });
  };
  backdrop(f, { tint: GREY });
  if (detail) {
    line("ui-msg-1", title, 0, color);
    line("ui-msg-2", detail, 8, C.dim);
  } else {
    line("ui-msg-1", title, 4, color);
  }
}

/** Dots showing which of `count` pages is selected, centred on row y. */
export function pageDots(f: Frame, index: number, count: number, y = 15, x0?: number): void {
  if (count < 2) return;
  const w = count * 2 - 1;
  const start = x0 ?? 36 - Math.floor(w / 2);
  for (let i = 0; i < count; i++) {
    f.rect(`ui-dot-${i}`, start + i * 2, y, 1, 1, { fill: i === index ? C.white : C.faint });
  }
}
