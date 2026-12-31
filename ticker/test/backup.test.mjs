// Tests for the CNBC stand-in, run with plain node (>= 22.18 strips TS types):
//   node test/backup.test.mjs          the logic
//   node test/backup.test.mjs --live   also compare real prices at Yahoo and CNBC, market by market
import assert from "node:assert/strict";
import { cnbcPrice, cnbcSymbol, continueLine } from "../src/backup.ts";

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("ok", name); };
const answer = (q) => ({ FormattedQuoteResult: { FormattedQuote: [q] } });

const PAIRS = { AAPL: "AAPL", "^GSPC": ".SPX", "^DJI": ".DJI", "^N225": ".N225", "BRK-B": "BRK.B", "VOD.L": "VOD-GB", "SAP.DE": "SAP-DE", "MC.PA": "MC-FR", "ASML.AS": "ASML-NL",
  "ENI.MI": "ENI-IT", "NESN.SW": "NESN-CH", "SHOP.TO": "SHOP-CA", "SAN.MC": "SAN-ES", "BHP.AX": "BHP-AU", "7203.T": "7203.T-JP", "0700.HK": "700-HK" };

await test("translates symbols", () => { for (const y in PAIRS) assert.equal(cnbcSymbol(y), PAIRS[y]); assert.equal(cnbcSymbol("aapl"), "AAPL"); });
await test("no guess for anything else", () => {
  for (const y of ["BTC-USD", "EURUSD=X", "GC=F", "^XYZ", "005930.KS", "ABC.XX", "", "A B", "AAPL&x=1"]) assert.equal(cnbcSymbol(y), undefined, y);
});
await test("price and change", () => {
  assert.deepEqual(cnbcPrice(answer({ code: 0, last: "7,331.44", change: "-61.96", currencyCode: "USD" })), { price: 7331.44, prev: 7331.44 + 61.96, currency: "usd" });
  assert.deepEqual(cnbcPrice(answer({ code: 0, last: "10.5", change: "+0.5", currencyCode: "GBp" })), { price: 10.5, prev: 10, currency: "gbp" });
  assert.equal(cnbcPrice(answer({ code: 0, last: "5.00", change: "UNCH" })).prev, 5);
});
await test("ignores a previous close that is already today's", () => {
  const p = cnbcPrice(answer({ code: 0, last: "2,645.175", change: "-41.155", previous_day_closing: "2,645.175" }));
  assert.ok(Math.abs(p.prev - 2686.33) < 1e-6);
});
await test("unknown symbols and broken answers", () => {
  for (const a of [{}, answer({ code: 1 }), answer({ code: 0 }), answer({ code: 0, last: "", change: "1" }), answer({ code: 0, last: "5" }), { FormattedQuoteResult: {} }]) assert.equal(cnbcPrice(a), undefined);
});
await test("continues the day's line, never yesterday's", () => {
  assert.deepEqual(continueLine({ prev: 100, spark: [100, 101] }, { price: 102, prev: 100.01, currency: "usd" }), [100, 101, 102]);
  assert.deepEqual(continueLine({ prev: 100, spark: [100, 101] }, { price: 102, prev: 101, currency: "usd" }), []);
  assert.deepEqual(continueLine(undefined, { price: 102, prev: 101, currency: "usd" }), []);
});
if (process.argv.includes("--live")) await test("same price at Yahoo and CNBC", async () => {
  const get = async (u) => (await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (BUSY Bar Ticker)" }, signal: AbortSignal.timeout(15000) })).json();
  await Promise.all(Object.keys(PAIRS).map(async (y) => {
    const [a, b] = await Promise.all([get(`https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=1d&interval=15m`), get(`https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?requestMethod=itv&noform=1&output=json&symbols=${PAIRS[y]}`)]);
    const yp = a.chart.result[0].meta.regularMarketPrice, cp = cnbcPrice(b).price;
    assert.ok(Math.abs(yp - cp) / yp < 0.01, `${y}: ${yp} / ${cp}`);
  }));
});
console.log(`${n} passed`);
