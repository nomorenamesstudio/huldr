import { describe, expect, it } from 'vitest';
import { cloneImg, createImg, type Img } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { coreOf, inHide } from '../src/glitch/geometry.ts';
import { cellSize, erase } from '../src/glitch/erase.ts';
import { MCU, type Core } from '../src/types.ts';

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
    expect(cellSize({ x0: 0, y0: 0, x1: 64, y1: 32 })).toBe(16);
    expect(cellSize({ x0: 0, y0: 0, x1: 480, y1: 192 })).toBe(32);
    expect(cellSize({ x0: 0, y0: 0, x1: 600, y1: 200 })).toBe(32);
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
    const c: Core = { core: { x0: 0, y0: 0, x1: 32, y1: 16 }, hide: null, w: 32, h: 16 };
    erase(img, c, new Rng(42));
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
    const c: Core = { core: { x0: 0, y0: 0, x1: 64, y1: 64 }, hide: null, w: 64, h: 64 };
    const size = cellSize(c.core); // 16
    const a = noisyImg(64, 64, 5);
    erase(a, c, new Rng(7));
    const b = noisyImg(64, 64, 5);
    for (let cy = 0; cy < 64 / size; cy++) {
      for (let cx = 0; cx < 64 / size; cx++) {
        const p0 = (cy * size * 64 + cx * size) * 4;
        b.data[p0] += 20;
        b.data[p0 + 4] -= 20;
      }
    }
    erase(b, c, new Rng(7));
    expect(b.data).toEqual(a.data);
  });

  it('pixels outside core ∩ hide are unchanged (brush with a gap block)', () => {
    const W = 64, H = 64;
    const cols = W / MCU, rows = H / MCU;
    const blocks = new Uint8Array(cols * rows);
    blocks[0] = 1; // block (0,0)
    blocks[2] = 1; // block (2,0); (1,0) is a gap
    const c = coreOf({ id: 1, kind: 'brush', blocks, cols, rows }, W, H)!;
    expect(Array.from(c.hide!)).toEqual([1, 0, 1]);

    const img = noisyImg(W, H, 9);
    const before = cloneImg(img);
    erase(img, c, new Rng(3));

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
    const c = coreOf({ id: 4, kind: 'brush', blocks, cols, rows }, W, H)!;
    const img = noisyImg(W, H, 21);
    const before = cloneImg(img);
    erase(img, c, new Rng(2));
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
    const c: Core = { core: { x0: 0, y0: 0, x1: 48, y1: 32 }, hide: null, w: 48, h: 32 };
    erase(a, c, new Rng(11));
    erase(b, c, new Rng(11));
    expect(a.data).toEqual(b.data);
  });
});
