import { createImg, type Img } from '../src/img.ts';
import { Rng } from '../src/rng.ts';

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
