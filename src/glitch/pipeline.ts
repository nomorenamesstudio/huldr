import { cloneImg, cropImg, pasteImg, type Img, type Rect } from '../img.ts';
import { encodeJpeg } from '../jpeg/encoder.ts';
import { decodeJpeg } from '../jpeg/decoder.ts';
import { hashSeed, Rng } from '../rng.ts';
import { drags, slips, streaks, tears } from './bleed.ts';
import { corrupt } from './corrupt.ts';
import { canvasOf, coreOf } from './geometry.ts';
import { erase } from './erase.ts';
import { scramble } from './scramble.ts';
import { shapeOf, shapeRect } from './shape.ts';
import { MCU, type Region, type Settings } from '../types.ts';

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

  // spec §5.8: the ragged block shape, drawn before erase so erase covers it; it
  // always contains every core block, and depends only on the RNG
  const shape = shapeOf(c, canvas, s.jag, rng);
  const sr = shapeRect(shape, cw, ch);

  // spec §5.1 step 4 + §5.2: the erased shape is written into `out` before any
  // later step reads it, so tears and slips can only ever move erased pixels.
  erase(out, c, shape, canvas, rng);

  const copy = cropImg(out, canvas);
  if (s.scramble) scramble(copy, sr, rng, s.intensity);

  let g: Img | null = null;
  for (let attempt = 0; attempt < 10 && g === null; attempt++) {
    const broken = corrupt(encodeJpeg(copy, { quality: 90, restartInterval: 1 }), rng, s.intensity);
    const im = decodeJpeg(broken);
    if (im.width === copy.width && im.height === copy.height) g = im;
  }
  if (g === null) g = copy; // fallback like glitchcensor.py:144: scrambled only

  // composite mask: the shape blocks expanded to pixels (streaks add to it below)
  const mask = new Uint8Array(cw * ch);
  for (let j = 0; j < shape.rows; j++) {
    for (let i = 0; i < shape.cols; i++) {
      if (shape.blocks[j * shape.cols + i] === 0) continue;
      const x0 = i * MCU;
      const x1 = Math.min(x0 + MCU, cw);
      const y0 = j * MCU;
      const y1 = Math.min(y0 + MCU, ch);
      for (let y = y0; y < y1; y++) mask.fill(1, y * cw + x0, y * cw + x1);
    }
  }

  const o = cropImg(out, canvas); // from out, which already holds the erased shape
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
  if (s.bleed > 0 || s.intensity > 0) slips(o, g, sr, k, c.w, c.h, s, rng);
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
