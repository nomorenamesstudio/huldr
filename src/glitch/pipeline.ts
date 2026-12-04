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
import { mergeTouching, type Extent } from '../analog/merge.ts';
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

const extentCache = new WeakMap<Img, Map<string, Extent | null>>();

/**
 * Clone the source and apply every region in id order; each region reads the
 * output of the ones before it (spec §5.5), with its own per-region RNG.
 * Settings.technique 'analog' routes every region through applyAnalog; missing
 * (or 'glitch') keeps the v0.1 pipeline byte-for-byte.
 */
export function renderAll(source: Img, regions: Region[], s: Settings): { image: Img; dirty: Rect[] } {
  const image = cloneImg(source);
  const dirty: Rect[] = [];
  // trust boundary: analog settings arrive over the worker protocol; sanitize once for every region
  const settings: Settings = s.technique === 'analog' ? { ...s, analog: sanitizeAnalog(s.analog) } : s;
  // merge regions whose drawn effects meet: each drawn Tear/Scratch box is rendered alone to see where it
  // really paints, then undone. Cached per source image so only moved or re-styled boxes are measured again.
  const a = settings.analog!;
  const extent = (r: Region): Extent | null => {
    const fx = effectOf(r);
    if (r.kind !== 'rect' || fx === 'burn') return null; // painted strokes only merge on contact; Burn's holes blend by themselves
    const sliders = fx === 'tear' ? [a.tearRough, a.tearPaper] : [a.scratchViolence, a.scratchWidth, a.scratchSpread];
    const key = JSON.stringify([r.x, r.y, r.w, r.h, fx, r.seed ?? r.id, settings.seed, sliders]);
    let cache = extentCache.get(source);
    if (!cache || cache.size > 64) extentCache.set(source, (cache = new Map()));
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const rect = applyAnalog(image, r, settings);
    if (rect === null) return null;
    const w = rect.x1 - rect.x0, mask = new Uint8Array(w * (rect.y1 - rect.y0));
    for (let y = rect.y0; y < rect.y1; y++)
      for (let x = rect.x0; x < rect.x1; x++) {
        const p = (y * image.width + x) * 4;
        const d = Math.abs(image.data[p]! - source.data[p]!) + Math.abs(image.data[p + 1]! - source.data[p + 1]!) + Math.abs(image.data[p + 2]! - source.data[p + 2]!);
        mask[(y - rect.y0) * w + x - rect.x0] = d > 48 ? 1 : 0; // ignores the faint soft shadow
      }
    pasteImg(image, cropImg(source, rect), rect.x0, rect.y0);
    const e = { rect, mask };
    cache.set(key, e);
    return e;
  };
  const todo = settings.technique === 'analog' ? mergeTouching(regions, source.width, source.height, extent) : regions;
  for (const region of [...todo].sort((a, b) => a.id - b.id)) {
    const rect = settings.technique === 'analog' ? applyAnalog(image, region, settings) : applyRegion(image, region, settings);
    if (rect !== null) dirty.push(rect);
  }
  return { image, dirty };
}
