import { describe, expect, it } from 'vitest';
import { cloneImg, type Img, type Rect } from '../src/img.ts';
import { hashSeed, Rng } from '../src/rng.ts';
import { cellSize } from '../src/glitch/erase.ts';
import { canvasOf, coreOf } from '../src/glitch/geometry.ts';
import { applyRegion, renderAll } from '../src/glitch/pipeline.ts';
import { shapeOf, type Shape } from '../src/glitch/shape.ts';
import { greyImg, noisyImg, perturbCells, smoothImg } from './helpers.ts';
import { MCU, type BrushRegion, type RectRegion, type Region, type Settings, MAX_SCALE } from '../src/types.ts';

const W = 320;
const H = 240;

// plan: seeds {1,2,3} × bleed {0,2} × scramble {on,off} × scale {1,2,4} × colour {auto,mono}, jag 2, intensity 0.7
const MATRIX: Settings[] = [];
for (const seed of [1, 2, 3])
  for (const bleed of [0, 2])
    for (const scramble of [true, false])
      for (const scale of [1, 2, 4, 10])
        for (const colour of ['auto', 'mono'] as const)
          MATRIX.push({ intensity: 0.7, bleed, jag: 2, seed, scramble, scale, colour });

const RECT: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 60 };

// non-rectangular hide mask: bbox rows 8..10, cols 10..13, with gaps
const BRUSH: BrushRegion = (() => {
  const cols = W / MCU; // 20
  const rows = H / MCU; // 15
  const blocks = new Uint8Array(cols * rows);
  blocks[8 * cols + 10] = 1;
  blocks[8 * cols + 12] = 1;
  for (let c = 10; c <= 13; c++) blocks[9 * cols + c] = 1;
  blocks[10 * cols + 11] = 1;
  blocks[10 * cols + 12] = 1;
  return { id: 2, kind: 'brush', blocks, cols, rows };
})();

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

