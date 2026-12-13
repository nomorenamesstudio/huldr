import { describe, expect, it } from 'vitest';
import { cloneImg, type Img, type Rect } from '../src/img.ts';
import { cellSize } from '../src/glitch/erase.ts';
import { coreOf } from '../src/glitch/geometry.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { sanitizeMelt } from '../src/glitch/melt.ts';
import { noisyImg, perturbCells } from './helpers.ts';
import {
  DEFAULTS,
  MCU,
  MELT_DEFAULTS,
  type BrushRegion,
  type Core,
  type MeltSettings,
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

const melt = (seed: number, m?: Partial<MeltSettings>): Settings => ({
  ...DEFAULTS,
  technique: 'glitch',
  digital: 'melt',
  seed,
  melt: { ...MELT_DEFAULTS, ...m },
});

/** The erase's cell size for a Melt core (fixed B = 16), as computed in melt.ts. */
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

/** The lowest changed row below the box for every box column, left to right. */
function strandFronts(out: Img, src: Img, core: Core): number[] {
  const fronts: number[] = [];
  for (let x = core.core.x0; x < core.core.x1; x++) {
    let last = core.core.y1 - 1;
    for (let y = src.height - 1; y >= core.core.y1; y--) {
      const p = (y * src.width + x) * 4;
      if (out.data[p] !== src.data[p] || out.data[p + 1] !== src.data[p + 1] || out.data[p + 2] !== src.data[p + 2]) {
        last = y;
        break;
      }
    }
    fronts.push(last);
  }
  return fronts;
}

/** The first changed row above the box for every box column, left to right. */
function strandTops(out: Img, src: Img, core: Core): number[] {
  const tops: number[] = [];
  for (let x = core.core.x0; x < core.core.x1; x++) {
    let first = core.core.y0;
    for (let y = 0; y < core.core.y0; y++) {
      const p = (y * src.width + x) * 4;
      if (out.data[p] !== src.data[p] || out.data[p + 1] !== src.data[p + 1] || out.data[p + 2] !== src.data[p + 2]) {
        first = y;
        break;
      }
    }
    tops.push(first);
  }
  return tops;
}

/** Widths of maximal runs of equal values (strands with a flat end). */
function flatRuns(values: number[]): number[] {
  const widths: number[] = [];
  for (let i = 0; i < values.length; ) {
    let j = i + 1;
    while (j < values.length && values[j] === values[i]) j++;
    if (j - i >= 2) widths.push(j - i);
    i = j;
  }
  return widths;
}

/** Luminance used by the sort pass (same integer weights). */
function luma(img: Img, x: number, y: number): number {
  const p = (y * img.width + x) * 4;
  return (img.data[p]! * 77 + img.data[p + 1]! * 150 + img.data[p + 2]! * 29) >> 8;
}

describe('melt detail independence and determinism', () => {
  const CASES: { label: string; region: Region; m: Partial<MeltSettings> }[] = [];
  for (const [label, region] of [
    ['rect', RECT],
    ['brush 2 patches', BRUSH],
  ] as const)
    for (const [mLabel, m] of [
      ['reach 0 drip 0 taper 0', { reach: 0, drip: 0, taper: 0 }],
      ['reach 1 drip 1 wobble 1 taper 1 sort 1', { reach: 1, drip: 1, wobble: 1, taper: 1, sort: 1 }],
    ] as const)
      CASES.push({ label: `${label}, ${mLabel}`, region, m });

  for (const { label, region, m } of CASES) {
    it(`detail independence + deterministic (${label})`, () => {
      const src = noisyImg(W, H, 31);
      const s = melt(7, m);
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

describe('melt never hides more than what was drawn or painted', () => {
  // owner bug 2026-12-13: at Block size > 1 the wipe snapped to 16*scale squares and
  // a blurry band showed above a painted stroke, outside both the paint and the melt
  /** Changed pixels above the drawn/painted top of their own column, or in a column nothing was drawn in. */
  function overflow(src: Img, out: Img, topOf: (x: number) => number | null): number {
    let n = 0;
    for (let x = 0; x < W; x++) {
      const top = topOf(x);
      for (let y = 0; y < (top ?? H); y++) {
        const p = (y * W + x) * 4;
        if (out.data[p] !== src.data[p] || out.data[p + 1] !== src.data[p + 1] || out.data[p + 2] !== src.data[p + 2]) n++;
      }
    }
    return n;
  }
  for (const scale of [1, 2, 4]) {
    it(`Reach 0, Block size x${scale}: a box changes nothing above it or beside it`, () => {
      const src = noisyImg(W, H, 41);
      const out = renderAll(src, [RECT], { ...melt(3, { reach: 0 }), scale }).image;
      // boxes wipe whole 16 px blocks in every style (spec §5.8: hide more, never less); Block size must add nothing
      const x0 = Math.floor(RECT.x / MCU) * MCU, x1 = Math.ceil((RECT.x + RECT.w) / MCU) * MCU;
      expect(overflow(src, out, (x) => (x >= x0 && x < x1 ? Math.floor(RECT.y / MCU) * MCU : null))).toBe(0);
    });
    it(`Reach 0, Block size x${scale}: paint changes nothing above the painted blocks or beside them`, () => {
      const src = noisyImg(W, H, 42);
      const out = renderAll(src, [BRUSH], { ...melt(3, { reach: 0 }), scale }).image;
      const topOf = (x: number): number | null => {
        const i = Math.floor(x / MCU);
        for (let j = 0; j < BRUSH.rows; j++) if (BRUSH.blocks[j * BRUSH.cols + i]) return j * MCU;
        return null;
      };
      expect(overflow(src, out, topOf)).toBe(0);
    });
  }
});

describe('melt shape and containment', () => {
  it("stacked boxes: perturbing only A's cells leaves the whole output identical (upper A inside lower B's Reach)", () => {
    const src = noisyImg(W, H, 34);
    const A: RectRegion = { id: 1, kind: 'rect', x: 80, y: 20, w: 80, h: 40 };
    const B: RectRegion = { id: 2, kind: 'rect', x: 80, y: 120, w: 80, h: 60 };
    const s = melt(3, { reach: 1, drip: 1, wobble: 0.5 });
    const coreA = coreOf(A, W, H, MCU)!;
    const ref = renderAll(src, [A, B], s).image;
    const perturbed = cloneImg(src);
    perturbCells(perturbed, coreA, eraseCell(coreA));
    expect(renderAll(perturbed, [A, B], s).image.data).toEqual(ref.data);
  });

  it('Reach 0 leaves everything above the box untouched', () => {
    const src = noisyImg(W, H, 35);
    const s = melt(5, { reach: 0, drip: 1 });
    const core = coreOf(RECT, W, H, MCU)!;
    const out = renderAll(src, [RECT], s).image;
    for (let y = 0; y < core.core.y0; y++)
      for (let x = 0; x < W; x++) {
        const p = (y * W + x) * 4;
        expect([out.data[p], out.data[p + 1], out.data[p + 2]], `row ${y}, x ${x}`).toEqual([
          src.data[p],
          src.data[p + 1],
          src.data[p + 2],
        ]);
      }
  });

  it('Drip never 0: rows just below the box change', () => {
    const src = noisyImg(W, H, 36);
    const s = melt(6, { drip: 0 });
    const core = coreOf(RECT, W, H, MCU)!;
    const out = renderAll(src, [RECT], s).image;
    let changed = 0;
    for (let y = core.core.y1; y < Math.min(H, core.core.y1 + 0.25 * core.h); y++)
      for (let x = core.core.x0; x < core.core.x1; x++) {
        const p = (y * W + x) * 4;
        if (out.data[p] !== src.data[p] || out.data[p + 1] !== src.data[p + 1] || out.data[p + 2] !== src.data[p + 2]) changed++;
      }
    expect(changed).toBeGreaterThan(0);
  });

  it('ragged strand fronts: at Drip 1 at least 8 distinct fronts and the longest at least 2 box heights below the box', () => {
    const src = noisyImg(W, H, 37);
    const box: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 40 }; // room below, no bottom clamp
    const s = melt(8, { drip: 1 });
    const core = coreOf(box, W, H, MCU)!;
    const out = renderAll(src, [box], s).image;
    const fronts = strandFronts(out, src, core);
    expect(new Set(fronts).size, 'distinct strand fronts').toBeGreaterThanOrEqual(8);
    expect(Math.max(...fronts) - core.core.y1, 'longest drip').toBeGreaterThanOrEqual(2 * core.h);
  });

  it('Taper 0: square strand ends — every strand keeps one flat front row', () => {
    const src = noisyImg(W, H, 37);
    const box: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 40 }; // room below, no bottom clamp
    const core = coreOf(box, W, H, MCU)!;
    const out = renderAll(src, [box], melt(8, { drip: 1, taper: 0 })).image;
    const fronts = strandFronts(out, src, core);
    expect(flatRuns(fronts).length, 'flat-front strands').toBeGreaterThanOrEqual(8);
  });

  it('Taper 0: square tops too — every strand starts on one flat row', () => {
    const src = noisyImg(W, H, 37);
    const box: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 40 };
    const core = coreOf(box, W, H, MCU)!;
    const out = renderAll(src, [box], melt(8, { reach: 1, drip: 1, taper: 0 })).image;
    const tops = strandTops(out, src, core);
    expect(flatRuns(tops).length, 'flat-top strands').toBeGreaterThanOrEqual(8);
  });

  it('Taper 1: pointed strand ends — most adjacent columns end on different front rows', () => {
    const src = noisyImg(W, H, 37);
    const box: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 40 }; // room below, no bottom clamp
    const core = coreOf(box, W, H, MCU)!;
    const out = renderAll(src, [box], melt(8, { drip: 1, taper: 1 })).image;
    const fronts = strandFronts(out, src, core);
    let different = 0;
    for (let i = 0; i + 1 < fronts.length; i++) if (fronts[i] !== fronts[i + 1]) different++;
    expect(different / (fronts.length - 1), 'adjacent columns with different fronts').toBeGreaterThan(0.6);
  });

  it('Taper 1: pointed tops too — most adjacent columns start on different rows', () => {
    const src = noisyImg(W, H, 37);
    const box: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 40 };
    const core = coreOf(box, W, H, MCU)!;
    const out = renderAll(src, [box], melt(8, { reach: 1, drip: 1, taper: 1 })).image;
    const tops = strandTops(out, src, core);
    let different = 0;
    for (let i = 0; i + 1 < tops.length; i++) if (tops[i] !== tops[i + 1]) different++;
    expect(different / (tops.length - 1), 'adjacent columns with different tops').toBeGreaterThan(0.6);
  });

  it('Sort 0: byte-identical with sort absent from the settings', () => {
    const src = noisyImg(W, H, 41);
    const zero = renderAll(src, [RECT], melt(7, { sort: 0 }));
    const absent: Settings = { ...melt(7), melt: { ...MELT_DEFAULTS } };
    delete (absent.melt as Partial<MeltSettings>).sort;
    const without = renderAll(src, [RECT], absent);
    expect(without.image.data, 'sort absent = sort 0').toEqual(zero.image.data);
    expect(without.dirty, 'sort absent = sort 0 dirty').toEqual(zero.dirty);
  });

  it('Sort 1: a strand column contains a monotonic run of at least 20 px', () => {
    const src = noisyImg(W, H, 42);
    const box: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 100 };
    const core = coreOf(box, W, H, MCU)!;
    const out = renderAll(src, [box], melt(8, { reach: 1, drip: 1, taper: 0, sort: 1 })).image;
    let best = 0;
    for (let x = core.core.x0; x < core.core.x1; x++) {
      let run = 1;
      for (let y = 1; y < H; y++) {
        if (luma(out, x, y) >= luma(out, x, y - 1)) {
          run++;
          if (run > best) best = run;
        } else {
          run = 1;
        }
      }
    }
    expect(best, 'monotonic sorted run').toBeGreaterThanOrEqual(20);
  });

  it('Sort 1: sorted-run start rows are staggered across the box', () => {
    const src = noisyImg(W, H, 43);
    const box: RectRegion = { id: 1, kind: 'rect', x: 60, y: 100, w: 100, h: 60 }; // room above
    const core = coreOf(box, W, H, MCU)!;
    const out = renderAll(src, [box], melt(8, { reach: 1, drip: 1, taper: 0, sort: 1 })).image;
    const starts: number[] = [];
    for (let x = core.core.x0; x < core.core.x1; x++) {
      let bestStart = 0;
      let bestLen = 0;
      let runStart = 0;
      let runLen = 1;
      for (let y = 1; y < H; y++) {
        if (luma(out, x, y) >= luma(out, x, y - 1)) {
          runLen++;
        } else {
          runStart = y;
          runLen = 1;
        }
        if (runLen > bestLen) {
          bestLen = runLen;
          bestStart = runStart;
        }
      }
      starts.push(bestStart);
    }
    expect(new Set(starts).size, 'distinct sorted-run starts').toBeGreaterThanOrEqual(6);
  });

  it('outside the dirty rect is untouched', () => {
    const src = noisyImg(W, H, 38);
    const run = renderAll(src, [RECT], melt(9, { reach: 1, drip: 1 }));
    expect(run.dirty.length).toBe(1);
    const d = run.dirty[0]!;
    expect(d.x0).toBeGreaterThanOrEqual(0);
    expect(d.y0).toBeGreaterThanOrEqual(0);
    expect(d.x1).toBeLessThanOrEqual(W);
    expect(d.y1).toBeLessThanOrEqual(H);
    expect(outsideDirtyDiffers(run, src)).toBe(0);
  });

  it('edges clamp: boxes on the top and bottom edge render without throwing, dirty inside the image', () => {
    const src = noisyImg(W, H, 39);
    const cases: RectRegion[] = [
      { id: 1, kind: 'rect', x: 20, y: 0, w: 100, h: 40 },
      { id: 1, kind: 'rect', x: 20, y: H - 40, w: 100, h: 40 },
      { id: 1, kind: 'rect', x: -20, y: -20, w: W + 40, h: H + 40 },
    ];
    for (const r of cases) {
      const out = renderAll(src, [r], melt(10, { reach: 1, drip: 1, wobble: 1, taper: 1 }));
      expect(out.image.width).toBe(W);
      expect(out.image.height).toBe(H);
      expect(out.dirty.length).toBe(1);
      expect(out.dirty[0]!.x0).toBeGreaterThanOrEqual(0);
      expect(out.dirty[0]!.y0).toBeGreaterThanOrEqual(0);
      expect(out.dirty[0]!.x1).toBeLessThanOrEqual(W);
      expect(out.dirty[0]!.y1).toBeLessThanOrEqual(H);
      expect(outsideDirtyDiffers(out, src)).toBe(0);
    }
  });
});

