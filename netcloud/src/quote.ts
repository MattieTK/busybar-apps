// Yahoo Finance v8 chart: keyless, ~8 KB for a day of 5-minute bars.

import { getJson, qs } from "@shared/net";

export type Range = "1d" | "5d" | "1mo" | "1y";
export const RANGES: Range[] = ["1d", "5d", "1mo", "1y"];
const INTERVAL: Record<Range, string> = { "1d": "5m", "5d": "30m", "1mo": "1d", "1y": "1wk" };
export const RANGE_LABEL: Record<Range, string> = { "1d": "1D", "5d": "5D", "1mo": "1M", "1y": "1Y" };

export type Session = "pre" | "open" | "post" | "closed";

export interface Quote {
  symbol: string;
  price: number;
  /** Percent change over the range (vs previous close for 1d). */
  change: number;
  /** Percent change today, for the LED alert. */
  dayChange: number;
  low: number;
  high: number;
  spark: number[];
  session: Session;
  /** Unix seconds of the last trade. */
  time: number;
}

interface Period { start: number; end: number }
interface Chart {
  chart: {
    result: Array<{
      meta: {
        symbol: string; regularMarketPrice: number; chartPreviousClose?: number; previousClose?: number;
        regularMarketDayLow?: number; regularMarketDayHigh?: number; regularMarketTime: number;
        currentTradingPeriod?: { pre: Period; regular: Period; post: Period };
      };
      indicators: { quote: Array<{ close: Array<number | null> }> };
    }> | null;
    error: { description: string } | null;
  };
}

function session(p: { pre: Period; regular: Period; post: Period } | undefined, now: number): Session {
  if (!p) return "closed";
  if (now >= p.regular.start && now < p.regular.end) return "open";
  if (now >= p.pre.start && now < p.pre.end) return "pre";
  if (now >= p.post.start && now < p.post.end) return "post";
  return "closed";
}

/** Yesterday's close per symbol. Only the 1-day chart has it: for longer ranges Yahoo gives the close before the range. */
const closeBefore: Record<string, { day: number; price: number }> = {};
const dayOf = (unix: number): number => Math.floor(unix / 86400);

async function previousClose(symbol: string, day: number): Promise<number> {
  const known = closeBefore[symbol];
  if (known && known.day === day) return known.price;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}${qs({ range: "1d", interval: "1d" })}`;
  const m = (await getJson<Chart>(url, { "User-Agent": "Mozilla/5.0 (BUSY Bar NET Cloud)" })).chart.result?.[0]?.meta;
  const price = m?.previousClose ?? m?.chartPreviousClose ?? 0;
  if (price) closeBefore[symbol] = { day, price };
  return price;
}

export async function fetchQuote(symbol: string, range: Range): Promise<Quote> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}${qs({ range, interval: INTERVAL[range] })}`;
  const data = await getJson<Chart>(url, { "User-Agent": "Mozilla/5.0 (BUSY Bar NET Cloud)" });
  const r = data.chart.result?.[0];
  if (!r) throw new Error(data.chart.error?.description ?? `no data for ${symbol}`);
  const m = r.meta;
  const closes = (r.indicators.quote[0]?.close ?? []).filter((v): v is number => typeof v === "number");
  const prevClose = m.chartPreviousClose ?? m.previousClose ?? closes[0] ?? m.regularMarketPrice;
  const base = range === "1d" ? prevClose : closes[0] ?? prevClose;
  // Downsample to at most 48 points: plenty for a 20-48 px sparkline, light on the heap.
  const step = Math.max(1, Math.ceil(closes.length / 48));
  const spark: number[] = range === "1d" ? [prevClose] : [];
  for (let i = 0; i < closes.length; i += step) spark.push(closes[i]!);
  spark.push(m.regularMarketPrice);
  const day = dayOf(m.regularMarketTime);
  if (range === "1d") closeBefore[symbol] = { day, price: prevClose };
  const dayPrev = range === "1d" ? prevClose : m.previousClose ?? await previousClose(symbol, day).catch(() => 0);
  return {
    symbol: m.symbol,
    price: m.regularMarketPrice,
    change: base ? ((m.regularMarketPrice - base) / base) * 100 : 0,
    dayChange: dayPrev ? ((m.regularMarketPrice - dayPrev) / dayPrev) * 100 : 0,
    low: m.regularMarketDayLow ?? Math.min(...closes),
    high: m.regularMarketDayHigh ?? Math.max(...closes),
    spark,
    session: session(m.currentTradingPeriod, Math.floor(Date.now() / 1000)),
    time: m.regularMarketTime,
  };
}

export function money(p: number, withSign = true): string {
  const decimals = p >= 1000 ? 0 : 2;
  const [i, f] = p.toFixed(decimals).split(".");
  return (withSign ? "$" : "") + i!.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (f ? "." + f : "");
}

export function pct(c: number): string {
  return (c >= 0 ? "+" : "") + c.toFixed(Math.abs(c) >= 10 ? 1 : 2) + "%";
}
