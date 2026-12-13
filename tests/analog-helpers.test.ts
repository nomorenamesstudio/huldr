import { describe, expect, it } from 'vitest';
import { createImg } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { coreOf } from '../src/glitch/geometry.ts';
import { fbm } from '../src/analog/noise.ts';
import { feather, gaussianBlur, soften } from '../src/analog/blur.ts';
import { hidePixels, patchesOf } from '../src/analog/patches.ts';
import { effectOf, sanitizeAnalog } from '../src/analog/apply.ts';
import { ANALOG_DEFAULTS, MCU, type BrushRegion } from '../src/types.ts';

describe('noise', () => {
  it('fbm is deterministic and in [0,1) over 1000 points, same seed twice -> equal', () => {
    for (let i = 0; i < 1000; i++) {
      const x = i * 0.137;
      const y = i * 0.271;
      const a = fbm(x, y, 42, 4);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(1);
      expect(fbm(x, y, 42, 4)).toBe(a); // same seed -> same value
    }
  });
});

describe('blur', () => {
  it('gaussianBlur of a constant image is the same constant (sigma 3 and 20)', () => {
    const img = createImg(40, 30);
    for (let p = 0; p < 40 * 30; p++) {
      img.data[p * 4] = 37;
      img.data[p * 4 + 1] = 149;
      img.data[p * 4 + 2] = 200;
    }
    for (const sigma of [3, 20]) {
      const out = gaussianBlur(img, sigma);
      for (let p = 0; p < 40 * 30; p++) {
        expect(out.data[p * 4]).toBe(37);
        expect(out.data[p * 4 + 1]).toBe(149);
        expect(out.data[p * 4 + 2]).toBe(200);
        expect(out.data[p * 4 + 3]).toBe(255); // alpha passes through
      }
    }
  });

  it('soften leaves pixels outside the mask byte-identical', () => {
    const img = createImg(40, 30);
    const rng = new Rng(7);
    for (let p = 0; p < 40 * 30; p++)
      for (let c = 0; c < 3; c++) img.data[p * 4 + c] = 64 + rng.randrange(129);
    const before = new Uint8ClampedArray(img.data);
    // mask: a 16x16 block in the middle
    const mask = new Uint8Array(40 * 30);
    for (let y = 8; y < 24; y++) mask.fill(1, y * 40 + 12, y * 40 + 28);
    soften(img, mask, 5);
    let changedInside = 0;
    for (let i = 0; i < 40 * 30; i++) {
      if (mask[i] === 0) {
        for (let c = 0; c < 4; c++) expect(img.data[i * 4 + c]).toBe(before[i * 4 + c]);
      } else if (img.data[i * 4] !== before[i * 4]) changedInside++;
    }
    expect(changedInside).toBeGreaterThan(0); // soften actually softens
  });

  it('soften and feather are byte-identical to a whole-canvas blur (window identity)', () => {
    // three window shapes: mid-image mask (direct kernel + box path), a large
    // mask (the ¼-res path and its 4-px block alignment), a mask at the image
    // corner (edge replication inside the window)
    const cases: { w: number; h: number; in: (x: number, y: number) => boolean; sigma: number; reach: number }[] = [
      { w: 97, h: 61, in: (x, y) => x >= 20 && x < 60 && y >= 10 && y < 40, sigma: 5, reach: 8 },
      { w: 300, h: 200, in: (x, y) => x >= 40 && x < 260 && y >= 30 && y < 170, sigma: 20, reach: 12 },
      { w: 97, h: 61, in: (x, y) => x < 30 && y < 30, sigma: 9, reach: 10 },
    ];
    for (const { w, h, in: inside, sigma, reach } of cases) {
      const base = createImg(w, h);
      const rng = new Rng(11);
      for (let p = 0; p < w * h; p++) for (let c = 0; c < 3; c++) base.data[p * 4 + c] = rng.randrange(256);
      const mask = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) mask[i] = inside(i % w, (i / w) | 0) ? 1 : 0;

      // reference: the pre-window semantics, blur the whole canvas
      const refImg = { width: w, height: h, data: new Uint8ClampedArray(base.data) };
      const refBlur = gaussianBlur(refImg, sigma);
      const win = { width: w, height: h, data: new Uint8ClampedArray(base.data) };
      soften(win, mask, sigma);
      const featherRef = { width: w, height: h, data: new Uint8ClampedArray(base.data) };
      feather(featherRef, mask, reach);

      for (let i = 0; i < w * h; i++) {
        if (mask[i] === 0) continue;
        for (let c = 0; c < 3; c++) refImg.data[i * 4 + c] = refBlur.data[i * 4 + c];
      }
      // soften: masked pixels equal the whole-canvas blur, everything else untouched
      for (let i = 0; i < w * h; i++) {
        const label = `case ${w}x${h} sigma ${sigma} pixel (${i % w},${(i / w) | 0})`;
        if (mask[i] === 1) {
          for (let c = 0; c < 3; c++) expect(win.data[i * 4 + c], label).toBe(refImg.data[i * 4 + c]);
        } else {
          for (let c = 0; c < 4; c++) expect(win.data[i * 4 + c], label).toBe(base.data[i * 4 + c]);
        }
      }
      // feather: inside the mask untouched, outside matches the whole-canvas feather
      // (reference inline: blur the whole canvas and the whole mask)
      const softAll = gaussianBlur(base, reach / 2);
      const mAll = createImg(w, h);
      for (let i = 0; i < w * h; i++) mAll.data[i * 4] = mask[i] ? 255 : 0;
      const mbAll = gaussianBlur(mAll, reach / 2).data;
      const refFeather = { width: w, height: h, data: new Uint8ClampedArray(base.data) };
      for (let i = 0; i < w * h; i++) {
        if (mask[i] === 1) continue;
        const t = Math.min(1, Math.max(0, ((2 * mbAll[i * 4]!) / 255 - 0.05) / 0.95));
        if (t === 0) continue;
        for (let c = 0; c < 3; c++)
          refFeather.data[i * 4 + c] = refFeather.data[i * 4 + c]! + (softAll.data[i * 4 + c]! - refFeather.data[i * 4 + c]!) * t;
      }
      for (let i = 0; i < w * h; i++) {
        const label = `feather case ${w}x${h} reach ${reach} pixel (${i % w},${(i / w) | 0})`;
        for (let c = 0; c < 4; c++) expect(featherRef.data[i * 4 + c], label).toBe(refFeather.data[i * 4 + c]);
      }
    }
  }, 30_000); // ~1.5 s alone, over the 5 s default when the whole suite runs in parallel
});