describe('melt sanitize and routing', () => {
  it('sanitizeMelt clamps numbers and falls back on non-finite/missing', () => {
    expect(sanitizeMelt({ reach: NaN, drip: 9, wobble: -1, taper: NaN, sort: NaN })).toEqual({ reach: 0.35, drip: 1, wobble: 0, taper: 0, sort: 0 });
    expect(sanitizeMelt(null)).toEqual(MELT_DEFAULTS);
    expect(sanitizeMelt({ reach: 0.2, drip: 0.4, wobble: 0.6, taper: 0.7, sort: 0.8 })).toEqual({ reach: 0.2, drip: 0.4, wobble: 0.6, taper: 0.7, sort: 0.8 });
    expect(sanitizeMelt({ taper: 9 }).taper).toBe(1);
    expect(sanitizeMelt({ taper: -1 }).taper).toBe(0);
    expect(sanitizeMelt({ sort: 9 }).sort).toBe(1);
    expect(sanitizeMelt({ sort: -1 }).sort).toBe(0);
  });

  it("renderAll with digital 'x' equals renderAll with digital absent", () => {
    const src = noisyImg(W, H, 40);
    const withX: Settings = { ...DEFAULTS, seed: 2, digital: 'x' as Settings['digital'] };
    const absent: Settings = { ...DEFAULTS, seed: 2 };
    delete absent.digital;
    expect(renderAll(src, [RECT], withX).image.data).toEqual(renderAll(src, [RECT], absent).image.data);
  });

  it('1000 seeds never throw', () => {
    const src = noisyImg(96, 64, 3);
    const region: RectRegion = { id: 1, kind: 'rect', x: 16, y: 16, w: 48, h: 32 };
    for (let seed = 0; seed < 1000; seed++) {
      const r = renderAll(src, [region], melt(seed, { reach: 1, drip: 1, wobble: 1 }));
      expect(r.image.width).toBe(96);
      expect(r.image.height).toBe(64);
      expect(r.dirty.length).toBe(1);
    }
  }, 90000);
});
