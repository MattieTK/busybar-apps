// Transport for London Unified API (keyless; an app_key raises the rate limit).
//   arrivals: GET /StopPoint/{naptan}/Arrivals             (~0.95 KB per prediction, streamed)
//             GET /Line/{lines}/Arrivals/{naptan}          (when the stop has a line filter)
//   search:   GET /StopPoint/Search?query=                 (~0.5 KB, names and bus stop codes)
//   status:   GET /Line/{lines}/Status                     (~1.3 KB per line)

import { getJson, qs } from "@shared/net";
import { ascii } from "@shared/text";
import { readUntil, streamArray } from "./stream.ts";
import type { Board, Departure, LineStatus, LineStyle, Provider, StopQuery } from "./provider.ts";

const API = "https://api.tfl.gov.uk";

// Official TfL line colours (Tube, Elizabeth line, DLR, the six Overground lines since 2024, Trams).
const LINES: Record<string, [string, string, string]> = {
  bakerloo: ["BAK", "#B36305", "#FFFFFF"],
  central: ["CEN", "#E32017", "#FFFFFF"],
  circle: ["CIR", "#FFD300", "#000000"],
  district: ["DIS", "#00782A", "#FFFFFF"],
  "hammersmith-city": ["H&C", "#F3A9BB", "#000000"],
  jubilee: ["JUB", "#A0A5A9", "#000000"],
  metropolitan: ["MET", "#9B0056", "#FFFFFF"],
  // Northern is black on the map; on LEDs black is "off", so it gets a white badge with black text.
  northern: ["NOR", "#E8E8E8", "#000000"],
  piccadilly: ["PIC", "#0019A8", "#FFFFFF"],
  victoria: ["VIC", "#0098D4", "#FFFFFF"],
  "waterloo-city": ["W&C", "#95CDBA", "#000000"],
  elizabeth: ["ELZ", "#6950A1", "#FFFFFF"],
  dlr: ["DLR", "#00A4A7", "#FFFFFF"],
  liberty: ["LIB", "#676767", "#FFFFFF"],
  lioness: ["LIO", "#F1B41C", "#000000"],
  mildmay: ["MIL", "#437EC1", "#FFFFFF"],
  suffragette: ["SUF", "#39B97A", "#000000"],
  weaver: ["WEA", "#972861", "#FFFFFF"],
  windrush: ["WIN", "#EF4D5E", "#FFFFFF"],
  tram: ["TRM", "#5FB526", "#000000"],
  "london-cable-car": ["IFS", "#E21836", "#FFFFFF"],
};
const RAIL_MODES = "tube,dlr,overground,elizabeth-line,tram";
const BUS_RED = "#DC241F";

// Names people type -> TfL line ids.
const NAMES: Record<string, string> = {
  "hammersmith & city": "hammersmith-city", "hammersmith and city": "hammersmith-city", "h&c": "hammersmith-city",
  "waterloo & city": "waterloo-city", "waterloo and city": "waterloo-city", "w&c": "waterloo-city",
  "elizabeth line": "elizabeth", "lizzy": "elizabeth", "trams": "tram", "cable car": "london-cable-car",
};

interface RawPrediction {
  id?: string; vehicleId?: string; lineId?: string; lineName?: string; stationName?: string; platformName?: string;
  direction?: string; destinationName?: string; towards?: string; timeToStation?: number; modeName?: string;
}
interface RawStatus { statusSeverity?: number; statusSeverityDescription?: string; reason?: string }
interface RawLine { id?: string; name?: string; lineStatuses?: RawStatus[] }

