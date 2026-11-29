import type { Img, Rect } from '../img.ts';
import type { Rng } from '../rng.ts';

// port of glitchcensor.py:40-63 on the core sub-rect; np.roll by +k means out[x] = in[(x-k) mod w]
export function scramble(img: Img, core: Rect, rng: Rng, intensity: number): void {
  const x0 = core.x0, y0 = core.y0;
  const w = core.x1 - core.x0, h = core.y1 - core.y0;
  if (w <= 0 || h <= 0) return;
  const W = img.width;
  const data = img.data;

  // 8x8 block shuffle within each block row; reads a snapshot so writes never feed back
  const bs = 8;
  const bx = Math.floor(w / bs), by = Math.floor(h / bs);
  if (bx > 0 && by > 0) {
    const snap = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const row = ((y0 + y) * W + x0) * 4;
      snap.set(data.subarray(row, row + w * 4), y * w * 4);
    }
    const idx: number[] = [];
    for (let r = 0; r < by; r++) {
      idx.length = 0;
      for (let i = 0; i < bx; i++) idx.push(i);
      rng.shuffle(idx);
      for (let dst = 0; dst < bx; dst++) {
        for (let yy = 0; yy < bs; yy++) {
          const s = ((r * bs + yy) * w + idx[dst] * bs) * 4;
          const d = ((y0 + r * bs + yy) * W + x0 + dst * bs) * 4;
          data.set(snap.subarray(s, s + bs * 4), d);
        }
      }
    }
  }

  // horizontal shear in bands of 2..12 rows
  const rowBuf = new Uint8ClampedArray(w * 4);
  let yb = 0;
  while (yb < h) {
    const band = rng.randint(2, 12);
    const shift = Math.trunc(rng.gauss(0, w * 0.15 * intensity));
    const yEnd = Math.min(yb + band, h);
    const s = ((shift % w) + w) % w;
    if (s !== 0) {
      for (let yy = yb; yy < yEnd; yy++) {
        const row = ((y0 + yy) * W + x0) * 4;
        rowBuf.set(data.subarray(row, row + w * 4));
        // out[x] = in[(x - s) mod w]
        data.set(rowBuf.subarray((w - s) * 4), row);
        data.set(rowBuf.subarray(0, (w - s) * 4), row + s * 4);
      }
    }
    yb += band;
  }

  // RGB channel split: R rolls by +off, B by -off
  const off = Math.max(1, Math.trunc(w * 0.02 * intensity));
  const o = off % w; // np.roll wraps; 0 means identity
  if (o !== 0) {
    const rT = new Uint8ClampedArray(w), bT = new Uint8ClampedArray(w);
    for (let y = 0; y < h; y++) {
      const base = ((y0 + y) * W + x0) * 4;
      for (let x = 0; x < w; x++) {
        rT[x] = data[base + x * 4];
        bT[x] = data[base + x * 4 + 2];
      }
      for (let x = 0; x < w; x++) {
        data[base + x * 4] = rT[((x - o) % w + w) % w];
        data[base + x * 4 + 2] = bT[(x + o) % w];
      }
    }
  }
}
