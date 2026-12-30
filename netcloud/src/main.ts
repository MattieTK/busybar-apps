// NET Cloud: Cloudflare's stock price beside an orange cloud.
//
//   ┌────────────────────────────────────────┐
//   │  ▄██▄       $280.70                    │
//   │ ██NET██▄    -9.54%  ▁▃▂▅▃▁ (spark)      │
//   └────────────────────────────────────────┘
//
// Encoder: chart range 1D / 5D / 1M / 1Y · OK: details (day range, market session) · Start: refresh · Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { loadSettings, watchSettings, num, str } from "@shared/settings";
import { sparkline } from "@shared/pixels";
import { ascii, width } from "@shared/text";
import { C } from "@shared/ui";
import { registerFontMaps } from "@busy-app/busy-lib";
import { normal, small } from "@busy-app/busy-lib/fonts";
import { cloudXpm, CLOUD_H } from "./cloud.ts";
import { fetchQuote, money, pct, RANGE_LABEL, RANGES, type Quote, type Range } from "./quote.ts";

// The price font is chosen at run time, so its metrics are registered explicitly.
registerFontMaps(normal);
registerFontMaps(small);

const APP = manifest.id;
const LEFT = 24; // the text column starts right of the cloud
const ORANGE = "#F38020FF";

let symbol = "NET";
let range: Range = "1d";
let alertPercent = 5;
let quote: Quote | undefined;
let error = "";
let details = false;
let glow = false;
/** Shows the range label for a moment after the encoder turns. */
let rangeFlash = false;
let alerted = false;

const SESSION_TEXT = { pre: "PRE-MKT", open: "OPEN", post: "AFTER", closed: "CLOSED" } as const;

function draw(f: Frame): void {
  f.xpm("cloud", cloudXpm(glow), 0, Math.floor((16 - CLOUD_H) / 2));
  f.text("ticker", ascii(symbol).slice(0, 4), 10, 8, { font: "tiny", color: C.white, align: "top_mid", z: 1 });

  if (!quote) {
    if (error) {
      f.text("err-1", "No price", LEFT, 0, { font: "small", color: C.amber });
      f.text("err-2", error, LEFT, 8, { font: "small", color: C.dim, width: 72 - LEFT, scroll: 900 });
    } else {
      f.text("loading", "Loading...", LEFT, 4, { font: "small", color: C.dim });
    }
    return;
  }

  const up = quote.change >= 0;
  const room = 72 - LEFT;

  if (details) {
    // Today's range: low and high, a bar with the current price marked, then session and day change.
    f.text("d-lo", money(quote.low, false), LEFT, 0, { font: "small", color: C.red });
    f.text("d-hi", money(quote.high, false), 72, 0, { font: "small", color: C.green, align: "top_right" });
    const span = quote.high - quote.low || 1;
    const pos = LEFT + Math.round(((quote.price - quote.low) / span) * (room - 1));
    f.rect("d-bar", LEFT, 9, room, 1, { fill: "#FFFFFF50" });
    f.rect("d-pos", Math.max(LEFT, Math.min(71, pos)), 8, 1, 3, { fill: C.white });
    const sessColor = quote.session === "open" ? C.green : quote.session === "closed" ? C.dim : C.amber;
    f.text("d-sess", SESSION_TEXT[quote.session], LEFT, 16, { font: "tiny", color: sessColor, align: "bottom_left" });
    f.text("d-day", pct(quote.dayChange), 72, 16, { font: "tiny", color: quote.dayChange >= 0 ? C.green : C.red, align: "bottom_right" });
    return;
  }

  // Price: never truncated — drop the $ or shrink the font if needed.
  const full = money(quote.price), bare = money(quote.price, false);
  const pick = ([[full, "normal"], [bare, "normal"], [bare, "small"]] as const).find(([t, font]) => width(t, font) <= room) ?? [bare, "small" as const];
  f.text("price", pick[0], 72, pick[1] === "normal" ? 0 : 1, { font: pick[1], color: C.white, align: "top_right" });

  // Change and sparkline share the bottom line.
  const change = rangeFlash ? RANGE_LABEL[range] : pct(quote.change);
  f.text("change", change, LEFT, 8, { font: "small", color: rangeFlash ? ORANGE : up ? C.green : C.red });
  const sparkX = LEFT + Math.max(width(pct(quote.change), "small"), width("5D", "small")) + 2;
  const sparkW = 72 - sparkX;
  if (sparkW >= 8) {
    const s = sparkline(quote.spark, sparkW, 5, up ? "#34C759" : "#FF3B30", up ? "#0B3D18" : "#4A1210");
    f.xpm("spark", s.toXpm(), sparkX, 10);
  }
  // Session dot: breathes green while the market is open, amber pre/after hours, off when closed.
  // It's a looping .anim (design/make-pulse.mjs) that the firmware plays by itself: no requests per pulse.
  if (quote.session !== "closed") {
    const pulse = quote.session === "open" ? "animations/pulse_green_1x1.anim" : "animations/pulse_amber_1x1.anim";
    f.put({ id: "live", type: "animation", path: pulse, loop: true, x: LEFT - 2, y: 0 } as unknown as Parameters<Frame["put"]>[0]);
  }
}

/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  symbol = "NET";
  range = "1d";
  alertPercent = 5;
  quote = undefined;
  error = "";
  details = false;
  glow = false;
  rangeFlash = false;
  alerted = false;
}

function main(): void {
  const screen = new Screen(APP, draw);
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;

  const schedule = (ms: number) => {
    app.clearTimeout(refreshTimer);
    refreshTimer = app.timeout(() => void refresh(), ms);
  };

  async function refresh(): Promise<void> {
    const gen = ++generation;
    try {
      const q = await fetchQuote(symbol, range);
      if (app.stopped || gen !== generation) return;
      quote = q;
      error = "";
      let led: string | undefined;
      if (alertPercent > 0 && Math.abs(q.dayChange) >= alertPercent && !alerted) {
        alerted = true;
        led = q.dayChange >= 0 ? "#34C759FF" : "#FF3B30FF";
        glow = true;
        app.timeout(() => { glow = false; screen.paint(); }, 1500);
      }
      screen.paint(led);
      // Every minute while anything trades, every 15 minutes otherwise.
      schedule(q.session === "closed" ? 15 * 60_000 : 60_000);
    } catch (err) {
      if (app.stopped || gen !== generation) return;
      error = err instanceof Error ? err.message : String(err);
      console.error(`${APP}: ${error}`);
      screen.paint();
      schedule(2 * 60_000);
    }
  }

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    if (e.key === "encoder") {
      range = RANGES[(RANGES.indexOf(range) + e.delta + RANGES.length) % RANGES.length]!;
      rangeFlash = true;
      app.clearTimeout(flashTimer);
      flashTimer = app.timeout(() => { rangeFlash = false; screen.paint(); }, 1200);
      screen.paint();
      void refresh();
    }
    if (e.key === "ok" && e.action === "short") { details = !details; screen.paint(); }
    if (e.key === "start" && e.action === "short") void refresh();
  });

  screen.paint();
  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, { symbol: "NET", range: "1d", alert_percent: 5 }).then((s) => {
    if (app.stopped) return;
    symbol = str(s.symbol, "NET").trim().toUpperCase() || "NET";
    const r = str(s.range, "1d") as Range;
    range = RANGES.indexOf(r) >= 0 ? r : "1d";
    alertPercent = num(s.alert_percent, 5);
    screen.paint();
    void refresh();
  });
}

main();
