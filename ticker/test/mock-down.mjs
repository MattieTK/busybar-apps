// Price sources that fail. MOCK=first (Yahoo's first address is down) | yahoo (both are) | later (both fail after the
// first round) | part (only BTC-USD fails after its first answer)
// | limit (Yahoo says 429) | unknown (Yahoo knows no symbol) | all (nothing answers). Everything else is real.
const mode = process.env.MOCK ?? "yahoo";
let asked = 0;
export default (url) => {
  const host = new URL(url).hostname, yahoo = /yahoo/.test(host);
  const down = mode === "all" || (yahoo && (mode === "yahoo" || (mode === "first" && host.startsWith("query1")) || (mode === "later" && asked++ >= 3)));
  if (mode === "part" && /BTC-USD/.test(url) && asked++ >= 1) { console.error("[mock] BTC-USD down"); throw new Error("fetch failed"); }
  if (down) { console.error(`[mock] ${host} down`); throw new Error("fetch failed"); }
  if (yahoo && mode === "limit") return new Response("Too Many Requests", { status: 429 });
  if (yahoo && mode === "unknown") return new Response('{"chart":{"result":null,"error":{"code":"Not Found","description":"No data found"}}}', { status: 404 });
  console.error(`[mock] ${host} real`);
  return null;
};