/** Render the source and a cell-mean-preserving perturbation of it: whole outputs must match. */
function expectDetailIndependent(
  source: Img,
  regions: Region[],
  perturb: (img: Img) => void,
  s: Settings,
): void {
  const ref = renderAll(source, regions, s).image;
  const perturbed = cloneImg(source);
  perturb(perturbed);
  expect(renderAll(perturbed, regions, s).image.data).toEqual(ref.data);
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

describe('applyRegion', () => {
  it('returns the canvas rect it touched; a region outside the image returns null', () => {
    const s: Settings = { intensity: 0.7, bleed: 0, jag: 2, seed: 1, scramble: true, scale: 1, colour: 'auto' };
    const out = noisyImg(W, H, 1);
    // spec §5.9 fix: jag+1 blocks of margin on both axes, so bleed 0 gives 48 px around the core
    expect(applyRegion(out, RECT, s)).toEqual({ x0: 0, y0: 0, x1: 208, y1: 160 });
    expect(applyRegion(out, { id: 9, kind: 'rect', x: -60, y: -60, w: 40, h: 40 }, s)).toBeNull();
  });
});

describe('renderAll', () => {
  for (const s of MATRIX) {
    const B = MCU * s.scale; // block size in image px (spec §5.9)

    it(`deterministic: two renders are byte-identical (seed ${s.seed}, bleed ${s.bleed}, scramble ${s.scramble}, scale ${s.scale}, colour ${s.colour})`, () => {
      const src = noisyImg(W, H, 11);
      const a = renderAll(src, [RECT, BRUSH], s);
      const b = renderAll(src, [RECT, BRUSH], s);
      expect(a.image.data).toEqual(b.image.data);
      expect(a.dirty).toEqual(b.dirty);
    });

    it(`containment: outside all canvas rects equals the source (seed ${s.seed}, bleed ${s.bleed}, scramble ${s.scramble}, scale ${s.scale}, colour ${s.colour})`, () => {
      const src = noisyImg(W, H, 12);
      const r = renderAll(src, [RECT, BRUSH], s);
      expect(r.dirty.length).toBe(2);
      expect(outsideDirtyDiffers(r, src)).toBe(0);
    });

    it(`detail independence rect: perturbed cells -> identical whole output (seed ${s.seed}, bleed ${s.bleed}, scramble ${s.scramble}, scale ${s.scale}, colour ${s.colour})`, () => {
      const src = noisyImg(W, H, 13);
      const core = coreOf(RECT, W, H, B)!;
      expectDetailIndependent(src, [RECT], (img) => perturbCells(img, core, cellSize(core.core, B)), s);
    });

    it(`detail independence brush: perturbed cells -> identical whole output (seed ${s.seed}, bleed ${s.bleed}, scramble ${s.scramble}, scale ${s.scale}, colour ${s.colour})`, () => {
      const src = noisyImg(W, H, 14);
      const core = coreOf(BRUSH, W, H, B)!;
      const size = cellSize({ x0: 0, y0: 0, x1: core.w, y1: core.h }, B); // hide-mask bbox, as in erase
      expectDetailIndependent(src, [BRUSH], (img) => perturbCells(img, core, size), s);
    });
  }

  it("regions are independent: moving B 100 px leaves A's canvas area identical", () => {
    const src = noisyImg(W, H, 15);
    const s: Settings = { intensity: 0.7, bleed: 0, jag: 2, seed: 5, scramble: true, scale: 1, colour: 'auto' };
    const A: RectRegion = { id: 1, kind: 'rect', x: 20, y: 20, w: 80, h: 60 };
    const B: RectRegion = { id: 2, kind: 'rect', x: 20, y: 180, w: 80, h: 60 };
    const Bmoved: RectRegion = { id: 2, kind: 'rect', x: 120, y: 180, w: 80, h: 60 };
    const r1 = renderAll(src, [A, B], s);
    const r2 = renderAll(src, [A, Bmoved], s);
    // premise: B's canvas never overlaps A's, in both renders
    expect(rectsOverlap(r1.dirty[0]!, r1.dirty[1]!)).toBe(false);
    expect(rectsOverlap(r2.dirty[0]!, r2.dirty[1]!)).toBe(false);
    expect(r2.dirty[0]).toEqual(r1.dirty[0]);
    const a = r1.dirty[0]!;
    let bad = 0;
    for (let y = a.y0; y < a.y1; y++) {
      for (let x = a.x0; x < a.x1; x++) {
        const p = (y * W + x) * 4;
        for (let c = 0; c < 4; c++) {
          if (r1.image.data[p + c] !== r2.image.data[p + c]) {
            bad++;
            break;
          }
        }
      }
    }
    expect(bad).toBe(0);
  });

  it('1000 seeds never throw (96x64, intensity 1, bleed 2)', () => {
    const src = noisyImg(96, 64, 3);
    const region: RectRegion = { id: 1, kind: 'rect', x: 16, y: 16, w: 48, h: 32 };
    for (let seed = 0; seed < 1000; seed++) {
      const r = renderAll(src, [region], { intensity: 1, bleed: 2, jag: 2, seed, scramble: true, scale: 1, colour: 'auto' });
      expect(r.image.width).toBe(96);
      expect(r.image.height).toBe(64);
      expect(r.dirty.length).toBe(1);
    }
  });

  it.skipIf(process.env.CI)('24 MP with 2 regions renders under 2000 ms', () => {
    const src = smoothImg(6000, 4000);
    const regions: RectRegion[] = [
      { id: 1, kind: 'rect', x: 1200, y: 900, w: 600, h: 200 },
      { id: 2, kind: 'rect', x: 3000, y: 2000, w: 600, h: 200 },
    ];
    const s: Settings = { intensity: 0.7, bleed: 1, jag: 2, seed: 1, scramble: true, scale: 1, colour: 'auto' };
    const t0 = performance.now();
    const r = renderAll(src, regions, s);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.image.width).toBe(6000);
    expect(r.image.height).toBe(4000);
    expect(r.dirty.length).toBe(2);
  }, 30000);

  it.skipIf(process.env.CI)('24 MP with 2 regions renders under 2000 ms at scale 4', () => {
    const src = smoothImg(6000, 4000);
    const regions: RectRegion[] = [
      { id: 1, kind: 'rect', x: 1200, y: 900, w: 600, h: 200 },
      { id: 2, kind: 'rect', x: 3000, y: 2000, w: 600, h: 200 },
    ];
    const s: Settings = { intensity: 0.7, bleed: 1, jag: 2, seed: 1, scramble: true, scale: 4, colour: 'auto' };
    const t0 = performance.now();
    const r = renderAll(src, regions, s);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(r.image.width).toBe(6000);
    expect(r.image.height).toBe(4000);
    expect(r.dirty.length).toBe(2);
  }, 30000);
});

