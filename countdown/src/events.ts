// Event model: user events from settings plus automatic ones (weekend, holidays), and the maths
// that turns them into "the next occurrence" in device-local time. No device APIs here, so it can
// be exercised from a plain node script.

export type Repeat = "none" | "yearly" | "monthly" | "weekly";
export type Kind = "birthday" | "trip" | "launch" | "xmas" | "newyear" | "party" | "weekend" | "other";

export interface EventDef {
  /** Stable identity (used for the "first seen" progress start of one-off events). */
  key: string;
  /** 1..4 for user events, 0 for automatic ones. */
  slot: number;
  name: string;
  kind: Kind;
  color: string;
  auto: boolean;
  repeat: Repeat;
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  /** Yearly events whose date moves (Easter): [month, day] for a year. */
  dateFor?: (year: number) => [number, number];
  /** Weekly events: weekday (0 = Sunday); the "it's on" window runs to Monday 00:00. */
  weekday?: number;
  /** Set when the settings could not be understood; the event is shown as a hint card. */
  error?: string;
}

export type Phase = "upcoming" | "active" | "past";

export interface Occurrence {
  def: EventDef;
  /** The moment the countdown reaches zero (ms). */
  at: number;
  /** End of the "it's today" window (ms). */
  end: number;
  /** Start of the progress bar (end of the previous occurrence), NaN when unknown. */
  from: number;
  phase: Phase;
}

export const HOUR = 3600_000;
export const DAY = 24 * HOUR;

export const PALETTE = {
  pink: "#FF4FA3FF",
  cyan: "#38D6FFFF",
  amber: "#FFB000FF",
  green: "#30D158FF",
  red: "#FF3B30FF",
  purple: "#B57BFFFF",
  blue: "#3D8BFFFF",
  gold: "#FFD60AFF",
  orange: "#FF7A1AFF",
} as const;

const SLOT_COLORS = [PALETTE.blue, PALETTE.green, PALETTE.amber, PALETTE.purple];

const KIND_COLORS: Partial<Record<Kind, string>> = {
  birthday: PALETTE.pink,
  trip: PALETTE.cyan,
  launch: PALETTE.amber,
  xmas: PALETTE.green,
  newyear: PALETTE.gold,
  party: PALETTE.purple,
  weekend: PALETTE.orange,
};

export function kindOf(name: string): Kind {
  const n = name.toLowerCase();
  if (/birthday|bday|b-day|anniversary|\bturns\b/.test(n)) return "birthday";
  if (/trip|flight|vacation|holiday|travel|beach|ski|camp/.test(n)) return "trip";
  if (/launch|release|ship|deadline|demo|ga\b|v\d/.test(n)) return "launch";
  if (/christmas|xmas|x-mas/.test(n)) return "xmas";
  if (/new year|nye/.test(n)) return "newyear";
  if (/party|wedding|concert|festival|show/.test(n)) return "party";
  if (/weekend|friday/.test(n)) return "weekend";
  return "other";
}

export function daysInMonth(y: number, mo: number): number {
  return new Date(y, mo, 0).getDate();
}

/** "YYYY-MM-DD" (also accepts "/" or "." separators) → [y, m, d], or an error message. */
export function parseDate(s: string): [number, number, number] | string {
  const m = /^\s*(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\s*$/.exec(s);
  if (!m) return "use YYYY-MM-DD";
  const y = +m[1]!, mo = +m[2]!, d = +m[3]!;
  if (y < 1900 || y > 2200) return "year out of range";
  if (mo < 1 || mo > 12) return "bad month";
  if (d < 1 || d > daysInMonth(y, mo)) return "no such day";
  return [y, mo, d];
}

/** "HH:MM" or "HH:MM:SS" → [h, m, s]; anything else falls back to midnight. */
export function parseTime(s: string): [number, number, number] {
  const m = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/.exec(s);
  if (!m) return [0, 0, 0];
  const h = +m[1]!, mi = +m[2]!, sec = m[3] ? +m[3] : 0;
  if (h > 23 || mi > 59 || sec > 59) return [0, 0, 0];
  return [h, mi, sec];
}

export interface EventSettings {
  name?: unknown;
  date?: unknown;
  time?: unknown;
  repeat?: unknown;
}

/** Builds a user event from a settings group, or null when the group is empty. */
export function userEvent(slot: number, g: EventSettings | undefined): EventDef | null {
  const rawName = typeof g?.name === "string" ? g.name.trim() : "";
  const rawDate = typeof g?.date === "string" ? g.date.trim() : "";
  if (!rawName && !rawDate) return null;
  const name = rawName || `Event ${slot}`;
  const kind = kindOf(name);
  const repeat: Repeat = g?.repeat === "yearly" || g?.repeat === "monthly" ? g.repeat : "none";
  const base: EventDef = {
    key: `u${slot}|${name}|${rawDate}|${String(g?.time ?? "")}|${repeat}`,
    slot, name, kind, color: KIND_COLORS[kind] ?? SLOT_COLORS[(slot - 1) % 4]!, auto: false, repeat,
    y: 0, mo: 1, d: 1, h: 0, mi: 0, s: 0,
  };
  if (!rawDate) return { ...base, error: "set a date" };
  const date = parseDate(rawDate);
  if (typeof date === "string") return { ...base, error: date };
  const [h, mi, s] = parseTime(typeof g?.time === "string" ? g.time : "");
  return { ...base, y: date[0], mo: date[1], d: date[2], h, mi, s };
}

/** Easter Sunday (Gregorian, anonymous algorithm). */
export function easter(y: number): [number, number] {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}

function holiday(key: string, name: string, kind: Kind, color: string, mo: number, d: number, dateFor?: (y: number) => [number, number]): EventDef {
  return { key, slot: 0, name, kind, color, auto: true, repeat: "yearly", y: 0, mo, d, h: 0, mi: 0, s: 0, dateFor };
}

export const NEW_YEAR = holiday("a|newyear", "New Year", "newyear", PALETTE.gold, 1, 1);
export const HOLIDAYS: EventDef[] = [
  holiday("a|valentine", "Valentine's", "party", PALETTE.pink, 2, 14),
  holiday("a|easter", "Easter", "party", PALETTE.green, 0, 0, easter),
  holiday("a|halloween", "Halloween", "party", PALETTE.orange, 10, 31),
  holiday("a|xmas", "Christmas", "xmas", PALETTE.green, 12, 25),
];
export const WEEKEND: EventDef = {
  key: "a|weekend", slot: 0, name: "Weekend", kind: "weekend", color: PALETTE.orange, auto: true, repeat: "weekly",
  y: 0, mo: 1, d: 1, h: 17, mi: 0, s: 0, weekday: 5,
};

/** End of the "it's on" window for an occurrence starting at `at`. */
function windowEnd(def: EventDef, at: number): number {
  const t = new Date(at);
  if (def.repeat === "weekly") {
    // Weekend: until Monday 00:00 local.
    const toMonday = (8 - t.getDay()) % 7 || 7;
    return new Date(t.getFullYear(), t.getMonth(), t.getDate() + toMonday).getTime();
  }
  const midnight = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1).getTime();
  return Math.max(midnight, at + HOUR);
}

