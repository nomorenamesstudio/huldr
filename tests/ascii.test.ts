import { describe, expect, it } from 'vitest';
import { cloneImg, type Img, type Rect } from '../src/img.ts';
import { cellSize } from '../src/glitch/erase.ts';
import { coreOf } from '../src/glitch/geometry.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { sanitizeAscii } from '../src/glitch/ascii.ts';
import { noisyImg, perturbCells } from './helpers.ts';
import {
  ASCII_DEFAULTS,
  DEFAULTS,
  MCU,
  type AsciiChars,
  type AsciiSettings,
  type BrushRegion,
  type Core,
  type RectRegion,
  type Region,
  type Settings,
} from '../src/types.ts';

const W = 320;
const H = 240;

const RECT: RectRegion = { id: 1, kind: 'rect', x: 60, y: 60, w: 100, h: 60 };

// brush with two separate painted patches (plan matrix: "two-patch BRUSH")
const BRUSH: BrushRegion = (() => {
  const cols = W / MCU; // 20
  const rows = H / MCU; // 15
  const blocks = new Uint8Array(cols * rows);
  for (let j = 8; j <= 10; j++) for (let i = 8; i <= 10; i++) blocks[j * cols + i] = 1;
  for (let j = 3; j <= 4; j++) for (let i = 15; i <= 17; i++) blocks[j * cols + i] = 1;
  return { id: 2, kind: 'brush', blocks, cols, rows };
})();

const ascii = (seed: number, a?: Partial<AsciiSettings>): Settings => ({
  ...DEFAULTS,
  technique: 'glitch',
  digital: 'ascii',
  seed,
  ascii: { ...ASCII_DEFAULTS, ...a },
});

/** The erase's cell size for an ASCII core (fixed B = 16), as computed in eraseAnalog. */
function eraseCell(c: Core): number {
  return cellSize(c.hide === null ? c.core : { x0: 0, y0: 0, x1: c.w, y1: c.h }, MCU);
}

/** Count pixels where the render differs from the source outside every dirty rect. */
function outsideDirtyDiffers(render: { image: Img; dirty: Rect[] }, source: Img): number {
  let bad = 0;
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      if (render.dirty.some((r) => x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1)) continue;
      const p = (y * source.width + x) * 4;
      for (let c = 0; c < 4; c++) {
        if (render.image.data[p + c] !== source.data[p + c]) {
          bad++;
          break;
        }
      }
    }
  }
  return bad;
}

/** Pixels that differ between two images inside a rect. */
function changedInside(a: Img, b: Img, r: Rect): number {
  let n = 0;
  for (let y = r.y0; y < r.y1; y++)
    for (let x = r.x0; x < r.x1; x++) {
      const p = (y * a.width + x) * 4;
      if (a.data[p] !== b.data[p] || a.data[p + 1] !== b.data[p + 1] || a.data[p + 2] !== b.data[p + 2]) n++;
    }
  return n;
}

describe('ascii detail independence and determinism', () => {
  const CHARS: AsciiChars[] = ['symbols', 'numbers', 'binary', 'kana'];
  const CASES: { label: string; region: Region; a: Partial<AsciiSettings> }[] = [];
  for (const [label, region] of [
    ['rect', RECT],
    ['brush 2 patches', BRUSH],
  ] as const)
    for (const chars of CHARS)
      for (const [aLabel, a] of [
        ['light black', { ink: 'light', ground: 'black' }],
        ['colour photo', { ink: 'colour', ground: 'photo' }],
      ] as const)
        CASES.push({ label: `${label}, ${chars}, ${aLabel}`, region, a: { chars, ...a } });
  // Shape 1 (organic overflow) must stay detail independent too
  for (const [label, region] of [['rect', RECT], ['brush 2 patches', BRUSH]] as const)
    CASES.push({ label: `${label}, symbols, Shape 1, Overflow 1`, region, a: { shape: 1, overflow: 1 } });

  for (const { label, region, a } of CASES) {
    it(`detail independence + deterministic (${label})`, () => {
      const src = noisyImg(W, H, 31);
      const s = ascii(7, a);
      const core = coreOf(region, W, H, MCU)!;
      const refRender = renderAll(src, [region], s);
      const ref = refRender.image;

      const perturbed = cloneImg(src);
      perturbCells(perturbed, core, eraseCell(core));
      expect(renderAll(perturbed, [region], s).image.data, 'detail independence').toEqual(ref.data);

      const again = renderAll(src, [region], s);
      expect(again.image.data, 'deterministic: pixels').toEqual(ref.data);
      expect(again.dirty, 'deterministic: dirty rects').toEqual(refRender.dirty);
    });
  }
});

