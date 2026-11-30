import { createImg, cropImg, type Img, type Rect } from '../img.ts';

/** One horizontal or vertical box pass with edge replication; RGB only, alpha passes through. */
function boxPass(src: Uint8ClampedArray, dst: Uint8ClampedArray, w: number, h: number, radius: number, horizontal: boolean): void {
  const win = 2 * radius + 1;
  if (horizontal) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sR = 0;
      let sG = 0;
      let sB = 0;
      for (let d = -radius; d <= radius; d++) {
        // window at x = 0, edges replicated
        const p = (row + Math.min(w - 1, Math.max(0, d))) * 4;
        sR += src[p];
        sG += src[p + 1];
        sB += src[p + 2];
      }
      for (let x = 0; x < w; x++) {
        if (x > 0) {
          // slide: window(x) = window(x-1) - px[clamp(x-1-radius)] + px[clamp(x+radius)]
          const sub = (row + Math.max(0, x - 1 - radius)) * 4;
          const add = (row + Math.min(w - 1, x + radius)) * 4;
          sR += src[add] - src[sub];
          sG += src[add + 1] - src[sub + 1];
          sB += src[add + 2] - src[sub + 2];
        }
        const q = (row + x) * 4;
        dst[q] = sR / win;
        dst[q + 1] = sG / win;
        dst[q + 2] = sB / win;
        dst[q + 3] = src[q + 3];
      }
    }
  } else {
    for (let x = 0; x < w; x++) {
      let sR = 0;
      let sG = 0;
      let sB = 0;
      for (let d = -radius; d <= radius; d++) {
        const p = (Math.min(h - 1, Math.max(0, d)) * w + x) * 4;
        sR += src[p];
        sG += src[p + 1];
        sB += src[p + 2];
      }
      for (let y = 0; y < h; y++) {
        if (y > 0) {
          const sub = (Math.max(0, y - 1 - radius) * w + x) * 4;
          const add = (Math.min(h - 1, y + radius) * w + x) * 4;
          sR += src[add] - src[sub];
          sG += src[add + 1] - src[sub + 1];
          sB += src[add + 2] - src[sub + 2];
        }
        const q = (y * w + x) * 4;
        dst[q] = sR / win;
        dst[q + 1] = sG / win;
        dst[q + 2] = sB / win;
        dst[q + 3] = src[q + 3];
      }
    }
  }
}

function boxBlur(img: Img, radius: number): Img {
  const { width: w, height: h } = img;
  const tmp = new Uint8ClampedArray(img.data.length);
  const out = createImg(w, h);
  boxPass(img.data, tmp, w, h, radius, true);
  boxPass(tmp, out.data, w, h, radius, false);
  return out;
}

/** Separable Gaussian blur; box x3 approximation when sigma > 8 (plan Task 1).
 *  Edges are replicated; alpha passes through untouched. */
export function gaussianBlur(img: Img, sigma: number): Img {
  if (sigma > 8) {
    // 3 passes of a 2*sigma+1 box have combined variance ~ sigma^2
    const radius = Math.max(1, Math.round(sigma));
    let cur = img;
    for (let p = 0; p < 3; p++) cur = boxBlur(cur, radius);
    return cur;
  }
  const r = Math.max(1, Math.ceil(3 * sigma));
  const kernel = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = 0; i < kernel.length; i++) {
    const d = i - r;
    kernel[i] = Math.exp(-(d * d) / (2 * sigma * sigma));
    sum += kernel[i];
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;

  const { width: w, height: h } = img;
  const tmp = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let aR = 0;
      let aG = 0;
      let aB = 0;
      for (let d = -r; d <= r; d++) {
        const p = (y * w + Math.min(w - 1, Math.max(0, x + d))) * 4;
        const k = kernel[d + r];
        aR += img.data[p] * k;
        aG += img.data[p + 1] * k;
        aB += img.data[p + 2] * k;
      }
      const q = (y * w + x) * 4;
      tmp[q] = aR;
      tmp[q + 1] = aG;
      tmp[q + 2] = aB;
      tmp[q + 3] = img.data[q + 3];
    }
  }
  const out = createImg(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let aR = 0;
      let aG = 0;
      let aB = 0;
      for (let d = -r; d <= r; d++) {
        const p = (Math.min(h - 1, Math.max(0, y + d)) * w + x) * 4;
        const k = kernel[d + r];
        aR += tmp[p] * k;
        aG += tmp[p + 1] * k;
        aB += tmp[p + 2] * k;
      }
      const q = (y * w + x) * 4;
      out.data[q] = aR;
      out.data[q + 1] = aG;
      out.data[q + 2] = aB;
      out.data[q + 3] = tmp[q + 3];
    }
  }
  return out;
}

