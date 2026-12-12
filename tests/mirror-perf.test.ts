import { describe, expect, it } from 'vitest';
import { cropImg, type Img, type Rect } from '../src/img.ts';
import { hashSeed, Rng } from '../src/rng.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { coreOf } from '../src/glitch/geometry.ts';
import { canvasOfAnalog, eraseAnalog } from '../src/analog/apply.ts';
import { impactsOf, type Impact } from '../src/analog/mirror/impacts.ts';
import { buildLabels, mirrorCanvas } from '../src/analog/mirror/web.ts';
import { renderMirror } from '../src/analog/mirror/render.ts';
import { noisyImg } from './helpers.ts';
import { ANALOG_DEFAULTS, DEFAULTS, MCU, type RectRegion, type Settings } from '../src/types.ts';

const W = 4000;
const H = 3000;

/** About 15% x 5% of the long side each: a pair of eye strips. */
const EYES: RectRegion[] = [
  { id: 1, kind: 'rect', x: 900, y: 700, w: 600, h: 200, analog: 'mirror' },
  { id: 2, kind: 'rect', x: 2500, y: 2100, w: 600, h: 200, analog: 'mirror' },
];

/** About 30% x 30% of the long side: a face box. */
const FACE: RectRegion[] = [{ id: 1, kind: 'rect', x: 1400, y: 900, w: 1200, h: 1200, analog: 'mirror' }];

const settings = (reach: number): Settings => ({
  ...DEFAULTS,
  technique: 'analog',
  seed: 4,
  analog: { ...ANALOG_DEFAULTS, mirrorReach: reach, mirrorShatter: 1 },
});

/** The joint Mirror pass's inputs, prepared once: erase the regions, then web + labels. */
function prep(src: Img, regions: RectRegion[], reach: number) {
  const base: Img = { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
  const impacts: Impact[] = [];
  for (const region of regions) {
    const c = coreOf(region, W, H, MCU)!;
    const rng = new Rng(region.seed ?? hashSeed(4, region.id));
    eraseAnalog(base, c, canvasOfAnalog(c, W, H, 'mirror'), rng);
    impacts.push(...impactsOf(c, rng));
  }
  const a = settings(reach).analog!;
  const canvas = mirrorCanvas(impacts, reach, W, H);
  const seed = hashSeed(4, regions[0]!.id);
  const { labels, shards } = buildLabels(impacts, canvas, reach, a.mirrorShatter!, W, H, impacts.map((_, k) => hashSeed(seed, k)));
  return { base, canvas, labels, shards, impacts, a, seed };
}

function median3(timed: () => number): number {
  timed(); // warm up
  const times = [timed(), timed(), timed()];
  times.sort((a, b) => a - b);
  return times[1]!;
}

describe.skipIf(!process.env.PERF)('mirror perf: 12 MP, full Shatter', () => {
  let src: Img | undefined;
  const image = (): Img => (src ??= noisyImg(W, H, 9));

  for (const [label, regions] of [
    ['two 600x200 boxes', EYES],
    ['one 1200x1200 box', FACE],
  ] as const) {
    for (const reach of [0, 1]) {
      it(
        `${label}, Reach ${reach}: median of 3 <= 700 ms`,
        { timeout: 180_000 },
        () => {
          const p = prep(image(), regions, reach);
          // renderMirror's own time, reported per case (buildLabels runs in parallel elsewhere)
          const o = cropImg(p.base, p.canvas);
          const pristine = new Uint8ClampedArray(o.data);
          const mirrorMs = median3(() => {
            o.data.set(pristine);
            const t = performance.now();
            renderMirror(o, p.labels, p.shards, p.impacts, p.canvas, p.a, new Rng(p.seed ^ 0x9e3779b9));
            return performance.now() - t;
          });
          console.log(`${label}, Reach ${reach}: renderMirror median ${mirrorMs.toFixed(1)} ms`);

          const ms = median3(() => {
            const t = performance.now();
            renderAll(image(), regions, settings(reach));
            return performance.now() - t;
          });
          expect(ms).toBeLessThanOrEqual(700);
        },
      );
    }
  }
});
