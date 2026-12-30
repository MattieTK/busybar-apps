// Reads the app's settings (GET /api/apps/settings?app_id=<id>). Apps can read but not write them.
// People edit switches, numbers and lists on the bar; text, colours and times only in the bar's web
// page (http://<bar ip> > Apps) or over the HTTP API. See setup.ts for pointing them there.

import { getAppSettings } from "./device";
import type { Lifecycle } from "./lifecycle";

export type Values = Record<string, unknown>;

const WATCH_MS = 4000;

/** What the app is running with, to notice edits. */
let loaded: string | undefined;

export async function loadSettings<T extends Values>(appId: string, defaults: T): Promise<T> {
  try {
    const doc = await getAppSettings(appId);
    loaded = JSON.stringify(doc.values);
    return { ...defaults, ...(doc.values as Partial<T>) };
  } catch (err) {
    console.error(`${appId}: settings unavailable (${err instanceof Error ? err.message : String(err)}), using defaults`);
    loaded = undefined;
    return defaults;
  }
}

/** Calls `onChange` once when the saved settings differ from the ones last loaded. */
export function watchSettings(app: Lifecycle, appId: string, onChange: () => void): void {
  let busy = false;
  const timer = app.interval(() => {
    if (busy) return;
    busy = true;
    getAppSettings(appId).then((doc) => {
      busy = false;
      if (app.stopped || JSON.stringify(doc.values) === loaded) return;
      app.clearInterval(timer);
      console.log(`${appId}: settings changed, restarting`);
      onChange();
    }, () => { busy = false; }); // the bar is busy: look again next time
  }, WATCH_MS);
}

export const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
export const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
export const bool = (v: unknown, d = false): boolean => (typeof v === "boolean" ? v : d);
