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

describe('melt detail independence and determinism', () => {
  const CASES: { label: string; region: Region; m: Partial<MeltSettings> }[] = [];
  for (const [label, region] of [
    ['rect', RECT],
    ['brush 2 patches', BRUSH],
  ] as const)
    for (const [mLabel, m] of [
      ['reach 0 drip 0', { reach: 0, drip: 0 }],
      ['reach 1 drip 1 wobble 1', { reach: 1, drip: 1, wobble: 1 }],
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

  it('ragged front: at Drip 1 the lowest changed row is not the same for every block column', () => {
    const src = noisyImg(W, H, 37);
    const box: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 40 }; // room below, no bottom clamp
    const s = melt(8, { drip: 1 });
    const core = coreOf(box, W, H, MCU)!;
    const out = renderAll(src, [box], s).image;
    const fronts: number[] = [];
    for (let x0 = core.core.x0; x0 < core.core.x1; x0 += MCU) {
      let last = core.core.y1 - 1;
      for (let y = H - 1; y >= core.core.y1; y--) {
        let differs = false;
        for (let x = x0; x < Math.min(core.core.x1, x0 + MCU) && !differs; x++) {
          const p = (y * W + x) * 4;
          if (out.data[p] !== src.data[p] || out.data[p + 1] !== src.data[p + 1] || out.data[p + 2] !== src.data[p + 2])
            differs = true;
        }
        if (differs) {
          last = y;
          break;
        }
      }
      fronts.push(last);
    }
    expect(new Set(fronts).size).toBeGreaterThan(1);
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
      const out = renderAll(src, [r], melt(10, { reach: 1, drip: 1, wobble: 1 }));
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
    expect(sanitizeMelt({ reach: NaN, drip: 9, wobble: -1 })).toEqual({ reach: 0.35, drip: 1, wobble: 0 });
    expect(sanitizeMelt(null)).toEqual(MELT_DEFAULTS);
    expect(sanitizeMelt({ reach: 0.2, drip: 0.4, wobble: 0.6 })).toEqual({ reach: 0.2, drip: 0.4, wobble: 0.6 });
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
