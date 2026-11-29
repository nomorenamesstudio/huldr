import { describe, expect, it } from 'vitest';
import { cloneImg, createImg, type Img, type Rect } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { scramble } from '../src/glitch/scramble.ts';

// local copy of the Task 2 helper (tests/helpers.ts may be created in parallel): values in [64,192]
function noisyImg(w: number, h: number, seed: number): Img {
  const rng = new Rng(seed);
  const img = createImg(w, h);
  for (let p = 0; p < w * h; p++) {
    img.data[p * 4 + 0] = 64 + rng.randrange(129);
    img.data[p * 4 + 1] = 64 + rng.randrange(129);
    img.data[p * 4 + 2] = 64 + rng.randrange(129);
  }
  return img;
}

function sortedChannels(img: Img, r: Rect): number[][] {
  const chans: number[][] = [[], [], []];
  for (let y = r.y0; y < r.y1; y++) {
    for (let x = r.x0; x < r.x1; x++) {
      const p = (y * img.width + x) * 4;
      for (let ch = 0; ch < 3; ch++) chans[ch].push(img.data[p + ch]);
    }
  }
  for (const ch of chans) ch.sort((a, b) => a - b);
  return chans;
}

// one block-aligned core and one clipped/odd core (partial 8x8 blocks at the edges)
const CORES: Rect[] = [
  { x0: 16, y0: 16, x1: 64, y1: 64 }, // 48x48
  { x0: 48, y0: 48, x1: 78, y1: 66 }, // 30x18, not multiples of 8
];

describe('scramble', () => {
  for (const core of CORES) {
    it(`core ${core.x0},${core.y0},${core.x1},${core.y1}: pixels outside the core are unchanged`, () => {
      const img = noisyImg(80, 80, 5);
      const before = cloneImg(img);
      scramble(img, core, new Rng(5), 0.7);
      let changedInside = 0;
      for (let y = 0; y < 80; y++) {
        for (let x = 0; x < 80; x++) {
          const p = (y * 80 + x) * 4;
          const same = before.data[p] === img.data[p]
            && before.data[p + 1] === img.data[p + 1]
            && before.data[p + 2] === img.data[p + 2]
            && before.data[p + 3] === img.data[p + 3];
          const inside = x >= core.x0 && x < core.x1 && y >= core.y0 && y < core.y1;
          if (!inside) expect(same).toBe(true);
          else if (!same) changedInside++;
        }
      }
      expect(changedInside).toBeGreaterThan(0); // the core really was scrambled
    });

    it(`core ${core.x0},${core.y0},${core.x1},${core.y1}: per-channel sorted values inside the core are unchanged`, () => {
      const img = noisyImg(80, 80, 6);
      const before = sortedChannels(img, core);
      scramble(img, core, new Rng(8), 0.7);
      expect(sortedChannels(img, core)).toEqual(before);
    });

    it(`core ${core.x0},${core.y0},${core.x1},${core.y1}: deterministic per seed`, () => {
      const a = noisyImg(80, 80, 7);
      const b = cloneImg(a);
      scramble(a, core, new Rng(5), 0.7);
      scramble(b, core, new Rng(5), 0.7);
      expect(a.data).toEqual(b.data);
      const d = cloneImg(noisyImg(80, 80, 7));
      scramble(d, core, new Rng(6), 0.7);
      expect(Array.from(d.data)).not.toEqual(Array.from(a.data));
    });
  }
});