/** The window around `mask` a blur could touch: the mask's bbox plus the blur's
 *  full reach (3σ, the box passes' spread too), aligned out to 4-px blocks so
 *  the ¼-res path averages exactly the blocks a whole-image blur would. A
 *  masked pixel inside it can never read past the window border, so blurring
 *  the window is byte-identical to blurring the whole image. */
function maskWindow(img: Img, mask: Uint8Array, margin: number): Rect {
  const { width: w, height: h } = img;
  let x0 = w,
    y0 = h,
    x1 = 0,
    y1 = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 0) continue;
    const x = i % w,
      y = (i / w) | 0;
    if (x < x0) x0 = x;
    if (x >= x1) x1 = x + 1;
    if (y < y0) y0 = y;
    if (y >= y1) y1 = y + 1;
  }
  if (x1 <= x0) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  const m = margin + 12; // slack: the box x3 spread and the ¼-res bilinear
  return {
    x0: Math.max(0, Math.floor((x0 - m) / 4) * 4),
    y0: Math.max(0, Math.floor((y0 - m) / 4) * 4),
    x1: Math.min(w, Math.ceil((x1 + m) / 4) * 4),
    y1: Math.min(h, Math.ceil((y1 + m) / 4) * 4),
  };
}

/** Blur and write back only where mask[i]: the analog soften step. It may read
 *  pixels outside the erased area (those are visible anyway) but never writes
 *  there, so pre-erase detail inside the mask stays gone. The blur runs on the
 *  mask's window only — everything it reads is inside, so the result is
 *  byte-identical to the whole-canvas blur at a fraction of the pixels. */
export function soften(img: Img, mask: Uint8Array, sigma: number): void {
  const win = maskWindow(img, mask, Math.ceil(3 * sigma));
  if (win.x1 <= win.x0) return;
  const blurred = gaussianBlur(cropImg(img, win), sigma);
  const ww = win.x1 - win.x0;
  const { width: w } = img;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 0) continue;
    const x = i % w,
      y = (i / w) | 0;
    const b = ((y - win.y0) * ww + (x - win.x0)) * 4;
    const p = i * 4;
    img.data[p] = blurred.data[b];
    img.data[p + 1] = blurred.data[b + 1];
    img.data[p + 2] = blurred.data[b + 2]; // alpha: effects own it later (Task 5)
  }
}

/**
 * Feather the edge of `mask` into its surroundings: pixels outside the mask
 * blend towards a blur of `img`, fully at the mask edge, fading to exactly
 * zero at about `reach` px. Inside the mask nothing changes. Reads only `img`
 * (erased inside, visible outside), so it never brings back hidden detail.
 * Both blurs run on the mask's window plus `reach`; every pixel with any
 * feather left lies inside it, so the result is byte-identical.
 */
export function feather(img: Img, mask: Uint8Array, reach: number): void {
  const { width: w, height: h, data } = img;
  const sigma = reach / 2;
  const win = maskWindow(img, mask, Math.ceil(3 * sigma) + reach + 8);
  if (win.x1 <= win.x0) return;
  const ww = win.x1 - win.x0;
  const wh = win.y1 - win.y0;
  const sub = cropImg(img, win);
  const soft = gaussianBlur(sub, sigma);
  const m = createImg(ww, wh);
  for (let y = 0; y < wh; y++) {
    const src = (win.y0 + y) * w + win.x0;
    for (let x = 0; x < ww; x++) m.data[(y * ww + x) * 4] = mask[src + x] ? 255 : 0;
  }
  const mb = gaussianBlur(m, sigma).data;
  for (let y = win.y0; y < win.y1; y++) {
    const row = (y - win.y0) * ww - win.x0;
    for (let x = win.x0; x < win.x1; x++) {
      const i = y * w + x;
      if (mask[i]) continue;
      // 2·coverage is ~1 at the edge; the 0.05 floor makes the far tail exactly 0
      const t = Math.min(1, Math.max(0, ((2 * mb[(row + x) * 4]!) / 255 - 0.05) / 0.95));
      if (t === 0) continue;
      for (let c = 0; c < 3; c++) data[i * 4 + c] = data[i * 4 + c]! + (soft.data[(row + x) * 4 + c]! - data[i * 4 + c]!) * t;
    }
  }
}
