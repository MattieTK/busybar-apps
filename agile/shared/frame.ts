// The elements on screen, kept from one frame to the next (pattern from the official Weather app).
//
// A screen calls the builder methods every frame; only elements whose fields changed are sent,
// and ids that disappeared are cleared. A frame costs what moved, not what is on screen.

import type { DeviceFont, DisplayElement } from "./device";

export type Align =
  | "top_left" | "top_mid" | "top_right"
  | "mid_left" | "center" | "mid_right"
  | "bottom_left" | "bottom_mid" | "bottom_right";

export interface TextOpts {
  font?: DeviceFont;
  color?: string;
  align?: Align;
  /** Clip width; with `scroll` the text marquees inside it when it does not fit. */
  width?: number;
  /** Pixels per minute. */
  scroll?: number;
  scrollStartDelay?: number;
  scrollRepeatDelay?: number;
  z?: number;
  /** Default front (72x16 colour). Back is 160x80 grey; the firmware's status bar covers x >= 148. */
  display?: "front" | "back";
}

export interface RectOpts {
  fill?: string;
  /** Second colour for gradient fills. */
  fill2?: string;
  gradient?: "h" | "v";
  border?: string;
  borderWidth?: number;
  radius?: number;
  align?: Align;
  z?: number;
  display?: "front" | "back";
}

type AnyEl = DisplayElement & Record<string, unknown>;

export class Frame {
  private readonly live = new Map<string, string>();
  /**
   * Stable draw order per id. The firmware gives elements without z_index an implicit z of 0, 10, 20…
   * counted per request (api_display.c), and diffed frames send only some elements — so every element
   * gets an explicit z: (requested z) * 100000 + the order its id was first drawn in.
   */
  private readonly order = new Map<string, number>();
  private nextOrder = 1;
  private previous: string[] = [];
  private current: string[] = [];
  readonly changed: DisplayElement[] = [];
  readonly stale: string[] = [];

  begin(): void {
    this.changed.length = 0;
    this.stale.length = 0;
    this.current.length = 0;
  }

  /** Forget everything, so the next frame resends every element (e.g. after the screen was taken over). */
  invalidate(): void {
    this.live.clear();
  }

  /** Forget one element that was taken off the screen, so the next frame resends it. False if it was not drawn. */
  forget(id: string): boolean {
    return this.live.delete(id);
  }

  end(): void {
    for (const id of this.previous) {
      if (this.current.indexOf(id) === -1) {
        this.stale.push(id);
        this.live.delete(id);
        this.order.delete(id);
      }
    }
    const old = this.previous;
    old.length = 0;
    this.previous = this.current;
    this.current = old;
  }

  /** Adds an element; it is sent only when its serialized form differs from last frame. */
  put(el: AnyEl): void {
    if (this.current.indexOf(el.id) !== -1) throw new Error(`duplicate element id ${el.id}`);
    this.current.push(el.id);
    let seq = this.order.get(el.id);
    if (seq === undefined) {
      seq = this.nextOrder++;
      if (this.nextOrder >= 100000) this.nextOrder = 1;
      this.order.set(el.id, seq);
    }
    const requested = typeof el.z_index === "number" ? el.z_index : 0;
    el.z_index = requested * 100000 + seq;
    const key = JSON.stringify(el);
    if (this.live.get(el.id) === key) return;
    this.live.set(el.id, key);
    this.changed.push(el);
  }

  text(id: string, text: string, x: number, y: number, o: TextOpts = {}): void {
    if (text.length === 0) return;
    const el: AnyEl = { id, type: "text", text, font: o.font ?? "small", x: Math.round(x), y: Math.round(y) } as AnyEl;
    if (o.color !== undefined) el.color = o.color;
    if (o.align !== undefined) el.align = o.align;
    if (o.width !== undefined) el.width = o.width;
    if (o.scroll !== undefined) {
      el.scroll_rate = o.scroll;
      el.scroll_start_delay = o.scrollStartDelay ?? 1500;
      el.scroll_repeat_delay = o.scrollRepeatDelay ?? 1500;
    }
    if (o.z !== undefined) el.z_index = o.z;
    if (o.display !== undefined) el.display = o.display;
    this.put(el);
  }

  rect(id: string, x: number, y: number, width: number, height: number, o: RectOpts = {}): void {
    if (width < 1 || height < 1) return;
    const el: AnyEl = { id, type: "rectangle", x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) } as AnyEl;
    if (o.fill !== undefined) {
      el.fill = o.gradient ? (o.gradient === "h" ? "gradient_h" : "gradient_v") : "solid";
      el.fill_colors = o.gradient ? [o.fill, o.fill2 ?? "#00000000"] : [o.fill];
    } else el.fill = "none";
    el.border_width = o.border !== undefined ? (o.borderWidth ?? 1) : 0;
    if (o.border !== undefined) el.border_color = o.border;
    if (o.radius !== undefined) el.radius = o.radius;
    if (o.align !== undefined) el.align = o.align;
    if (o.z !== undefined) el.z_index = o.z;
    if (o.display !== undefined) el.display = o.display;
    this.put(el);
  }

  image(id: string, path: string, x: number, y: number, z?: number): void {
    const el: AnyEl = { id, type: "image", path, x: Math.round(x), y: Math.round(y) } as AnyEl;
    if (z !== undefined) el.z_index = z;
    this.put(el);
  }

  /** XPM2 bitmap (see Pixels in ./pixels.ts). */
  xpm(id: string, data: string, x: number, y: number, z?: number, display?: "front" | "back"): void {
    const el: AnyEl = { id, type: "xpmbitmap", data, x: Math.round(x), y: Math.round(y) } as AnyEl;
    if (z !== undefined) el.z_index = z;
    if (display !== undefined) el.display = display;
    this.put(el);
  }

  /** The full-screen bitmap behind everything else, whenever it is drawn (see ./look.ts). */
  backdrop(data: string): void {
    const id = "backdrop";
    this.current.push(id);
    if (this.live.get(id) === data) return;
    this.live.set(id, data);
    this.changed.push({ id, type: "xpmbitmap", data, x: 0, y: 0, z_index: 0 } as unknown as AnyEl);
  }

  /** A big bitmap that keeps its place: compared by its data alone, without keeping another copy of it. */
  bitmap(id: string, data: string, x: number, y: number, display: "front" | "back" = "front"): void {
    this.current.push(id);
    if (this.live.get(id) === data) return;
    let seq = this.order.get(id);
    if (seq === undefined) this.order.set(id, (seq = this.nextOrder++));
    this.live.set(id, data);
    this.changed.push({ id, type: "xpmbitmap", data, x, y, z_index: seq, display } as unknown as AnyEl);
  }

  /** Firmware-rendered countdown/up timer to a unix timestamp (seconds). Drawn in the superscript font. */
  countdown(id: string, unixSeconds: number, x: number, y: number, o: { direction?: "time_left" | "time_since"; showHours?: "when_non_zero" | "always"; color?: string; align?: Align } = {}): void {
    const el = {
      id, type: "countdown", timestamp: String(Math.floor(unixSeconds)), direction: o.direction ?? "time_left",
      show_hours: o.showHours ?? "when_non_zero", x: Math.round(x), y: Math.round(y),
    } as unknown as AnyEl;
    if (o.color !== undefined) el.color = o.color;
    if (o.align !== undefined) el.align = o.align;
    this.put(el);
  }

  stockAnimation(id: string, stockPath: string, x: number, y: number): void {
    this.put({ id, type: "animation", stock_path: stockPath, loop: true, x, y } as AnyEl);
  }
}
