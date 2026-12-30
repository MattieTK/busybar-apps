// Synthetic TfL predictions (field-for-field like /StopPoint/{id}/Arrivals) for emulator tests.
export function prediction(i, lineId, lineName, dest, platform, direction, secs, station = "Oxford Circus Underground Station") {
  return {
    $type: "Tfl.Api.Presentation.Entities.Prediction, Tfl.Api.Presentation.Entities",
    id: String(100000 + i), operationType: 1, vehicleId: String(200 + i), naptanId: "940GZZLUOXC",
    stationName: station, lineId, lineName, platformName: platform, direction, bearing: "",
    destinationNaptanId: "940GZZLUXXX", destinationName: dest, timestamp: new Date().toISOString(),
    timeToStation: secs, currentLocation: "Between \"Warren Street\" and Oxford Circus", towards: dest.replace(/ Underground Station$/, ""),
    expectedArrival: new Date(Date.now() + secs * 1000).toISOString(), timeToLive: new Date(Date.now() + secs * 1000).toISOString(), modeName: "tube",
    timing: { $type: "Tfl.Api.Presentation.Entities.PredictionTiming, Tfl.Api.Presentation.Entities", countdownServerAdjustment: "00:00:00", source: "0001-01-01T00:00:00", insert: "0001-01-01T00:00:00", read: new Date().toISOString(), sent: new Date().toISOString(), received: "0001-01-01T00:00:00" },
  };
}

/** A rush-hour Oxford Circus: ~90 predictions (~90 KB), incl. non-ASCII and escaped quotes. */
export function rushHour() {
  const out = [];
  let i = 0;
  const add = (line, name, dest, plat, dir, every, offset, n) => { for (let k = 0; k < n; k++) out.push(prediction(i++, line, name, dest, plat, dir, offset + k * every)); };
  add("victoria", "Victoria", "Brixton Underground Station", "Southbound - Platform 5", "outbound", 110, 30, 15);
  add("victoria", "Victoria", "Walthamstow Central Underground Station", "Northbound - Platform 6", "inbound", 115, 70, 15);
  add("central", "Central", "Ealing Broadway Underground Station", "Westbound - Platform 1", "outbound", 150, 200, 12);
  add("central", "Central", "Epping Underground Station", "Eastbound - Platform 2", "inbound", 140, 15, 12);
  add("bakerloo", "Bakerloo", "Elephant & Castle Underground Station", "Southbound - Platform 3", "inbound", 180, 250, 10);
  add("bakerloo", "Bakerloo", "Harrow & Wealdstone Underground Station", "Northbound - Platform 4", "outbound", 200, 400, 10);
  out.push(prediction(i++, "central", "Central", "Hainault via Newbury Park Underground Station", "Eastbound - Platform 2", "inbound", 1500));
  out.push(prediction(i++, "central", "Central", "Notre-Dame-des-Champs Ëxtra Lóng Destination Name", "Westbound - Platform 1", "outbound", 1700));
  // Shuffle like TfL (unsorted).
  for (let k = out.length - 1; k > 0; k--) { const j = (k * 7919) % (k + 1); [out[k], out[j]] = [out[j], out[k]]; }
  return out;
}

/** Serve a JSON body as a stream of small chunks (exercises chunk-boundary handling). */
export function chunked(obj, size = 37) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let off = 0;
  const stream = new ReadableStream({ pull(c) { if (off >= bytes.length) { c.close(); return; } c.enqueue(bytes.slice(off, off + size)); off += size; } });
  return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
}

export function status(ids, overrides = {}) {
  const names = { victoria: "Victoria", central: "Central", bakerloo: "Bakerloo", "25": "25", elizabeth: "Elizabeth line" };
  return ids.map((id) => ({ id, name: names[id] ?? id, lineStatuses: [overrides[id] ?? { statusSeverity: 10, statusSeverityDescription: "Good Service" }] }));
}