/** A brush region with the given painted blocks on the 16 px grid. */
function brushOf(id: number, painted: [number, number][], cols: number, rows: number): BrushRegion {
  const blocks = new Uint8Array(cols * rows);
  for (const [i, j] of painted) blocks[j * cols + i] = 1;
  return { id, kind: 'brush', blocks, cols, rows };
}

describe('patches', () => {
  const cols = 320 / MCU;
  const rows = 240 / MCU;

  it('patchesOf splits two separate painted blobs into 2, joins diagonal neighbours into 1', () => {
    const blobA: [number, number][] = [];
    for (let j = 4; j <= 6; j++) for (let i = 4; i <= 6; i++) blobA.push([i, j]);
    const blobB: [number, number][] = [];
    for (let j = 2; j <= 3; j++) for (let i = 12; i <= 13; i++) blobB.push([i, j]);
    const A = brushOf(1, [...blobA, ...blobB], cols, rows);
    const patches = patchesOf(coreOf(A, 320, 240, MCU)!);
    expect(patches.length).toBe(2);
    const sizes = patches.map((p) => p.reduce((n, v) => n + v, 0)).sort((a, b) => a - b);
    expect(sizes).toEqual([4, 9]);

    const diagonal = brushOf(2, [[5, 5], [6, 6]], cols, rows);
    expect(patchesOf(coreOf(diagonal, 320, 240, MCU)!).length).toBe(1); // 8-connected
  });

  it('hidePixels for a rect is exactly the clamped box', () => {
    const W = 50;
    const H = 40;
    const r = { id: 1, kind: 'rect' as const, x: -10, y: 20, w: 60, h: 30 };
    const mask = hidePixels(r, W, H);
    expect(mask.length).toBe(W * H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        expect(mask[y * W + x]).toBe(x >= 0 && x < 50 && y >= 20 && y < 40 ? 1 : 0);
  });
});

describe('sanitize (trust boundary)', () => {
  it('sanitizeAnalog: numbers clamped to [0,1], NaN -> default, unknown fields ignored', () => {
    expect(sanitizeAnalog(undefined)).toEqual(ANALOG_DEFAULTS);
    expect(sanitizeAnalog({ burnSize: -3, burnRim: NaN, tearRough: 0.7, scratchViolence: 99, scratchWidth: 'x', backdrop: 'purple' })).toEqual({
      burnSize: 0,
      burnRim: 0.5,
      tearRough: 0.7,
      scratchViolence: 1,
      scratchWidth: 0.5,
      scratchSpread: 0.35,
      tearPaper: 0.5,
      mirrorReach: 0.2,
      mirrorMissing: 0.15,
      mirrorShatter: 0.5,
      mirrorMaterial: 0,
    });
    expect(sanitizeAnalog({ burnSize: 0.25 })).toEqual({ ...ANALOG_DEFAULTS, burnSize: 0.25 });
  });

  it('effectOf: missing or unknown -> burn', () => {
    const base = { id: 1, kind: 'rect' as const, x: 0, y: 0, w: 10, h: 10 };
    expect(effectOf(base)).toBe('burn');
    expect(effectOf({ ...base, analog: 'tear' })).toBe('tear');
    expect(effectOf({ ...base, analog: 'scribble' as 'burn' })).toBe('burn');
  });
});

describe('feather', () => {
  it('blends just outside the mask, leaves the mask and everything past 1.2× reach untouched', () => {
    const w = 120, h = 40, reach = 16;
    const img = createImg(w, h);
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const inside = x < 40;
        mask[y * w + x] = inside ? 1 : 0;
        img.data[(y * w + x) * 4] = inside ? 200 : 50;
      }
    const before = new Uint8ClampedArray(img.data);
    feather(img, mask, reach);
    const at = (x: number) => (20 * w + x) * 4;
    for (let x = 0; x < 40; x++) expect(img.data[at(x)]).toBe(before[at(x)]);
    expect(img.data[at(40)]).toBeGreaterThan(100); // edge blends towards the inside
    for (let x = 40 + Math.ceil(1.2 * reach); x < w; x++) expect(img.data[at(x)]).toBe(50);
  });
});
