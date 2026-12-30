// Rasterizes BUSY Bar display/draw elements into a 72x16 RGB framebuffer.
// Isomorphic (Node + browser). Positioning rules were calibrated against a real
// BUSY Bar (firmware 1.3.1) using /api/screen captures:
//   text box = textWidth x (ascent - descent); baseline = top + ascent
//   anchor x: left = x | x - floor(w/2) | x - w ; anchor y: top = y | y - floor(h/2) | y - h

export const W = 72;
export const H = 16;

/** display/draw font name -> firmware font file (see api_display.c). */
export const FONT_FILES = {
  tiny: "busy_tiny",
  small: "busy_regular_5",
  normal: "busy_regular_7",
  condensed: "busy_condensed_7",
  bold: "busy_bold_7",
  large: "busy_regular_9",
  extra_large: "busy_bold_10",
  global: "lana_pixel_regular_11",
  superscript: "busy_superscript_7",
};

const NAMED = {
  none: null, black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], green: [0, 255, 0],
  blue: [0, 0, 255], yellow: [255, 255, 0], cyan: [0, 255, 255], magenta: [255, 0, 255],
  gray: [128, 128, 128], grey: [128, 128, 128],
};

/** "#RRGGBBAA" | "#RRGGBB" -> [r,g,b,a] (a 0..255). */
export function parseColor(c, fallback = [255, 255, 255, 255]) {
  if (typeof c !== "string") return fallback;
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c);
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) : 255];
}

function anchor(align, x, y, w, h) {
  const a = align || "top_left";
  const [v, hz] = a === "center" ? ["mid", "mid"] : a.split("_");
  const left = hz === "left" ? x : hz === "right" ? x - w : x - Math.floor(w / 2);
  const top = v === "top" ? y : v === "bottom" ? y - h : y - Math.floor(h / 2);
  return [left, top];
}

export class Framebuffer {
  constructor(w = W, h = H) {
    this.w = w; this.h = h;
    this.rgb = new Uint8ClampedArray(w * h * 3);
    this.clip = null;
  }
  clear() { this.rgb.fill(0); }
  blend(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const c = this.clip;
    if (c && (x < c[0] || x >= c[2] || y < c[1] || y >= c[3])) return;
    const i = (y * this.w + x) * 3;
    if (a >= 255) { this.rgb[i] = r; this.rgb[i + 1] = g; this.rgb[i + 2] = b; return; }
    const k = a / 255;
    this.rgb[i] = this.rgb[i] * (1 - k) + r * k;
    this.rgb[i + 1] = this.rgb[i + 1] * (1 - k) + g * k;
    this.rgb[i + 2] = this.rgb[i + 2] * (1 - k) + b * k;
  }
  /** RGBA copy, e.g. for ImageData / ScreenRenderer. */
  toRGBA() {
    const out = new Uint8ClampedArray(this.w * this.h * 4);
    for (let i = 0, j = 0; i < this.rgb.length; i += 3, j += 4) {
      out[j] = this.rgb[i]; out[j + 1] = this.rgb[i + 1]; out[j + 2] = this.rgb[i + 2]; out[j + 3] = 255;
    }
    return out;
  }
}

// ---------------------------------------------------------------- text

export function measureText(font, text) {
  return { w: font.textWidth(text), h: font.lineHeight };
}

function drawText(fb, el, fonts, now) {
  const font = fonts[el.font] || fonts.normal;
  if (!font || !el.text) return;
  const [r, g, b, a] = parseColor(el.color);
  const tw = font.textWidth(el.text);
  const boxW = el.width ? el.width : tw;
  const [left, top] = anchor(el.align, el.x || 0, el.y || 0, boxW, font.lineHeight);
  const baseline = top + font.ascent;
  let offset = 0;
  if (el.width) {
    fb.clip = [left, -1e9, left + el.width, 1e9];
    if (tw > el.width && el.scroll_rate > 0) offset = scrollOffset(el, tw - el.width, now);
  }
  let pen = left - offset;
  for (const ch of el.text) {
    const gl = font.glyphFor(ch);
    if (!gl) continue;
    const gx = Math.round(pen) + gl.ofsX;
    const gy = baseline - gl.ofsY - gl.h;
    for (let yy = 0; yy < gl.h; yy++) {
      for (let xx = 0; xx < gl.w; xx++) {
        const v = gl.px[yy * gl.w + xx];
        if (v) fb.blend(gx + xx, gy + yy, r, g, b, (a * v) / 255);
      }
    }
    pen += gl.advance;
  }
  fb.clip = null;
}

