import { createImg, type Img } from '../img.ts';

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

/** Blur and write back only where mask[i]: the analog soften step. It may read
 *  pixels outside the erased area (those are visible anyway) but never writes
 *  there, so pre-erase detail inside the mask stays gone. */
export function soften(img: Img, mask: Uint8Array, sigma: number): void {
  const blurred = gaussianBlur(img, sigma);
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 0) continue;
    const p = i * 4;
    img.data[p] = blurred.data[p];
    img.data[p + 1] = blurred.data[p + 1];
    img.data[p + 2] = blurred.data[p + 2]; // alpha: effects own it later (Task 5)
  }
}

/**
 * Feather the edge of `mask` into its surroundings: pixels outside the mask
 * blend towards a blur of `img`, fully at the mask edge, fading to exactly
 * zero at about `reach` px. Inside the mask nothing changes. Reads only `img`
 * (erased inside, visible outside), so it never brings back hidden detail.
 */
export function feather(img: Img, mask: Uint8Array, reach: number): void {
  const { width: w, height: h, data } = img;
  const sigma = reach / 2;
  const soft = gaussianBlur(img, sigma);
  const m = createImg(w, h);
  for (let i = 0; i < w * h; i++) m.data[i * 4] = mask[i] ? 255 : 0;
  const mb = gaussianBlur(m, sigma).data;
  for (let i = 0; i < w * h; i++) {
    if (mask[i]) continue;
    // 2·coverage is ~1 at the edge; the 0.05 floor makes the far tail exactly 0
    const t = Math.min(1, Math.max(0, ((2 * mb[i * 4]!) / 255 - 0.05) / 0.95));
    if (t === 0) continue;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = data[i * 4 + c]! + (soft.data[i * 4 + c]! - data[i * 4 + c]!) * t;
  }
}
