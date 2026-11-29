import { describe, expect, it } from 'vitest';
import type { Rect } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { shapeOf } from '../src/glitch/shape.ts';
import { MCU, type Core } from '../src/types.ts';

// canvas 14x10 blocks; rect core 6x3 blocks at canvas-block offset (3,2)
const CW = 14;
const CH = 10;
const CANVAS: Rect = { x0: 32, y0: 16, x1: 32 + CW * MCU, y1: 16 + CH * MCU };
const CORE: Rect = { x0: 32 + 3 * MCU, y0: 16 + 2 * MCU, x1: 32 + 9 * MCU, y1: 16 + 5 * MCU };
const RECT_CORE: Core = { core: CORE, hide: null, w: 6 * MCU, h: 3 * MCU, b: MCU };

// brush over the same bbox: hidden blocks (0,0), (2,0), (3,1), (5,1), (1,2), (2,2)
const BRUSH_HIDE = new Uint8Array([1, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 1, 0, 0, 0]);
const BRUSH_CORE: Core = { core: CORE, hide: BRUSH_HIDE, w: 6 * MCU, h: 3 * MCU, b: MCU };

function inCoreBlock(c: Core, i: number, j: number): boolean {
  // canvas block (i,j) against the core block grid
  const bi = i - 3;
  const bj = j - 2;
  if (bi < 0 || bi >= 6 || bj < 0 || bj >= 3) return false;
  return c.hide === null || c.hide[bj * 6 + bi] === 1;
}

describe('shapeOf', () => {
  it('contains every core block (rect) and every hide block (brush) for jag 0..5', () => {
    for (let jag = 0; jag <= 5; jag++) {
      for (const c of [RECT_CORE, BRUSH_CORE]) {
        const sh = shapeOf(c, CANVAS, jag, new Rng(jag + 1));
        expect(sh.cols).toBe(CW);
        expect(sh.rows).toBe(CH);
        for (let j = 0; j < CH; j++)
          for (let i = 0; i < CW; i++)
            if (inCoreBlock(c, i, j)) expect(sh.blocks[j * CW + i], `jag ${jag} block ${i},${j}`).toBe(1);
      }
    }
  });

  it('jag 0 gives exactly the core blocks (rect) / hide blocks (brush)', () => {
    for (const c of [RECT_CORE, BRUSH_CORE]) {
      const sh = shapeOf(c, CANVAS, 0, new Rng(9));
      const expected = new Uint8Array(CW * CH);
      for (let j = 0; j < CH; j++)
        for (let i = 0; i < CW; i++) if (inCoreBlock(c, i, j)) expected[j * CW + i] = 1;
      expect(Array.from(sh.blocks)).toEqual(Array.from(expected));
    }
  });

  it('is deterministic per seed; jag > 0 varies with the seed', () => {
    const a = shapeOf(RECT_CORE, CANVAS, 2, new Rng(77));
    const b = shapeOf(RECT_CORE, CANVAS, 2, new Rng(77));
    expect(Array.from(a.blocks)).toEqual(Array.from(b.blocks));
    let diffs = 0;
    for (let seed = 0; seed < 10; seed++) {
      const sh = shapeOf(RECT_CORE, CANVAS, 2, new Rng(seed));
      if (Array.from(sh.blocks).some((v, i) => v !== a.blocks[i])) diffs++;
    }
    expect(diffs).toBeGreaterThanOrEqual(5);
  });

  it('never leaves the canvas grid: core flush with the canvas and image-edge clips (jag 5)', () => {
    // canvas exactly the core: every extension must clip
    const flush: Core = { core: { x0: 32, y0: 16, x1: 32 + 4 * MCU, y1: 16 + 2 * MCU }, hide: null, w: 64, h: 32, b: MCU };
    const sh = shapeOf(flush, flush.core, 5, new Rng(3));
    expect(sh.cols).toBe(4);
    expect(sh.rows).toBe(2);
    expect(sh.blocks.length).toBe(8);
    expect(Array.from(sh.blocks)).toEqual(Array.from(new Uint8Array(8).fill(1)));

    // canvas cut by the image edge (1001x667-style partial blocks)
    const odd: Core = { core: { x0: 976, y0: 640, x1: 1001, y1: 667 }, hide: null, w: 25, h: 27, b: MCU };
    const shOdd = shapeOf(odd, odd.core, 5, new Rng(3));
    expect(shOdd.cols).toBe(2);
    expect(shOdd.rows).toBe(2);
    expect(Array.from(shOdd.blocks)).toEqual([1, 1, 1, 1]);
  });

  it('top and bottom edges are not straight for jag >= 2 (20 seeds)', () => {
    let topRagged = 0;
    let bottomRagged = 0;
    for (let seed = 0; seed < 20; seed++) {
      const sh = shapeOf(RECT_CORE, CANVAS, 2, new Rng(seed));
      const tops: number[] = [];
      const bottoms: number[] = [];
      for (let i = 3; i < 9; i++) {
        // core columns: topmost/bottommost shape block per column
        let top = -1;
        let bot = -1;
        for (let j = 0; j < CH; j++) {
          if (sh.blocks[j * CW + i] === 1) {
            if (top < 0) top = j;
            bot = j;
          }
        }
        tops.push(top);
        bottoms.push(bot);
      }
      if (Math.max(...tops) - Math.min(...tops) > 0) topRagged++;
      if (Math.max(...bottoms) - Math.min(...bottoms) > 0) bottomRagged++;
    }
    expect(topRagged).toBeGreaterThanOrEqual(10);
    expect(bottomRagged).toBeGreaterThanOrEqual(10);
  });
});
