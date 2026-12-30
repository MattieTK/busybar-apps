// Price sources. Both are keyless and return a few KB per symbol.
//   crypto: CoinGecko /coins/markets (price, 24h change, 7d hourly sparkline)
//   stocks: Yahoo Finance v8 chart (today's 15-minute closes)

import { getJson, qs } from "@shared/net";
import { ascii } from "@shared/text";

export interface Quote {
  /** Stable key, e.g. "c:bitcoin" or "s:AAPL". */
  key: string;
  /** Short label for the screen, e.g. "BTC", "AAPL", "S&P". */
  label: string;
  price: number;
  /** Percent change over the period. */
  change: number;
  /** Recent prices, oldest first (downsampled). */
  spark: number[];
  currency: string;
}

interface Market {
  id: string;
  symbol: string;
  current_price: number;
  price_change_percentage_24h: number | null;
  sparkline_in_7d?: { price: number[] };
}

/** Keeps every n-th point so the series fits the sparkline width without wasting heap. */
function downsample(values: number[], max: number): number[] {
  const clean = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (clean.length <= max) return clean;
  const out: number[] = [];
  for (let i = 0; i < max; i++) out.push(clean[Math.round((i / (max - 1)) * (clean.length - 1))]!);
  return out;
}

export async function fetchCrypto(ids: string[], currency: string): Promise<Quote[]> {
  if (ids.length === 0) return [];
  const url = `https://api.coingecko.com/api/v3/coins/markets${qs({
    vs_currency: currency, ids: ids.join(","), sparkline: true, price_change_percentage: "24h",
  })}`;
  const markets = await getJson<Market[]>(url);
  // Keep the user's order.
  return ids
    .map((id) => markets.find((m) => m.id === id))
    .filter((m): m is Market => m !== undefined)
    .map((m) => {
      const week = m.sparkline_in_7d?.price ?? [];
      return {
        key: `c:${m.id}`,
        label: ascii(m.symbol.toUpperCase()).slice(0, 5),
        price: m.current_price,
        change: m.price_change_percentage_24h ?? 0,
        // Last 24 of the 168 hourly points: the same window as the 24h change.
        spark: downsample(week.slice(-24), 32),
        currency,
      };
    });
}

interface Chart {
  chart: {
    result: Array<{
      meta: { symbol: string; regularMarketPrice: number; chartPreviousClose?: number; previousClose?: number; currency?: string };
      indicators: { quote: Array<{ close: Array<number | null> }> };
    }> | null;
    error: { description: string } | null;
  };
}

const ALIASES: Record<string, string> = { "^GSPC": "S&P", "^DJI": "DOW", "^IXIC": "NASDQ", "^FTSE": "FTSE", "^N225": "NIKEI", "^GDAXI": "DAX" };

export async function fetchStock(symbol: string): Promise<Quote> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}${qs({ range: "1d", interval: "15m" })}`;
  const data = await getJson<Chart>(url, { "User-Agent": "Mozilla/5.0 (BUSY Bar Ticker)" });
  const r = data.chart.result?.[0];
  if (!r) throw new Error(`${symbol}: ${data.chart.error?.description ?? "no data"}`);
  const prev = r.meta.chartPreviousClose ?? r.meta.previousClose ?? r.meta.regularMarketPrice;
  const closes = (r.indicators.quote[0]?.close ?? []).filter((v): v is number => v !== null);
  return {
    key: `s:${symbol}`,
    label: ALIASES[symbol] ?? ascii(symbol.replace(/\..*$/, "")).slice(0, 5),
    price: r.meta.regularMarketPrice,
    change: prev ? ((r.meta.regularMarketPrice - prev) / prev) * 100 : 0,
    spark: downsample([prev, ...closes], 32),
    currency: (r.meta.currency ?? "USD").toLowerCase(),
  };
}

/** "78,143" / "2,276.3" / "0.4521" / "1.23M" — at most ~8 characters. */
export function formatPrice(p: number, currency: string): string {
  const prefix = currency === "usd" ? "$" : "";
  if (p >= 1e6) return prefix + (p / 1e6).toFixed(2) + "M";
  const decimals = p >= 10000 ? 0 : p >= 100 ? 1 : p >= 1 ? 2 : p >= 0.01 ? 4 : 6;
  const [int, frac] = p.toFixed(decimals).split(".");
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return prefix + grouped + (frac ? "." + frac : "");
}

export function formatChange(c: number): string {
  return (c >= 0 ? "+" : "") + c.toFixed(Math.abs(c) >= 10 ? 1 : 2) + "%";
}
