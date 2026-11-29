import type { Img, Rect } from '../img.ts';
import type { Rng } from '../rng.ts';
import { MCU, type Settings } from '../types.ts';

export type Band = { y: number; h: number };

const BAND_HS = [1, 1, 2, 2, 3, 4, 6, 8, 16] as const;
const SIDES = ['l', 'r', 'r', 'l', 'both'] as const;

export function bandY(rng: Rng, k: Rect, ch: number): Band {
  const kh = k.y1 - k.y0;
  const cy = (k.y0 + k.y1) / 2;
  // spec §5.3: clip so a band never starts or ends past the canvas bottom
  const y = Math.max(0, Math.min(Math.round(rng.gauss(cy, kh * 0.55 + 1)), ch - 1));
  const h = Math.min(rng.choice(BAND_HS), ch - y);
  return { y, h };
}

export function runLen(rng: Rng, w: number, bleed: number): number {
  return Math.floor(rng.expovariate(1 / (w * 0.45 * bleed + 1)));
}

function fill(mask: Uint8Array, cw: number, ch: number, y0: number, y1: number, x0: number, x1: number): void {
  const ys = Math.max(0, y0);
  const ye = Math.min(y1, ch);
  const xs = Math.max(0, x0);
  const xe = Math.min(x1, cw);
  for (let y = ys; y < ye; y++) {
    const row = y * cw;
    for (let x = xs; x < xe; x++) mask[row + x] = 1;
  }
}

export function jaggedMask(mask: Uint8Array, cw: number, k: Rect, hide: Uint8Array | null, jag: number, rng: Rng): void {
  const ch = mask.length / cw;
  const rows = Math.ceil((k.y1 - k.y0) / MCU);
  const cols = Math.ceil((k.x1 - k.x0) / MCU);
  for (let i = 0; i < rows; i++) {
    // two draws every block row, even empty brush rows, so the draw count is fixed
    const jL = rng.randint(0, jag);
    const jR = rng.randint(0, jag);
    const y0 = k.y0 + i * MCU;
    const y1 = Math.min(y0 + MCU, k.y1);
    if (hide === null) {
      fill(mask, cw, ch, y0, y1, k.x0 - MCU * jL, k.x1 + MCU * jR);
      continue;
    }
    let L = -1;
    let R = -1;
    for (let c = 0; c < cols; c++) {
      if (hide[i * cols + c]) {
        if (L < 0) L = c;
        R = c;
      }
    }
    if (L < 0) continue; // block row with no hidden blocks gets no mask
    fill(mask, cw, ch, y0, y1, k.x0 + L * MCU - MCU * jL, k.x0 + (R + 1) * MCU + MCU * jR);
  }
}

export function tears(canvasPx: Img, k: Rect, w: number, h: number, bleed: number, rng: Rng): void {
  const cw = canvasPx.width;
  const ch = canvasPx.height;
  const data = canvasPx.data;
  const count = Math.floor((4 + h / 12) * bleed);
  const row = new Uint8ClampedArray(cw * 4);
  for (let i = 0; i < count; i++) {
    const band = bandY(rng, k, ch);
    const shift = Math.round(rng.gauss(0, w * 0.08));
    for (let y = band.y; y < band.y + band.h; y++) {
      const off = y * cw * 4;
      row.set(data.subarray(off, off + cw * 4));
      for (let x = 0; x < cw; x++) {
        const s = ((((x - shift) % cw) + cw) % cw) * 4; // np.roll by +shift: out[x] = in[(x-shift) mod cw]
        const d = x * 4;
        data[off + d] = row[s];
        data[off + d + 1] = row[s + 1];
        data[off + d + 2] = row[s + 2];
        data[off + d + 3] = row[s + 3];
      }
    }
  }
}

export function streaks(mask: Uint8Array, cw: number, ch: number, k: Rect, w: number, h: number, s: Settings, rng: Rng): void {
  const count = Math.floor((6 + h / 6) * s.bleed * (0.5 + s.intensity));
  for (let i = 0; i < count; i++) {
    const band = bandY(rng, k, ch);
    const side = rng.choice(SIDES);
    if (side === 'l' || side === 'both') {
      const rl = runLen(rng, w, s.bleed);
      fill(mask, cw, ch, band.y, band.y + band.h, Math.max(0, k.x0 - rl), Math.min(cw, k.x0 + MCU));
    }
    if (side === 'r' || side === 'both') {
      const rl = runLen(rng, w, s.bleed);
      // clamp start: a negative k.x1-MCU can only happen on images narrower than one block
      fill(mask, cw, ch, band.y, band.y + band.h, Math.max(0, k.x1 - MCU), Math.min(cw, k.x1 + rl));
    }
  }
}

export function drags(canvasPx: Img, k: Rect, w: number, h: number, bleed: number, rng: Rng): void {
  const cw = canvasPx.width;
  const ch = canvasPx.height;
  const data = canvasPx.data;
  const count = Math.floor((2 + h / 20) * bleed);
  for (let i = 0; i < count; i++) {
    const band = bandY(rng, k, ch);
    const bh = Math.min(band.h, 4);
    if (rng.random() < 0.5) {
      // smear the core-edge column leftwards; writes stay strictly left of the core
      const rl = runLen(rng, w, bleed);
      const x0 = Math.max(0, k.x0 - rl);
      for (let y = band.y; y < band.y + bh; y++) {
        const src = (y * cw + k.x0) * 4;
        for (let x = x0; x < k.x0; x++) {
          const dst = (y * cw + x) * 4;
          data[dst] = data[src];
          data[dst + 1] = data[src + 1];
          data[dst + 2] = data[src + 2];
          data[dst + 3] = data[src + 3];
        }
      }
    } else {
      const rl = runLen(rng, w, bleed);
      const x1 = Math.min(cw, k.x1 + rl);
      for (let y = band.y; y < band.y + bh; y++) {
        const src = (y * cw + k.x1 - 1) * 4;
        for (let x = k.x1; x < x1; x++) {
          const dst = (y * cw + x) * 4;
          data[dst] = data[src];
          data[dst + 1] = data[src + 1];
          data[dst + 2] = data[src + 2];
          data[dst + 3] = data[src + 3];
        }
      }
    }
  }
}
