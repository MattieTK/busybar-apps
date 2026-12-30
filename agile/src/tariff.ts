// Prices from Octopus Energy's public API (no account, no key), as one number per half-hour.
// https://docs.octopus.energy/rest/guides/endpoints

import { getJson, HttpError, qs, withTimeout } from "../shared/net.ts";
import { MIN } from "./time.ts";

const API = "https://api.octopus.energy/v1";
export const SLOT = 30 * MIN;

/** Half-hours are counted from 1970, so a slot number is also its time: slot * SLOT. */
export interface Prices { start: number; p: Array<number | null> }

/** Current product codes. Octopus gives a new version a new code; the "product" setting overrides these. */
export const PRODUCTS = { import: "AGILE-24-10-01", export: "AGILE-OUTGOING-19-05-13" } as const;

export const REGIONS: Record<string, string> = {
  A: "East England", B: "East Midlands", C: "London", D: "N Wales & Mersey", E: "West Midlands", F: "North East", G: "North West",
  P: "North Scotland", N: "South Scotland", J: "South East", H: "Southern", K: "South Wales", L: "South West", M: "Yorkshire",
};

export interface Rate { value_inc_vat: number; valid_from: string; valid_to: string | null; payment_method: string | null }

/** Something only the user can fix, in words that fit the screen. */
export class UserError extends Error {}

/** The most half-hours kept: two days and an hour, for the day the clocks go back. */
const MOST = 98;

/** Collects rates, in any order, as one price per half-hour from slot `first` on. */
export class Slots {
  readonly prices: Prices;
  constructor(first: number) { this.prices = { start: first, p: [] }; }

  add(r: Rate): void {
    if (r.payment_method === "NON_DIRECT_DEBIT") return;
    const { start, p } = this.prices;
    const from = Math.max(start, Math.floor(Date.parse(r.valid_from) / SLOT));
    const to = Math.min(start + MOST, r.valid_to ? Math.ceil(Date.parse(r.valid_to) / SLOT) : Infinity);
    while (p.length < to - start) p.push(null);
    for (let s = from; s < to; s++) p[s - start] = r.value_inc_vat;
  }
}

const SLICE = 1024;

/**
 * Hands over the innermost {...} objects of a JSON document one by one. Two days of prices are 14 KB, and
 * parsed in one go they overflow the app's 128 KB heap. The bytes stay outside that heap.
 */
export async function eachObject(bytes: Uint8Array, onObject: (o: unknown) => void): Promise<void> {
  let text = "";
  for (let at = 0; at < bytes.length; at += SLICE) {
    text += String.fromCharCode.apply(null, bytes.subarray(at, at + SLICE) as unknown as number[]);
    for (let end = text.indexOf("}"); end >= 0; end = text.indexOf("}")) {
      const from = text.lastIndexOf("{", end);
      if (from >= 0) onObject(JSON.parse(text.slice(from, end + 1)));
      text = text.slice(end + 1);
    }
    await new Promise<void>((next) => setTimeout(next, 0)); // let the app draw
  }
}

export async function fetchPrices(product: string, region: string, from: number): Promise<Prices> {
  const url = `${API}/products/${product}/electricity-tariffs/E-1R-${product}-${region}/standard-unit-rates/${qs({ period_from: `${new Date(from).toISOString().slice(0, 16)}Z`, page_size: 100 })}`;
  const res = await withTimeout(fetch(url), 20_000, "Octopus");
  if (res.status === 404) throw new UserError("Unknown tariff");
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status} from Octopus`);
  const slots = new Slots(Math.floor(from / SLOT));
  await eachObject(new Uint8Array(await withTimeout(res.arrayBuffer(), 20_000, "Octopus")), (o) => slots.add(o as Rate));
  return slots.prices;
}

/** Region letter for a postcode. Half a postcode is enough unless it straddles two regions. */
export async function regionOf(postcode: string): Promise<string> {
  const doc = await getJson<{ results: Array<{ group_id: string }> }>(`${API}/industry/grid-supply-points/${qs({ postcode })}`, undefined, 20_000);
  if (doc.results.length > 1) throw new UserError("Use full postcode");
  const letter = doc.results[0]?.group_id.slice(1) ?? "";
  if (!REGIONS[letter]) throw new UserError("Unknown postcode");
  return letter;
}
