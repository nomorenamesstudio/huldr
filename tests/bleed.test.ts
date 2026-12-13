import { describe, expect, it } from 'vitest';
import { createImg, type Rect } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { MCU, type Settings } from '../src/types.ts';
import { bandY, drags, runLen, slips, streaks, tears } from '../src/glitch/bleed.ts';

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

describe('slips', () => {
  it('writes only within the shapeRect x-range and never outside the canvas Img (200 seeds)', () => {
    const cw = 160;
    const ch = 96;
    const sr: Rect = { x0: 32, y0: 24, x1: 128, y1: 72 };
    const k: Rect = { x0: 64, y0: 40, x1: 96, y1: 56 };
    const s: Settings = { intensity: 0.7, bleed: 1, jag: 2, seed: 0, scramble: true, scale: 1, colour: 'auto' };
    let changed = 0;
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
      slips(img, createImg(cw, ch), sr, k, 60, 40, s, new Rng(seed));
      expect(img.width).toBe(cw);
      expect(img.height).toBe(ch);
      expect(img.data.length).toBe(cw * ch * 4);
      for (let y = 0; y < ch; y++)
        for (let x = 0; x < cw; x++) {
          const i = (y * cw + x) * 4;
          if (
            img.data[i] !== before[i] ||
            img.data[i + 1] !== before[i + 1] ||
            img.data[i + 2] !== before[i + 2]
          ) {
            changed++;
            expect(x).toBeGreaterThanOrEqual(sr.x0);
            expect(x).toBeLessThan(sr.x1);
          }
        }
    }
    expect(changed).toBeGreaterThan(0);
  }, 30_000); // ~1.6 s alone, over the 5 s default when the whole suite runs in parallel

  it('re-composites G over the core in every rolled band, and only there', () => {
    const cw = 160;
    const ch = 96;
    const sr: Rect = { x0: 32, y0: 24, x1: 128, y1: 72 };
    const k: Rect = { x0: 64, y0: 40, x1: 96, y1: 56 };
    const w = 60;
    const h = 40;
    const s: Settings = { intensity: 0.7, bleed: 1, jag: 2, seed: 0, scramble: true, scale: 1, colour: 'auto' };
    const seed = 5;
    // replay the fixed draw order to learn which rows the bands rolled
    const count = Math.floor((2 + h / 24) * (0.5 + s.intensity));
    const replay = new Rng(seed);
    const rolled = new Uint8Array(ch);
    for (let i = 0; i < count; i++) {
      const b = bandY(replay, k, ch);
      replay.gauss(0, w * 0.12); // the shift draw
      for (let y = b.y; y < b.y + b.h; y++) rolled[y] = 1;
    }
    expect(rolled.some((v) => v === 1)).toBe(true);

    const o = createImg(cw, ch); // all zeros
    const g = createImg(cw, ch);
    for (let p = 0; p < cw * ch * 4; p += 4) {
      g.data[p] = 200;
      g.data[p + 1] = 200;
      g.data[p + 2] = 200;
    }
    slips(o, g, sr, k, w, h, s, new Rng(seed));
    for (let y = 0; y < ch; y++)
      for (let x = k.x0; x < k.x1; x++) {
        const p = (y * cw + x) * 4;
        for (let c = 0; c < 3; c++) {
          if (rolled[y]) expect(o.data[p + c], `row ${y}`).toBe(200); // core stays G
          else expect(o.data[p + c], `row ${y}`).toBe(0); // untouched rows stay as they were
        }
      }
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
    const s: Settings = { intensity: 0.7, bleed: 2, jag: 2, seed: 0, scramble: true, scale: 1, colour: 'auto' };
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
