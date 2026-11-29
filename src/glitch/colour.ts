import type { Img, Rect } from '../img.ts';
import type { Shape } from './shape.ts';

/** spec §5.10: luma y = round(0.299R + 0.587G + 0.114B), with R = G = B = y. */
export function toGrey(img: Img): void {
  const d = img.data;
  for (let p = 0; p < d.length; p += 4) {
    const y = Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
    d[p] = y;
    d[p + 1] = y;
    d[p + 2] = y;
  }
}

/**
 * spec §5.10 mono: luma-convert the shape area of `out` right after the erase,
 * so tears and slips can only ever move grey erased pixels out of the shape.
 */
export function greyShape(img: Img, shape: Shape, canvas: Rect, B: number): void {
  const cols = shape.cols;
  const d = img.data;
  for (let y = canvas.y0; y < canvas.y1; y++) {
    const brow = Math.floor((y - canvas.y0) / B) * cols;
    for (let x = canvas.x0; x < canvas.x1; x++) {
      if (shape.blocks[brow + Math.floor((x - canvas.x0) / B)] === 0) continue;
      const p = (y * img.width + x) * 4;
      const yv = Math.round(0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
      d[p] = yv;
      d[p + 1] = yv;
      d[p + 2] = yv;
    }
  }
}

/**
 * spec §5.10 auto, decided before the erase from the canvas pixels OUTSIDE the
 * shape only (never core or shape, so the §6 detail-independence perturbation
 * of R by ±20 cannot flip it): mono when ≥ 99% of them have
 * max(R,G,B) − min(R,G,B) ≤ 6. No pixels outside the shape (a region covering
 * the whole image) → colour.
 */
export function autoMono(img: Img, shape: Shape, canvas: Rect, B: number): boolean {
  const cols = shape.cols;
  const d = img.data;
  let n = 0;
  let sat = 0;
  for (let y = canvas.y0; y < canvas.y1; y++) {
    const brow = Math.floor((y - canvas.y0) / B) * cols;
    for (let x = canvas.x0; x < canvas.x1; x++) {
      if (shape.blocks[brow + Math.floor((x - canvas.x0) / B)] !== 0) continue;
      const p = (y * img.width + x) * 4;
      n++;
      if (Math.max(d[p], d[p + 1], d[p + 2]) - Math.min(d[p], d[p + 1], d[p + 2]) > 6) sat++;
    }
  }
  return n > 0 && sat * 100 <= n; // ≥ 99% grey ⟺ ≤ 1% saturated
}
