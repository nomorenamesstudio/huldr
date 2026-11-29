import { describe, expect, it } from 'vitest';
import { createImg, type Rect } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { MCU, type Settings } from '../src/types.ts';
import { bandY, drags, jaggedMask, runLen, streaks, tears } from '../src/glitch/bleed.ts';

describe('bandY', () => {
  it('never overflows: y in [0,ch), h in [1,16], y+h ≤ ch with the core at the canvas bottom', () => {
    const rng = new Rng(99);
    const k: Rect = { x0: 16, y0: 84, x1: 48, y1: 100 }; // core flush with the bottom of a 100-tall canvas
    let hitBottom = false;
    for (let i = 0; i < 10_000; i++) {
      const b = bandY(rng, k, 100);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeLessThan(100);
      expect(b.h).toBeGreaterThanOrEqual(1);
      expect(b.h).toBeLessThanOrEqual(16);
      expect(b.y + b.h).toBeLessThanOrEqual(100);
      if (b.y === 99) hitBottom = true;
    }
    expect(hitBottom).toBe(true); // the clip path (y at ch-1 forces h to 1) is actually exercised
  });
});

describe('runLen', () => {
  it('equals floor(expovariate(1/(w*0.45*bleed+1))) and is a non-negative integer', () => {
    const a = new Rng(21);
    const b = new Rng(21);
    for (let i = 0; i < 200; i++) {
      const v = runLen(a, 60, 1.5);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBe(Math.floor(b.expovariate(1 / (60 * 0.45 * 1.5 + 1))));
    }
  });
});

describe('jaggedMask', () => {
  it('covers every core pixel (rect) for jag 0..5; jag 0 sets exactly the core', () => {
    const cases: { k: Rect; cw: number; ch: number }[] = [
      { k: { x0: 32, y0: 16, x1: 80, y1: 64 }, cw: 128, ch: 96 }, // block-aligned 48×48
      { k: { x0: 16, y0: 48, x1: 45, y1: 61 }, cw: 64, ch: 64 }, // tail cut by the image edge
      { k: { x0: 16, y0: 48, x1: 45, y1: 68 }, cw: 64, ch: 80 }, // partial second block row
    ];
    for (const { k, cw, ch } of cases) {
      for (let jag = 0; jag <= 5; jag++) {
        const mask = new Uint8Array(cw * ch);
        jaggedMask(mask, cw, k, null, jag, new Rng(jag + 1));
        let uncovered = 0;
        for (let y = k.y0; y < k.y1; y++)
          for (let x = k.x0; x < k.x1; x++)
            if (mask[y * cw + x] !== 1) uncovered++;
        expect(uncovered).toBe(0);
      }
      // jag 0 widens by randint(0,0) = 0 on both edges → mask is exactly the core
      const mask = new Uint8Array(cw * ch);
      jaggedMask(mask, cw, k, null, 0, new Rng(50));
      const expected = new Uint8Array(cw * ch);
      for (let y = k.y0; y < k.y1; y++)
        for (let x = k.x0; x < k.x1; x++) expected[y * cw + x] = 1;
      expect(mask).toEqual(expected);
    }
  });

  it('covers every hidden block (brush) for jag 0..5; jag 0 spans each row exactly; empty rows stay empty', () => {
    const cw = 128;
    const ch = 96;
    const k: Rect = { x0: 16, y0: 16, x1: 112, y1: 64 }; // 6×3 blocks
    const cols = 6;
    const rows = 3;
    const hide = new Uint8Array(cols * rows);
    hide[0] = 1; // row 0: blocks 0 and 4
    hide[4] = 1;
    // row 1: no hidden blocks
    hide[2 * cols + 2] = 1; // row 2: blocks 2 and 3
    hide[2 * cols + 3] = 1;
    for (let jag = 0; jag <= 5; jag++) {
      const mask = new Uint8Array(cw * ch);
      jaggedMask(mask, cw, k, hide, jag, new Rng(jag + 7));
      for (let by = 0; by < rows; by++)
        for (let bx = 0; bx < cols; bx++)
          if (hide[by * cols + bx]) {
            let uncovered = 0;
            for (let y = k.y0 + by * MCU; y < Math.min(k.y0 + (by + 1) * MCU, k.y1); y++)
              for (let x = k.x0 + bx * MCU; x < Math.min(k.x0 + (bx + 1) * MCU, k.x1); x++)
                if (mask[y * cw + x] !== 1) uncovered++;
            expect(uncovered).toBe(0);
          }
    }
    // jag 0: row 0 spans blocks 0..4, row 1 untouched, row 2 spans blocks 2..3
    const mask = new Uint8Array(cw * ch);
    jaggedMask(mask, cw, k, hide, 0, new Rng(60));
    const expected = new Uint8Array(cw * ch);
    for (const [row, l, r] of [
      [0, 0, 5],
      [2, 2, 4],
    ] as const) {
      for (let y = k.y0 + row * MCU; y < k.y0 + (row + 1) * MCU; y++)
        for (let x = k.x0 + l * MCU; x < k.x0 + r * MCU; x++) expected[y * cw + x] = 1;
    }
    expect(mask).toEqual(expected);
  });

  it('draws the two randints for every block row, even empty ones (fixed draw count)', () => {
    const cw = 128;
    const ch = 96;
    const k: Rect = { x0: 16, y0: 16, x1: 112, y1: 64 }; // 3 block rows
    const cols = 6;
    const rows = 3;
    const sparse = new Uint8Array(cols * rows); // one hidden block, two empty rows
    sparse[0] = 1;
    const full = new Uint8Array(cols * rows).fill(1);
    const a = new Rng(5);
    const b = new Rng(5);
    jaggedMask(new Uint8Array(cw * ch), cw, k, sparse, 3, a);
    jaggedMask(new Uint8Array(cw * ch), cw, k, full, 3, b);
    expect(a.random()).toBe(b.random()); // both consumed exactly rows × 2 randints
  });
});

