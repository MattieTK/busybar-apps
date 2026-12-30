// NET Cloud: Cloudflare's stock price beside an orange cloud.
//
//    ▄██▄      1D   -9.54%
//   ██NET██▄   $280.70
//
// The background is the price over the chosen range.
//
// Encoder: chart range 1D / 5D / 1M / 1Y · OK: details (day range, market session) · Start: refresh · Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { loadSettings, watchSettings, num, str } from "@shared/settings";
import { backdrop, LABEL_Y, spread, tint, VALUE_Y } from "@shared/look";
import { ascii, width } from "@shared/text";
import { C } from "@shared/ui";
import { registerFontMaps } from "@busy-app/busy-lib";
import { bold, normal, small } from "@busy-app/busy-lib/fonts";
import { cloudXpm, CLOUD_H } from "./cloud.ts";
import { fetchQuote, money, pct, RANGE_LABEL, RANGES, type Quote, type Range } from "./quote.ts";

// The price font is chosen at run time, so its metrics are registered explicitly.
registerFontMaps(bold);
registerFontMaps(normal);
registerFontMaps(small);

const APP = manifest.id;
const LEFT = 26; // the text column starts right of the cloud
const ORANGE = "#F38020FF";
const GLOW = tint(ORANGE);

let symbol = "NET";
let range: Range = "1d";
let alertPercent = 5;
let quote: Quote | undefined;
/** The range `quote` was asked for: the encoder can be ahead of it. */
let shown: Range = "1d";
let error = "";
let details = false;
let glow = false;
/** Shows the range label for a moment after the encoder turns. */
let rangeFlash = false;
let alerted = false;

const SESSION_TEXT = { pre: "PRE-MKT", open: "OPEN", post: "AFTER", closed: "CLOSED" } as const;

/** The price in the biggest font that fits: never truncated, the $ goes first. */
function priceText(q: Quote): readonly [string, "bold" | "normal" | "small"] {
  const full = money(q.price), bare = money(q.price, false);
  return ([[full, "bold"], [full, "normal"], [bare, "bold"], [bare, "normal"], [bare, "small"]] as const).find(([t, font]) => width(t, font) <= 72 - LEFT) ?? [bare, "small"];
}

function draw(f: Frame): void {
  const pick = quote ? priceText(quote) : null;
  backdrop(f, { tint: GLOW, graph: quote && !details ? spread(quote.spark, 72) : undefined, quiet: [[0, LEFT - 1], [LEFT - 1, LEFT + 1 + (pick ? width(pick[0], pick[1]) : 0)]] });
  f.xpm("cloud", cloudXpm(glow), 1, Math.floor((16 - CLOUD_H) / 2));
  f.text("ticker", ascii(symbol).slice(0, 4), 11, 8, { font: "tiny", color: C.white, align: "top_mid", z: 1 });

  if (!quote) {
    if (error) {
      f.text("err-1", "No price", LEFT, 0, { font: "small", color: C.amber });
      f.text("err-2", error, LEFT, 8, { font: "small", color: C.dim, width: 72 - LEFT, scroll: 900 });
    } else {
      f.text("loading", "Loading...", LEFT, 4, { font: "small", color: C.dim });
    }
    return;
  }

  const room = 71 - LEFT;

  if (details) {
    // Today's range: low and high, a bar with the current price marked, then session and day change.
    f.text("d-lo", money(quote.low, false), LEFT, 0, { font: "small", color: C.red });
    f.text("d-hi", money(quote.high, false), 71, 0, { font: "small", color: C.green, align: "top_right" });
    const span = quote.high - quote.low || 1;
    const pos = LEFT + Math.round(((quote.price - quote.low) / span) * (room - 1));
    f.rect("d-bar", LEFT, 9, room, 1, { fill: "#FFFFFF50" });
    f.rect("d-pos", Math.max(LEFT, Math.min(71, pos)), 8, 1, 3, { fill: C.white });
    const sessColor = quote.session === "open" ? C.green : quote.session === "closed" ? C.dim : C.amber;
    f.text("d-sess", SESSION_TEXT[quote.session], LEFT, 16, { font: "tiny", color: sessColor, align: "bottom_left" });
    f.text("d-day", pct(quote.dayChange), 71, 16, { font: "tiny", color: quote.dayChange >= 0 ? C.green : C.red, align: "bottom_right" });
    return;
  }

  f.text("range", RANGE_LABEL[range], LEFT, LABEL_Y, { font: "small", color: rangeFlash ? C.white : GLOW.label });
  const fresh = shown === range;
  f.text("change", fresh ? pct(quote.change) : "...", 71, LABEL_Y, { font: "small", color: !fresh ? C.dim : quote.change >= 0 ? C.green : "#FF6A5EFF", align: "top_right" });
  f.text("price", pick![0], LEFT, pick![1] === "small" ? 7 : VALUE_Y, { font: pick![1], color: C.white });
  // Session dot: breathes green while the market is open, amber pre/after hours, off when closed.
  // It's a looping .anim (design/make-pulse.mjs) that the firmware plays by itself: no requests per pulse.
  if (quote.session !== "closed") {
    const pulse = quote.session === "open" ? "animations/pulse_green_1x1.anim" : "animations/pulse_amber_1x1.anim";
    f.put({ id: "live", type: "animation", path: pulse, loop: true, x: 1, y: 1 } as unknown as Parameters<Frame["put"]>[0]);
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
      const asked = range;
      const q = await fetchQuote(symbol, asked);
      if (app.stopped || gen !== generation) return;
      quote = q;
      shown = asked;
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
      const text = err instanceof Error ? err.message : String(err);
      error = /unreachable|fetch failed|network|socket/i.test(text) ? "Offline, retrying" : text;
      console.error(`${APP}: ${text}`);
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
