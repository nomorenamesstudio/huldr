import { cropImg, pasteImg, type Img, type Rect } from '../../img.ts';
import { hashSeed, Rng } from '../../rng.ts';
import { coreOf } from '../../glitch/geometry.ts';
import { ANALOG_DEFAULTS, MCU, type Region, type Settings } from '../../types.ts';
import { canvasOfAnalog, eraseAnalog } from '../apply.ts';
import { impactsOf, type Impact } from './impacts.ts';
import { renderMirror } from './render.ts';
import { buildLabels, mirrorCanvas } from './web.ts';

/**
 * Mirror's joint pass over every Mirror region of a photo (design: Several
 * impacts): erase each region on its own, collect its impacts, then one crack
 * web, shard-label map and shard render over the union canvas, pasted back.
 * Returns the joint canvas, or null when no region hides anything.
 */
export function applyMirror(out: Img, regions: Region[], s: Settings): Rect | null {
  const W = out.width;
  const H = out.height;
  const impacts: Impact[] = [];
  // one web seed per impact, so re-rolling one box changes only its own web
  const seeds: number[] = [];
  for (const region of regions) {
    const c = coreOf(region, W, H, MCU);
    if (c === null) continue;
    const regionSeed = region.seed ?? hashSeed(s.seed, region.id);
    const rng = new Rng(regionSeed);
    eraseAnalog(out, c, canvasOfAnalog(c, W, H, 'mirror'), rng);
    const imps = impactsOf(c, rng);
    for (let k = 0; k < imps.length; k++) seeds.push(hashSeed(regionSeed, k));
    impacts.push(...imps);
  }
  if (impacts.length === 0) return null;

  const a = s.analog ?? ANALOG_DEFAULTS;
  const reach = a.mirrorReach ?? 0.2;
  const canvas = mirrorCanvas(impacts, reach, W, H);
  const o = cropImg(out, canvas);
  const seed = hashSeed(s.seed, regions[0]!.id);
  const { labels, shards } = buildLabels(impacts, canvas, reach, a.mirrorShatter ?? 0.5, W, H, seeds);
  renderMirror(o, labels, shards, impacts, canvas, a, new Rng(seed ^ 0x9e3779b9));
  pasteImg(out, o, canvas.x0, canvas.y0);
  return canvas;
}
