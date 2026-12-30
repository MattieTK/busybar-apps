// Ticker: crypto and stock prices with a 24h sparkline.
//
//   ┌────────────────────────────────────────┐
//   │ BTC              $78,143               │
//   │ +0.66%  ▁▂▃▅▆▅▇█▇▆  (sparkline)        │
//   └────────────────────────────────────────┘
//
// Encoder: previous/next symbol · OK: pause/resume auto-rotate · Start: refresh now · Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { poll } from "@shared/net";
import { loadSettings, watchSettings, num, str } from "@shared/settings";
import { sparkline } from "@shared/pixels";
import { width } from "@shared/text";
import { registerFontMaps } from "@busy-app/busy-lib";
import { normal, small, bold } from "@busy-app/busy-lib/fonts";

// Fonts measured with width() at run time must have their metrics bundled explicitly when the
// font name is computed (the build only picks up `font: "<literal>"`).
registerFontMaps(normal);
registerFontMaps(small);
registerFontMaps(bold);
import { C, loading, message, pageDots } from "@shared/ui";
import { fetchCrypto, fetchStock, formatChange, formatPrice, type Quote } from "./quotes.ts";

const APP = manifest.id;

const DEFAULTS = { crypto: "bitcoin,ethereum,solana", stocks: "AAPL,NVDA,^GSPC", currency: "usd", rotate_seconds: 8, refresh_minutes: 2 };

let quotes: Quote[] = [];
let index = 0;
let paused = false;
let status: "loading" | "ok" | "error" = "loading";
let errorText = "";
let lastOk = 0;
/** Brief overlay ("Paused", "Refreshing") shown for a moment after a button press. */
let toast = "";
let toastTimer: ReturnType<typeof setTimeout> | undefined;

const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 8);

function draw(f: Frame): void {
  if (quotes.length === 0) {
    if (status === "error") message(f, "No prices", errorText);
    else loading(f, "Loading prices...");
    return;
  }
  const q = quotes[index % quotes.length]!;
  const up = q.change >= 0;
  const trend = up ? C.green : C.red;

  // Symbol (top-left) and price (top-right) share the first line.
  f.text("label", q.label, 0, 0, { font: "bold", color: C.white });
  // Never truncate a number: shrink the font, then drop the currency sign, until it fits.
  const room = 72 - width(q.label, "bold") - 3;
  const full = formatPrice(q.price, q.currency);
  const bare = full.replace(/^\$/, "");
  const choice = ([[full, "normal"], [bare, "normal"], [full, "small"], [bare, "small"]] as const).find(([t, font]) => width(t, font) <= room) ?? [bare, "small" as const];
  f.text("price", choice[0], 72, choice[1] === "normal" ? 0 : 1, { font: choice[1], color: C.white, align: "top_right" });

  // Change (bottom-left) and sparkline (bottom-right).
  f.text("change", formatChange(q.change), 0, 9, { font: "small", color: trend });
  const spark = sparkline(q.spark, 34, 5, up ? "#34C759" : "#FF3B30", up ? "#0B3D18" : "#4A1210");
  f.xpm("spark", spark.toXpm(), 38, 10);

  pageDots(f, index % quotes.length, quotes.length, 15, 72 - quotes.length * 2 + 1);

  // Stale data marker: a dim dot in the corner after 3 missed refreshes.
  if (status === "error" && Date.now() - lastOk > 60_000) f.rect("stale", 35, 0, 1, 1, { fill: C.amber });

  if (toast) {
    f.rect("toast-bg", 0, 0, 72, 16, { fill: "#000000E0", z: 10 });
    f.text("toast", toast, 36, 8, { font: "small", color: C.white, align: "center", z: 11 });
  }
}

/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  quotes = [];
  index = 0;
  paused = false;
  status = "loading";
  errorText = "";
  lastOk = 0;
  toast = "";
  toastTimer = undefined;
}

function main(): void {
  const screen = new Screen(APP, draw);
  let rotate: ReturnType<typeof setInterval> | undefined;
  let settings = DEFAULTS;
  let refreshNow: () => void = () => {};

  const flash = (text: string) => {
    toast = text;
    app.clearTimeout(toastTimer);
    toastTimer = app.timeout(() => { toast = ""; screen.paint(); }, 900);
    screen.paint();
  };

  const startRotate = () => {
    app.clearInterval(rotate);
    rotate = undefined;
    if (settings.rotate_seconds > 0 && !paused) {
      rotate = app.interval(() => { if (quotes.length > 1) { index = (index + 1) % quotes.length; screen.paint(); } }, settings.rotate_seconds * 1000);
    }
  };

  const app = new Lifecycle((e) => {
    if (e.key === "back" && e.action === "short") { screen.stop(); app.stop(); return; }
    if (e.key === "encoder" && quotes.length > 0) {
      index = (index + e.delta + quotes.length) % quotes.length;
      startRotate(); // restart the rotation clock so the chosen symbol stays a full period
      screen.paint();
    }
    if (e.key === "ok" && e.action === "short") {
      paused = !paused;
      startRotate();
      flash(paused ? "Rotation paused" : "Rotation on");
    }
    if (e.key === "start" && e.action === "short") { flash("Refreshing..."); refreshNow(); }
  });

  screen.paint();

  watchSettings(app, APP, () => { screen.stop(); reset(); app.restart(main); });
  void loadSettings(APP, DEFAULTS).then((s) => {
    if (app.stopped) return;
    settings = {
      crypto: str(s.crypto, DEFAULTS.crypto),
      stocks: str(s.stocks, DEFAULTS.stocks),
      currency: str(s.currency, "usd"),
      rotate_seconds: num(s.rotate_seconds, 8),
      refresh_minutes: Math.max(1, num(s.refresh_minutes, 2)),
    };

    const refresh = async () => {
      const crypto = list(settings.crypto);
      const stocks = list(settings.stocks);
      if (crypto.length + stocks.length === 0) throw new Error("Add symbols in settings");
      const results = await Promise.allSettled([fetchCrypto(crypto, settings.currency), ...stocks.map(fetchStock)]);
      const fresh: Quote[] = [];
      let firstError = "";
      for (const r of results) {
        if (r.status === "fulfilled") fresh.push(...(Array.isArray(r.value) ? r.value : [r.value]));
        else if (!firstError) firstError = r.reason instanceof Error ? r.reason.message : String(r.reason);
      }
      if (app.stopped) return;
      if (fresh.length > 0) {
        // Keep the selected symbol selected across refreshes.
        const key = quotes[index]?.key;
        quotes = fresh;
        const found = quotes.findIndex((q) => q.key === key);
        index = found >= 0 ? found : Math.min(index, quotes.length - 1);
        status = "ok";
        lastOk = Date.now();
      }
      if (firstError) console.warn(`${APP}: ${firstError}`);
      if (fresh.length === 0) throw new Error(firstError || "no data");
      screen.paint();
    };

    let stopPoll = poll(refresh, settings.refresh_minutes * 60_000, (err) => {
      status = "error";
      errorText = err instanceof Error ? err.message : String(err);
      console.error(`${APP}: ${errorText}`);
      screen.paint();
    });
    refreshNow = () => { stopPoll(); stopPoll = poll(refresh, settings.refresh_minutes * 60_000, (err) => { status = "error"; errorText = String(err); screen.paint(); }); };
    app.onStop(() => stopPoll());
    startRotate();
  });
}

main();
