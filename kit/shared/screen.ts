// Sends Frames to the device: at most one request in flight, newest frame wins.

import { displayClear, displayDraw, outstanding, whenSettled } from "./device";
import { Frame } from "./frame";

/** What is on the bar's screen. Outlives a Screen, so a restarted app replaces its old elements. */
const frame = new Frame();

/**
 * Another app (a notification, an integration) can take the screen with a higher priority. That wipes
 * our elements and nobody tells us, so a diffed frame would leave the screen blank or stale. Every
 * CHECK_MS we therefore delete one invisible pixel: if it is gone, so is everything else.
 */
const PIXEL = "alive";
const CHECK_MS = 5000;
const RETRY_MS = 1000;
const RETRY_MAX_MS = 5000;

export class Screen {
  readonly frame = frame;
  private held = false;
  /** LED colour asked for while a request was in flight; sent with the next frame. */
  private pendingLed: string | undefined;
  private stopped = false;
  private checkDue = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private retryMs = RETRY_MS;
  private lastError = "";
  private readonly checker: ReturnType<typeof setInterval>;

  private readonly app: string;
  private readonly build: (f: Frame) => void;
  private readonly priority: number;

  /** @param build draws the current state into the frame (called on every paint). */
  constructor(app: string, build: (f: Frame) => void, priority = 50) {
    this.app = app;
    this.build = build;
    this.priority = priority;
    this.checker = setInterval(() => { this.checkDue = true; this.check(); }, CHECK_MS);
    whenSettled((error) => {
      if (this.stopped) return;
      if (error !== undefined) {
        // Refused (someone else has the screen, a BUSY session is running) or lost: resend everything
        // soon, less often the longer it lasts, and log it once rather than on every try.
        if (error !== this.lastError) console.warn(`${this.app}: ${error}`);
        this.lastError = error;
        this.frame.invalidate();
        if (this.retry === undefined) {
          this.retry = setTimeout(() => { this.retry = undefined; this.paint(); }, this.retryMs);
          this.retryMs = Math.min(RETRY_MAX_MS, this.retryMs * 2);
        }
        return;
      }
      if (this.retry === undefined) { this.lastError = ""; this.retryMs = RETRY_MS; }
      if (this.checkDue) this.check();
      else if (this.held) this.paint();
    });
  }

  /** Takes the invisible pixel away; the next paint, sent when this settles, puts it back. */
  private check(): void {
    if (this.stopped || outstanding() > 0) return;
    this.checkDue = false;
    if (!this.frame.forget(PIXEL)) return; // not drawn: a full resend is on its way already
    this.held = true;
    displayClear({ application_name: this.app, element_ids: [PIXEL] });
  }

  private fill(): void {
    const f = this.frame;
    f.begin();
    this.build(f);
    f.rect(PIXEL, 0, 0, 1, 1, { fill: "#00000000" });
    f.end();
  }

  /** Builds and sends the frame; if a request is still outstanding, the newest frame is sent when it settles.
   *  While the bar refuses our drawings, frames wait for the retry timer. */
  paint(ledColor?: string): void {
    if (this.stopped) return;
    if (ledColor) this.pendingLed = ledColor;
    if (outstanding() > 0 || this.retry !== undefined) { this.held = true; return; }
    this.held = false;
    const led = this.pendingLed;
    this.pendingLed = undefined;
    const f = this.frame;
    this.fill();
    if (led && f.changed.length === 0) {
      // The LED blink rides on a draw request, which needs at least one element: resend the frame.
      f.invalidate();
      this.fill();
    }
    if (f.changed.length > 0) {
      const req: Parameters<typeof displayDraw>[0] & { led_notification_color?: string } = { application_name: this.app, priority: this.priority, elements: f.changed.slice() };
      if (led) req.led_notification_color = led;
      displayDraw(req);
    }
    if (f.stale.length > 0) displayClear({ application_name: this.app, element_ids: f.stale.slice() });
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.checker);
    if (this.retry !== undefined) clearTimeout(this.retry);
  }
}