describe('ascii containment', () => {
  it('outside the dirty rect is untouched', () => {
    const src = noisyImg(W, H, 38);
    const run = renderAll(src, [RECT], ascii(9, { chars: 'kana', ink: 'colour', ground: 'photo', overflow: 1 }));
    expect(run.dirty.length).toBe(1);
    const d = run.dirty[0]!;
    expect(d.x0).toBeGreaterThanOrEqual(0);
    expect(d.y0).toBeGreaterThanOrEqual(0);
    expect(d.x1).toBeLessThanOrEqual(W);
    expect(d.y1).toBeLessThanOrEqual(H);
    expect(outsideDirtyDiffers(run, src)).toBe(0);
  });

  it('Overflow 0 changes nothing outside the 16 px-block wipe', () => {
    const src = noisyImg(W, H, 44);
    const core = coreOf(RECT, W, H, MCU)!;
    const out = renderAll(src, [RECT], ascii(4, { overflow: 0 })).image;
    expect(changedInside(src, out, core.core), 'the core is drawn').toBeGreaterThan(0);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (x >= core.core.x0 && x < core.core.x1 && y >= core.core.y0 && y < core.core.y1) continue;
        const p = (y * W + x) * 4;
        if (out.data[p] !== src.data[p] || out.data[p + 1] !== src.data[p + 1] || out.data[p + 2] !== src.data[p + 2])
          throw new Error(`changed outside the wipe at ${x},${y}`);
      }
  });

  it("overlapping halos: A's halo covers B, perturbing only B's cells leaves the output identical", () => {
    const src = noisyImg(W, H, 34);
    const A: RectRegion = { id: 1, kind: 'rect', x: 60, y: 60, w: 80, h: 40 };
    const B: RectRegion = { id: 2, kind: 'rect', x: 120, y: 90, w: 80, h: 40 };
    const s = ascii(3, { overflow: 1, size: 0.5, chars: 'symbols' });
    const coreB = coreOf(B, W, H, MCU)!;
    const ref = renderAll(src, [A, B], s).image;
    const perturbed = cloneImg(src);
    perturbCells(perturbed, coreB, eraseCell(coreB));
    expect(renderAll(perturbed, [A, B], s).image.data).toEqual(ref.data);
  });

  it('edges clamp: boxes on the image edges render, dirty inside the image', () => {
    const src = noisyImg(W, H, 39);
    const cases: RectRegion[] = [
      { id: 1, kind: 'rect', x: 20, y: 0, w: 100, h: 40 },
      { id: 1, kind: 'rect', x: 20, y: H - 40, w: 100, h: 40 },
      { id: 1, kind: 'rect', x: -20, y: -20, w: W + 40, h: H + 40 },
      { id: 1, kind: 'rect', x: W - 40, y: 30, w: 40, h: 40 },
    ];
    for (const r of cases) {
      const run = renderAll(src, [r], ascii(10, { overflow: 1 }));
      expect(run.image.width).toBe(W);
      expect(run.dirty.length).toBe(1);
      expect(run.dirty[0]!.x0).toBeGreaterThanOrEqual(0);
      expect(run.dirty[0]!.y0).toBeGreaterThanOrEqual(0);
      expect(run.dirty[0]!.x1).toBeLessThanOrEqual(W);
      expect(run.dirty[0]!.y1).toBeLessThanOrEqual(H);
      expect(outsideDirtyDiffers(run, src)).toBe(0);
    }
  });
});

