import { describe, expect, it } from 'vitest';
import { createImg, type Rect } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { boxDownscale, nearestUpscale } from '../src/glitch/resample.ts';
import { shapeMask, shapeOf } from '../src/glitch/shape.ts';
import { blockScale, MAX_SCALE, MCU, type Core } from '../src/types.ts';

describe('blockScale: sizes relative to the photo (owner request)', () => {
  it('a 4032 px iPhone photo: S 48 px, M 64 px, L 96 px, XL 160 px', () => {
    expect(['s', 'm', 'l', 'xl'].map((z) => blockScale(4032, 3024, z as 's') * MCU)).toEqual([48, 64, 96, 160]);
  });
  it('a 2000 px photo: S 16 px, M 32 px, L 48 px, XL 80 px', () => {
    expect(['s', 'm', 'l', 'xl'].map((z) => blockScale(1500, 2000, z as 's') * MCU)).toEqual([16, 32, 48, 80]);
  });
  it('never below one 16 px block, never above MAX_SCALE', () => {
    expect(blockScale(100, 80, 's')).toBe(1);
    expect(blockScale(20000, 20000, 'xl')).toBe(MAX_SCALE);
  });
});

describe('boxDownscale', () => {
  it('averages scale×scale groups; the last group edge-replicates (5x3 at scale 2 -> 3x2)', () => {
    const img = createImg(5, 3);
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 5; x++) {
        const p = (y * 5 + x) * 4;
        img.data[p] = x;
        img.data[p + 1] = y;
        img.data[p + 2] = 7;
      }
    const small = boxDownscale(img, 2);
    expect(small.width).toBe(3);
    expect(small.height).toBe(2);
    // group (2,1) samples x 4,4 (5 replicates 4) and y 2,2 (3 replicates 2)
    const expectPx = (x: number, y: number, r: number, g: number) => {
      const p = (y * 3 + x) * 4;
      expect(small.data[p]).toBe(r);
      expect(small.data[p + 1]).toBe(g);
      expect(small.data[p + 2]).toBe(7);
      expect(small.data[p + 3]).toBe(255);
    };
    expectPx(0, 0, 1, 1); // mean x {0,1}, y {0,1}
    expectPx(1, 0, 3, 1); // mean x {2,3} = 2.5 -> 3
    expectPx(2, 0, 4, 1);
    expectPx(0, 1, 1, 2);
    expectPx(1, 1, 3, 2);
    expectPx(2, 1, 4, 2);
  });

  it('scale 1 is an exact copy', () => {
    const img = createImg(7, 4);
    for (let p = 0; p < 28; p++) img.data[p * 4] = p;
    const copy = boxDownscale(img, 1);
    expect(copy.width).toBe(7);
    expect(copy.height).toBe(4);
    expect(Array.from(copy.data)).toEqual(Array.from(img.data));
  });
});

describe('nearestUpscale', () => {
  it('replicates each small pixel on scale×scale groups and crops back past the edge', () => {
    const small = createImg(3, 2);
    for (let y = 0; y < 2; y++)
      for (let x = 0; x < 3; x++) {
        const p = (y * 3 + x) * 4;
        small.data[p] = x + 10 * y; // distinct per small pixel
        small.data[p + 1] = x;
        small.data[p + 2] = y;
      }
    const up = nearestUpscale(small, 2, 5, 3); // 3*2=6 > 5, 2*2=4 > 3: cropped
    expect(up.width).toBe(5);
    expect(up.height).toBe(3);
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 5; x++) {
        const p = (y * 5 + x) * 4;
        const sx = Math.floor(x / 2);
        const sy = Math.floor(y / 2);
        const sp = (sy * 3 + sx) * 4;
        expect(up.data[p]).toBe(small.data[sp]);
        expect(up.data[p + 1]).toBe(small.data[sp + 1]);
        expect(up.data[p + 2]).toBe(small.data[sp + 2]);
        expect(up.data[p + 3]).toBe(255);
      }
  });
});

describe('upscaled shape mask (spec §5.9)', () => {
  it('shapeMask is constant on aligned scale×scale groups, including the clipped canvas edge', () => {
    const scale = 2;
    const B = MCU * scale;
    // canvas 100x66: not divisible by 32 or by 2 at the far edge, so blocks clip
    const canvas: Rect = { x0: 0, y0: 0, x1: 100, y1: 66 };
    const c: Core = { core: { x0: 32, y0: 32, x1: 96, y1: 64 }, hide: null, w: 60, h: 30, b: B };
    const sh = shapeOf(c, canvas, 2, new Rng(5));
    const mask = shapeMask(sh, B, 100, 66);
    let ones = 0;
    for (let i = 0; i < 100 * 66; i++) if (mask[i] === 1) ones++;
    expect(ones).toBeGreaterThan(0);
    expect(ones).toBeLessThan(100 * 66);
    for (let y = 0; y < 66; y += scale)
      for (let x = 0; x < 100; x += scale) {
        const v = mask[y * 100 + x];
        for (let dy = 0; dy < scale; dy++)
          for (let dx = 0; dx < scale; dx++) {
            const px = x + dx;
            const py = y + dy;
            if (px < 100 && py < 66) expect(mask[py * 100 + px], `group ${x},${y}`).toBe(v);
          }
      }
  });
});
