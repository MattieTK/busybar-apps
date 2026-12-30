// UK clock time without Intl. Tariffs follow it wherever the bar's own time zone is set to.

export const MIN = 60_000;
export const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** 01:00 UTC on the last Sunday of a month (0-11): both UK clock changes. */
function change(year: number, month: number): number {
  const last = Date.UTC(year, month + 1, 0);
  return last - new Date(last).getUTCDay() * DAY + HOUR;
}

/** Milliseconds UK time is ahead of UTC: an hour in summer, else 0. */
export function ukOffset(t: number): number {
  const y = new Date(t).getUTCFullYear();
  return t >= change(y, 2) && t < change(y, 9) ? HOUR : 0;
}

/** UTC time of the UK midnight that starts the day `t` falls in. */
export function dayStart(t: number): number {
  const midnight = Math.floor((t + ukOffset(t)) / DAY) * DAY;
  return midnight - ukOffset(midnight - ukOffset(t));
}

/** Start of the day after: days with a clock change last 23 or 25 hours. */
export const nextDay = (t: number): number => dayStart(dayStart(t) + 26 * HOUR);

const two = (n: number): string => (n < 10 ? "0" : "") + n;

/** "17:30" */
export function clock(t: number): string {
  const d = new Date(t + ukOffset(t));
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

export const hourOf = (t: number): number => new Date(t + ukOffset(t)).getUTCHours();
export const weekday = (t: number): string => DOW[new Date(t + ukOffset(t)).getUTCDay()]!;

/** "45m", "3h20", "17h": how long until something. */
export function wait(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / MIN));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h >= 10 || m % 60 === 0 ? `${h}h` : `${h}h${two(m % 60)}`;
}

/** Appliance length in half-hours: "30m", "2h", "1.5h". */
export const length = (slots: number): string => (slots === 1 ? "30m" : `${slots / 2}h`);