/** Marquee: wait start_delay, slide at scroll_rate px/min until the end is visible, hold repeat_delay, restart. */
function scrollOffset(el, overflow, now) {
  const created = el.__created || 0;
  const start = el.scroll_start_delay ?? 1000;
  const repeat = el.scroll_repeat_delay ?? 1000;
  const pxPerMs = el.scroll_rate / 60000;
  const travel = overflow / pxPerMs;
  const cycle = start + travel + repeat;
  const t = (now - created) % cycle;
  if (t < start) return 0;
  if (t < start + travel) return Math.floor((t - start) * pxPerMs);
  return overflow;
}

// ---------------------------------------------------------------- rectangle

function drawRect(fb, el) {
  const w = el.width | 0, h = el.height | 0;
  if (w <= 0 || h <= 0) return;
  const [x0, y0] = anchor(el.align, el.x || 0, el.y || 0, w, h);
  const rad = Math.min(el.radius || 0, Math.floor(Math.min(w, h) / 2));
  const bw = el.border_width ?? 1;
  const fill = el.fill || "none";
  const colors = (el.fill_colors && el.fill_colors.length ? el.fill_colors : ["#FFFFFFFF", "#00000000"]).map((c) => parseColor(c));
  const border = parseColor(el.border_color);
  const inside = (px, py, inset) => {
    // point inside rounded rect shrunk by `inset`
    const l = inset, t = inset, rr = w - 1 - inset, bb = h - 1 - inset;
    if (px < l || px > rr || py < t || py > bb) return false;
    const r2 = Math.max(0, rad - inset);
    if (r2 <= 0) return true;
    const cx = px < l + r2 ? l + r2 : px > rr - r2 ? rr - r2 : px;
    const cy = py < t + r2 ? t + r2 : py > bb - r2 ? bb - r2 : py;
    const dx = px - cx, dy = py - cy;
    return dx * dx + dy * dy <= (r2 + 0.5) * (r2 + 0.5) - 0.5;
  };
  for (let py = 0; py < h; py++) {
    for (let px = 0; px < w; px++) {
      if (!inside(px, py, 0)) continue;
      const isBorder = bw > 0 && !inside(px, py, bw);
      if (isBorder) { fb.blend(x0 + px, y0 + py, border[0], border[1], border[2], border[3]); continue; }
      if (fill === "none") continue;
      let c = colors[0];
      if (fill === "gradient_h" || fill === "gradient_v") {
        const c2 = colors[1] || [0, 0, 0, 0];
        const k = fill === "gradient_h" ? (w > 1 ? px / (w - 1) : 0) : (h > 1 ? py / (h - 1) : 0);
        c = c.map((v, i) => v + (c2[i] - v) * k);
      }
      fb.blend(x0 + px, y0 + py, c[0], c[1], c[2], c[3]);
    }
  }
}

// ---------------------------------------------------------------- xpm2

const xpmCache = new Map();
export function parseXpm2(data) {
  if (xpmCache.has(data)) return xpmCache.get(data);
  const lines = String(data).split(/\r?\n/);
  if (!/^!\s*XPM2/.test(lines[0] || "")) throw new Error("xpmbitmap: missing '! XPM2' signature");
  const [w, h, ncolors, cpp] = lines[1].trim().split(/\s+/).map(Number);
  const pal = {};
  for (let i = 0; i < ncolors; i++) {
    const line = lines[2 + i];
    const key = line.slice(0, cpp);
    const parts = line.slice(cpp).trim().split(/\s+/);
    let rgba = null;
    for (let k = 0; k + 1 < parts.length; k += 2) {
      const v = parts[k + 1].toLowerCase();
      if (v === "none") { rgba = null; break; }
      if (NAMED[v]) { rgba = [...NAMED[v], 255]; break; }
      if (v[0] === "#") {
        const hex = v.slice(1);
        const n = hex.length / 3;
        const ch = (j) => parseInt(hex.slice(j * n, j * n + n), 16) / (16 ** n - 1) * 255;
        rgba = [ch(0), ch(1), ch(2), 255];
        break;
      }
    }
    pal[key] = rgba;
  }
  const px = [];
  for (let y = 0; y < h; y++) {
    const row = lines[2 + ncolors + y] || "";
    const out = [];
    for (let x = 0; x < w; x++) out.push(pal[row.slice(x * cpp, x * cpp + cpp)] ?? null);
    px.push(out);
  }
  const img = { w, h, px };
  if (xpmCache.size > 256) xpmCache.clear();
  xpmCache.set(data, img);
  return img;
}

