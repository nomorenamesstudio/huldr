import { describe, expect, it } from 'vitest';
import type { Img } from '../src/img.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { noisyImg } from './helpers.ts';
import { DEFAULTS, type RectRegion, type Settings } from '../src/types.ts';

const W = 4000;
const H = 3000;

/** About 15% x 5% of the long side each: a pair of eye strips. */
const EYES: RectRegion[] = [
  { id: 1, kind: 'rect', x: 900, y: 700, w: 600, h: 200 },
  { id: 2, kind: 'rect', x: 2500, y: 2100, w: 600, h: 200 },
];

/** About 30% x 30% of the long side: a face box. */
const FACE: RectRegion[] = [{ id: 1, kind: 'rect', x: 1400, y: 900, w: 1200, h: 1200 }];

const settings = (reach: number): Settings => ({
  ...DEFAULTS,
  technique: 'glitch',
  digital: 'melt',
  seed: 4,
  scale: 1,
  melt: { reach, drip: 1, wobble: 1, taper: 0, sort: 1 },
});

function median3(timed: () => number): number {
  timed(); // warm up
  const times = [timed(), timed(), timed()];
  times.sort((a, b) => a - b);
  return times[1]!;
}

// The slowest Melt: full Drip and Wobble at Reach 1. This guards against regressions.
describe.skipIf(!process.env.PERF)('melt perf: 12 MP, full Drip and Wobble', () => {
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
