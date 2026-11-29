import { describe, expect, it } from 'vitest';
import { cloneImg, createImg, type Img, type Rect } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { coreOf, inHide } from '../src/glitch/geometry.ts';
import { cellSize, erase } from '../src/glitch/erase.ts';
import { shapeOf } from '../src/glitch/shape.ts';
import { MCU, type Core } from '../src/types.ts';

/** jag 0 → the shape is exactly the core/hide blocks, so these behave as before. */
function coreShape(c: Core, seed: number): { shape: ReturnType<typeof shapeOf>; canvas: Rect; rng: Rng } {
  const rng = new Rng(seed);
  return { shape: shapeOf(c, c.core, 0, rng), canvas: c.core, rng };
}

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

describe('cellSize', () => {
  it('64x32 -> 16; 480x192 -> 32; 600x200 -> 32', () => {
    expect(cellSize({ x0: 0, y0: 0, x1: 64, y1: 32 }, MCU)).toBe(16);
    expect(cellSize({ x0: 0, y0: 0, x1: 480, y1: 192 }, MCU)).toBe(32);
    expect(cellSize({ x0: 0, y0: 0, x1: 600, y1: 200 }, MCU)).toBe(32);
  });

  it('scale 4 (spec §5.9): cells stay whole 64 px blocks, never finer', () => {
    expect(cellSize({ x0: 0, y0: 0, x1: 64, y1: 32 }, 64)).toBe(64);
    expect(cellSize({ x0: 0, y0: 0, x1: 480, y1: 192 }, 64)).toBe(64); // round(64/6/64)=0 -> floor at B
    expect(cellSize({ x0: 0, y0: 0, x1: 900, y1: 800 }, 64)).toBe(128); // round(800/6/64)=2 -> 128
  });
});

