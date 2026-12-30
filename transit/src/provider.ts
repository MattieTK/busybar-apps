// What the screen needs from a transit data source. TfL is the only provider today; another city
// (e.g. a GTFS-realtime proxy, Transport for NSW, MTA) would implement the same interface and be
// picked by a "provider" setting in main.ts.

export interface Departure {
  /** Stable id for de-duplication (vehicle + line + destination). */
  id: string;
  line: string;
  /** Unix ms of the predicted departure, on the device clock (counts down locally). */
  at: number;
  destination: string;
  /** Platform / stop letter / direction words, used by the "towards" filter. */
  platform: string;
  direction: string;
}

export interface Board {
  /** Human stop name when the provider knows it, e.g. "Oxford Circus". */
  stopName: string;
  departures: Departure[];
}

export interface LineStatus {
  line: string;
  name: string;
  /** "Good Service", "Minor Delays"... */
  status: string;
  level: "good" | "minor" | "severe" | "closed" | "info";
  reason: string;
}

export interface LineStyle {
  label: string;
  bg: string;
  fg: string;
}

export interface StopQuery {
  stop: string;
  lines: string[];
}

export interface Provider {
  name: string;
  /**
   * Turns what someone typed (a station name, the code on a bus stop, an id) into a stop id.
   * `lines` picks the right platforms at an interchange. Null when nothing matches.
   */
  resolve(query: string, lines: string[]): Promise<string | null>;
  normaliseLine(s: string): string;
  departures(q: StopQuery): Promise<Board>;
  status(lines: string[]): Promise<LineStatus[]>;
  style(line: string): LineStyle;
}