/** "Elephant & Castle Underground Station" -> "Elephant & Castle". */
export function tidyName(s: string): string {
  return ascii(s, "")
    .replace(/\s*\((?:H&C|Circle|District|Bakerloo|Central|Dist|Met|Piccadilly)[^)]*\)\s*/gi, " ")
    .replace(/\s+(Underground|DLR|Rail|Tram|Overground|Elizabeth line|Bus)?\s*Station$/i, "")
    .replace(/\s+Stop$/i, "")
    .replace(/\s+\(London\)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export class Tfl implements Provider {
  readonly name = "TfL";
  private readonly key: string;

  constructor(appKey: string) { this.key = appKey.trim(); }

  async resolve(query: string, lines: string[]): Promise<string | null> {
    const q = query.trim();
    // NaPTAN ids: 940GZZLUOXC, 910GSTFD, 490000173RG. Five digits is the code printed on a bus stop.
    if (/^\d{3}[0-9A-Z]{5,13}$/i.test(q)) return q.toUpperCase();
    let id = /^HUB[A-Z]{3}$/i.test(q) ? q.toUpperCase() : null;
    for (const modes of [RAIL_MODES, "bus"]) {
      if (id) break;
      const r = await getJson<{ matches?: Array<{ id?: string }> }>(`${API}/StopPoint/Search${qs({ query: q, modes, maxResults: 1, app_key: this.key || undefined })}`, undefined, 12000);
      id = r.matches?.[0]?.id ?? null;
    }
    return id && id.indexOf("HUB") === 0 ? this.hubStation(id, lines) : id;
  }

  /**
   * Interchanges (Victoria, Stratford...) are "hubs", which have no arrivals of their own. Picks the
   * station inside that serves `lines`, else the Tube, then the Elizabeth line and Overground, DLR, tram.
   */
  private async hubStation(hub: string, lines: string[]): Promise<string | null> {
    // The per-line groups come before "children", which is 100+ KB.
    const head = await readUntil(`${API}/StopPoint/${hub}${qs({ app_key: this.key || undefined })}`, '"children"');
    const group = /"stationAtcoCode":"(\w+)","lineIdentifier":\[([^\]]*)\]/g;
    const score: Record<string, number> = {};
    for (let m = group.exec(head); m; m = group.exec(head)) {
      const id = m[1]!;
      const served = m[2]!.replace(/"/g, "").split(",").filter((l) => LINES[l]);
      if (served.length === 0) continue; // buses and national rail
      const base = id.indexOf("940GZZLU") === 0 ? 3 : id.indexOf("910G") === 0 ? 2 : 1;
      score[id] = Math.max(score[id] ?? 0, base) + 10 * served.filter((l) => lines.indexOf(l) !== -1).length;
    }
    let best: string | null = null;
    for (const id in score) if (best === null || score[id]! > score[best]!) best = id;
    return best;
  }

  normaliseLine(s: string): string {
    const l = s.trim().toLowerCase();
    if (NAMES[l]) return NAMES[l]!;
    return l.replace(/\s+line$/, "").replace(/\s+/g, "-");
  }

  async departures(q: StopQuery): Promise<Board> {
    const path = q.lines.length ? `/Line/${q.lines.map(encodeURIComponent).join(",")}/Arrivals/${encodeURIComponent(q.stop)}` : `/StopPoint/${encodeURIComponent(q.stop)}/Arrivals`;
    const url = API + path + qs({ app_key: this.key || undefined });
    const now = Date.now();
    const seen: Record<string, true> = {};
    const list: Departure[] = [];
    let stopName = "";
    await streamArray(url, (raw) => {
      const p = raw as RawPrediction;
      if (typeof p.timeToStation !== "number" || !p.lineId) return;
      if (!stopName && p.stationName) stopName = tidyName(p.stationName);
      const dest = tidyName(p.destinationName || p.towards || "") || "Check front";
      const id = `${p.vehicleId || p.id}|${p.lineId}|${dest}`;
      if (seen[id]) return;
      seen[id] = true;
      const d: Departure = {
        id, line: p.lineId.toLowerCase(), at: now + p.timeToStation * 1000, destination: dest,
        platform: ascii(p.platformName ?? "", ""), direction: ascii(p.direction ?? "", ""),
      };
      // Keep a bounded, time-sorted list (insertion sort; it is short).
      let i = list.length;
      while (i > 0 && list[i - 1]!.at > d.at) i--;
      if (i < 40) { list.splice(i, 0, d); if (list.length > 40) list.pop(); }
    });
    return { stopName, departures: list };
  }

  async status(lines: string[]): Promise<LineStatus[]> {
    if (!lines.length) return [];
    const url = `${API}/Line/${lines.slice(0, 8).map(encodeURIComponent).join(",")}/Status${qs({ app_key: this.key || undefined })}`;
    const data = await getJson<RawLine[]>(url, undefined, 12000);
    return data.map((l) => {
      // Worst status first (TfL lists several when parts of a line differ).
      const st = (l.lineStatuses ?? []).slice().sort((a, b) => (a.statusSeverity ?? 10) - (b.statusSeverity ?? 10))[0] ?? {};
      const sev = st.statusSeverity ?? 10;
      const level: LineStatus["level"] = sev === 10 || sev === 18 ? "good" : sev === 20 ? "closed" : sev === 19 ? "info" : sev >= 7 || sev === 0 ? "minor" : "severe";
      return {
        line: (l.id ?? "").toLowerCase(),
        name: ascii(l.name ?? l.id ?? "?"),
        status: ascii(st.statusSeverityDescription ?? "Unknown"),
        level,
        reason: ascii(st.reason ?? "", "").replace(/^[A-Za-z&' ]+ Line: /, ""),
      };
    });
  }

  style(line: string): LineStyle {
    const l = LINES[line];
    if (l) return { label: l[0], bg: l[1] + "FF", fg: l[2] + "FF" };
    // Buses: route number on bus red ("25", "N25", "390"); unknown rail lines: grey.
    const isBus = /^[a-z]?\d{1,3}[a-z]?$/i.test(line) || /^(sl|x|ev|w|c|h|e|g|k|p|r|s|u|b)\d+$/i.test(line);
    return { label: line.toUpperCase().slice(0, 4), bg: (isBus ? BUS_RED : "#5A5A5A") + "FF", fg: "#FFFFFFFF" };
  }
}
