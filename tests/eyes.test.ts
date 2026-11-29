import { describe, expect, it } from 'vitest';
import { eyeBoxes, type EyeGroups, type Pt } from '../src/detect/eyes.ts';

const g: EyeGroups = { left: [0, 1], right: [2, 3], leftBrow: [4], rightBrow: [5] };

// left eye x 0.40..0.45, right eye x 0.55..0.60, eyes y 0.30..0.32, brows just above
const face: Pt[] = [
  { x: 0.4, y: 0.3 },
  { x: 0.45, y: 0.32 },
  { x: 0.55, y: 0.3 },
  { x: 0.6, y: 0.32 },
  { x: 0.42, y: 0.27 },
  { x: 0.58, y: 0.27 },
];

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

describe('eyeBoxes', () => {
  it('band -> one padded box per face', () => {
    expect(eyeBoxes([face], g, 1000, 1000, 'band', false)).toEqual([box(330, 284, 340, 52)]);
  });

  it('perEye -> 2 boxes', () => {
    expect(eyeBoxes([face], g, 1000, 1000, 'perEye', false)).toEqual([
      box(382, 284, 86, 52),
      box(532, 284, 86, 52),
    ]);
  });

  it('brows on extends the band to the brow points', () => {
    expect(eyeBoxes([face], g, 1000, 1000, 'band', true)).toEqual([box(330, 230, 340, 130)]);
  });

  it('a face near the edge is clamped', () => {
    const near: Pt[] = [
      { x: 0.005, y: 0.005 },
      { x: 0.03, y: 0.015 },
      { x: 0.97, y: 0.005 },
      { x: 0.99, y: 0.015 },
      { x: 0.01, y: 0.001 },
      { x: 0.98, y: 0.001 },
    ];
    expect(eyeBoxes([near], g, 1000, 1000, 'band', false)).toEqual([box(0, 0, 1000, 23)]);
  });

  it('no faces -> []', () => {
    expect(eyeBoxes([], g, 1000, 1000, 'band', false)).toEqual([]);
    expect(eyeBoxes([], g, 1000, 1000, 'perEye', true)).toEqual([]);
  });
});

describe('scaleBoxes', () => {
  it('scales up by factor; floor start, ceil end', () => {
    expect(scaleBoxes([box(1, 1, 3, 3)], 2, 100, 100)).toEqual([box(2, 2, 6, 6)]);
    expect(scaleBoxes([box(0.11, 0.11, 0.5, 0.5)], 10, 100, 100)).toEqual([box(1, 1, 6, 6)]);
    expect(scaleBoxes([box(1, 2, 3, 4)], 0.5, 100, 100)).toEqual([box(0, 1, 2, 2)]);
  });

  it('factor 1 is identity', () => {
    expect(scaleBoxes([box(3, 4, 5, 6)], 1, 100, 100)).toEqual([box(3, 4, 5, 6)]);
  });

  it('clamps to the image', () => {
    expect(scaleBoxes([box(45, 45, 5, 5)], 2, 100, 100)).toEqual([box(90, 90, 10, 10)]);
    expect(scaleBoxes([box(95, 95, 10, 10)], 2, 100, 100)).toEqual([box(100, 100, 0, 0)]);
    expect(scaleBoxes([box(-5, -5, 8, 8)], 2, 100, 100)).toEqual([box(0, 0, 6, 6)]);
  });
});

import { scaleBoxes } from '../src/detect/faces.ts';

import { mergeBoxes, tileRects } from '../src/detect/faces.ts';

describe('tiled detection helpers', () => {
  it('covers the whole image with overlapping square tiles', () => {
    const t = tileRects(1000, 600, 400, 300);
    expect(t[0]).toEqual({ x: 0, y: 0, w: 400, h: 400 });
    const right = Math.max(...t.map((r) => r.x + r.w));
    const bottom = Math.max(...t.map((r) => r.y + r.h));
    expect(right).toBe(1000);
    expect(bottom).toBe(600);
    for (const r of t) expect(r.w).toBe(400);
  });
  it('gives one tile when the image is smaller than a tile', () => {
    expect(tileRects(300, 200, 400, 300)).toEqual([{ x: 0, y: 0, w: 300, h: 200 }]);
  });
  it('merges overlapping boxes and keeps separate ones', () => {
    const a = { x: 100, y: 100, w: 100, h: 40 };
    const b = { x: 105, y: 102, w: 98, h: 40 };
    const c = { x: 400, y: 100, w: 100, h: 40 };
    expect(mergeBoxes([a, b, c])).toHaveLength(2);
    expect(mergeBoxes([a, c])).toHaveLength(2);
  });
});

import { acceptTileFace } from '../src/detect/faces.ts';

describe('tile faces (regression: partial faces in tiles made extra boxes)', () => {
  const tile = { x: 432, y: 432, w: 720, h: 720 };
  it('rejects a face that spills out of its tile (a guessed, partial face)', () => {
    expect(acceptTileFace({ x: 378, y: 399, w: 737, h: 770 }, tile, [])).toBe(false);
  });
  it('accepts a face fully inside the tile when nothing was found there yet', () => {
    expect(acceptTileFace({ x: 500, y: 500, w: 140, h: 160 }, tile, [])).toBe(true);
  });
  it('rejects a face that is already known (same face from another pass)', () => {
    const known = [{ x: 498, y: 505, w: 141, h: 158 }];
    expect(acceptTileFace({ x: 500, y: 500, w: 140, h: 160 }, tile, known)).toBe(false);
  });
  it('rejects a tile face inside a big known face (a close-up face seen in part)', () => {
    const known = [{ x: 300, y: 300, w: 900, h: 1000 }];
    expect(acceptTileFace({ x: 600, y: 600, w: 200, h: 200 }, tile, known)).toBe(false);
  });
});
