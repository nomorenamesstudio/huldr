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
