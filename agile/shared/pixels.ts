// A tiny pixel canvas that serialises to an XPM2 "xpmbitmap" element — for icons, sparklines,
// progress bars and game sprites. Max 32 colours; width/height must fit the display (72x16).

const SYMBOLS = ".#abcdefghijklmnopqrstuvwxyzABCD";

export class Pixels {
  private readonly px: Uint8Array;
  private readonly palette: string[] = ["none"];

  readonly width: number;
  readonly height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.px = new Uint8Array(width * height);
  }

  /** Colour index for "#RRGGBB" (or "none"), adding it to the palette. */
  private color(c: string): number {
    let i = this.palette.indexOf(c);
    if (i === -1) {
      if (this.palette.length >= SYMBOLS.length) throw new Error("Pixels: more than 32 colours");
      i = this.palette.push(c) - 1;
    }
    return i;
  }

  set(x: number, y: number, c: string): void {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.px[y * this.width + x] = this.color(c);
  }

  rect(x: number, y: number, w: number, h: number, c: string): void {
    // By the row: a full screen pixel by pixel takes the bar half a second.
    const left = Math.max(0, Math.round(x)), right = Math.min(this.width, Math.round(x) + Math.ceil(w));
    const top = Math.max(0, Math.round(y)), bottom = Math.min(this.height, Math.round(y) + Math.ceil(h));
    if (left >= right || top >= bottom) return;
    const i = this.color(c);
    for (let yy = top; yy < bottom; yy++) this.px.fill(i, yy * this.width + left, yy * this.width + right);
  }

  line(x0: number, y0: number, x1: number, y1: number, c: string): void {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.set(x0, y0, c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  /** Draws rows of a sprite: each char maps through `colors` ("." / space = transparent). */
  sprite(x: number, y: number, rows: string[], colors: Record<string, string>): void {
    for (let yy = 0; yy < rows.length; yy++) {
      const row = rows[yy]!;
      for (let xx = 0; xx < row.length; xx++) {
        const c = colors[row[xx]!];
        if (c) this.set(x + xx, y + yy, c);
      }
    }
  }

  toXpm(): string {
    const lines = ["! XPM2", `${this.width} ${this.height} ${this.palette.length} 1`];
    for (let i = 0; i < this.palette.length; i++) lines.push(`${SYMBOLS[i]} c ${this.palette[i]}`);
    for (let y = 0; y < this.height; y++) {
      let row = "";
      const end = (y + 1) * this.width;
      for (let from = y * this.width, to = from; from < end; from = to) {
        const i = this.px[from]!;
        while (to < end && this.px[to] === i) to++;
        row += to - from === 1 ? SYMBOLS[i] : SYMBOLS[i]!.repeat(to - from);
      }
      lines.push(row);
    }
    return lines.join("\n") + "\n";
  }
}

/** A sparkline of `values` scaled into w x h. */
export function sparkline(values: number[], w: number, h: number, color: string, fill?: string): Pixels {
  const p = new Pixels(w, h);
  if (values.length < 2) return p;
  let min = Infinity, max = -Infinity;
  for (const v of values) { if (v < min) min = v; if (v > max) max = v; }
  const span = max - min || 1;
  let prevY = -1;
  for (let x = 0; x < w; x++) {
    const v = values[Math.round((x / (w - 1)) * (values.length - 1))]!;
    const y = Math.round((h - 1) - ((v - min) / span) * (h - 1));
    if (fill) for (let yy = y + 1; yy < h; yy++) p.set(x, yy, fill);
    if (prevY >= 0) p.line(x - 1, prevY, x, y, color); else p.set(x, y, color);
    prevY = y;
  }
  return p;
}
