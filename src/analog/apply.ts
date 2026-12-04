import { cropImg, pasteImg, type Img, type Rect } from '../img.ts';
import { hashSeed, Rng } from '../rng.ts';
import { cellSize, erase } from '../glitch/erase.ts';
import { coreOf } from '../glitch/geometry.ts';
import { shapeMask, shapeOf } from '../glitch/shape.ts';
import { ANALOG_DEFAULTS, MCU, type AnalogEffect, type AnalogSettings, type Core, type Region, type Settings } from '../types.ts';
import { padOf } from './pad.ts';
import { feather, soften } from './blur.ts';
import { burn } from './burn.ts';
import { scratch } from './scratch.ts';
import { tear } from './tear.ts';

/** Trust boundary: analog settings arrive over the worker protocol. Numbers clamped to [0,1], NaN/missing -> default. */
export function sanitizeAnalog(a: unknown): AnalogSettings {
  const o = a !== null && typeof a === 'object' ? (a as Record<string, unknown>) : {};
  const num = (key: keyof AnalogSettings): number => {
    const v = o[key];
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : (ANALOG_DEFAULTS[key] ?? 0.5);
  };
  return {
    burnSize: num('burnSize'),
    burnRim: num('burnRim'),
    tearRough: num('tearRough'),
    scratchViolence: num('scratchViolence'),
    scratchWidth: num('scratchWidth'),
    scratchSpread: num('scratchSpread'),
    tearPaper: num('tearPaper'),
  };
}

/** Trust boundary: a missing or unknown effect falls back to burn (design: State). */
export function effectOf(r: Region): AnalogEffect {
  return r.analog === 'tear' || r.analog === 'scratch' ? r.analog : 'burn';
}

/** The analog canvas: the core padded on every side by the effect's share of
 *  the core's long side, clamped to the image. Rounded up to the block grid —
 *  shapeOf indexes blocks from (core.x0 - canvas.x0), which must land on
 *  whole blocks (spec §5.9 grid rule). */
export function canvasOfAnalog(c: Core, W: number, H: number, effect: AnalogEffect, padOverride?: number): Rect {
  const pad = padOverride ?? padOf(c, effect);
  return {
    x0: Math.max(0, c.core.x0 - pad),
    y0: Math.max(0, c.core.y0 - pad),
    x1: Math.min(W, c.core.x1 + pad),
    y1: Math.min(H, c.core.y1 + pad),
  };
}

/**
 * Apply one analog region to `out` in place and return the canvas rect it
 * touched (null when the region hides nothing) — the same contract as
 * applyRegion. Steps (plan Task 1): core at a fixed B = 16 whatever the glitch
 * block size is, plain core/hide shape (jag 0), the existing erase, a soften
 * blur over the erased area, then the box's effect. After the erase nothing
 * inside the shape depends on more than cell means, and soften only reads
 * erased or visible pixels, so the v0.1 detail-independence argument holds.
 */
export function applyAnalog(out: Img, region: Region, s: Settings): Rect | null {
  const c = coreOf(region, out.width, out.height, MCU);
  if (c === null) return null;
  const rng = new Rng(region.seed ?? hashSeed(s.seed, region.id));
  const effect = effectOf(region);
  const canvas = canvasOfAnalog(c, out.width, out.height, effect, region.kind === 'brush' ? region.pad : undefined);
  const cw = canvas.x1 - canvas.x0;
  const ch = canvas.y1 - canvas.y0;

  // jag 0: the shape is exactly the core blocks (rect) or the hide blocks (brush)
  const shape = shapeOf(c, canvas, 0, rng);
  erase(out, c, shape, canvas, rng);

  const o = cropImg(out, canvas);
  // soften: σ around half the erase cell size, the same cell size the erase used
  const mask = shapeMask(shape, MCU, cw, ch);
  const cell = cellSize(c.hide === null ? c.core : { x0: 0, y0: 0, x1: c.w, y1: c.h }, MCU);
  soften(o, mask, cell / 2);
  if (effect === 'scratch') {
    // thin scratches show the erased box between them: feather its edge into the
    // photo (owner request), ending well before any canvas side inside the photo
    const room = Math.min(
      canvas.x0 === 0 ? Infinity : c.core.x0 - canvas.x0,
      canvas.y0 === 0 ? Infinity : c.core.y0 - canvas.y0,
      canvas.x1 === out.width ? Infinity : canvas.x1 - c.core.x1,
      canvas.y1 === out.height ? Infinity : canvas.y1 - c.core.y1,
    );
    const reach = Math.min(cell / 2, (room - 12) / 1.2);
    if (reach >= 3) feather(o, mask, reach);
  }

  switch (effect) {
    case 'burn':
      burn(o, canvas, c, s.analog ?? ANALOG_DEFAULTS, rng);
      break;
    case 'tear':
      tear(o, canvas, c, s.analog ?? ANALOG_DEFAULTS, rng, { W: out.width, H: out.height });
      break;
    case 'scratch':
      scratch(o, canvas, c, s.analog ?? ANALOG_DEFAULTS, rng, { W: out.width, H: out.height });
      break;
  }

  pasteImg(out, o, canvas.x0, canvas.y0);
  return canvas;
}
