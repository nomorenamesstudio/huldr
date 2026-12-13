import { cloneImg, cropImg, pasteImg, type Img, type Rect } from '../img.ts';
import { encodeJpeg } from '../jpeg/encoder.ts';
import { decodeJpeg } from '../jpeg/decoder.ts';
import { hashSeed, Rng } from '../rng.ts';
import { drags, slips, streaks, tears } from './bleed.ts';
import { autoMono, greyShape, toGrey } from './colour.ts';
import { corrupt } from './corrupt.ts';
import { canvasOf, coreOf } from './geometry.ts';
import { erase } from './erase.ts';
import { boxDownscale, nearestUpscale } from './resample.ts';
import { scramble } from './scramble.ts';
import { shapeMask, shapeOf, shapeRect } from './shape.ts';
import { applyAnalog, effectOf, sanitizeAnalog } from '../analog/apply.ts';
import { applyMirror } from '../analog/mirror/index.ts';
import { mergeTouching, splitBurnPatches } from '../analog/merge.ts';
import { applyMelt } from './melt.ts';
import { applyDither } from './dither.ts';
import { applyAscii } from './ascii.ts';
import { MCU, type Region, type Settings, MAX_SCALE } from '../types.ts';

/**
 * Apply one region to `out` in place, in the spec §5.1 order, and return the
 * canvas rect it touched (null when the region hides nothing).
 *
 * spec §5.9: the block size is B = MCU * scale image px. The erase runs at
 * full resolution on B blocks; then the canvas copy is downscaled by scale so
 * scramble, the JPEG encode/corrupt/decode and the shape composite run in
 * small space with 16 px blocks, and G and the shape mask are upscaled back
 * by nearest neighbour. Tears, streaks, drags and slips stay at full
 * resolution with unchanged lengths.
 */
export function applyRegion(out: Img, region: Region, s: Settings): Rect | null {
  // trust boundary: settings arrive over the worker protocol; the engine only ever sees an integer 1..MAX_SCALE
  const scale = Math.max(1, Math.min(MAX_SCALE, Math.round(s.scale) || 1));
  const B = MCU * scale;
  const c = coreOf(region, out.width, out.height, B);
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
  const sr = shapeRect(shape, cw, ch, B);

  // spec §5.10: 'mono' renders brightness only; 'auto' decides per region from
  // the pre-erase canvas pixels outside the shape (trust boundary: any value
  // but the three known ones falls back to 'auto', the default)
  const mono = s.colour === 'mono' || (s.colour !== 'colour' && autoMono(out, shape, canvas, B));

  // spec §5.1 step 4 + §5.2: the erased shape is written into `out` before any
  // later step reads it, so tears and slips can only ever move erased pixels.
  erase(out, c, shape, canvas, rng);
  if (mono) greyShape(out, shape, canvas, B); // spec §5.10: tears then only ever move grey erased pixels

  const o = cropImg(out, canvas); // full resolution, holds the erased shape
  const copy = boxDownscale(o, scale); // small space; a plain copy at scale 1
  if (s.scramble) {
    // the shape's bounding rect in small space: B-aligned edges divide exactly,
    // ceil covers the edge-clipped far side
    const small: Rect =
      scale === 1
        ? sr
        : { x0: sr.x0 / scale, y0: sr.y0 / scale, x1: Math.ceil(sr.x1 / scale), y1: Math.ceil(sr.y1 / scale) };
    scramble(copy, small, rng, s.intensity);
  }

  let gs: Img | null = null;
  for (let attempt = 0; attempt < 10 && gs === null; attempt++) {
    const broken = corrupt(encodeJpeg(copy, { quality: 90, restartInterval: 1 }), rng, s.intensity);
    const im = decodeJpeg(broken);
    if (im.width === copy.width && im.height === copy.height) gs = im;
  }
  if (gs === null) gs = copy; // fallback like glitchcensor.py:144: scrambled only
  const g = scale === 1 ? gs : nearestUpscale(gs, scale, cw, ch);
  if (mono) toGrey(g); // spec §5.10: everything downstream that copies from G is grey automatically

  // composite mask: the shape blocks expanded to B×B pixel squares (the
  // nearest-upscale of the small 16 px mask); streaks add to it below
  const mask = shapeMask(shape, B, cw, ch);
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
 * Settings.technique 'analog' routes every region through applyAnalog; missing
 * (or 'glitch') keeps the v0.1 pipeline byte-for-byte.
 */
export function renderAll(source: Img, regions: Region[], s: Settings): { image: Img; dirty: Rect[] } {
  const image = cloneImg(source);
  const dirty: Rect[] = [];
  // Melt, Dither and ASCII are one joint pass over every box, like Mirror: wipe all, then draw each
  if (s.technique !== 'analog' && s.digital === 'melt') {
    const rect = applyMelt(image, regions, s);
    if (rect !== null) dirty.push(rect);
    return { image, dirty };
  }
  if (s.technique !== 'analog' && s.digital === 'dither') {
    const rect = applyDither(image, regions, s);
    if (rect !== null) dirty.push(rect);
    return { image, dirty };
  }
  if (s.technique !== 'analog' && s.digital === 'ascii') {
    const rect = applyAscii(image, regions, s);
    if (rect !== null) dirty.push(rect);
    return { image, dirty };
  }
  // trust boundary: analog settings arrive over the worker protocol; sanitize once for every region
  const settings: Settings = s.technique === 'analog' ? { ...s, analog: sanitizeAnalog(s.analog) } : s;
  let todo: Region[] = regions;
  let mirror: Region[] = [];
  if (settings.technique === 'analog') {
    // Mirror is left out of mergeTouching and runs once, last, as a joint pass
    const merged = mergeTouching(regions, source.width, source.height);
    mirror = merged.filter((r) => effectOf(r) === 'mirror');
    todo = splitBurnPatches(merged.filter((r) => effectOf(r) !== 'mirror'), (r) => r.seed ?? hashSeed(settings.seed, r.id), hashSeed);
  }
  for (const region of [...todo].sort((a, b) => a.id - b.id)) {
    const rect = settings.technique === 'analog' ? applyAnalog(image, region, settings) : applyRegion(image, region, settings);
    if (rect !== null) dirty.push(rect);
  }
  if (mirror.length > 0) {
    const rect = applyMirror(image, mirror, settings);
    if (rect !== null) dirty.push(rect);
  }
  return { image, dirty };
}
