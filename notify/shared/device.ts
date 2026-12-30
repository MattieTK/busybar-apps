// The device's HTTP API. Everything the app sends to the BUSY Bar goes through here.

/** Fonts the display accepts. */
export type DeviceFont =
  | "tiny"
  | "small"
  | "normal"
  | "condensed"
  | "bold"
  | "large"
  | "extra_large"
  | "global"
  | "superscript";

/** Fields every display element carries. */
interface Placed {
  /** Unique identifier; the device replaces an element with the same id. */
  id: string;
  /** Top-left corner, in screen pixels. */
  x: number;
  y: number;
  z_index?: number;
  display?: "front" | "back";
}

export interface TextElement extends Placed {
  type: "text";
  text: string;
  font: DeviceFont;
  /** #RRGGBBAA. */
  color?: string;
  /** Clips the text, and the box it scrolls in. */
  width?: number;
  scroll_rate?: number;
  scroll_start_delay?: number;
  scroll_repeat_delay?: number;
}

export interface ImageElement extends Placed {
  type: "image";
  /** Path to the asset, relative to the app's `images/` directory. */
  path?: string;
  stock_path?: string;
  /** 0–100. */
  opacity?: number;
}

export interface AnimationElement extends Placed {
  type: "animation";
  path?: string;
  stock_path?: string;
  loop?: boolean;
  await_previous_end?: boolean;
  section?: string;
  opacity?: number;
}

export interface RectangleElement extends Placed {
  type: "rectangle";
  width: number;
  height: number;
  radius?: number;
  fill?: "none" | "solid" | "gradient_h" | "gradient_v";
  fill_colors?: string[];
  border_width?: number;
  border_color?: string;
}

export interface XpmBitmapElement extends Placed {
  type: "xpmbitmap";
  /** XPM2 source, "! XPM2" signature line included. */
  data: string;
  opacity?: number;
}

export type DisplayElement =
  | TextElement
  | ImageElement
  | AnimationElement
  | RectangleElement
  | XpmBitmapElement;

export interface DrawRequest {
  application_name: string;
  /** 1–100. Since API 28 another app's drawing is only replaced by a strictly higher priority; equal gets a 409. */
  priority?: number;
  elements: DisplayElement[];
}

export interface ClearRequest {
  application_name?: string;
  element_ids?: string[];
}

export interface AppSettingsDocument {
  version: number;
  /** Keyed by field id. */
  values: Record<string, unknown>;
}

export type WifiState =
  | "unknown"
  | "disconnected"
  | "connected"
  | "connecting"
  | "disconnecting"
  | "reconnecting";


/** Device address, set at build time with `busy-cli build --addr`. */
const addr = __BUSY_ADDR__;
const API = `${/^https?:\/\//i.test(addr) ? addr : `http://${addr}`}/api`;

async function call(path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, init);

  if (!res.ok) {
    throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
  }

  return res;
}

/** Requests sent but not answered yet. */
let inFlight = 0;

const REPLY_TIMEOUT_MS = 5000;

/** Run after every request settles, so the app can send what it held back. Gets the error, if any. */
let onSettled: ((error: string | undefined) => void) | undefined;

export function whenSettled(fn: (error: string | undefined) => void) {
  onSettled = fn;
}

/** How many requests are waiting for the device to answer. */
export function outstanding(): number {
  return inFlight;
}

/**
 * Hands a request to the device without waiting for the reply.
 *
 * The device takes far longer to answer than a frame takes to build, so the app does not sit on
 * it: it hands the body over and returns. `outstanding` lets the app keep only as much in flight
 * as the device can actually work through.
 */
function send(label: string, method: string, body: string): void {
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const settled = (error: string | undefined) => {
    if (done) {
      return;
    }

    done = true;
    clearTimeout(timer);

    inFlight--;
    if (onSettled !== undefined) onSettled(error === undefined ? undefined : `${label} failed: ${error}`);
  };

  timer = setTimeout(() => settled(`no reply in ${REPLY_TIMEOUT_MS} ms`), REPLY_TIMEOUT_MS);

  fetch(`${API}/display/draw`, {
    method,
    headers: { "Content-Type": "application/json" },
    body,
  }).then(
    (res) => settled(res.ok ? undefined : `HTTP ${res.status}`),
    (err) => settled(err instanceof Error ? err.message : String(err)),
  );
}

/** Draws elements. Only what changed since the last frame should be sent. */
export function displayDraw(request: DrawRequest): void {
  const body = JSON.stringify(request);
  inFlight++;
  send("draw", "POST", body);
}

/** Removes elements by id. */
export function displayClear(request: ClearRequest): void {
  const body = JSON.stringify(request);
  inFlight++;
  send("clear", "DELETE", body);
}

export async function getWifiState(): Promise<WifiState> {
  const res = await call("/wifi/status");
  return ((await res.json()) as { state?: WifiState }).state ?? "unknown";
}

export async function getAppSettings(appId: string): Promise<AppSettingsDocument> {
  const res = await call(`/apps/settings?app_id=${encodeURIComponent(appId)}`);
  return (await res.json()) as AppSettingsDocument;
}

/** The bar's IPv4 address on Wi-Fi, or "" when it is not connected. */
export async function getWifiAddress(): Promise<string> {
  const res = await call("/wifi/status");
  const s = (await res.json()) as { state?: WifiState; ip_config?: { address?: string } };
  return s.state === "connected" ? (s.ip_config?.address ?? "") : "";
}

/** Who may use the bar's web page and HTTP API over Wi-Fi. */
export async function getAccessMode(): Promise<"disabled" | "enabled" | "key"> {
  const res = await call("/access");
  return ((await res.json()) as { mode: "disabled" | "enabled" | "key" }).mode;
}

// ---------------------------------------------------------------------------------------------
// Additions for the app kit (busybar-apps/kit). Same endpoints as above: only the JS-app allowlist.

export interface PlayAudioRequest {
  application_name: string;
  /** Relative to the app root, e.g. "sounds/ping.snd". */
  path?: string;
  /** Firmware stock sound. */
  stock_path?: string;
}

/** Plays a sound; failures are logged, never thrown. */
export function playAudio(request: PlayAudioRequest): void {
  fetch(`${API}/audio/play`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) })
    .then((res) => { if (!res.ok) console.error(`${request.application_name}: audio ${res.status}`); })
    .catch((err) => console.error(`${request.application_name}: audio failed: ${err instanceof Error ? err.message : String(err)}`));
}

/** Local time and offset as the device sees it, e.g. "2026-11-02T01:02:09+00:00". */
export async function getDeviceTime(): Promise<{ timestamp: string }> {
  const res = await call("/time");
  return (await res.json()) as { timestamp: string };
}

/** Reads a file from the app's sandboxed storage (/ext/data/...). Returns null when missing. */
export async function storageRead(path: string): Promise<string | null> {
  const res = await fetch(`${API}/storage/read?path=${encodeURIComponent(path)}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`storage/read: HTTP ${res.status}`);
  return await res.text();
}

/** Writes a file to the app's sandboxed storage (/ext/data/...). */
export async function storageWrite(path: string, body: string): Promise<void> {
  await call(`/storage/write?path=${encodeURIComponent(path)}`, { method: "POST", body });
}
