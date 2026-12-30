// What the prices mean: how good each one is, the best window, and a day in three numbers.

import type { Prices } from "./tariff.ts";

export const priceAt = (d: Prices, slot: number): number | null => d.p[slot - d.start] ?? null;

/** First slot after the last known price. */
export const endOf = (d: Prices): number => d.start + d.p.length;

export type Level = "free" | "cheap" | "fair" | "high" | "dear";

export interface Scale { export: boolean; cheap: number; dear: number }

/** Export has its own steps, as it pays about half of what use costs. */
const EXPORT_STEPS = [20, 14, 8];

export function levelOf(price: number, s: Scale): Level {
  if (s.export) return price >= EXPORT_STEPS[0]! ? "cheap" : price >= EXPORT_STEPS[1]! ? "fair" : price >= EXPORT_STEPS[2]! ? "high" : "dear";
  if (price <= 0) return "free";
  const dear = Math.max(s.dear, s.cheap + 1);
  return price < s.cheap ? "cheap" : price >= dear ? "dear" : price < (s.cheap + dear) / 2 ? "fair" : "high";
}

export interface Window { from: number; slots: number; avg: number }

/** The best `slots` half-hours in a row from slot `from` on: lowest average, or highest when exporting. */
export function best(d: Prices, from: number, slots: number, highest: boolean): Window | null {
  let found: Window | null = null;
  for (let s = from; s + slots <= endOf(d); s++) {
    let sum = 0, whole = true;
    for (let i = 0; i < slots && whole; i++) {
      const v = priceAt(d, s + i);
      if (v === null) whole = false; else sum += v;
    }
    if (!whole) continue;
    const avg = sum / slots;
    // Rounding noise must not beat an earlier start.
    if (!found || (highest ? avg > found.avg + 1e-9 : avg < found.avg - 1e-9)) found = { from: s, slots, avg };
  }
  return found;
}

export interface Day { low: number; lowAt: number; high: number; highAt: number; avg: number }

/** Null when none of [from, to) is known. */
export function stats(d: Prices, from: number, to: number): Day | null {
  let day: Day | null = null, sum = 0, n = 0;
  for (let s = from; s < to; s++) {
    const v = priceAt(d, s);
    if (v === null) continue;
    sum += v; n++;
    if (!day) day = { low: v, lowAt: s, high: v, highAt: s, avg: v };
    if (v < day.low) { day.low = v; day.lowAt = s; }
    if (v > day.high) { day.high = v; day.highAt = s; }
  }
  if (day) day.avg = sum / n;
  return day;
}

/** "13.9", "-4.8", "101": never more than one decimal. */
export function pence(v: number): string {
  const r = Math.round(v * 10) / 10;
  return Math.abs(r) >= 100 ? String(Math.round(r)) : (r === 0 ? 0 : r).toFixed(1);
}
