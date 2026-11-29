import type { Img, Rect } from '../img.ts';
import type { Rng } from '../rng.ts';
import { MCU, type Core } from '../types.ts';
import { inHide } from './geometry.ts';

export function cellSize(core: Rect): number {
  // multiples of 16 keep every cell ∩ core/hide a union of whole blocks (spec §5.1); never finer than 16
  return Math.max(MCU, Math.round((Math.min(core.x1 - core.x0, core.y1 - core.y0) / 6) / MCU) * MCU);
}

export function erase(img: Img, c: Core, rng: Rng): void {
  const { core, hide } = c;
  const cw = core.x1 - core.x0, ch = core.y1 - core.y0;
  if (cw <= 0 || ch <= 0) return;
  // spec §5.1: shortSide is the core's (rect) or the hide-mask bbox's (brush); brush w/h is that bbox (spec §5.4)
  const size = cellSize(hide === null ? core : { x0: 0, y0: 0, x1: c.w, y1: c.h });
  const nx = Math.ceil(cw / size), ny = Math.ceil(ch / size);
  const meanR = new Int32Array(nx * ny), meanG = new Int32Array(nx * ny), meanB = new Int32Array(nx * ny);
  const cnt = new Int32Array(nx * ny);
  const data = img.data;

  // pass 1: integer cell means over cell ∩ core ∩ hide, reading originals only
  for (let y = core.y0; y < core.y1; y++) {
    const row = Math.floor((y - core.y0) / size) * nx;
    for (let x = core.x0; x < core.x1; x++) {
      if (!inHide(c, x, y)) continue;
      const ci = row + Math.floor((x - core.x0) / size);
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

  // pass 2: noise in row-major order over hidden pixels, 3 draws (R,G,B); the array clamps round(mean+noise)
  for (let y = core.y0; y < core.y1; y++) {
    const row = Math.floor((y - core.y0) / size) * nx;
    for (let x = core.x0; x < core.x1; x++) {
      if (!inHide(c, x, y)) continue;
      const ci = row + Math.floor((x - core.x0) / size);
      const p = (y * img.width + x) * 4;
      data[p] = Math.round(meanR[ci] + rng.gauss(0, 10));
      data[p + 1] = Math.round(meanG[ci] + rng.gauss(0, 10));
      data[p + 2] = Math.round(meanB[ci] + rng.gauss(0, 10));
    }
  }
}
