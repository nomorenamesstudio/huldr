import { describe, expect, it } from 'vitest';
import { MCU, type BrushRegion, type Core } from '../src/types.ts';
import { Rng } from '../src/rng.ts';
import { coreOf } from '../src/glitch/geometry.ts';
import { hidePixels } from '../src/analog/patches.ts';
import { impactsOf, type Impact } from '../src/analog/mirror/impacts.ts';

const W = 800;
const H = 600;
const COLS = Math.ceil(W / MCU);
const ROWS = Math.ceil(H / MCU);

function rectCore(x: number, y: number, w: number, h: number): Core {
  const c = coreOf({ id: 1, kind: 'rect', x, y, w, h }, W, H, MCU);
  if (c === null) throw new Error(`no core for ${x},${y},${w},${h}`);
  return c;
}

function brushRegion(painted: [number, number][]): BrushRegion {
  const blocks = new Uint8Array(COLS * ROWS);
  for (const [i, j] of painted) blocks[j * COLS + i] = 1;
  return { id: 1, kind: 'brush', blocks, cols: COLS, rows: ROWS };
}

/** Every impact must sit on a hidden pixel (it is an epicentre in the censored area). */
function expectOnHidden(imps: Impact[], region: BrushRegion): void {
  const hide = hidePixels(region, W, H);
  for (const imp of imps) expect(hide[Math.floor(imp.y) * W + Math.floor(imp.x)], `impact ${imp.x},${imp.y}`).toBe(1);
}

function pairwiseMin(imps: Impact[]): number {
  let min = Infinity;
  for (let a = 0; a < imps.length; a++)
    for (let b = a + 1; b < imps.length; b++) min = Math.min(min, Math.hypot(imps[a]!.x - imps[b]!.x, imps[a]!.y - imps[b]!.y));
  return min;
}

describe('impactsOf', () => {
  it('rect box: one impact covering the box', () => {
    const core = rectCore(64, 48, 200, 60);
    const { x0, y0, x1, y1 } = core.core;
    const w = x1 - x0, h = y1 - y0;
    const imps = impactsOf(core, new Rng(1));

    expect(imps.length).toBe(1);
    const imp = imps[0]!;
    // centre within 5% of the box centre on both axes
    expect(Math.abs(imp.x - (x0 + w / 2))).toBeLessThanOrEqual(0.05 * w);
    expect(Math.abs(imp.y - (y0 + h / 2))).toBeLessThanOrEqual(0.05 * h);
    expect(imp.strength).toBe(Math.max(imp.rx, imp.ry));

    // the dense ellipse reaches every box corner
    for (const [cx, cy] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]] as const) {
      const q = ((cx - imp.x) / imp.rx) ** 2 + ((cy - imp.y) / imp.ry) ** 2;
      expect(q, `corner ${cx},${cy}`).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('one-block box: 16x16 gives one impact with rx, ry >= 8', () => {
    const core = rectCore(64, 64, 16, 16);
    const imps = impactsOf(core, new Rng(2));
    expect(imps.length).toBe(1);
    expect(imps[0]!.rx).toBeGreaterThanOrEqual(8);
    expect(imps[0]!.ry).toBeGreaterThanOrEqual(8);
  });

  it('photo-sized box: no throw, one impact', () => {
    const imps = impactsOf(rectCore(0, 0, W, H), new Rng(3));
    expect(imps.length).toBe(1);
    expect(Number.isFinite(imps[0]!.rx)).toBe(true);
    expect(Number.isFinite(imps[0]!.ry)).toBe(true);
  });

  it('compact brush patch: one impact', () => {
    const painted: [number, number][] = [];
    for (let j = 10; j < 14; j++) for (let i = 10; i < 14; i++) painted.push([i, j]);
    const region = brushRegion(painted);
    const imps = impactsOf(coreOf(region, W, H, MCU)!, new Rng(4));
    expect(imps.length).toBe(1);
    expectOnHidden(imps, region);
  });

  it('horizontal strip: impacts spread at least ~2x the thickness apart, all hidden', () => {
    const painted: [number, number][] = [];
    for (let j = 10; j < 12; j++) for (let i = 5; i < 35; i++) painted.push([i, j]);
    const region = brushRegion(painted);
    const imps = impactsOf(coreOf(region, W, H, MCU)!, new Rng(5));

    expect(imps.length).toBeGreaterThanOrEqual(4);
    expect(pairwiseMin(imps)).toBeGreaterThanOrEqual(2 * 32 - 1e-9); // thickness = area / long side = 32 px
    expectOnHidden(imps, region);
  });

  it('diagonal strip: at least 3 impacts, all on hidden blocks', () => {
    const painted: [number, number][] = [];
    for (let k = 0; k < 20; k++) painted.push([k, k]);
    const region = brushRegion(painted);
    const imps = impactsOf(coreOf(region, W, H, MCU)!, new Rng(6));

    expect(imps.length).toBeGreaterThanOrEqual(3);
    expectOnHidden(imps, region);
  });

  it('two separate patches: impacts come from both', () => {
    const painted: [number, number][] = [];
    for (let j = 5; j < 9; j++) for (let i = 5; i < 9; i++) painted.push([i, j]); // around block (7,7)
    for (let j = 25; j < 29; j++) for (let i = 35; i < 39; i++) painted.push([i, j]); // around block (37,27)
    const region = brushRegion(painted);
    const imps = impactsOf(coreOf(region, W, H, MCU)!, new Rng(7));

    const near = (bx: number, by: number) => imps.some((i) => Math.hypot(i.x - bx, i.y - by) <= 2 * MCU);
    expect(near(7.5 * MCU, 7.5 * MCU)).toBe(true);
    expect(near(37.5 * MCU, 27.5 * MCU)).toBe(true);
    expectOnHidden(imps, region);
  });

  it('deterministic: same seed gives equal output', () => {
    const region = brushRegion([[3, 3], [4, 3], [5, 3], [6, 3], [7, 3], [8, 3]]);
    const core = coreOf(region, W, H, MCU)!;
    expect(impactsOf(core, new Rng(99))).toEqual(impactsOf(core, new Rng(99)));
  });
});
