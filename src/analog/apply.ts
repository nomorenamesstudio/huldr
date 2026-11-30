import { cropImg, pasteImg, type Img, type Rect } from '../img.ts';
import { hashSeed, Rng } from '../rng.ts';
import { cellSize, erase } from '../glitch/erase.ts';
import { coreOf } from '../glitch/geometry.ts';
import { shapeMask, shapeOf } from '../glitch/shape.ts';
import { ANALOG_DEFAULTS, MCU, type AnalogEffect, type Core, type Region, type Settings } from '../types.ts';
import { feather, soften } from './blur.ts';
import { burn } from './burn.ts';
import { effectOf } from './sanitize.ts';
import { scratch } from './scratch.ts';
import { tear } from './tear.ts';

/** Canvas padding share of the core's long side, per effect: burn needs room
 *  for its lobed hole, char rim, scorch band and halo, tear for its outline,
 *  paper strip and shadow; scratch 0.6 so stroke overshoot ends tapered and
 *  scattered inside the clip margin, never at the canvas border. */
const PAD: Record<AnalogEffect, number> = { burn: 0.6, tear: 0.6, scratch: 0.6 };

/** The analog canvas: the core padded on every side by the effect's share of
 *  the core's long side, clamped to the image. Rounded up to the block grid —
 *  shapeOf indexes blocks from (core.x0 - canvas.x0), which must land on
 *  whole blocks (spec §5.9 grid rule). */
function canvasOfAnalog(c: Core, W: number, H: number, effect: AnalogEffect): Rect {
  const pad = Math.ceil((PAD[effect] * Math.max(c.core.x1 - c.core.x0, c.core.y1 - c.core.y0)) / c.b) * c.b;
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
  const canvas = canvasOfAnalog(c, out.width, out.height, effect);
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