function drawXpm(fb, el) {
  const img = parseXpm2(el.data);
  const [x0, y0] = anchor(el.align, el.x || 0, el.y || 0, img.w, img.h);
  const op = (el.opacity ?? 100) / 100;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const c = img.px[y][x];
    if (c) fb.blend(x0 + x, y0 + y, c[0], c[1], c[2], c[3] * op);
  }
}

// ---------------------------------------------------------------- images / animations / countdown

function drawRgba(fb, el, img) {
  const [x0, y0] = anchor(el.align, el.x || 0, el.y || 0, img.w, img.h);
  const op = (el.opacity ?? 100) / 100;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const i = (y * img.w + x) * 4;
    fb.blend(x0 + x, y0 + y, img.rgba[i], img.rgba[i + 1], img.rgba[i + 2], img.rgba[i + 3] * op);
  }
}

function drawAnimationPlaceholder(fb, el, now) {
  const m = /(\d+)x(\d+)/.exec(el.path || el.stock_path || "");
  const w = m ? +m[1] : 16, h = m ? +m[2] : 16;
  const [x0, y0] = anchor(el.align, el.x || 0, el.y || 0, w, h);
  // A dim frame with an orbiting dot, so animations are visible but obviously emulated.
  const per = 2 * (w + h - 2) || 1;
  const step = Math.floor(now / 80) % per;
  for (let i = 0; i < per; i++) {
    const [px, py] = i < w ? [i, 0] : i < w + h - 1 ? [w - 1, i - w + 1] : i < 2 * w + h - 2 ? [w - 1 - (i - w - h + 2), h - 1] : [0, h - 1 - (i - 2 * w - h + 3)];
    const lit = (i - step + per) % per < 3;
    fb.blend(x0 + px, y0 + py, lit ? 255 : 60, lit ? 200 : 60, lit ? 0 : 60, 255);
  }
}

export function countdownText(el, nowMs) {
  const ts = Number(el.timestamp) * 1000;
  let s = Math.floor((el.direction === "time_since" ? nowMs - ts : ts - nowMs) / 1000);
  if (s < 0) s = 0;
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return hh > 0 || el.show_hours === "always" ? `${p(hh)}:${p(mm)}:${p(ss)}` : `${p(mm)}:${p(ss)}`;
}

// ---------------------------------------------------------------- frame

/**
 * @param {object[]} elements  display elements (already filtered to the front display)
 * @param {object} ctx { fonts: {name: parsedFont}, images: (path)=>{w,h,rgba}|null, now: ms }
 */
export function rasterize(elements, ctx, fb = new Framebuffer()) {
  fb.clear();
  // __z is the effective z the mock device assigned (explicit z_index, or the firmware's implicit 0/10/20… per request).
  const zOf = (e) => (e.__z ?? e.z_index ?? 0);
  const sorted = elements.map((e, i) => [e, i]).sort((a, b) => zOf(a[0]) - zOf(b[0]) || a[1] - b[1]);
  for (const [el] of sorted) {
    try {
      switch (el.type) {
        case "text": drawText(fb, el, ctx.fonts, ctx.now); break;
        case "rectangle": drawRect(fb, el); break;
        case "xpmbitmap": drawXpm(fb, el); break;
        case "countdown":
          drawText(fb, { ...el, type: "text", font: "superscript", text: countdownText(el, ctx.now) }, ctx.fonts, ctx.now);
          break;
        case "image": {
          const img = ctx.images && ctx.images(el.stock_path || el.path, el);
          if (img) drawRgba(fb, el, img); else drawAnimationPlaceholder(fb, el, 0);
          break;
        }
        case "animation": {
          // App .anim files are decoded and played (looping from when the element was drawn); stock and
          // compressed animations fall back to a placeholder.
          const a = ctx.anims && ctx.anims(el.path, el);
          if (a && a.frames.length) {
            const n = Math.floor(((ctx.now - (el.__created || 0)) * a.fps) / 1000);
            const i = el.loop ? n % a.frames.length : Math.min(n, a.frames.length - 1);
            drawRgba(fb, el, { w: a.width, h: a.height, rgba: a.frames[i] });
          } else drawAnimationPlaceholder(fb, el, ctx.now);
          break;
        }
      }
    } catch (err) {
      ctx.onError && ctx.onError(el, err);
    }
  }
  return fb;
}