describe('Review Focus 1: edges and odd sizes', () => {
  // scale 2 exercises the edge-replicated downscale / cropped upscale path on the
  // image-edge-clamped canvas (the canvas is not divisible by the scale there)
  const EDGE: Settings[] = [
    { intensity: 0.7, bleed: 0, jag: 2, seed: 1, scramble: true, scale: 1, colour: 'auto' },
    { intensity: 0.7, bleed: 2, jag: 2, seed: 2, scramble: true, scale: 1, colour: 'auto' },
    { intensity: 0.7, bleed: 2, jag: 2, seed: 3, scramble: true, scale: 2, colour: 'auto' },
  ];
  for (const s of EDGE) {
    const B = MCU * s.scale;
    it(`1001x667, region past the bottom-right edge: no throw, containment, detail independence (bleed ${s.bleed}, scale ${s.scale})`, () => {
      const src = noisyImg(1001, 667, 7);
      const R: RectRegion = { id: 1, kind: 'rect', x: 980, y: 640, w: 60, h: 60 };
      const r = renderAll(src, [R], s);
      expect(r.dirty.length).toBe(1);
      expect(outsideDirtyDiffers(r, src)).toBe(0);
      const core = coreOf(R, 1001, 667, B)!;
      expectDetailIndependent(src, [R], (img) => perturbCells(img, core, cellSize(core.core, B)), s);
    });

    it(`20x20 image fully covered: no throw, containment, detail independence (bleed ${s.bleed}, scale ${s.scale})`, () => {
      const src = noisyImg(20, 20, 8);
      const R: RectRegion = { id: 1, kind: 'rect', x: 2, y: 2, w: 30, h: 30 };
      const r = renderAll(src, [R], s);
      expect(r.dirty.length).toBe(1);
      expect(outsideDirtyDiffers(r, src)).toBe(0);
      const core = coreOf(R, 20, 20, B)!;
      expectDetailIndependent(src, [R], (img) => perturbCells(img, core, cellSize(core.core, B)), s);
    });
  }
});

describe('Review Focus 3: overlapping regions', () => {
  for (const s of MATRIX) {
    it(`perturbing only A's cells: whole [A,B] output identical (seed ${s.seed}, bleed ${s.bleed}, scramble ${s.scramble}, scale ${s.scale}, colour ${s.colour})`, () => {
      const src = noisyImg(W, H, 16);
      const A: RectRegion = { id: 1, kind: 'rect', x: 40, y: 60, w: 100, h: 60 };
      const B: RectRegion = { id: 2, kind: 'rect', x: 100, y: 80, w: 100, h: 60 };
      const core = coreOf(A, W, H, MCU * s.scale)!;
      expectDetailIndependent(src, [A, B], (img) => perturbCells(img, core, cellSize(core.core, MCU * s.scale)), s);
    });
  }
});

