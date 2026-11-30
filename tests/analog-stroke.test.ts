import { describe, expect, it } from 'vitest';
import { rasterStroke, smooth, type StrokePt } from '../src/analog/stroke.ts';

const W = 64;
const H = 32;

function blank(): { mask: Uint8Array; height: Float32Array } {
  return { mask: new Uint8Array(W * H), height: new Float32Array(W * H) };
}

// a horizontal stroke of width 6 from x=10 to x=50 at y=20
const stroke = (): StrokePt[] => [
  { x: 10, y: 20, w: 6 },
  { x: 50, y: 20, w: 6 },
];

describe('rasterStroke', () => {
  it('rasterStroke: a horizontal stroke of width 6 marks a band 6±1 px tall', () => {
    const { mask, height } = blank();
    rasterStroke(stroke(), W, H, mask, height);
    const x = 30; // mid-stroke, clear of the round caps
    const rows: number[] = [];
    for (let y = 0; y < H; y++) if (mask[y * W + x]) rows.push(y);
    expect(rows.length).toBeGreaterThanOrEqual(5);
    expect(rows.length).toBeLessThanOrEqual(7);
    for (let i = 1; i < rows.length; i++) expect(rows[i]).toBe(rows[i - 1] + 1); // one contiguous band
  });

  it('rasterStroke: groove is deepest on the centre line and burr is positive outside the band', () => {
    const { mask, height } = blank();
    rasterStroke(stroke(), W, H, mask, height);
    const x = 30;
    // pixel centres: the band is rows 17..22, deepest one step off the y=20 line
    expect(height[19 * W + x]).toBeCloseTo(-5 / 6, 5);
    expect(height[20 * W + x]).toBeCloseTo(-5 / 6, 5);
    expect(height[17 * W + x]).toBeGreaterThan(height[19 * W + x]); // shallower at the band edge
    expect(height[22 * W + x]).toBeGreaterThan(height[20 * W + x]);
    // burr: raised just outside both edges, gone a little further out
    expect(height[16 * W + x]).toBeGreaterThan(0);
    expect(height[23 * W + x]).toBeGreaterThan(0);
    expect(height[14 * W + x]).toBe(0);
    expect(height[25 * W + x]).toBe(0);
    // the mask covers exactly the gouge, never the burr
    expect(mask[19 * W + x]).toBe(1);
    expect(mask[16 * W + x]).toBe(0);
    expect(mask[23 * W + x]).toBe(0);
  });

  it('rasterStroke: a stroke running off the canvas never throws and writes nothing out of bounds', () => {
    const { mask, height } = blank();
    expect(() =>
      rasterStroke(
        [
          { x: -100, y: 8, w: 6 },
          { x: W + 100, y: 8, w: 6 },
        ],
        W,
        H,
        mask,
        height,
      ),
    ).not.toThrow();
    for (let x = 0; x < W; x++) expect(mask[8 * W + x]).toBe(1); // the visible part is gouged
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (y < 3 || y > 12) expect(mask[y * W + x]).toBe(0); // nothing outside the band
        expect(Number.isNaN(height[y * W + x])).toBe(false);
      }
  });
});

describe('smooth', () => {
  it('smooth: passes through the input points and has spacing ≈ step', () => {
    const pts: StrokePt[] = [
      { x: 4, y: 6, w: 2 },
      { x: 14, y: 10, w: 3 },
      { x: 22, y: 22, w: 4 },
      { x: 38, y: 30, w: 2.5 },
    ];
    const out = smooth(pts, 2);
    for (const p of pts) expect(out).toContainEqual(p); // input points, verbatim
    expect(out[0]).toEqual(pts[0]);
    expect(out[out.length - 1]).toEqual(pts[pts.length - 1]);
    for (let i = 1; i < out.length; i++) {
      const d = Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y);
      expect(d).toBeGreaterThan(1);
      expect(d).toBeLessThanOrEqual(3);
    }
  });
});
