// Time zones without Intl: a fixed table of cities with their standard UTC offset and DST rule,
// plus a tiny solar model for day/night. Pure functions, so they can be tested from node against
// the IANA database (see test/dst.test.mts).

export type Rule = "none" | "us" | "eu" | "au" | "nz" | "cl" | "eg";

export interface City {
  id: string;
  name: string;
  /** Three-letter code for the compact grid. */
  code: string;
  /** Shorter display name, used when the full one does not fit. */
  short?: string;
  /** Standard-time offset from UTC in minutes. */
  std: number;
  rule: Rule;
  lat: number;
  lon: number;
}

// Order = settings order (west to east). Ids are the settings enum values.
export const CITIES: City[] = [
  { id: "honolulu", name: "Honolulu", code: "HNL", std: -600, rule: "none", lat: 21.3, lon: -157.9 },
  { id: "anchorage", name: "Anchorage", code: "ANC", std: -540, rule: "us", lat: 61.2, lon: -149.9 },
  { id: "san_francisco", name: "San Francisco", code: "SFO", short: "SF", std: -480, rule: "us", lat: 37.8, lon: -122.4 },
  { id: "denver", name: "Denver", code: "DEN", std: -420, rule: "us", lat: 39.7, lon: -105.0 },
  { id: "chicago", name: "Chicago", code: "CHI", std: -360, rule: "us", lat: 41.9, lon: -87.6 },
  { id: "mexico_city", name: "Mexico City", code: "MEX", short: "CDMX", std: -360, rule: "none", lat: 19.4, lon: -99.1 },
  { id: "new_york", name: "New York", code: "NYC", std: -300, rule: "us", lat: 40.7, lon: -74.0 },
  { id: "santiago", name: "Santiago", code: "SCL", std: -240, rule: "cl", lat: -33.4, lon: -70.6 },
  { id: "st_johns", name: "St. John's", code: "YYT", std: -210, rule: "us", lat: 47.6, lon: -52.7 },
  { id: "sao_paulo", name: "Sao Paulo", code: "SAO", std: -180, rule: "none", lat: -23.5, lon: -46.6 },
  { id: "utc", name: "UTC", code: "UTC", std: 0, rule: "none", lat: NaN, lon: NaN },
  { id: "london", name: "London", code: "LON", std: 0, rule: "eu", lat: 51.5, lon: -0.1 },
  { id: "lagos", name: "Lagos", code: "LOS", std: 60, rule: "none", lat: 6.5, lon: 3.4 },
  { id: "berlin", name: "Berlin", code: "BER", std: 60, rule: "eu", lat: 52.5, lon: 13.4 },
  { id: "athens", name: "Athens", code: "ATH", std: 120, rule: "eu", lat: 38.0, lon: 23.7 },
  { id: "cairo", name: "Cairo", code: "CAI", std: 120, rule: "eg", lat: 30.0, lon: 31.2 },
  { id: "johannesburg", name: "Johannesburg", code: "JNB", short: "Joburg", std: 120, rule: "none", lat: -26.2, lon: 28.0 },
  { id: "istanbul", name: "Istanbul", code: "IST", std: 180, rule: "none", lat: 41.0, lon: 29.0 },
  { id: "moscow", name: "Moscow", code: "MOW", std: 180, rule: "none", lat: 55.8, lon: 37.6 },
  { id: "nairobi", name: "Nairobi", code: "NBO", std: 180, rule: "none", lat: -1.3, lon: 36.8 },
  { id: "dubai", name: "Dubai", code: "DXB", std: 240, rule: "none", lat: 25.2, lon: 55.3 },
  { id: "mumbai", name: "Mumbai", code: "BOM", std: 330, rule: "none", lat: 19.1, lon: 72.9 },
  { id: "kathmandu", name: "Kathmandu", code: "KTM", short: "KTM", std: 345, rule: "none", lat: 27.7, lon: 85.3 },
  { id: "bangkok", name: "Bangkok", code: "BKK", std: 420, rule: "none", lat: 13.8, lon: 100.5 },
  { id: "singapore", name: "Singapore", code: "SIN", std: 480, rule: "none", lat: 1.35, lon: 103.8 },
  { id: "shanghai", name: "Shanghai", code: "SHA", std: 480, rule: "none", lat: 31.2, lon: 121.5 },
  { id: "tokyo", name: "Tokyo", code: "TYO", std: 540, rule: "none", lat: 35.7, lon: 139.7 },
  { id: "adelaide", name: "Adelaide", code: "ADL", std: 570, rule: "au", lat: -34.9, lon: 138.6 },
  { id: "sydney", name: "Sydney", code: "SYD", std: 600, rule: "au", lat: -33.9, lon: 151.2 },
  { id: "auckland", name: "Auckland", code: "AKL", std: 720, rule: "nz", lat: -36.8, lon: 174.8 },
];

const H = 3600_000;

/** UTC ms of y-m(1..12)-d hh:00 interpreted as UTC. */
const utc = (y: number, m: number, d: number, hh = 0) => Date.UTC(y, m - 1, d, hh);

/** Day of month of the n-th (1-based) `weekday` (0 = Sun) in a month. */
export function nthWeekday(y: number, m: number, weekday: number, n: number): number {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
}

/** Day of month of the last `weekday` in a month. */
export function lastWeekday(y: number, m: number, weekday: number): number {
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lastDow = new Date(Date.UTC(y, m - 1, days)).getUTCDay();
  return days - ((lastDow - weekday + 7) % 7);
}

