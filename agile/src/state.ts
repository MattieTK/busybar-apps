import type { Prices } from "./tariff.ts";
import type { Level, Scale, Window } from "./plan.ts";

export type View = "now" | "best" | "day";
export const VIEWS: View[] = ["now", "best", "day"];

/** Lengths the wheel offers for the best time, in half-hours. */
export const LENGTHS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16];

export interface Reminder { from: number; slots: number }

export interface State {
  prices: Prices;
  /** The current half-hour. */
  now: number;
  /** The half-hour picked with the wheel; same as `now` when nothing is. */
  at: number;
  view: View;
  /** Best time: index into LENGTHS, and the window found for it. */
  length: number;
  best: Window | null;
  tomorrow: boolean;
  scale: Scale;
  region: string;
  /** For the back display: "Agile", "Agile Outgoing", or the product code from the settings. */
  tariff: string;
  reminder: Reminder | null;
}

/**
 * One colour per price level, used for everything that shows a price. An ordinary price is as violet as the
 * screen behind it; the ones worth acting on stand out.
 */
export const COLOR: Record<Level, string> = { free: "#60F0F8", cheap: "#2BE38B", fair: "#9A5CFF", high: "#FF48D8", dear: "#FF3040" };
