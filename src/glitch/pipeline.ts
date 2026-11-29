import { cloneImg, cropImg, pasteImg, type Img, type Rect } from '../img.ts';
import { encodeJpeg } from '../jpeg/encoder.ts';
import { decodeJpeg } from '../jpeg/decoder.ts';
import { hashSeed, Rng } from '../rng.ts';
import { drags, jaggedMask, streaks, tears } from './bleed.ts';
import { corrupt } from './corrupt.ts';
import { canvasOf, coreOf } from './geometry.ts';
import { erase } from './erase.ts';
import { scramble } from './scramble.ts';
import { type Region, type Settings } from '../types.ts';

/**
 * Apply one region to `out` in place, in the spec §5.1 order, and return the
 * canvas rect it touched (null when the region hides nothing).
 */
export function applyRegion(out: Img, region: Region, s: Settings): Rect | null {
  const c = coreOf(region, out.width, out.height);
  if (c === null) return null;
  const rng = new Rng(region.seed ?? hashSeed(s.seed, region.id));
  const canvas = canvasOf(c, s, out.width, out.height);
  const cw = canvas.x1 - canvas.x0;
  const ch = canvas.y1 - canvas.y0;
  const k: Rect = {
    x0: c.core.x0 - canvas.x0,
    y0: c.core.y0 - canvas.y0,
    x1: c.core.x1 - canvas.x0,
    y1: c.core.y1 - canvas.y0,
  };

  // spec §5.1 step 4 + §5.2: the erased core is written into `out` before any
  // later step reads it, so tears can only ever move erased pixels.
  erase(out, c, rng);

  const copy = cropImg(out, canvas);
  if (s.scramble) scramble(copy, k, rng, s.intensity);

  let g: Img | null = null;
  for (let attempt = 0; attempt < 10 && g === null; attempt++) {
    const broken = corrupt(encodeJpeg(copy, { quality: 90, restartInterval: 1 }), rng, s.intensity);
    const im = decodeJpeg(broken);
    if (im.width === copy.width && im.height === copy.height) g = im;
  }
  if (g === null) g = copy; // fallback like glitchcensor.py:144: scrambled only

  const mask = new Uint8Array(cw * ch);
  jaggedMask(mask, cw, k, c.hide, s.jag, rng);

  const o = cropImg(out, canvas); // from out, which already holds the erased core
  if (s.bleed > 0) {
    tears(o, k, c.w, c.h, s.bleed, rng);
    streaks(mask, cw, ch, k, c.w, c.h, s, rng);
  }
  for (let i = 0; i < cw * ch; i++) {
    if (!mask[i]) continue;
    const p = i * 4;
    o.data[p] = g.data[p];
    o.data[p + 1] = g.data[p + 1];
    o.data[p + 2] = g.data[p + 2];
    o.data[p + 3] = g.data[p + 3];
  }
  if (s.bleed > 0) drags(o, k, c.w, c.h, s.bleed, rng);
  pasteImg(out, o, canvas.x0, canvas.y0);
  return canvas;
}

/**
 * Clone the source and apply every region in id order; each region reads the
 * output of the ones before it (spec §5.5), with its own per-region RNG.
 */
export function renderAll(source: Img, regions: Region[], s: Settings): { image: Img; dirty: Rect[] } {
  const image = cloneImg(source);
  const dirty: Rect[] = [];
  for (const region of [...regions].sort((a, b) => a.id - b.id)) {
    const rect = applyRegion(image, region, s);
    if (rect !== null) dirty.push(rect);
  }
  return { image, dirty };
}