describe('erase', () => {
  it('two-tone core 32x16: each cell average within +/-3 of its tone, every pixel within +/-50', () => {
    const img = createImg(32, 16);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 32; x++) {
        const v = x < 16 ? 100 : 200;
        const p = (y * 32 + x) * 4;
        img.data[p] = v;
        img.data[p + 1] = v;
        img.data[p + 2] = v;
      }
    }
    const c: Core = { core: { x0: 0, y0: 0, x1: 32, y1: 16 }, hide: null, w: 32, h: 16, b: MCU };
    const { shape, canvas, rng } = coreShape(c, 42);
    erase(img, c, shape, canvas, rng);
    for (const [x0, tone] of [[0, 100], [16, 200]] as const) {
      let sumR = 0, sumG = 0, sumB = 0;
      for (let y = 0; y < 16; y++) {
        for (let x = x0; x < x0 + 16; x++) {
          const p = (y * 32 + x) * 4;
          sumR += img.data[p];
          sumG += img.data[p + 1];
          sumB += img.data[p + 2];
          for (let ch = 0; ch < 3; ch++) {
            expect(Math.abs(img.data[p + ch] - tone)).toBeLessThanOrEqual(50);
          }
          expect(img.data[p + 3]).toBe(255);
        }
      }
      expect(Math.abs(sumR / 256 - tone)).toBeLessThanOrEqual(3);
      expect(Math.abs(sumG / 256 - tone)).toBeLessThanOrEqual(3);
      expect(Math.abs(sumB / 256 - tone)).toBeLessThanOrEqual(3);
    }
  });

  it('detail independence: +20/-20 on R of two pixels in the same cell -> byte-identical output', () => {
    const c: Core = { core: { x0: 0, y0: 0, x1: 64, y1: 64 }, hide: null, w: 64, h: 64, b: MCU };
    const size = cellSize(c.core, MCU); // 16
    const a = noisyImg(64, 64, 5);
    erase(a, c, shapeOf(c, c.core, 0, new Rng(7)), c.core, new Rng(7));
    const b = noisyImg(64, 64, 5);
    for (let cy = 0; cy < 64 / size; cy++) {
      for (let cx = 0; cx < 64 / size; cx++) {
        const p0 = (cy * size * 64 + cx * size) * 4;
        b.data[p0] += 20;
        b.data[p0 + 4] -= 20;
      }
    }
    erase(b, c, shapeOf(c, c.core, 0, new Rng(7)), c.core, new Rng(7));
    expect(b.data).toEqual(a.data);
  });

  it('pixels outside core ∩ hide are unchanged (brush with a gap block)', () => {
    const W = 64, H = 64;
    const cols = W / MCU, rows = H / MCU;
    const blocks = new Uint8Array(cols * rows);
    blocks[0] = 1; // block (0,0)
    blocks[2] = 1; // block (2,0); (1,0) is a gap
    const c = coreOf({ id: 1, kind: 'brush', blocks, cols, rows }, W, H, MCU)!;
    expect(Array.from(c.hide!)).toEqual([1, 0, 1]);

    const img = noisyImg(W, H, 9);
    const before = cloneImg(img);
    erase(img, c, shapeOf(c, c.core, 0, new Rng(3)), c.core, new Rng(3));

    let changed = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = (y * W + x) * 4;
        const same = before.data[p] === img.data[p]
          && before.data[p + 1] === img.data[p + 1]
          && before.data[p + 2] === img.data[p + 2]
          && before.data[p + 3] === img.data[p + 3];
        if (!inHide(c, x, y)) expect(same).toBe(true);
        else if (!same) changed++;
      }
    }
    expect(changed).toBeGreaterThan(100); // the hidden blocks really were erased
  });

  it('erase works on a brush core clipped at the image edge', () => {
    const W = 100, H = 64;
    const cols = Math.ceil(W / MCU), rows = Math.ceil(H / MCU);
    const blocks = new Uint8Array(cols * rows);
    blocks[cols + 6] = 1; // block (6,1), clipped by the image edge
    const c = coreOf({ id: 4, kind: 'brush', blocks, cols, rows }, W, H, MCU)!;
    const img = noisyImg(W, H, 21);
    const before = cloneImg(img);
    erase(img, c, shapeOf(c, c.core, 0, new Rng(2)), c.core, new Rng(2));
    let changed = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = (y * W + x) * 4;
        const same = before.data[p] === img.data[p]
          && before.data[p + 1] === img.data[p + 1]
          && before.data[p + 2] === img.data[p + 2];
        if (!inHide(c, x, y)) expect(same).toBe(true);
        else if (!same) changed++;
      }
    }
    expect(changed).toBeGreaterThan(0);
  });

  it('same seed -> same output', () => {
    const a = noisyImg(48, 32, 1);
    const b = cloneImg(a);
    const c: Core = { core: { x0: 0, y0: 0, x1: 48, y1: 32 }, hide: null, w: 48, h: 32, b: MCU };
    erase(a, c, shapeOf(c, c.core, 0, new Rng(11)), c.core, new Rng(11));
    erase(b, c, shapeOf(c, c.core, 0, new Rng(11)), c.core, new Rng(11));
    expect(a.data).toEqual(b.data);
  });

  it('covers the whole shape, not just the core (spec §5.8)', () => {
    const W = 128, H = 128;
    const c: Core = { core: { x0: 48, y0: 48, x1: 80, y1: 80 }, hide: null, w: 32, h: 32, b: MCU };
    const canvas: Rect = { x0: 16, y0: 16, x1: 112, y1: 112 };
    const rng = new Rng(4);
    const shape = shapeOf(c, canvas, 3, rng);
    expect(shape.cols).toBe(6);
    expect(shape.rows).toBe(6);
    // this seed really does produce a ragged shape extending past the core
    let beyond = 0;
    for (let j = 0; j < shape.rows; j++)
      for (let i = 0; i < shape.cols; i++)
        if (shape.blocks[j * shape.cols + i] === 1 && (i < 2 || i > 3 || j < 2 || j > 3)) beyond++;
    expect(beyond).toBeGreaterThan(0);

    const img = noisyImg(W, H, 31);
    const before = cloneImg(img);
    erase(img, c, shape, canvas, rng);
    let shapePixels = 0;
    let changedInShape = 0;
    let changedOutside = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const p = (y * W + x) * 4;
        const same = before.data[p] === img.data[p]
          && before.data[p + 1] === img.data[p + 1]
          && before.data[p + 2] === img.data[p + 2];
        const inCanvas = x >= canvas.x0 && x < canvas.x1 && y >= canvas.y0 && y < canvas.y1;
        if (!inCanvas) {
          expect(same).toBe(true); // outside the canvas nothing is touched at all
          continue;
        }
        const bi = Math.floor((y - canvas.y0) / MCU) * shape.cols + Math.floor((x - canvas.x0) / MCU);
        if (shape.blocks[bi] === 1) {
          shapePixels++;
          if (!same) changedInShape++;
        } else if (!same) changedOutside++;
      }
    }
    expect(changedOutside).toBe(0); // non-shape canvas pixels keep their originals
    expect(changedInShape).toBeGreaterThan(0.8 * shapePixels); // the whole shape was erased
  });
});
