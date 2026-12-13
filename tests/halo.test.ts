import { describe, expect, it } from 'vitest';
import { coreOf } from '../src/glitch/geometry.ts';
import { haloOf } from '../src/glitch/halo.ts';
import { inHide } from '../src/glitch/geometry.ts';
import { MCU, type BrushRegion, type Core, type RectRegion } from '../src/types.ts';

const W = 320;
const H = 240;

const RECT: RectRegion = { id: 1, kind: 'rect', x: 60, y: 60, w: 100, h: 60 };

// two separate painted patches, so the core bbox has non-hidden gaps in it
const BRUSH: BrushRegion = (() => {
  const cols = W / MCU; // 20
  const rows = H / MCU; // 15
  const blocks = new Uint8Array(cols * rows);
  for (let j = 8; j <= 10; j++) for (let i = 8; i <= 10; i++) blocks[j * cols + i] = 1;
  for (let j = 3; j <= 4; j++) for (let i = 15; i <= 17; i++) blocks[j * cols + i] = 1;
  return { id: 2, kind: 'brush', blocks, cols, rows };
})();

/** Chebyshev distance from (x,y) to a rect (half-open), 0 inside. */
function rectDistance(r: { x0: number; y0: number; x1: number; y1: number }, x: number, y: number): number {
  const dx = Math.max(r.x0 - x, 0, x - (r.x1 - 1));
  const dy = Math.max(r.y0 - y, 0, y - (r.y1 - 1));
  return Math.max(dx, dy);
}

describe('haloOf', () => {
  it('overflow 0 is exactly the hidden blocks (rect: all core; brush: no gaps)', () => {
    for (const [label, region] of [
      ['rect', RECT],
      ['brush', BRUSH],
    ] as const) {
      const c = coreOf(region, W, H, MCU)!;
      const { strength, rect } = haloOf(c, W, H, 0, 0.6, 77);
      expect(rect, `${label}: rect at overflow 0 is the core`).toEqual(c.core);
      const rw = rect.x1 - rect.x0;
      expect(strength.length, `${label}: covers the rect`).toBe(rw * (rect.y1 - rect.y0));
      let hidden = 0;
      let gaps = 0;
      for (let y = rect.y0; y < rect.y1; y++) {
        for (let x = rect.x0; x < rect.x1; x++) {
          const s = strength[(y - rect.y0) * rw + x - rect.x0];
          if (inHide(c, x, y)) {
            hidden++;
            expect(s, `${label}: hidden pixel ${x},${y}`).toBe(1);
          } else {
            gaps++;
            expect(s, `${label}: non-hidden pixel ${x},${y}`).toBe(0);
          }
        }
      }
      expect(hidden, `${label}: has hidden pixels`).toBeGreaterThan(0);
      if (label === 'brush') expect(gaps, 'brush: the core bbox has gaps').toBeGreaterThan(0);
    }
  });

  it('overflow 1: no strength above 0 at or beyond reach = max(w,h)', () => {
    const box: RectRegion = { id: 1, kind: 'rect', x: 120, y: 80, w: 80, h: 40 };
    const c = coreOf(box, W, H, MCU)!;
    const reach = Math.max(c.w, c.h);
    const { strength, rect } = haloOf(c, W, H, 1, 0.6, 5);
    const rw = rect.x1 - rect.x0;
    let faded = 0;
    for (let y = rect.y0; y < rect.y1; y++) {
      for (let x = rect.x0; x < rect.x1; x++) {
        const s = strength[(y - rect.y0) * rw + x - rect.x0];
        expect(s, `strength in [0,1] at ${x},${y}`).toBeGreaterThanOrEqual(0);
        expect(s, `strength in [0,1] at ${x},${y}`).toBeLessThanOrEqual(1);
        if (rectDistance(c.core, x, y) >= reach) expect(s, `no reach past ${reach} at ${x},${y}`).toBe(0);
        if (s > 0 && s < 1) faded++;
      }
    }
    expect(faded, 'the fade has intermediate strengths').toBeGreaterThan(0);
  });

  it('an edge box at overflow 1 keeps the rect inside the image', () => {
    const cases: RectRegion[] = [
      { id: 1, kind: 'rect', x: 0, y: 0, w: 40, h: 40 },
      { id: 1, kind: 'rect', x: W - 40, y: H - 30, w: 40, h: 30 },
      { id: 1, kind: 'rect', x: -20, y: -20, w: 60, h: 60 },
    ];
    for (const r of cases) {
      const c = coreOf(r, W, H, MCU)!;
      const { strength, rect } = haloOf(c, W, H, 1, 0.6, 9);
      expect(rect.x0).toBeGreaterThanOrEqual(0);
      expect(rect.y0).toBeGreaterThanOrEqual(0);
      expect(rect.x1).toBeLessThanOrEqual(W);
      expect(rect.y1).toBeLessThanOrEqual(H);
      expect(strength.length).toBe((rect.x1 - rect.x0) * (rect.y1 - rect.y0));
    }
  });

  it('deterministic, and the seed changes the ragged field', () => {
    const c = coreOf(RECT, W, H, MCU)!;
    const a = haloOf(c, W, H, 1, 0.6, 11);
    const b = haloOf(c, W, H, 1, 0.6, 11);
    expect(a.rect).toEqual(b.rect);
    expect(a.strength).toEqual(b.strength);
    const other = haloOf(c, W, H, 1, 0.6, 12);
    expect(other.strength).not.toEqual(a.strength);
  });

  it('a tiny 16x16 box: overflow 0 and 1 both work, hidden pixels stay 1', () => {
    const tiny: RectRegion = { id: 1, kind: 'rect', x: 48, y: 48, w: 16, h: 16 };
    const c: Core = coreOf(tiny, W, H, MCU)!;
    for (const overflow of [0, 1]) {
      const { strength, rect } = haloOf(c, W, H, overflow, 0.5, 3);
      const rw = rect.x1 - rect.x0;
      for (let y = c.core.y0; y < c.core.y1; y++)
        for (let x = c.core.x0; x < c.core.x1; x++) expect(strength[(y - rect.y0) * rw + x - rect.x0]).toBe(1);
    }
  });
});

