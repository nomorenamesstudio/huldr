import type { Img, Rect } from '../img.ts';
import type { Rng } from '../rng.ts';
import { type Core } from '../types.ts';
import type { Shape } from './shape.ts';

/** B is the block size in image px (spec §5.9). */
export function cellSize(core: Rect, B: number): number {
  // multiples of B keep every cell ∩ shape a union of whole blocks (spec §5.1/§5.8/§5.9); never finer than B
  return Math.max(B, Math.round((Math.min(core.x1 - core.x0, core.y1 - core.y0) / 6) / B) * B);
}

/**
 * Erase the whole shape (spec §5.8: more is hidden, never less — the shape
 * always contains the core) at full resolution. Cell means are over cell ∩
 * shape at B px block granularity, so every mean still covers whole blocks
 * (at least B² pixels). The cell grid sits at the core origin, extended to
 * negative indices; noise is unchanged. Block size comes from the core (spec §5.9).
 */
export function erase(img: Img, c: Core, shape: Shape, canvas: Rect, rng: Rng): void {
  const { core, hide, b: B } = c;
  const cw = canvas.x1 - canvas.x0;
  const ch = canvas.y1 - canvas.y0;
  if (cw <= 0 || ch <= 0) return;
  // spec §5.1: shortSide is the core's (rect) or the hide-mask bbox's (brush); brush w/h is that bbox (spec §5.4)
  const size = cellSize(hide === null ? core : { x0: 0, y0: 0, x1: c.w, y1: c.h }, B);
  // cell indices at the core origin, extended to negative indices for shape blocks left of/above the core
  const cx0 = Math.floor((canvas.x0 - core.x0) / size);
  const cx1 = Math.floor((canvas.x1 - 1 - core.x0) / size);
  const cy0 = Math.floor((canvas.y0 - core.y0) / size);
  const cy1 = Math.floor((canvas.y1 - 1 - core.y0) / size);
  const ncx = cx1 - cx0 + 1;
  const ncy = cy1 - cy0 + 1;
  const meanR = new Int32Array(ncx * ncy), meanG = new Int32Array(ncx * ncy), meanB = new Int32Array(ncx * ncy);
  const cnt = new Int32Array(ncx * ncy);
  const data = img.data;
  const cols = shape.cols;

  // pass 1: integer cell means over cell ∩ shape, reading originals only
  for (let y = canvas.y0; y < canvas.y1; y++) {
    const brow = Math.floor((y - canvas.y0) / B) * cols;
    const cellRow = (Math.floor((y - core.y0) / size) - cy0) * ncx;
    for (let x = canvas.x0; x < canvas.x1; x++) {
      if (shape.blocks[brow + Math.floor((x - canvas.x0) / B)] === 0) continue;
      const ci = cellRow + Math.floor((x - core.x0) / size) - cx0;
      const p = (y * img.width + x) * 4;
      meanR[ci] += data[p];
      meanG[ci] += data[p + 1];
      meanB[ci] += data[p + 2];
      cnt[ci]++;
    }
  }
  for (let k = 0; k < cnt.length; k++) {
    if (cnt[k] === 0) continue;
    meanR[k] = Math.round(meanR[k] / cnt[k]);
    meanG[k] = Math.round(meanG[k] / cnt[k]);
    meanB[k] = Math.round(meanB[k] / cnt[k]);
  }

  // pass 2: noise in row-major order over shape pixels, 3 draws (R,G,B); the array clamps round(mean+noise)
  for (let y = canvas.y0; y < canvas.y1; y++) {
    const brow = Math.floor((y - canvas.y0) / B) * cols;
    const cellRow = (Math.floor((y - core.y0) / size) - cy0) * ncx;
    for (let x = canvas.x0; x < canvas.x1; x++) {
      if (shape.blocks[brow + Math.floor((x - canvas.x0) / B)] === 0) continue;
      const ci = cellRow + Math.floor((x - core.x0) / size) - cx0;
      const p = (y * img.width + x) * 4;
      data[p] = Math.round(meanR[ci] + rng.gauss(0, 10));
      data[p + 1] = Math.round(meanG[ci] + rng.gauss(0, 10));
      data[p + 2] = Math.round(meanB[ci] + rng.gauss(0, 10));
    }
  }
}
