import { describe, expect, it } from 'vitest';
import { cloneImg, type Img, type Rect } from '../src/img.ts';
import { cellSize } from '../src/glitch/erase.ts';
import { coreOf } from '../src/glitch/geometry.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { sanitizeDither } from '../src/glitch/dither.ts';
import { noisyImg, perturbCells } from './helpers.ts';
import {
  DEFAULTS,
  DITHER_DEFAULTS,
  MCU,
  type BrushRegion,
  type Core,
  type DitherSettings,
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

const dither = (seed: number, d?: Partial<DitherSettings>): Settings => ({
  ...DEFAULTS,
  technique: 'glitch',
  digital: 'dither',
  seed,
  dither: { ...DITHER_DEFAULTS, ...d },
});

/** The erase's cell size for a Dither core (fixed B = 16), as computed in eraseAnalog. */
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

describe('dither detail independence and determinism', () => {
  const CASES: { label: string; region: Region; d: Partial<DitherSettings> }[] = [];
  for (const [label, region] of [
    ['rect', RECT],
    ['brush 2 patches', BRUSH],
  ] as const)
    for (const [dLabel, d] of [
      ['bw grid', { palette: 'bw', pattern: 'grid' }],
      ['4 diffuse', { palette: '4', pattern: 'diffuse' }],
      ['8 grid', { palette: '8', pattern: 'grid' }],
    ] as const)
      CASES.push({ label: `${label}, ${dLabel}`, region, d });

  for (const { label, region, d } of CASES) {
    it(`detail independence + deterministic (${label})`, () => {
      const src = noisyImg(W, H, 31);
      const s = dither(7, d);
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

  for (const [label, region] of [
    ['rect', RECT],
    ['brush 2 patches', BRUSH],
  ] as const) {
    it(`detail independence + deterministic at Shape 1 (${label})`, () => {
      const src = noisyImg(W, H, 36);
      const s = dither(7, { shape: 1, overflow: 1, palette: '4', pattern: 'diffuse' });
      const core = coreOf(region, W, H, MCU)!;
      const refRender = renderAll(src, [region], s);
      const ref = refRender.image;

      const perturbed = cloneImg(src);
      perturbCells(perturbed, core, eraseCell(core));
      expect(renderAll(perturbed, [region], s).image.data, 'detail independence').toEqual(ref.data);
      expect(renderAll(src, [region], s).image.data, 'deterministic').toEqual(ref.data);
    });
  }
});

describe('dither containment', () => {
  it('outside the dirty rect is untouched', () => {
    const src = noisyImg(W, H, 38);
    const run = renderAll(src, [RECT], dither(9, { palette: '4', pattern: 'diffuse', overflow: 1 }));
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
    const out = renderAll(src, [RECT], dither(4, { overflow: 0 })).image;
    expect(changedInside(src, out, core.core), 'the core is dithered').toBeGreaterThan(0);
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
    const s = dither(3, { overflow: 1, size: 0.5, palette: '4', pattern: 'diffuse' });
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
      const run = renderAll(src, [r], dither(10, { overflow: 1 }));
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

describe('dither shape', () => {
  it('a tiny 16x16 box renders at Size 0 and Size 1', () => {
    const src = noisyImg(W, H, 43);
    const tiny: RectRegion = { id: 1, kind: 'rect', x: 48, y: 48, w: 16, h: 16 };
    const core = coreOf(tiny, W, H, MCU)!;
    for (const size of [0, 1]) {
      const run = renderAll(src, [tiny], dither(5, { size, overflow: 0.5 }));
      expect(run.image.width).toBe(W);
      expect(run.dirty.length).toBe(1);
      expect(changedInside(src, run.image, core.core), `Size ${size} dithers the box`).toBeGreaterThan(0);
      expect(outsideDirtyDiffers(run, src)).toBe(0);
    }
  });

  it("'bw' output inside the box has only black and white", () => {
    const src = noisyImg(W, H, 45);
    const core = coreOf(RECT, W, H, MCU)!;
    const out = renderAll(src, [RECT], dither(6, { palette: 'bw', overflow: 0.5 })).image;
    const seen = new Set<string>();
    for (let y = core.core.y0; y < core.core.y1; y++) {
      for (let x = core.core.x0; x < core.core.x1; x++) {
        const p = (y * W + x) * 4;
        seen.add(`${out.data[p]},${out.data[p + 1]},${out.data[p + 2]}`);
      }
    }
    for (const c of seen) expect(['0,0,0', '255,255,255'], `colour ${c}`).toContain(c);
    expect(seen.size, 'both tones appear').toBe(2);
  });
});

describe('dither sanitize and robustness', () => {
  it('sanitizeDither clamps and snaps discrete values', () => {
    expect(sanitizeDither({ palette: 'x', size: NaN, overflow: 9 })).toEqual({ ...DITHER_DEFAULTS, overflow: 1 });
    expect(sanitizeDither(null)).toEqual(DITHER_DEFAULTS);
    expect(sanitizeDither({ size: -1, overflow: -1, ragged: NaN })).toEqual({ ...DITHER_DEFAULTS, size: 0, overflow: 0 });
    expect(sanitizeDither({ palette: '8', pattern: 'diffuse', size: 0.2, overflow: 0.4, ragged: 0.6 })).toEqual({
      size: 0.2,
      palette: '8',
      pattern: 'diffuse',
      overflow: 0.4,
      ragged: 0.6,
      shape: 0,
    });
    expect(sanitizeDither({ shape: 9 }).shape).toBe(1);
    expect(sanitizeDither({ shape: -1 }).shape).toBe(0);
    expect(sanitizeDither({ shape: NaN }).shape).toBe(0);
    expect(sanitizeDither({ palette: 4, pattern: 1 }).palette).toBe('bw');
    expect(sanitizeDither({ palette: 4, pattern: 1 }).pattern).toBe('grid');
  });

  it('1000 seeds never throw', () => {
    const src = noisyImg(96, 64, 3);
    const region: RectRegion = { id: 1, kind: 'rect', x: 16, y: 16, w: 48, h: 32 };
    for (let seed = 0; seed < 1000; seed++) {
      const r = renderAll(src, [region], dither(seed, { overflow: 0.5, size: 0.5 }));
      expect(r.image.width).toBe(96);
      expect(r.image.height).toBe(64);
      expect(r.dirty.length).toBe(1);
    }
  }, 90000);
});

describe('dither overflow is whole pixels, never opacity', () => {
  // owner 2026-12-13: edge dots faded by opacity; they must be solid, thinning out by dropping dots instead
  it('every changed overflow pixel is pure black or pure white (B&W palette)', () => {
    const src = noisyImg(W, H, 52);
    const out = renderAll(src, [RECT], dither(9, { palette: 'bw', overflow: 1, ragged: 0.5 })).image;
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
        const pure = (r === 0 && g === 0 && b === 0) || (r === 255 && g === 255 && b === 255);
        if (!pure) blended++;
      }
    expect(checked, 'the overflow drew something').toBeGreaterThan(0);
    expect(blended, 'pixels blended by opacity').toBe(0);
  });
});
