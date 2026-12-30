// App lifecycle: one place that owns every timer and the input listener, so quitting is
// "release everything" and nothing leaks (the firmware exits the app when nothing is pending).

export class Lifecycle {
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly intervals = new Set<ReturnType<typeof setInterval>>();
  private readonly cleanups: Array<() => void> = [];
  private unbind: BusyUnbind | undefined;
  stopped = false;

  constructor(onInput: (e: BusyInputEvent) => void) {
    this.unbind = listen("input", (e) => {
      if (this.stopped) return;
      try { onInput(e); } catch (err) { console.error(err instanceof Error ? err.message : String(err)); }
    });
  }

  timeout(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
    const t = setTimeout(() => { this.timers.delete(t); if (!this.stopped) fn(); }, ms);
    this.timers.add(t);
    return t;
  }

  clearTimeout(t: ReturnType<typeof setTimeout> | undefined): void {
    if (t === undefined) return;
    clearTimeout(t);
    this.timers.delete(t);
  }

  interval(fn: () => void, ms: number): ReturnType<typeof setInterval> {
    const t = setInterval(() => { if (!this.stopped) fn(); }, ms);
    this.intervals.add(t);
    return t;
  }

  clearInterval(t: ReturnType<typeof setInterval> | undefined): void {
    if (t === undefined) return;
    clearInterval(t);
    this.intervals.delete(t);
  }

  /** Calls `fn` at the next wall-clock boundary of `periodMs` (e.g. each minute), then every period. */
  aligned(fn: () => void, periodMs: number, skewMs = 50): void {
    const schedule = () => this.timeout(() => { fn(); schedule(); }, periodMs - (Date.now() % periodMs) + skewMs);
    schedule();
  }

  /** Registers extra cleanup (e.g. a poller's stop function). */
  onStop(fn: () => void): void {
    this.cleanups.push(fn);
  }

  /** Releases everything, then calls `main` for a fresh start (only one input listener can be attached at a time). */
  restart(main: () => void): void {
    this.stop();
    setTimeout(main, 0); // queued after stop()'s unbind, and pending until then, so the app stays alive
  }

  /** Releases everything; the app exits once in-flight fetches settle. Safe to call from the input handler. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    for (const t of this.intervals) clearInterval(t);
    this.timers.clear();
    this.intervals.clear();
    for (const fn of this.cleanups) { try { fn(); } catch { /* ignore */ } }
    const unbind = this.unbind;
    this.unbind = undefined;
    // Not from inside the handler: the unbind may be the last handle and stop the app mid-callback.
    if (unbind) setTimeout(unbind, 0);
  }
}