describe('ascii shape', () => {
  it('a tiny 16x16 box renders at Size 0 and Size 1', () => {
    const src = noisyImg(W, H, 43);
    const tiny: RectRegion = { id: 1, kind: 'rect', x: 48, y: 48, w: 16, h: 16 };
    const core = coreOf(tiny, W, H, MCU)!;
    for (const size of [0, 1]) {
      const run = renderAll(src, [tiny], ascii(5, { size, overflow: 0.5 }));
      expect(run.image.width).toBe(W);
      expect(run.dirty.length).toBe(1);
      expect(changedInside(src, run.image, core.core), `Size ${size} draws the box`).toBeGreaterThan(0);
      expect(outsideDirtyDiffers(run, src)).toBe(0);
    }
  });

  it("binary, light ink on black: box pixels are only the ground or the ink colour", () => {
    const src = noisyImg(W, H, 45);
    const core = coreOf(RECT, W, H, MCU)!;
    const out = renderAll(src, [RECT], ascii(6, { chars: 'binary', ink: 'light', ground: 'black', overflow: 0.5 })).image;
    const seen = new Set<string>();
    for (let y = core.core.y0; y < core.core.y1; y++) {
      for (let x = core.core.x0; x < core.core.x1; x++) {
        const p = (y * W + x) * 4;
        seen.add(`${out.data[p]},${out.data[p + 1]},${out.data[p + 2]}`);
      }
    }
    for (const c of seen) expect(['0,0,0', '235,230,210'], `colour ${c}`).toContain(c);
    expect(seen.size, 'both tones appear').toBe(2);
  });
});

describe('ascii sanitize and robustness', () => {
  it('sanitizeAscii clamps and snaps discrete values', () => {
    expect(sanitizeAscii({ chars: 7, ink: 'x', size: NaN })).toEqual(ASCII_DEFAULTS);
    expect(sanitizeAscii(null)).toEqual(ASCII_DEFAULTS);
    expect(sanitizeAscii({ shape: 9 }).shape).toBe(1);
    expect(sanitizeAscii({ shape: NaN }).shape).toBe(ASCII_DEFAULTS.shape);
    expect(sanitizeAscii({ size: -1, overflow: -1, ragged: NaN })).toEqual({ ...ASCII_DEFAULTS, size: 0, overflow: 0 });
    expect(sanitizeAscii({ chars: 'kana', ink: 'colour', ground: 'photo', size: 0.2, overflow: 9, ragged: 0.6 })).toEqual({
      size: 0.2,
      ink: 'colour',
      ground: 'photo',
      chars: 'kana',
      overflow: 1,
      shape: 0,
      ragged: 0.6,
    });
    expect(sanitizeAscii({ chars: 'word', ground: 1, ink: 1 })).toEqual(ASCII_DEFAULTS);
  });

  it('1000 seeds never throw', () => {
    const src = noisyImg(96, 64, 3);
    const region: RectRegion = { id: 1, kind: 'rect', x: 16, y: 16, w: 48, h: 32 };
    for (let seed = 0; seed < 1000; seed++) {
      const r = renderAll(src, [region], ascii(seed, { overflow: 0.5, size: 0.5 }));
      expect(r.image.width).toBe(96);
      expect(r.image.height).toBe(64);
      expect(r.dirty.length).toBe(1);
    }
  }, 90000);
});

describe('ascii overflow is whole pixels, never opacity', () => {
  // owner 2026-12-13: the overflow faded by blending ink and ground; it must thin out by dropping cells instead
  it('every changed overflow pixel is pure ground or pure ink (Light ink, Black ground)', () => {
    const src = noisyImg(W, H, 51);
    const run = renderAll(src, [RECT], ascii(9, { ink: 'light', ground: 'black', overflow: 1, ragged: 0.5 }));
    const out = run.image;
    const core = coreOf(RECT, W, H, MCU)!.core;
    let checked = 0;
    let blended = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (x >= core.x0 && x < core.x1 && y >= core.y0 && y < core.y1) continue; // the box itself
        const p = (y * W + x) * 4;
        const r = out.data[p], g = out.data[p + 1], b = out.data[p + 2];
        if (r === src.data[p] && g === src.data[p + 1] && b === src.data[p + 2]) continue;
        checked++;
        const ground = r === 0 && g === 0 && b === 0;
        const ink = r === 235 && g === 230 && b === 210; // Light ink on a Black ground is the fixed warm near-white
        if (!ground && !ink) blended++;
      }
    expect(checked, 'the overflow drew something').toBeGreaterThan(0);
    expect(blended, 'pixels blended by opacity').toBe(0);
  });
});
