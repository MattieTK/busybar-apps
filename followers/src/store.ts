// Daily baselines ("+12 today") and celebrated milestones, kept in one small localStorage entry.
// Every setItem rewrites flash, so it is written only when something new must be remembered:
// one reading per counter and hour, and a milestone celebration.

const KEY = "followers.v1";

interface Doc {
  /** Local date the baselines belong to, "YYYY-MM-DD". */
  day: string;
  base: Record<string, number>;
  /** Highest milestone already celebrated (or passed before we started watching) per counter. */
  ms: Record<string, number>;
  /** Hourly readings, oldest first, for the graph behind the number. */
  hist?: Record<string, number[]>;
  /** When each of those was last added, ms. */
  at?: Record<string, number>;
}
const HOUR = 3_600_000;
const POINTS = 48;

/** Hourly readings of a counter, oldest first. */
export const trend = (key: string): number[] => load().hist?.[key] ?? [];

let doc: Doc | null = null;

export function today(now = Date.now()): string {
  const d = new Date(now);
  const p = (n: number) => (n < 10 ? "0" : "") + n;
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function load(): Doc {
  if (doc) return doc;
  try {
    const raw = localStorage.getItem(KEY);
    const d = raw ? (JSON.parse(raw) as Doc) : null;
    if (d && typeof d.day === "string" && d.base && d.ms) return (doc = d);
  } catch { /* corrupt entry: start over */ }
  return (doc = { day: "", base: {}, ms: {} });
}

function save(): void {
  try { localStorage.setItem(KEY, JSON.stringify(doc)); } catch (err) { console.error(`followers: storage: ${String(err)}`); }
}

/** Round numbers worth a party: 100, 200, 500, 1K, 2K, 5K, 10K ... */
export function milestoneBelow(n: number): number {
  if (n < 100) return 0;
  let p = Math.pow(10, Math.floor(Math.log(n) / Math.LN10 + 1e-9));
  for (;;) {
    if (n >= 5 * p) return 5 * p;
    if (n >= 2 * p) return 2 * p;
    if (n >= p) return p;
    p /= 10;
  }
}

/**
 * Records a reading. Returns the change since the day's first reading, and the milestone just
 * crossed (0 if none). Only `keys` (the configured counters) are kept, so old ones get dropped.
 */
export function record(key: string, value: number, keys: string[], now = Date.now()): { delta: number; milestone: number } {
  const d = load();
  let dirty = false;
  const t = today(now);
  if (d.day !== t) {
    d.day = t;
    d.base = {};
    dirty = true;
  }
  for (const k in d.ms) if (keys.indexOf(k) === -1) { delete d.ms[k]; dirty = true; }
  const hist = (d.hist = d.hist ?? {}), at = (d.at = d.at ?? {});
  for (const k in hist) if (keys.indexOf(k) === -1) { delete hist[k]; delete at[k]; dirty = true; }
  if (now - (at[key] ?? 0) >= HOUR) {
    hist[key] = (hist[key] ?? []).concat(value).slice(-POINTS);
    at[key] = now;
    dirty = true;
  }
  if (typeof d.base[key] !== "number") { d.base[key] = value; dirty = true; }
  const m = milestoneBelow(value);
  let crossed = 0;
  const seen = d.ms[key];
  if (typeof seen !== "number") { d.ms[key] = m; dirty = true; } // first sight: don't celebrate history
  else if (m > seen) { d.ms[key] = m; crossed = m; dirty = true; }
  // Never lowered: a count wobbling around 1,000 celebrates once, and doesn't rewrite flash each time.
  if (dirty) save();
  return { delta: value - d.base[key]!, milestone: crossed };
}
