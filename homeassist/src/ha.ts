// Home Assistant REST API (https://developers.home-assistant.io/docs/api/rest/).
//   GET  /api/states/<entity_id>              one entity, ~0.5-2 KB
//   POST /api/services/<domain>/<service>     {"entity_id": "..."}
// Responses are reduced to the few attributes the screen uses as soon as they arrive.

import { HttpError, withTimeout } from "@shared/net";
import { ascii } from "@shared/text";

export interface HaConfig {
  base: string;
  token: string;
}

/** The parts of an entity state the app keeps. */
export interface Entity {
  id: string;
  domain: string;
  name: string;
  state: string;
  unit: string;
  deviceClass: string;
  /** Numeric extras: brightness (0-255), current_temperature, temperature (target), current_position, percentage, battery_level. */
  num: Record<string, number>;
  /** Short string extras: hvac_action, media_title, next_setting... */
  str: Record<string, string>;
  /** Unix ms of the last successful fetch, 0 = never. */
  fetched: number;
  /** "Not found", "Bad token"... per entity; empty when fine. */
  error: string;
  /** Service call in flight: the screen shows the predicted state dimmed. */
  pending: boolean;
}

const NUM_ATTRS = ["brightness", "current_temperature", "temperature", "target_temp_high", "target_temp_low", "current_position", "percentage", "battery_level"];
const STR_ATTRS = ["hvac_action", "media_title", "media_artist", "next_setting", "next_rising", "preset_mode"];

/** Folds units to ASCII: the degree sign is drawn as a pixel glyph, so "°C" becomes "C". */
function unitAscii(u: string): string {
  return ascii(u.replace(/°/g, "").replace(/µ/g, "u").replace(/³/g, "3").replace(/²/g, "2"), "");
}

export function blankEntity(id: string): Entity {
  const dot = id.indexOf(".");
  return { id, domain: dot > 0 ? id.slice(0, dot) : "", name: id, state: "", unit: "", deviceClass: "", num: {}, str: {}, fetched: 0, error: "", pending: false };
}

function headers(cfg: HaConfig, json = false): Record<string, string> {
  const h: Record<string, string> = { Authorization: `Bearer ${cfg.token}` };
  if (json) h["Content-Type"] = "application/json";
  return h;
}

interface StateDoc {
  entity_id?: string;
  state?: unknown;
  attributes?: Record<string, unknown>;
}

/** Fetches one entity into `e` (mutated in place). Throws HttpError / network errors. */
export async function fetchEntity(cfg: HaConfig, e: Entity): Promise<void> {
  const res = await withTimeout(fetch(`${cfg.base}/api/states/${encodeURIComponent(e.id)}`, { headers: headers(cfg) }), 8000, "Home Assistant");
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}`);
  const doc = (await res.json()) as StateDoc;
  const a = doc.attributes ?? {};
  e.state = typeof doc.state === "string" ? doc.state : String(doc.state ?? "");
  e.name = typeof a.friendly_name === "string" && a.friendly_name ? ascii(a.friendly_name, e.id) : e.id;
  e.unit = typeof a.unit_of_measurement === "string" ? unitAscii(a.unit_of_measurement) : "";
  e.deviceClass = typeof a.device_class === "string" ? a.device_class : "";
  e.num = {};
  for (const k of NUM_ATTRS) { const v = a[k]; if (typeof v === "number" && Number.isFinite(v)) e.num[k] = v; }
  e.str = {};
  for (const k of STR_ATTRS) { const v = a[k]; if (typeof v === "string" && v) e.str[k] = ascii(v, "").slice(0, 60); }
  e.fetched = Date.now();
  e.error = "";
}

/** Calls a service for one entity. The response (the changed states) is read and dropped. */
export async function callService(cfg: HaConfig, domain: string, service: string, entityId: string): Promise<void> {
  const res = await withTimeout(fetch(`${cfg.base}/api/services/${domain}/${service}`, {
    method: "POST", headers: headers(cfg, true), body: JSON.stringify({ entity_id: entityId }),
  }), 8000, "Home Assistant");
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}`);
  await res.text();
}
