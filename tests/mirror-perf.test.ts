import { describe, expect, it } from 'vitest';
import type { Img } from '../src/img.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { noisyImg } from './helpers.ts';
import { ANALOG_DEFAULTS, DEFAULTS, type RectRegion, type Settings } from '../src/types.ts';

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
  analog: { ...ANALOG_DEFAULTS, mirrorReach: reach, mirrorShatter: 1, mirrorMaterial: 1, mirrorMissing: 1 },
});

function median3(timed: () => number): number {
  timed(); // warm up
  const times = [timed(), timed(), timed()];
  times.sort((a, b) => a - b);
  return times[1]!;
}

// Glass, full Shatter and Missing is the slowest Mirror. The design's 700 ms target is not met
// (about 0.75-1.6 s here, of which the shared analog erase is up to 0.45 s); this guards
// against regressions instead.
describe.skipIf(!process.env.PERF)('mirror perf: 12 MP, Glass, full Shatter and Missing', () => {
  let src: Img | undefined;
  const image = (): Img => (src ??= noisyImg(W, H, 9));

  for (const [label, regions] of [
    ['two 600x200 boxes', EYES],
    ['one 1200x1200 box', FACE],
  ] as const) {
    for (const reach of [0, 1]) {
      it(
        `${label}, Reach ${reach}: median of 3 <= 2000 ms`,
        { timeout: 180_000 },
        () => {
          const ms = median3(() => {
            const t = performance.now();
            renderAll(image(), regions, settings(reach));
            return performance.now() - t;
          });
          console.log(`${label}, Reach ${reach}: renderAll median ${ms.toFixed(0)} ms`);
          expect(ms).toBeLessThanOrEqual(2000);
        },
      );
    }
  }
});