/** First `weekday` on or after day `d` of the month. */
function weekdayOnOrAfter(y: number, m: number, d: number, weekday: number): number {
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return d + ((weekday - dow + 7) % 7);
}

/** Is daylight saving time in effect at the UTC instant `t` for a zone with standard offset `std` (min)? */
export function isDst(rule: Rule, std: number, t: number): boolean {
  const S = std * 60_000;
  const y = new Date(t + S).getUTCFullYear();
  switch (rule) {
    case "us": { // 2nd Sun Mar 02:00 local standard -> 1st Sun Nov 02:00 local daylight
      const start = utc(y, 3, nthWeekday(y, 3, 0, 2), 2) - S;
      const end = utc(y, 11, nthWeekday(y, 11, 0, 1), 2) - S - H;
      return t >= start && t < end;
    }
    case "eu": { // last Sun Mar 01:00 UTC -> last Sun Oct 01:00 UTC
      const start = utc(y, 3, lastWeekday(y, 3, 0), 1);
      const end = utc(y, 10, lastWeekday(y, 10, 0), 1);
      return t >= start && t < end;
    }
    case "au": { // south-east Australia: 1st Sun Oct 02:00 std -> 1st Sun Apr 03:00 daylight
      const end = utc(y, 4, nthWeekday(y, 4, 0, 1), 3) - S - H;
      const start = utc(y, 10, nthWeekday(y, 10, 0, 1), 2) - S;
      return t < end || t >= start;
    }
    case "nz": { // last Sun Sep 02:00 std -> 1st Sun Apr 03:00 daylight
      const end = utc(y, 4, nthWeekday(y, 4, 0, 1), 3) - S - H;
      const start = utc(y, 9, lastWeekday(y, 9, 0), 2) - S;
      return t < end || t >= start;
    }
    case "cl": { // Chile: Sunday after the 1st Saturday of Sep 04:00 UTC -> same of Apr 03:00 UTC
      const end = utc(y, 4, weekdayOnOrAfter(y, 4, 2, 0), 3);
      const start = utc(y, 9, weekdayOnOrAfter(y, 9, 2, 0), 4);
      return t < end || t >= start;
    }
    case "eg": { // Egypt: last Fri Apr 00:00 local std -> last Thu Oct 24:00 local daylight
      const start = utc(y, 4, lastWeekday(y, 4, 5), 0) - S;
      const end = utc(y, 10, lastWeekday(y, 10, 4), 24) - S - H;
      return t >= start && t < end;
    }
    default:
      return false;
  }
}

/** Current UTC offset of a city in minutes. */
export function offsetOf(c: City, t: number): number {
  return c.std + (isDst(c.rule, c.std, t) ? 60 : 0);
}

export interface LocalTime {
  y: number;
  mo: number;
  d: number;
  dow: number;
  h: number;
  mi: number;
  /** Offset from UTC in minutes. */
  offset: number;
  dst: boolean;
}

export function localTime(c: City, t: number): LocalTime {
  const dst = isDst(c.rule, c.std, t);
  const offset = c.std + (dst ? 60 : 0);
  const l = new Date(t + offset * 60_000);
  return { y: l.getUTCFullYear(), mo: l.getUTCMonth() + 1, d: l.getUTCDate(), dow: l.getUTCDay(), h: l.getUTCHours(), mi: l.getUTCMinutes(), offset, dst };
}

/** Device-local time (the BUSY Bar's own time zone) in the same shape. */
export function deviceTime(t: number): LocalTime {
  const l = new Date(t);
  const offset = -l.getTimezoneOffset();
  return { y: l.getFullYear(), mo: l.getMonth() + 1, d: l.getDate(), dow: l.getDay(), h: l.getHours(), mi: l.getMinutes(), offset, dst: false };
}

/** -1, 0 or +1: the city's calendar day relative to the device's. */
export function dayDelta(a: LocalTime, here: LocalTime): number {
  const da = Date.UTC(a.y, a.mo - 1, a.d), db = Date.UTC(here.y, here.mo - 1, here.d);
  return Math.round((da - db) / 86_400_000);
}

const RAD = Math.PI / 180;

/** Solar elevation in degrees at a place and UTC instant (low-precision almanac, ±1°). */
export function sunElevation(lat: number, lon: number, t: number): number {
  if (!Number.isFinite(lat)) return NaN;
  const d = t / 86_400_000 - 10957.5; // days since J2000.0
  const g = (357.529 + 0.98560028 * d) * RAD;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const lha = (gmst * 15 + lon) * RAD - ra;
  const la = lat * RAD;
  return Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(lha)) / RAD;
}

export type DayPart = "day" | "twilight" | "night" | "none";

export function dayPart(c: City, t: number): DayPart {
  const e = sunElevation(c.lat, c.lon, t);
  if (!Number.isFinite(e)) return "none";
  return e > 4 ? "day" : e > -6 ? "twilight" : "night";
}

/** "+5:45", "-3:30", "+9" — for UTC offsets and differences. */
export function formatOffset(min: number, zero = "+0"): string {
  if (min === 0) return zero;
  const sign = min < 0 ? "-" : "+";
  const a = Math.abs(min), h = Math.floor(a / 60), m = a % 60;
  return `${sign}${h}${m ? ":" + (m < 10 ? "0" : "") + m : ""}`;
}
