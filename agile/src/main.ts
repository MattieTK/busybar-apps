// Agile Prices: what electricity costs now and next on Octopus Agile, and when it is cheapest.
//
//   now     NOW        17:00     best    BEST 2H   in 3h20     day    TODAY   avg 18.2
//           13.9p    ^  21.0             02:30        1.7p            1.2         39.7
//
// Behind the numbers: every half-hour from now to the last published one, in the colour of its price.
//
// OK: next view · Back: quit
// Wheel: step through the half-hours / how long the appliance runs / today or tomorrow
// Start: remind me at the time on screen (again: cancel)

import manifest from "./appmeta/manifest.json";
import { playAudio } from "@shared/device";
import type { Frame } from "@shared/frame";
import { Lifecycle } from "@shared/lifecycle";
import { toast as drawToast } from "@shared/look";
import { Screen } from "@shared/screen";
import { bool, loadSettings, num, str, watchSettings } from "@shared/settings";
import { ascii } from "@shared/text";
import { loading, message } from "@shared/ui";
import { drawBack } from "./back.ts";
import { drawFront, drawReminder } from "./front.ts";
import { best, endOf, levelOf, priceAt } from "./plan.ts";
import { COLOR, LENGTHS, VIEWS, type Reminder, type State, type View } from "./state.ts";
import { fetchPrices, PRODUCTS, regionOf, SLOT, UserError, type Prices } from "./tariff.ts";
import { clock, dayStart, HOUR, MIN } from "./time.ts";

const APP = manifest.id;
const DEFAULTS = { region: "C", postcode: "", tariff: "import", cheap: 15, dear: 35, alert: "negative", chime: false, product: "" };

/** After this long without the wheel, the "now" view returns to now. */
const RETURN_MS = 20_000;
/** A reminder stays up this long. */
const RING_MS = 5 * MIN;

let state: State | null = null;
let error = "";
/** `error` needs the user: a wrong postcode or product code. */
let fixable = false;
let toast = "";
/** The wheel is moving: the back display's chart waits until it rests. */
let turning = false;
let ringing: Reminder | null = null;

// ------------------------------------------------------------------------------------ storage
function read<T>(key: string): T | null {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null; } catch { return null; }
}
function write(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { console.error(`${APP}: ${String(err)}`); }
}

// ------------------------------------------------------------------------------------ screen
function draw(f: Frame): void {
  const s = state;
  if (s && ringing) { drawReminder(f, s, ringing); return; }
  if (!s || priceAt(s.prices, s.now) === null) {
    if (!error) loading(f, "Agile prices");
    else if (fixable) message(f, error, "Change it in the app's settings");
    else message(f, "No prices", error);
    return;
  }
  drawFront(f, s);
  drawBack(f, s, turning);
  drawToast(f, toast);
}

/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  state = null;
  error = "";
  fixable = false;
  toast = "";
  turning = false;
  ringing = null;
}

