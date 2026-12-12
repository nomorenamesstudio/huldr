import type { Img, Rect } from '../../img.ts';
import { hashSeed, Rng } from '../../rng.ts';
import { coreOf } from '../../glitch/geometry.ts';
import { MCU, type Region, type Settings } from '../../types.ts';
import { canvasOfAnalog, eraseAnalog } from '../apply.ts';

/**
 * Mirror's joint pass over every Mirror region of a photo (design: Several
 * impacts). Task 1: only the per-region erase, over each region's Mirror canvas;
 * the crack web and shards are drawn on top in Tasks 3–4. Returns the union of
 * the canvases it touched, or null when no region hides anything.
 */
export function applyMirror(out: Img, regions: Region[], s: Settings): Rect | null {
  let union: Rect | null = null;
  for (const region of regions) {
    const c = coreOf(region, out.width, out.height, MCU);
    if (c === null) continue;
    const canvas = canvasOfAnalog(c, out.width, out.height, 'mirror');
    eraseAnalog(out, c, canvas, new Rng(region.seed ?? hashSeed(s.seed, region.id)));
    union =
      union === null
        ? { ...canvas }
        : {
            x0: Math.min(union.x0, canvas.x0),
            y0: Math.min(union.y0, canvas.y0),
            x1: Math.max(union.x1, canvas.x1),
            y1: Math.max(union.y1, canvas.y1),
          };
  }
  return union;
}
