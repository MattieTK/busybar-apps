// Tests for the time and price logic, run with plain node (>= 22.18 strips TS types):
//   node test/plan.test.mjs
// UK time is checked against node's own time zone database, which the bar does not have.
import assert from "node:assert/strict";
import { clock, dayStart, length, nextDay, ukOffset, wait, weekday } from "../src/time.ts";
import { eachObject, SLOT, Slots } from "../src/tariff.ts";
import { best, endOf, levelOf, pence, priceAt, stats } from "../src/plan.ts";

const H = 3_600_000;
let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok", name); };

test("UK clock, weekday and midnight for every half-hour of 2026-2029", () => {
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", day: "numeric" });
  let day = "", start = 0;
  for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2030, 0, 1); t += SLOT) {
    const p = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, x.value]));
    if (p.day !== day) { if (day) assert.equal(nextDay(start), t); day = p.day; start = t; }
    assert.equal(clock(t), `${p.hour}:${p.minute}`);
    assert.equal(weekday(t), p.weekday);
    assert.equal(dayStart(t), start, new Date(t).toISOString());
  }
});
test("clock changes: 23 and 25 hour days", () => {
  const spring = Date.UTC(2027, 2, 28, 12), autumn = Date.UTC(2027, 9, 31, 12);
  assert.equal(nextDay(spring) - dayStart(spring), 23 * H);
  assert.equal(nextDay(autumn) - dayStart(autumn), 25 * H);
  assert.equal(ukOffset(Date.UTC(2027, 2, 28, 1) - 1), 0);
  assert.equal(ukOffset(Date.UTC(2027, 2, 28, 1)), H);
});
test("waits and lengths", () => {
  assert.deepEqual([1, 59, 60, 61, 200, 599, 601, 1000].map((m) => wait(m * 60_000)), ["1m", "59m", "1h", "1h01", "3h20", "9h59", "10h", "16h"]);
  assert.deepEqual([1, 2, 3, 16].map(length), ["30m", "1h", "1.5h", "8h"]);
});

const iso = (slot) => new Date(slot * SLOT).toISOString();
const rate = (from, to, v, method = null) => ({ value_inc_vat: v, valid_from: iso(from), valid_to: to === null ? null : iso(to), payment_method: method });
const S0 = 1_000_000;
const toSlots = (rates, first) => { const s = new Slots(first); for (const r of rates) s.add(r); return s.prices; };

test("rates to half-hours: any order, long periods, open ends, gaps, payment methods", () => {
  const d = toSlots([rate(S0 + 6, S0 + 8, 3), rate(S0 - 4, S0 + 2, 1), rate(S0 + 2, S0 + 4, 2), rate(S0, S0 + 8, 99, "NON_DIRECT_DEBIT")], S0);
  assert.deepEqual(d.p, [1, 1, 2, 2, null, null, 3, 3]);
  assert.equal(endOf(d), S0 + 8);
  assert.equal(priceAt(d, S0 - 1), null);
  assert.equal(priceAt(d, S0 + 8), null);
  assert.equal(toSlots([rate(S0, null, 5)], S0).p.length, 98);
  assert.equal(toSlots([rate(S0 - 9, S0 - 3, 5)], S0).p.length, 0);
});
test("best window: brute force on random prices, both directions", () => {
  for (let round = 0; round < 400; round++) {
    const p = Array.from({ length: 5 + Math.floor(Math.random() * 60) }, () => (Math.random() < 0.03 ? null : Math.round(Math.random() * 400) / 10 - 5));
    const d = { start: S0, p }, len = 1 + Math.floor(Math.random() * 8), from = S0 + Math.floor(Math.random() * 5);
    for (const high of [false, true]) {
      let want = null;
      for (let i = from - S0; i + len <= p.length; i++) {
        const w = p.slice(i, i + len);
        if (w.includes(null)) continue;
        const avg = w.reduce((a, b) => a + b, 0) / len;
        if (want === null || (high ? avg > want + 1e-9 : avg < want - 1e-9)) want = avg;
      }
      const got = best(d, from, len, high);
      assert.equal(got === null, want === null);
      if (got) { assert.ok(Math.abs(got.avg - want) < 1e-9); assert.ok(got.from >= from && got.from + len <= endOf(d)); }
    }
  }
});
test("equal prices: the earliest start wins", () => assert.equal(best({ start: S0, p: Array(40).fill(0.1) }, S0 + 3, 7, false).from, S0 + 3));
test("day in numbers", () => {
  const d = { start: S0, p: [10, null, -2, 30, 6] };
  assert.deepEqual(stats(d, S0, S0 + 5), { low: -2, lowAt: S0 + 2, high: 30, highAt: S0 + 3, avg: 11 });
  assert.equal(stats(d, S0 + 9, S0 + 20), null);
});
test("levels", () => {
  const s = { export: false, cheap: 15, dear: 35 };
  assert.deepEqual([-1, 0, 0.1, 14.9, 15, 24.9, 25, 34.9, 35].map((v) => levelOf(v, s)), ["free", "free", "cheap", "cheap", "fair", "fair", "high", "high", "dear"]);
  assert.equal(levelOf(20, { export: false, cheap: 20, dear: 10 }), "fair"); // settings the wrong way round
  assert.deepEqual([22, 15, 9, 3, -1].map((v) => levelOf(v, { ...s, export: true })), ["cheap", "fair", "high", "dear", "dear"]);
});
test("pence", () => assert.deepEqual([13.94, -4.83, -0.04, 0, 99.95, 99.94, 101.2, -12.5].map(pence), ["13.9", "-4.8", "0.0", "0.0", "100", "99.9", "101", "-12.5"]));
for (const count of [0, 1, 7, 100]) {
  const results = Array.from({ length: count }, (_, i) => ({ ...rate(S0 + i, S0 + i + 1, i / 7), value_exc_vat: i }));
  const seen = [];
  await eachObject(new TextEncoder().encode(JSON.stringify({ count, next: null, results })), (o) => seen.push(o));
  // Without any rate, the innermost object is the document itself.
  assert.deepEqual(count ? seen : seen[0].results, results);
}
console.log("ok JSON in slices", ++n);
console.log(`${n} tests passed`);