describe('haloOf shape (Owner request: Shape)', () => {
  const box: RectRegion = { id: 1, kind: 'rect', x: 120, y: 80, w: 80, h: 40 };
  const c = coreOf(box, W, H, MCU)!;

  /** Perimeter pixels of the halo rect where the strength is above 0. */
  function edge(seed: number): { reached: Set<string>; total: number } {
    const { strength, rect } = haloOf(c, W, H, 1, 0, seed, 1);
    const rw = rect.x1 - rect.x0;
    const at = (x: number, y: number) => strength[(y - rect.y0) * rw + x - rect.x0] > 0;
    const reached = new Set<string>();
    for (let x = rect.x0; x < rect.x1; x++)
      for (const y of [rect.y0, rect.y1 - 1]) if (at(x, y)) reached.add(`${x},${y}`);
    for (let y = rect.y0; y < rect.y1; y++)
      for (const x of [rect.x0, rect.x1 - 1]) if (at(x, y)) reached.add(`${x},${y}`);
    return { reached, total: 2 * (rect.x1 - rect.x0) + 2 * (rect.y1 - rect.y0) - 4 };
  }

  it('shape 0 is byte-identical to today (the optional parameter)', () => {
    const before = haloOf(c, W, H, 1, 0.6, 11);
    const zero = haloOf(c, W, H, 1, 0.6, 11, 0);
    expect(zero.rect).toEqual(before.rect);
    expect(zero.strength).toEqual(before.strength);
  });

  it('at every shape hidden pixels are 1, values stay in [0,1] and the rect is unchanged', () => {
    const ref = haloOf(c, W, H, 1, 0.6, 7);
    for (const shape of [0, 0.25, 0.5, 0.75, 1]) {
      const { strength, rect } = haloOf(c, W, H, 1, 0.6, 7, shape);
      expect(rect, `shape ${shape}: rect`).toEqual(ref.rect);
      const rw = rect.x1 - rect.x0;
      expect(strength.length).toBe((rect.x1 - rect.x0) * (rect.y1 - rect.y0));
      let outOfRange = 0;
      let hiddenNotOne = 0;
      for (let y = rect.y0; y < rect.y1; y++)
        for (let x = rect.x0; x < rect.x1; x++) {
          const s = strength[(y - rect.y0) * rw + x - rect.x0];
          if (s < 0 || s > 1) outOfRange++;
          if (inHide(c, x, y) && s !== 1) hiddenNotOne++;
        }
      expect(outOfRange, `shape ${shape}: strengths outside [0,1]`).toBe(0);
      expect(hiddenNotOne, `shape ${shape}: hidden pixels below 1`).toBe(0);
    }
  });

  it('shape 1 is deterministic per seed and differs between seeds', () => {
    const a = haloOf(c, W, H, 1, 0.6, 21, 1);
    const b = haloOf(c, W, H, 1, 0.6, 21, 1);
    expect(b.strength).toEqual(a.strength);
    const other = haloOf(c, W, H, 1, 0.6, 22, 1);
    expect(other.strength).not.toEqual(a.strength);
  });

  it('shape 1 is not box-like: under 50% of the rect edge is reached, and seeds move it', () => {
    const a = edge(31);
    const b = edge(32);
    expect(a.reached.size, 'a lobe reaches the rect edge').toBeGreaterThan(0);
    expect(a.reached.size / a.total, 'edge reached fraction').toBeLessThan(0.5);
    expect(b.reached.size / b.total, 'edge reached fraction').toBeLessThan(0.5);
    expect([...b.reached], 'the reached edge moves with the seed').not.toEqual([...a.reached]);
  });
});
