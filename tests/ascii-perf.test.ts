import { describe, expect, it } from 'vitest';
import type { Img } from '../src/img.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { noisyImg } from './helpers.ts';
import { ASCII_DEFAULTS, DEFAULTS, type RectRegion, type Settings } from '../src/types.ts';

const W = 4000;
const H = 3000;

/** About 15% x 5% of the long side each: a pair of eye strips. */
const EYES: RectRegion[] = [
  { id: 1, kind: 'rect', x: 900, y: 700, w: 600, h: 200 },
  { id: 2, kind: 'rect', x: 2500, y: 2100, w: 600, h: 200 },
];

/** About 30% x 30% of the long side: a face box. */
const FACE: RectRegion[] = [{ id: 1, kind: 'rect', x: 1400, y: 900, w: 1200, h: 1200 }];

// the slowest ASCII: smallest cells (Size 0), full overflow, coloured ink on the
// photo ground and the densest (10x10) glyph set
const SETTINGS: Settings = {
  ...DEFAULTS,
  technique: 'glitch',
  digital: 'ascii',
  seed: 4,
  scale: 1,
  ascii: { ...ASCII_DEFAULTS, size: 0, overflow: 1, ink: 'colour', ground: 'photo', chars: 'kana' },
};

function median3(timed: () => number): number {
  timed(); // warm up
  const times = [timed(), timed(), timed()];
  times.sort((a, b) => a - b);
  return times[1]!;
}

// This guards against regressions.
describe.skipIf(!process.env.PERF)('ascii perf: 12 MP, full overflow, smallest cells', () => {
  let src: Img | undefined;
  const image = (): Img => (src ??= noisyImg(W, H, 9));

  for (const [label, regions] of [
    ['two 600x200 boxes', EYES],
    ['one 1200x1200 box', FACE],
  ] as const) {
    it(
      `${label}: median of 3 <= 2000 ms`,
      { timeout: 180_000 },
      () => {
        const ms = median3(() => {
          const t = performance.now();
          renderAll(image(), regions, SETTINGS);
          return performance.now() - t;
        });
        console.log(`${label}: renderAll median ${ms.toFixed(0)} ms`);
        expect(ms).toBeLessThanOrEqual(2000);
      },
    );
  }
});
