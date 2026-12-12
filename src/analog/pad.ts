import type { AnalogEffect, Core } from '../types.ts';

/** Canvas padding share of the core's long side, per effect: burn needs room for
 *  its lobed hole, wide rim, stain and halo (Spread must stay live on wide eye
 *  boxes); tear for its outline, paper band and shadow; scratch so stroke
 *  overshoot ends tapered inside the clip margin. */
const PAD: Record<AnalogEffect, number> = { burn: 1.2, tear: 0.6, scratch: 0.6, mirror: 0.25 };

/** The canvas pad in image px, rounded up to the block grid (shapeOf indexes
 *  blocks from core.x0 - canvas.x0, which must land on whole blocks). */
export function padOf(c: Core, effect: AnalogEffect): number {
  return Math.ceil((PAD[effect] * Math.max(c.core.x1 - c.core.x0, c.core.y1 - c.core.y0)) / c.b) * c.b;
}
