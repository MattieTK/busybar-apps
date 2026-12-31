// Ticker: crypto and stock prices with a 24h sparkline.
//
//   BTC           +0.66%   <- symbol and change
//   $78,143                <- price
//
// The background is the last 24 hours (crypto: 7 days) in green or red.
//
// Encoder: previous/next symbol · OK: pause/resume auto-rotate · Start: refresh now · Back: quit.

import manifest from "./appmeta/manifest.json";
import { Lifecycle } from "@shared/lifecycle";
import { Screen } from "@shared/screen";
import type { Frame } from "@shared/frame";
import { poll } from "@shared/net";
import { loadSettings, watchSettings, num, str } from "@shared/settings";
import { backdrop, LABEL_Y, spread, tint, toast as drawToast, VALUE_Y } from "@shared/look";
import { width } from "@shared/text";
import { registerFontMaps } from "@busy-app/busy-lib";
import { normal, small, bold } from "@busy-app/busy-lib/fonts";

// Fonts measured with width() at run time must have their metrics bundled explicitly when the
// font name is computed (the build only picks up `font: "<literal>"`).
registerFontMaps(normal);
registerFontMaps(small);
registerFontMaps(bold);
import { C, loading, message } from "@shared/ui";
import { fetchCrypto, fetchStock, formatChange, formatPrice, type Quote } from "./quotes.ts";

const APP = manifest.id;

const DEFAULTS = { crypto: "bitcoin,ethereum,solana", stocks: "AAPL,NVDA,^GSPC", currency: "usd", rotate_seconds: 8, refresh_minutes: 2 };

const RISE = tint("#34C759");
const FALL = tint("#FF3B30");

let quotes: Quote[] = [];
let index = 0;
let paused = false;
let status: "loading" | "ok" | "error" = "loading";
let errorText = "";
let lastOk = 0;
/** When each symbol last got a price, and how old that may be before it is marked. */
let seen: Record<string, number> = {};
let maxAge = 180_000;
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
  const t = q.change >= 0 ? RISE : FALL;

  // Never truncate a number: shrink the font, then drop the currency sign, until it fits.
  const full = formatPrice(q.price, q.currency);
  const bare = full.replace(/^\$/, "");
  const choice = ([[full, "bold"], [bare, "bold"], [full, "normal"], [bare, "normal"], [full, "small"], [bare, "small"]] as const).find(([s, font]) => width(s, font) <= 67) ?? [bare, "small" as const];
  const stale = (status === "error" && Date.now() - lastOk > 60_000) || Date.now() - (seen[q.key] ?? 0) > maxAge;
  backdrop(f, { tint: t, graph: spread(q.spark, 72), quiet: [[1, 3 + width(choice[0], choice[1])]] }, { index: index % quotes.length, count: quotes.length, color: paused ? "#FFB000" : undefined });
  f.text("label", q.label, 2, LABEL_Y, { font: "small", color: C.white });
  f.text("change", formatChange(q.change), 69, LABEL_Y, { font: "small", color: t.label, align: "top_right" });
  f.text("price", choice[0], 2, choice[1] === "small" ? 7 : VALUE_Y, { font: choice[1], color: C.white });
  // Old prices: an amber mark after the symbol.
  if (stale) f.rect("stale", 4 + width(q.label, "small"), 2, 2, 2, { fill: C.amber });
  drawToast(f, toast);
}

/** An error in words for the screen; the log has the details. */
const words = (err: unknown): string => {
  const s = err instanceof Error ? err.message : String(err);
  return /unreachable|fetch failed|network|socket/i.test(s) ? "Offline, retrying" : /timed out/.test(s) ? "Timed out, retrying" : s;
};

/** Back to a fresh start: main() runs again when the settings change. */
function reset(): void {
  quotes = [];
  index = 0;
  paused = false;
  status = "loading";
  errorText = "";
  lastOk = 0;
  seen = {};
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

    maxAge = (settings.refresh_minutes + 1) * 60_000;

    const refresh = async () => {
      const crypto = list(settings.crypto);
      const stocks = list(settings.stocks);
      if (crypto.length + stocks.length === 0) throw new Error("Add symbols in settings");
      const results = await Promise.allSettled([fetchCrypto(crypto, settings.currency), ...stocks.map(fetchStock)]);
      const fresh: Quote[] = [];
      let firstError = "";
      let news = 0;
      results.forEach((r, i) => {
        if (r.status === "fulfilled") {
          const got = Array.isArray(r.value) ? r.value : [r.value];
          for (const q of got) seen[q.key] = Date.now();
          news += got.length;
          fresh.push(...got);
          return;
        }
        if (!firstError) firstError = r.reason instanceof Error ? r.reason.message : String(r.reason);
        // No answer for this one: keep its last price.
        fresh.push(...quotes.filter((q) => (i === 0 ? q.key.startsWith("c:") : q.key === `s:${stocks[i - 1]}`)));
      });
      if (app.stopped) return;
      if (news > 0) {
        // Keep the selected symbol selected across refreshes.
        const key = quotes[index]?.key;
        quotes = fresh;
        const found = quotes.findIndex((q) => q.key === key);
        index = found >= 0 ? found : Math.min(index, quotes.length - 1);
        status = "ok";
        lastOk = Date.now();
      }
      if (firstError) console.warn(`${APP}: ${firstError}`);
      if (news === 0) throw new Error(firstError || "no data");
      screen.paint();
    };

    let stopPoll = poll(refresh, settings.refresh_minutes * 60_000, (err) => {
      status = "error";
      errorText = words(err);
      console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);
      screen.paint();
    });
    refreshNow = () => { stopPoll(); stopPoll = poll(refresh, settings.refresh_minutes * 60_000, (err) => { status = "error"; errorText = words(err); screen.paint(); }); };
    app.onStop(() => stopPoll());
    startRotate();
  });
}

main();
