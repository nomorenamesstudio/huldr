import { createImg, type Img } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { inHide } from '../src/glitch/geometry.ts';
import type { Core } from '../src/types.ts';

/** Smooth test image: gradients + low-freq sines, fully deterministic. */
export function smoothImg(w: number, h: number): Img {
  const img = createImg(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      img.data[p] = 128 + 60 * (x / w - 0.5) + 30 * Math.sin((2 * Math.PI * 2 * y) / h);
      img.data[p + 1] = 128 + 60 * (y / h - 0.5) + 30 * Math.sin((2 * Math.PI * 2 * x) / w);
      img.data[p + 2] = 128 + 30 * Math.sin((2 * Math.PI * (x + 2 * y)) / w);
    }
  }
  return img;
}

/** Uniform noise, every RGB value in [64,192] (clear of clamping). */
export function noisyImg(w: number, h: number, seed: number): Img {
  const img = createImg(w, h);
  const rng = new Rng(seed);
  for (let p = 0; p < w * h; p++) {
    for (let c = 0; c < 3; c++) img.data[p * 4 + c] = 64 + rng.randrange(129);
  }
  return img;
}

/** Greyscale uniform noise: y in [64,192] with R = G = B = y (spec §5.10 tests). */
export function greyImg(w: number, h: number, seed: number): Img {
  const img = createImg(w, h);
  const rng = new Rng(seed);
  for (let p = 0; p < w * h; p++) {
    const y = 64 + rng.randrange(129);
    img.data[p * 4] = y;
    img.data[p * 4 + 1] = y;
    img.data[p * 4 + 2] = y;
  }
  return img;
}

/** Entropy scan byte range: after the SOS segment header, up to (excluding) the final EOI. */
export function scanRange(j: Uint8Array): { start: number; end: number } {
  let i = 2;
  for (;;) {
    if (j[i] !== 0xff) throw new Error(`expected marker at ${i}`);
    if (j[i + 1] === 0xda) break;
    i += 2 + ((j[i + 2] << 8) | j[i + 3]);
  }
  return { start: i + 2 + ((j[i + 2] << 8) | j[i + 3]), end: j.length - 2 };
}

/** Peak signal-to-noise ratio over the RGB channels only, in dB. */
export function psnr(a: Img, b: Img): number {
  let mse = 0;
  for (let p = 0; p < a.width * a.height; p++) {
    for (let c = 0; c < 3; c++) {
      const d = a.data[p * 4 + c] - b.data[p * 4 + c];
      mse += d * d;
    }
  }
  mse /= a.width * a.height * 3;
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
}

/** Perturb one +d/−d pair of R values on the first two hidden pixels of each
 * erase cell, preserving every cell mean (spec §6 detail-independence probe).
 * The caller keeps values clear of clamping (noisyImg does). */
export function perturbCells(img: Img, c: Core, size: number, d = 20): void {
  const { core } = c;
  const nx = Math.ceil((core.x1 - core.x0) / size);
  const ny = Math.ceil((core.y1 - core.y0) / size);
  for (let cy = 0; cy < ny; cy++) {
    cellLoop: for (let cx = 0; cx < nx; cx++) {
      let first = -1;
      const ys = core.y0 + cy * size;
      const ye = Math.min(ys + size, core.y1);
      const xs = core.x0 + cx * size;
      const xe = Math.min(xs + size, core.x1);
      for (let y = ys; y < ye; y++) {
        for (let x = xs; x < xe; x++) {
          if (!inHide(c, x, y)) continue;
          const p = (y * img.width + x) * 4;
          if (first < 0) {
            first = p;
            continue;
          }
          img.data[first] += d;
          img.data[p] -= d;
          continue cellLoop;
        }
      }
    }
  }
}
