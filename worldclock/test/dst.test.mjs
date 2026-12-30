// DST / offset tests for src/zones.ts, run with plain node (>= 22.18 strips TS types):
//   node test/dst.test.mjs
// 1. Exact transition instants for every rule (2026), checked one minute either side.
// 2. A sweep of every city, every 30 minutes from 2025 to 2029, against node's IANA database (Intl),
//    which the device does not have.
import { CITIES, offsetOf, isDst, sunElevation, formatOffset, localTime } from "../src/zones.ts";

let fails = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log("FAIL", msg); } };
const city = (id) => CITIES.find((c) => c.id === id);
const MIN = 60_000;

// [city, transition UTC instant, offset just before, offset just after]
const transitions = [
  ["new_york", "2026-03-08T07:00Z", -300, -240], ["new_york", "2026-11-01T06:00Z", -240, -300],
  ["san_francisco", "2026-03-08T10:00Z", -480, -420], ["san_francisco", "2026-11-01T09:00Z", -420, -480],
  ["st_johns", "2026-03-08T05:30Z", -210, -150], ["st_johns", "2026-11-01T04:30Z", -150, -210],
  ["london", "2026-03-29T01:00Z", 0, 60], ["london", "2026-10-25T01:00Z", 60, 0],
  ["berlin", "2026-03-29T01:00Z", 60, 120], ["athens", "2026-10-25T01:00Z", 180, 120],
  ["sydney", "2026-04-04T16:00Z", 660, 600], ["sydney", "2026-10-03T16:00Z", 600, 660],
  ["adelaide", "2026-04-04T16:30Z", 630, 570], ["adelaide", "2026-10-03T16:30Z", 570, 630],
  ["auckland", "2026-04-04T14:00Z", 780, 720], ["auckland", "2026-09-26T14:00Z", 720, 780],
  ["santiago", "2026-04-05T03:00Z", -180, -240], ["santiago", "2026-09-06T04:00Z", -240, -180],
  ["cairo", "2026-04-23T22:00Z", 120, 180], ["cairo", "2026-10-29T21:00Z", 180, 120],
];
for (const [id, iso, before, after] of transitions) {
  const t = Date.parse(iso.replace("Z", ":00Z"));
  const c = city(id);
  ok(offsetOf(c, t - MIN) === before, `${id} 1 min before ${iso}: got ${offsetOf(c, t - MIN)}, want ${before}`);
  ok(offsetOf(c, t) === after, `${id} at ${iso}: got ${offsetOf(c, t)}, want ${after}`);
}

// Half/quarter-hour zones.
const t0 = Date.parse("2026-11-02T12:00:00Z");
ok(formatOffset(offsetOf(city("mumbai"), t0)) === "+5:30", "Mumbai +5:30");
ok(formatOffset(offsetOf(city("kathmandu"), t0)) === "+5:45", "Kathmandu +5:45");
ok(formatOffset(offsetOf(city("adelaide"), t0)) === "+10:30", "Adelaide +10:30 in November (DST)");
const lt = localTime(city("kathmandu"), t0);
ok(lt.h === 17 && lt.mi === 45, "Kathmandu 12:00Z -> 17:45");

// IANA sweep.
const IANA = {
  honolulu: "Pacific/Honolulu", anchorage: "America/Anchorage", san_francisco: "America/Los_Angeles", denver: "America/Denver",
  chicago: "America/Chicago", mexico_city: "America/Mexico_City", new_york: "America/New_York", santiago: "America/Santiago",
  st_johns: "America/St_Johns", sao_paulo: "America/Sao_Paulo", utc: "UTC", london: "Europe/London", lagos: "Africa/Lagos",
  berlin: "Europe/Berlin", athens: "Europe/Athens", cairo: "Africa/Cairo", johannesburg: "Africa/Johannesburg",
  istanbul: "Europe/Istanbul", moscow: "Europe/Moscow", nairobi: "Africa/Nairobi", dubai: "Asia/Dubai", mumbai: "Asia/Kolkata",
  kathmandu: "Asia/Kathmandu", bangkok: "Asia/Bangkok", singapore: "Asia/Singapore", shanghai: "Asia/Shanghai",
  tokyo: "Asia/Tokyo", adelaide: "Australia/Adelaide", sydney: "Australia/Sydney", auckland: "Pacific/Auckland",
};
function ianaOffset(tz, t) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(t / MIN) * MIN) / MIN);
}
const mismatches = {};
for (const c of CITIES) {
  ok(IANA[c.id], `IANA zone for ${c.id}`);
  for (let t = Date.parse("2025-01-01T00:00:00Z"); t < Date.parse("2029-01-01T00:00:00Z"); t += 30 * MIN) {
    const want = ianaOffset(IANA[c.id], t), got = offsetOf(c, t);
    checks++;
    if (want !== got) { fails++; (mismatches[c.id] ??= []).push(`${new Date(t).toISOString()} got ${got} want ${want}`); }
  }
}
for (const [id, list] of Object.entries(mismatches)) console.log(`FAIL ${id}: ${list.length} mismatches, first ${list[0]}`);

// Sun sanity: London noon in June is high, midnight is below the horizon; Sydney opposite seasons.
ok(sunElevation(51.5, -0.1, Date.parse("2026-06-21T12:00:00Z")) > 55, "London June noon sun > 55 deg");
ok(sunElevation(51.5, -0.1, Date.parse("2026-06-21T00:00:00Z")) < -10, "London June midnight below horizon");
ok(sunElevation(-33.9, 151.2, Date.parse("2026-06-21T02:00:00Z")) < 35, "Sydney June noon sun low (< 35 deg)");
ok(!isDst("none", 330, Date.now()), "rule none never DST");

console.log(`${checks} checks, ${fails} failures`);
process.exit(fails ? 1 : 0);
