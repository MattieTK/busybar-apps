// CNBC's public quote: the stand-in for share prices when Yahoo Finance does not answer.
// It has the price and the day's change, but no line for the graph, and it names foreign shares and
// indices in its own way. Symbols that can't be translated for certain get no stand-in: better an old
// price than another company's.

const INDICES = ["DJI", "IXIC", "NDX", "RUT", "VIX", "FTSE", "GDAXI", "FCHI", "STOXX50E", "N225", "HSI"];
/** Yahoo's exchange suffix -> CNBC's country. Each one was compared with Yahoo's price on 2026-12-31. */
const COUNTRIES: Record<string, string> = { L: "GB", DE: "DE", PA: "FR", AS: "NL", MI: "IT", SW: "CH", TO: "CA", MC: "ES", AX: "AU" };

/** CNBC's name for a Yahoo Finance symbol, or undefined when there is no sure translation. */
export function cnbcSymbol(yahoo: string): string | undefined {
  const s = yahoo.toUpperCase();
  if (s === "^GSPC") return ".SPX";
  if (s.charAt(0) === "^") return INDICES.indexOf(s.slice(1)) >= 0 ? `.${s.slice(1)}` : undefined;
  if (/^[A-Z]{1,5}$/.test(s)) return s;
  if (/^[A-Z]{1,4}-[A-Z]$/.test(s)) return s.replace("-", ".");
  const m = /^([A-Z0-9]+)\.([A-Z]+)$/.exec(s);
  if (!m) return undefined;
  if (m[2] === "T") return `${s}-JP`;
  if (m[2] === "HK") return `${m[1]!.replace(/^0+/, "")}-HK`;
  const country = COUNTRIES[m[2]!];
  return country ? `${m[1]}-${country}` : undefined;
}

export interface CnbcAnswer {
  FormattedQuoteResult?: { FormattedQuote?: Array<{ code?: number | string; last?: string; change?: string; currencyCode?: string }> };
}

export interface BackupPrice { price: number; /** The close before. */ prev: number; currency: string }

const number = (s: string | undefined): number => (s === "UNCH" ? 0 : parseFloat((s ?? "").replace(/,/g, "")));

/** The price in an answer, or undefined when CNBC does not know the symbol. */
export function cnbcPrice(answer: CnbcAnswer): BackupPrice | undefined {
  const q = answer.FormattedQuoteResult?.FormattedQuote?.[0];
  if (!q || Number(q.code) !== 0) return undefined;
  const price = number(q.last), change = number(q.change);
  if (!(price > 0) || !Number.isFinite(change)) return undefined;
  // Not `previous_day_closing`: once a market has closed that can already be today's close.
  return { price, prev: price - change, currency: (q.currencyCode ?? "USD").toLowerCase() };
}

/** The day's line so far with the new price at its end; empty when the line is from another day. */
export function continueLine(line: { prev: number; spark: number[] } | undefined, now: BackupPrice): number[] {
  if (!line || Math.abs(line.prev - now.prev) > now.prev * 0.001) return [];
  return [...line.spark, now.price];
}
