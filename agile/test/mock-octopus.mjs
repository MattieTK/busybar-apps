// Fake Octopus Energy for the emulator, with prices around the real current time.
//   node emulator/emu.mjs agile --mock agile/test/mock-octopus.mjs
// MOCK=negative | morning (tomorrow not out yet) | flat | none | 404 | 500 | slow; default: a normal evening.
const SLOT = 1_800_000, DAY = 48;
const mode = process.env.MOCK ?? "normal";
const shape = [14, 12, 11, 10, 9, 8, 7, 6, 6, 7, 9, 12, 16, 20, 24, 26, 25, 23, 21, 19, 17, 15, 14, 13, 13, 14, 15, 17, 19, 22, 26, 31, 41, 44, 47, 46, 43, 39, 29, 27, 25, 24, 22, 21, 19, 18, 17, 15];

export default async function mock(url) {
  if (mode === "slow") await new Promise((r) => setTimeout(r, 3000));
  const u = new URL(url);
  if (u.hostname !== "api.octopus.energy") return null;
  if (u.pathname.includes("grid-supply-points")) {
    const found = { "SW1A 1AA": ["_C"], OX1: ["_E", "_H"], EH1: ["_N"] }[u.searchParams.get("postcode")] ?? [];
    return { count: found.length, results: found.map((group_id) => ({ group_id })) };
  }
  if (mode === "404" || !/AGILE/.test(u.pathname)) return new Response('{"detail":"No EnergyProduct matches the given query."}', { status: 404 });
  if (mode === "500") return new Response("oops", { status: 500 });
  const now = Math.floor(Date.now() / SLOT), first = Date.parse(u.searchParams.get("period_from")) / SLOT;
  const last = mode === "morning" ? now + 14 : mode === "none" ? now - 1 : first + DAY + 46;
  const results = [];
  for (let s = first; s < last; s++) {
    let v = shape[(s - first) % DAY];
    if (mode === "flat") v = 24.5;
    if (mode === "negative") v = s - now >= 0 && s - now < 3 ? -4.83 + (s - now) : v - 11;
    if (u.pathname.includes("OUTGOING")) v = v * 0.55;
    results.push({ value_exc_vat: v, value_inc_vat: v, valid_from: new Date(s * SLOT).toISOString().replace(".000", ""), valid_to: new Date((s + 1) * SLOT).toISOString().replace(".000", ""), payment_method: null });
  }
  return { count: results.length, next: null, previous: null, results: results.reverse() };
}