describe('colour mode (spec §5.10)', () => {
  /** The shape the pipeline draws for one region: the same calls, same RNG order (pipeline lines 29-44). */
  const shapeFor = (region: Region, s: Settings): { shape: Shape; canvas: Rect; B: number } => {
    const B = MCU * Math.max(1, Math.min(MAX_SCALE, Math.round(s.scale) || 1));
    const c = coreOf(region, W, H, B)!;
    const rng = new Rng(region.seed ?? hashSeed(s.seed, region.id));
    const canvas = canvasOf(c, s, W, H);
    return { shape: shapeOf(c, canvas, s.jag, rng), canvas, B };
  };

  /** Over the output pixels inside the shape: [non-grey count, channel-spread>20 count]. */
  const shapeStats = (img: Img, region: Region, s: Settings): [number, number] => {
    const { shape, canvas, B } = shapeFor(region, s);
    let greyBad = 0;
    let spread = 0;
    for (let y = canvas.y0; y < canvas.y1; y++) {
      const brow = Math.floor((y - canvas.y0) / B) * shape.cols;
      for (let x = canvas.x0; x < canvas.x1; x++) {
        if (shape.blocks[brow + Math.floor((x - canvas.x0) / B)] === 0) continue;
        const p = (y * W + x) * 4;
        const r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
        if (r !== g || g !== b) greyBad++;
        if (Math.max(r, g, b) - Math.min(r, g, b) > 20) spread++;
      }
    }
    return [greyBad, spread];
  };

  it('mono: every pixel inside the shape of the output has R = G = B (rect and brush, scale 1 and 2)', () => {
    for (const region of [RECT, BRUSH] as const)
      for (const scale of [1, 2]) {
        const s: Settings = { intensity: 0.7, bleed: 2, jag: 2, seed: 3, scramble: true, scale, colour: 'mono' };
        const r = renderAll(greyImg(W, H, 21), [region], s);
        expect(shapeStats(r.image, region, s)[0]).toBe(0);
      }
  });

  it('auto on a greyscale noisy image: shape pixels stay grey (R = G = B)', () => {
    const s: Settings = { intensity: 0.7, bleed: 2, jag: 2, seed: 3, scramble: true, scale: 1, colour: 'auto' };
    const r = renderAll(greyImg(W, H, 22), [RECT], s);
    expect(shapeStats(r.image, RECT, s)[0]).toBe(0);
  });

  it('auto on a colour noisy image: some shape pixels have channel spread > 20', () => {
    const s: Settings = { intensity: 0.7, bleed: 2, jag: 2, seed: 3, scramble: true, scale: 1, colour: 'auto' };
    const r = renderAll(noisyImg(W, H, 23), [RECT], s);
    expect(shapeStats(r.image, RECT, s)[1]).toBeGreaterThan(0);
  });

  it('colour on a greyscale image: some shape pixels have channel spread > 20 (RGB split kept)', () => {
    const s: Settings = { intensity: 0.7, bleed: 2, jag: 2, seed: 3, scramble: true, scale: 1, colour: 'colour' };
    const r = renderAll(greyImg(W, H, 24), [RECT], s);
    expect(shapeStats(r.image, RECT, s)[1]).toBeGreaterThan(0);
  });

  // the §5.10 hazard: the ±20 R perturbation flips a grey pixel's spread, so
  // auto must decide from outside the shape only or this test fails
  it('detail independence with auto on a greyscale image: identical whole output (scale 1 and 2)', () => {
    for (const scale of [1, 2]) {
      const s: Settings = { intensity: 0.7, bleed: 2, jag: 2, seed: 4, scramble: true, scale, colour: 'auto' };
      const src = greyImg(W, H, 25);
      const core = coreOf(RECT, W, H, MCU * scale)!;
      expectDetailIndependent(src, [RECT], (img) => perturbCells(img, core, cellSize(core.core, MCU * scale)), s);
    }
  });
});
