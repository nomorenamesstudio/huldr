import { describe, expect, it } from 'vitest';
import { canvasOf, coreOf, inHide } from '../src/glitch/geometry.ts';
import { MCU, DEFAULTS, type BrushRegion, type Core, type RectRegion, type Settings } from '../src/types.ts';

const settings = (bleed: number, jag: number): Settings => ({ ...DEFAULTS, bleed, jag });

const rect = (x: number, y: number, w: number, h: number): RectRegion => ({ id: 1, kind: 'rect', x, y, w, h });

const brush = (points: [number, number][], cols: number, rows: number): BrushRegion => {
  const blocks = new Uint8Array(cols * rows);
  for (const [c, r] of points) blocks[r * cols + c] = 1;
  return { id: 2, kind: 'brush', blocks, cols, rows };
};

describe('coreOf', () => {
  it('rect {x:20,y:30,w:50,h:10} in 200x200 -> core {16,16,80,48}, w=50, h=10', () => {
    const c = coreOf(rect(20, 30, 50, 10), 200, 200)!;
    expect(c.core).toEqual({ x0: 16, y0: 16, x1: 80, y1: 48 });
    expect(c.hide).toBeNull();
    expect(c.w).toBe(50);
    expect(c.h).toBe(10);
  });

  it('rect {x:-10,y:-5,w:40,h:30} in 100x100 -> box clamped to w=30, h=25, core {0,0,32,32}', () => {
    const c = coreOf(rect(-10, -5, 40, 30), 100, 100)!;
    expect(c.w).toBe(30);
    expect(c.h).toBe(25);
    expect(c.core).toEqual({ x0: 0, y0: 0, x1: 32, y1: 32 });
  });

  it('rect at x=990, w=50 in a 1001-wide image -> core x1 = 1001', () => {
    const c = coreOf(rect(990, 0, 50, 40), 1001, 100)!;
    expect(c.core.x1).toBe(1001);
  });

  it('rect fully outside, or w=0 -> null', () => {
    expect(coreOf(rect(250, 250, 20, 20), 200, 200)).toBeNull();
    expect(coreOf(rect(-100, 0, 20, 20), 200, 200)).toBeNull();
    expect(coreOf(rect(10, 10, 0, 10), 200, 200)).toBeNull();
    expect(coreOf(rect(10, 10, 10, 0), 200, 200)).toBeNull();
  });

  it('rect 3x3 at (5,5) -> core {0,0,16,16}', () => {
    const c = coreOf(rect(5, 5, 3, 3), 200, 200)!;
    expect(c.core).toEqual({ x0: 0, y0: 0, x1: 16, y1: 16 });
    expect(c.w).toBe(3);
    expect(c.h).toBe(3);
  });

  it('brush with blocks (2,3) and (4,3) set -> core {32,48,80,64}, hide [1,0,1], w=48, h=16', () => {
    const W = 200, H = 200;
    const cols = Math.ceil(W / MCU), rows = Math.ceil(H / MCU);
    const c = coreOf(brush([[2, 3], [4, 3]], cols, rows), W, H)!;
    expect(c.core).toEqual({ x0: 32, y0: 48, x1: 80, y1: 64 });
    expect(Array.from(c.hide!)).toEqual([1, 0, 1]);
    expect(c.w).toBe(48);
    expect(c.h).toBe(16);
    // inHide agrees with the mask in image coords
    expect(inHide(c, 32, 48)).toBe(true);
    expect(inHide(c, 48, 48)).toBe(false); // gap block
    expect(inHide(c, 79, 63)).toBe(true);
    expect(inHide(c, 16, 16)).toBe(false); // outside the core
  });

  it('empty brush -> null', () => {
    expect(coreOf(brush([], 13, 13), 200, 200)).toBeNull();
  });

  it('brush block at the image edge: core clips to the image, inHide stays consistent', () => {
    const W = 100, H = 64; // 7 x 4 blocks; block (6,1) spans x 96..112, clipped to 100
    const cols = Math.ceil(W / MCU), rows = Math.ceil(H / MCU);
    const c = coreOf(brush([[6, 1]], cols, rows), W, H)!;
    expect(c.core).toEqual({ x0: 96, y0: 16, x1: 100, y1: 32 });
    expect(Array.from(c.hide!)).toEqual([1]);
    expect(c.w).toBe(16);
    expect(c.h).toBe(16);
    expect(inHide(c, 96, 16)).toBe(true);
    expect(inHide(c, 99, 31)).toBe(true);
    expect(inHide(c, 95, 16)).toBe(false);
    expect(inHide(c, 100, 16)).toBe(false);
  });
});

describe('canvasOf', () => {
  it('core {32,32,96,64}, w=60, h=30, bleed 1, jag 2, 1000x1000 -> {0,0,208,96}', () => {
    const c: Core = { core: { x0: 32, y0: 32, x1: 96, y1: 64 }, hide: null, w: 60, h: 30 };
    expect(canvasOf(c, settings(1, 2), 1000, 1000)).toEqual({ x0: 0, y0: 0, x1: 208, y1: 96 });
  });

  it('bleed 0, jag 0 -> canvas equals core', () => {
    const core = { x0: 40, y0: 56, x1: 88, y1: 120 };
    const c: Core = { core, hide: null, w: 44, h: 60 };
    expect(canvasOf(c, settings(0, 0), 1000, 1000)).toEqual(core);
  });
});

describe('inHide', () => {
  it('rect core: true everywhere inside, false outside', () => {
    const c = coreOf(rect(20, 30, 50, 10), 200, 200)!;
    expect(inHide(c, 16, 16)).toBe(true);
    expect(inHide(c, 79, 47)).toBe(true);
    expect(inHide(c, 15, 16)).toBe(false);
    expect(inHide(c, 80, 47)).toBe(false);
    expect(inHide(c, 16, 48)).toBe(false);
  });
});