function main(): void {
  const screen = new Screen(APP, draw);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let returnTimer: ReturnType<typeof setTimeout> | undefined;
  let restTimer: ReturnType<typeof setTimeout> | undefined;
  let ringTimer: ReturnType<typeof setTimeout> | undefined;
  let fetchTimer: ReturnType<typeof setTimeout> | undefined;
  let settings = DEFAULTS;
  let region = "";
  let busy = false;

  const flash = (text: string) => {
    toast = text;
    app.clearTimeout(toastTimer);
    toastTimer = app.timeout(() => { toast = ""; screen.paint(); }, 1500);
    screen.paint();
  };

  const findBest = (s: State) => { s.best = best(s.prices, s.now, LENGTHS[s.length]!, s.scale.export); };

  // ---------------------------------------------------------------------------------- prices
  const product = () => settings.product.trim().toUpperCase() || PRODUCTS[settings.tariff === "export" ? "export" : "import"];

  function show(prices: Prices): void {
    const now = Math.floor(Date.now() / SLOT);
    if (state) {
      state.prices = prices;
    } else {
      const saved = read<{ view: View; length: number }>("view");
      const reminder = read<Reminder>("reminder");
      state = {
        prices, now, at: now, best: null, tomorrow: false, region,
        tariff: ascii(settings.product.trim().toUpperCase(), settings.tariff === "export" ? "Agile Outgoing" : "Agile"),
        view: saved && VIEWS.indexOf(saved.view) >= 0 ? saved.view : "now",
        length: saved && LENGTHS[saved.length] ? saved.length : 3,
        scale: { export: settings.tariff === "export", cheap: settings.cheap, dear: settings.dear },
        // One that went by while the app was closed is of no use any more.
        reminder: reminder && reminder.from >= now ? reminder : null,
      };
    }
    findBest(state);
    screen.paint();
  }

  /** Tomorrow comes out at around 16:00, when seven hours are left. Look often from just before that. */
  function nextFetch(): number {
    const left = state ? endOf(state.prices) * SLOT - Date.now() : 0;
    const soon = left - 7.25 * HOUR;
    // Spread out, so that not every bar asks in the same second.
    return (soon > 0 ? Math.min(3 * HOUR, soon) : 5 * MIN) + Math.random() * MIN;
  }

  async function refresh(): Promise<void> {
    if (busy) return;
    busy = true;
    app.clearTimeout(fetchTimer);
    let wait: number;
    try {
      const code = product();
      const postcode = settings.postcode.trim().toUpperCase();
      if (!region && postcode) {
        const known = read<{ postcode: string; region: string }>("region");
        region = known?.postcode === postcode ? known.region : await regionOf(postcode);
        if (known?.postcode !== postcode) write("region", { postcode, region });
      }
      region = region || settings.region;
      const tariff = `${code}-${region}`;
      const today = dayStart(Date.now());
      if (!state) {
        // Prices never change once published, so the saved ones are good until they run out.
        const saved = read<{ tariff: string; prices: Prices }>("prices");
        if (saved?.tariff === tariff && priceAt(saved.prices, Math.floor(Date.now() / SLOT)) !== null) show(saved.prices);
      }
      const prices = await fetchPrices(code, region, today);
      if (app.stopped) return;
      if (priceAt(prices, Math.floor(Date.now() / SLOT)) === null) throw new Error("None for this half-hour");
      error = "";
      fixable = false;
      if (!state || endOf(prices) !== endOf(state.prices) || prices.start !== state.prices.start) write("prices", { tariff, prices });
      show(prices);
      wait = nextFetch();
    } catch (err) {
      if (app.stopped) return;
      const text = err instanceof Error ? err.message : String(err);
      console.error(`${APP}: ${text}`);
      fixable = err instanceof UserError;
      error = fixable ? text : /^HTTP (\d+)/.test(text) ? `Octopus says ${text.slice(0, 8)}, retrying` : text.indexOf("None for") === 0 ? "Octopus has none for now, retrying" : "Offline, retrying";
      screen.paint();
      wait = state ? 5 * MIN : fixable ? 10 * MIN : 30_000;
    } finally {
      busy = false;
    }
    fetchTimer = app.timeout(() => void refresh(), wait);
  }

  // ---------------------------------------------------------------------------------- time
  /** Every minute: the countdowns, and on the half-hour the new price. */
  function tick(): void {
    const s = state;
    if (!s) return;
    const now = Math.floor(Date.now() / SLOT);
    let led: string | undefined;
    if (now !== s.now) {
      const before = priceAt(s.prices, s.now), price = priceAt(s.prices, now);
      const following = s.at === s.now;
      s.now = now;
      if (following || s.at < now) s.at = now;
      findBest(s);
      if (price !== null && before !== null && settings.alert !== "off" && !s.scale.export) {
        const limit = settings.alert === "cheap" ? (p: number) => levelOf(p, s.scale) === "cheap" || p <= 0 : (p: number) => p <= 0;
        if (limit(price) && !limit(before)) {
          led = `${COLOR[levelOf(price, s.scale)]}FF`;
          if (settings.chime) playAudio({ application_name: APP, stock_path: "shared/calendar_reminder_ends.snd" });
        }
      }
      if (price === null) void refresh();
    }
    if (s.reminder && now >= s.reminder.from) {
      ringing = s.reminder;
      s.reminder = null;
      write("reminder", null);
      led = "#30D158FF";
      playAudio({ application_name: APP, stock_path: "shared/calendar_event_starts.snd" });
      ringTimer = app.timeout(() => { ringing = null; screen.paint(); }, RING_MS);
    }
    screen.paint(led);
  }

  // ---------------------------------------------------------------------------------- input
  function remind(s: State): void {
    const target = s.view === "best" ? s.best && { from: s.best.from, slots: s.best.slots } : s.view === "now" ? { from: s.at, slots: 1 } : null;
    if (!target) { flash("Pick a time first"); return; }
    if (target.from === s.now) { flash(s.view === "best" ? "Start it now" : "Turn to pick a time"); return; }
    s.reminder = s.reminder?.from === target.from ? null : target;
    write("reminder", s.reminder);
    flash(s.reminder ? `Reminder ${clock(target.from * SLOT)}` : "Reminder off");
  }

  function turn(s: State, delta: number): void {
    if (s.view === "now") {
      s.at = Math.max(s.now, Math.min(endOf(s.prices) - 1, s.at + delta));
      app.clearTimeout(returnTimer);
      returnTimer = app.timeout(() => { s.at = s.now; screen.paint(); }, RETURN_MS);
    } else if (s.view === "best") {
      s.length = Math.max(0, Math.min(LENGTHS.length - 1, s.length + delta));
      findBest(s);
      app.clearTimeout(returnTimer);
      returnTimer = app.timeout(() => write("view", { view: s.view, length: s.length }), 3000);
    } else s.tomorrow = delta > 0;
  }

  const app = new Lifecycle((e) => {
    if (ringing && (e.key === "encoder" || e.action === "short")) {
      ringing = null;
      app.clearTimeout(ringTimer);
      screen.paint();
      return;
    }
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    const s = state;
    if (!s || priceAt(s.prices, s.now) === null) { if (e.key === "start" && e.action === "short") void refresh(); return; }
    if (e.key === "encoder") {
      toast = "";
      turn(s, e.delta);
      turning = true;
      app.clearTimeout(restTimer);
      restTimer = app.timeout(() => { turning = false; screen.paint(); }, 400);
      screen.paint();
    }
    if (e.key === "start" && e.action === "short") remind(s);
    if (e.key === "ok" && e.action === "short") {
      toast = "";
      app.clearTimeout(returnTimer);
      s.at = s.now;
      s.tomorrow = false;
      s.view = VIEWS[(VIEWS.indexOf(s.view) + 1) % VIEWS.length]!;
      write("view", { view: s.view, length: s.length });
      screen.paint();
    }
  });

  screen.paint();
  app.aligned(tick, MIN);
  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((v) => {
    if (app.stopped) return;
    settings = {
      region: str(v.region, "C"), postcode: str(v.postcode), tariff: str(v.tariff, "import"), cheap: num(v.cheap, 15), dear: num(v.dear, 35),
      alert: str(v.alert, "negative"), chime: bool(v.chime), product: str(v.product),
    };
    void refresh();
  });
}

main();
