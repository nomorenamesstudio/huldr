import type { Img, Rect } from '../../img.ts';
import { hashSeed, Rng } from '../../rng.ts';
import { coreOf } from '../../glitch/geometry.ts';
import { ANALOG_DEFAULTS, MCU, type Region, type Settings } from '../../types.ts';
import { canvasOfAnalog, eraseAnalog } from '../apply.ts';
import { hidePixels } from '../patches.ts';
import { impactsOf } from './impacts.ts';
import { glassCanvas, shatter, type MirrorImpact } from './glass.ts';

/**
 * Mirror's joint pass over every Mirror region of a photo (design: Several
 * impacts): erase each region on its own, collect its impacts (each with its own
 * seed, so re-rolling one box only changes its own crack), then shatter the
 * union canvas once. Returns that canvas, or null when no region hides anything.
 */
export function applyMirror(out: Img, regions: Region[], s: Settings): Rect | null {
  const W = out.width;
  const H = out.height;
  const impacts: MirrorImpact[] = [];
  const hidden = new Uint8Array(W * H);
  for (const region of regions) {
    const c = coreOf(region, W, H, MCU);
    if (c === null) continue;
    const regionSeed = region.seed ?? hashSeed(s.seed, region.id);
    const rng = new Rng(regionSeed);
    eraseAnalog(out, c, canvasOfAnalog(c, W, H, 'mirror'), rng);
    impactsOf(c, rng).forEach((imp, k) => impacts.push({ ...imp, seed: hashSeed(regionSeed, k) }));
    const m = hidePixels(region, W, H);
    for (let i = 0; i < m.length; i++) if (m[i]) hidden[i] = 1;
  }
  if (impacts.length === 0) return null;

  const a = s.analog ?? ANALOG_DEFAULTS;
  const canvas = glassCanvas(impacts, a.mirrorReach ?? 0.2, W, H);
  shatter(out, canvas, impacts, hidden, a);
  return canvas;
}