describe('tears and drags', () => {
  it('never write outside the canvas Img (1000 seeds, bleed 2)', () => {
    const cw = 96;
    const ch = 64;
    const ks: Rect[] = [
      { x0: 32, y0: 24, x1: 64, y1: 40 }, // centered
      { x0: 0, y0: 48, x1: 32, y1: 64 }, // bottom-left corner
      { x0: 64, y0: 0, x1: 96, y1: 48 }, // top-right corner
      { x0: 0, y0: 0, x1: 96, y1: 16 }, // full-width top strip
    ];
    for (let seed = 0; seed < 1000; seed++) {
      const k = ks[seed % ks.length];
      const img = createImg(cw, ch);
      const rng = new Rng(seed);
      tears(img, k, 40, 20, 2, rng);
      drags(img, k, 40, 20, 2, rng);
      expect(img.width).toBe(cw);
      expect(img.height).toBe(ch);
      expect(img.data.length).toBe(cw * ch * 4);
    }
  });
});

describe('streaks', () => {
  it('stay within [0,cw), only touch rows of drawn bands and only columns flanking the core', () => {
    const cw = 160;
    const ch = 96;
    const k: Rect = { x0: 48, y0: 32, x1: 112, y1: 80 };
    const w = 60;
    const h = 40;
    const s: Settings = { intensity: 0.7, bleed: 2, jag: 2, seed: 0, scramble: true };
    const seed = 123;
    // replay the fixed draw order to learn which rows the bands covered
    const replay = new Rng(seed);
    const allowed = new Uint8Array(ch);
    const count = Math.floor((6 + h / 6) * s.bleed * (0.5 + s.intensity));
    for (let i = 0; i < count; i++) {
      const b = bandY(replay, k, ch);
      const side = replay.choice(['l', 'r', 'r', 'l', 'both']);
      if (side === 'l' || side === 'both') runLen(replay, w, s.bleed);
      if (side === 'r' || side === 'both') runLen(replay, w, s.bleed);
      for (let y = b.y; y < b.y + b.h; y++) allowed[y] = 1;
    }
    const mask = new Uint8Array(cw * ch);
    streaks(mask, cw, ch, k, w, h, s, new Rng(seed));
    let set = 0;
    let badRow = 0;
    let badCol = 0;
    for (let y = 0; y < ch; y++)
      for (let x = 0; x < cw; x++)
        if (mask[y * cw + x] === 1) {
          set++;
          if (!allowed[y]) badRow++;
          if (x >= k.x0 + MCU && x < k.x1 - MCU) badCol++; // streaks may only flank the core
        }
    expect(set).toBeGreaterThan(0);
    expect(badRow).toBe(0);
    expect(badCol).toBe(0);
  });
});

describe('drags', () => {
  it('write only columns < k.x0 or ≥ k.x1', () => {
    const cw = 200;
    const ch = 96;
    const k: Rect = { x0: 64, y0: 40, x1: 128, y1: 72 };
    let changed = 0;
    let violations = 0;
    for (let seed = 0; seed < 200; seed++) {
      // column-coded image: R encodes x, G encodes y — any moved pixel is detectable
      const img = createImg(cw, ch);
      for (let y = 0; y < ch; y++)
        for (let x = 0; x < cw; x++) {
          const i = (y * cw + x) * 4;
          img.data[i] = x;
          img.data[i + 1] = y;
          img.data[i + 2] = 7;
        }
      const before = new Uint8ClampedArray(img.data);
      drags(img, k, 60, 40, 2, new Rng(seed));
      for (let y = 0; y < ch; y++)
        for (let x = 0; x < cw; x++) {
          const i = (y * cw + x) * 4;
          if (
            img.data[i] !== before[i] ||
            img.data[i + 1] !== before[i + 1] ||
            img.data[i + 2] !== before[i + 2]
          ) {
            changed++;
            if (x >= k.x0 && x < k.x1) violations++;
          }
        }
    }
    expect(changed).toBeGreaterThan(0);
    expect(violations).toBe(0);
  });
});