/** The i-th occurrence of a repeating event (index space depends on the repeat kind). */
function nth(def: EventDef, i: number, base: Date): number {
  switch (def.repeat) {
    case "yearly": {
      const [mo, d] = def.dateFor ? def.dateFor(i) : [def.mo, def.d];
      return new Date(i, mo - 1, Math.min(d, daysInMonth(i, mo)), def.h, def.mi, def.s).getTime();
    }
    case "monthly": {
      const y = Math.floor(i / 12), mo = (i % 12) + 1;
      return new Date(y, mo - 1, Math.min(def.d, daysInMonth(y, mo)), def.h, def.mi, def.s).getTime();
    }
    default: // weekly: `base` is a matching weekday well in the past
      return new Date(base.getFullYear(), base.getMonth(), base.getDate() + 7 * i, def.h, def.mi, def.s).getTime();
  }
}

/** Where `def` stands at `now`. `firstSeen` gives the progress start for one-off events. */
export function occurrence(def: EventDef, now: number, firstSeen = NaN): Occurrence {
  const phaseOf = (at: number, end: number): Phase => (now < at ? "upcoming" : now < end ? "active" : "past");
  if (def.repeat === "none") {
    const at = new Date(def.y, def.mo - 1, def.d, def.h, def.mi, def.s).getTime();
    const end = windowEnd(def, at);
    return { def, at, end, from: firstSeen < at ? firstSeen : NaN, phase: phaseOf(at, end) };
  }
  const n = new Date(now);
  let i: number;
  let base = n;
  if (def.repeat === "yearly") i = n.getFullYear() - 2;
  else if (def.repeat === "monthly") i = n.getFullYear() * 12 + n.getMonth() - 2;
  else {
    const back = (n.getDay() - (def.weekday ?? 5) + 7) % 7;
    base = new Date(n.getFullYear(), n.getMonth(), n.getDate() - back - 14);
    i = 0;
  }
  let prev = nth(def, i, base);
  let at = nth(def, i + 1, base);
  for (let guard = 0; guard < 8 && windowEnd(def, at) <= now; guard++) {
    i++;
    prev = at;
    at = nth(def, i + 1, base);
  }
  const end = windowEnd(def, at);
  return { def, at, end, from: windowEnd(def, prev), phase: phaseOf(at, end) };
}

/** Sort: things happening now first, then soonest upcoming, then past (most recent first), then errors. */
export function sortOccurrences(list: Occurrence[]): Occurrence[] {
  const rank = (o: Occurrence) => (o.def.error ? 3 : o.phase === "active" ? 0 : o.phase === "upcoming" ? 1 : 2);
  return list.slice().sort((a, b) => rank(a) - rank(b) || (a.phase === "past" ? b.at - a.at : a.at - b.at) || a.def.slot - b.def.slot);
}

/** Auto events: the weekend, the next holiday and New Year (deduplicated against user events). */
export function autoEvents(now: number, user: EventDef[]): EventDef[] {
  const names = new Set(user.map((e) => e.kind));
  const out: EventDef[] = [WEEKEND];
  let next: Occurrence | undefined;
  for (const h of HOLIDAYS) {
    if (h.kind === "xmas" && names.has("xmas")) continue;
    const o = occurrence(h, now);
    if (!next || o.at < next.at) next = o;
  }
  if (next) out.push(next.def);
  if (!names.has("newyear")) out.push(NEW_YEAR);
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad2 = (n: number) => (n < 10 ? "0" : "") + n;

/** "Fri 25 Dec" (+ year when not this year). */
export function formatDate(ms: number, now: number): string {
  const t = new Date(ms);
  const y = t.getFullYear() !== new Date(now).getFullYear() ? ` ${t.getFullYear()}` : "";
  return `${DAYS[t.getDay()]} ${t.getDate()} ${MONTHS[t.getMonth()]}${y}`;
}

export function formatClock(ms: number, h24 = true): string {
  const t = new Date(ms);
  const h = t.getHours();
  if (h24) return `${pad2(h)}:${pad2(t.getMinutes())}`;
  return `${h % 12 || 12}:${pad2(t.getMinutes())}${h < 12 ? "am" : "pm"}`;
}

export function ordinal(n: number): string {
  const v = n % 100;
  const s = v >= 11 && v <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${s}`;
}
