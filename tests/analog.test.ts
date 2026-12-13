import { describe, expect, it } from 'vitest';
import { cloneImg, type Img, type Rect } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { cellSize } from '../src/glitch/erase.ts';
import { coreOf } from '../src/glitch/geometry.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { effectOf } from '../src/analog/apply.ts';
import { patchesOf } from '../src/analog/patches.ts';
import { noisyImg, perturbCells } from './helpers.ts';
import {
  ANALOG_DEFAULTS,
  DEFAULTS,
  MCU,
  type AnalogEffect,
  type AnalogSettings,
  type BrushRegion,
  type Core,
  type RectRegion,
  type Region,
  type Settings,
} from '../src/types.ts';

const W = 320;
const H = 240;

const RECT: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 60 };

// brush with two separate painted patches (plan matrix: "brush with two patches")
const BRUSH: BrushRegion = (() => {
  const cols = W / MCU; // 20
  const rows = H / MCU; // 15
  const blocks = new Uint8Array(cols * rows);
  for (let j = 8; j <= 10; j++) for (let i = 8; i <= 10; i++) blocks[j * cols + i] = 1;
  for (let j = 3; j <= 4; j++) for (let i = 15; i <= 17; i++) blocks[j * cols + i] = 1;
  return { id: 2, kind: 'brush', blocks, cols, rows };
})();

/** The erase's cell size for an analog core (fixed B = 16), as computed in erase.ts. */
function analogCell(c: Core): number {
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

/** Render the source and a cell-mean-preserving perturbation of it: whole outputs must match. */
function expectDetailIndependent(source: Img, regions: Region[], perturb: (img: Img) => void, s: Settings): void {
  const ref = renderAll(source, regions, s).image;
  const perturbed = cloneImg(source);
  perturb(perturbed);
  expect(renderAll(perturbed, regions, s).image.data).toEqual(ref.data);
}

// analog settings combos: every slider at {0,1} (plan matrix, Dark only)
const ANALOG: { a: AnalogSettings; label: string }[] = [];
ANALOG.push({ a: { ...ANALOG_DEFAULTS }, label: 'defaults' });
for (const key of ['burnSize', 'burnRim', 'tearRough', 'tearPaper', 'scratchViolence', 'scratchWidth', 'scratchSpread', 'mirrorReach', 'mirrorMissing', 'mirrorShatter'] as const)
  for (const v of [0, 1] as const) ANALOG.push({ a: { ...ANALOG_DEFAULTS, [key]: v }, label: `${key} ${v}` });

// matrix M = effect × seed × region × analog combo (plan Task 1 Step 6);
// the effect branches are empty until Tasks 3-5, so this harness runs now and
// keeps guarding each effect as it lands
const M: { effect: AnalogEffect; seed: number; region: Region; a: AnalogSettings; label: string }[] = [];
for (const effect of ['burn', 'tear', 'scratch', 'mirror'] as const)
  for (const seed of [1, 2, 3])
    for (const region of [RECT, BRUSH] as const)
      for (const { a, label } of ANALOG)
        M.push({ effect, seed, region: { ...region, analog: effect }, a, label: `analog ${effect}, seed ${seed}, ${region.kind === 'rect' ? 'rect' : 'brush 2 patches'}, ${label}` });

const analogSettings = (seed: number, a: AnalogSettings): Settings => ({ ...DEFAULTS, technique: 'analog', seed, analog: a });

describe('renderAll analog matrix', () => {
  // one it() per combo, checks in a fixed order (detail -> containment -> deterministic),
  // reusing renders across the three checks: the full plan matrix at 3 renders
  // per combo instead of 5. Tasks 3-5 stack real effect work on these combos.
  for (const m of M) {
    const s = analogSettings(m.seed, m.a);

    it(`detail independence, containment, deterministic (analog) (${m.label})`, () => {
      const src = noisyImg(W, H, 31);
      const core = coreOf(m.region, W, H, MCU)!;
      const ref = renderAll(src, [m.region], s); // shared by all three checks

      const perturbed = cloneImg(src);
      perturbCells(perturbed, core, analogCell(core));
      expect(renderAll(perturbed, [m.region], s).image.data, 'detail independence').toEqual(ref.image.data);

      // a painted Burn region burns each separate patch in its own canvas, so one dirty rect per patch
      const burnBrush = m.region.kind === 'brush' && effectOf(m.region) === 'burn';
      expect(ref.dirty.length, 'containment: one dirty rect per canvas').toBe(burnBrush ? patchesOf(core).length : 1);
      expect(outsideDirtyDiffers(ref, src), 'containment: outside dirty equals source').toBe(0);

      const again = renderAll(src, [m.region], s);
      expect(again.image.data, 'deterministic: pixels').toEqual(ref.image.data);
      expect(again.dirty, 'deterministic: dirty rects').toEqual(ref.dirty);
    });
  }

  it('1000 seeds never throw (analog, each effect)', () => {
    const src = noisyImg(96, 64, 3);
    const region: RectRegion = { id: 1, kind: 'rect', x: 16, y: 16, w: 48, h: 32 };
    for (const effect of ['burn', 'tear', 'scratch', 'mirror'] as const)
      for (let seed = 0; seed < 1000; seed++) {
        const r = renderAll(src, [{ ...region, analog: effect }], { ...DEFAULTS, technique: 'analog', seed });
        expect(r.image.width).toBe(96);
        expect(r.image.height).toBe(64);
        expect(r.dirty.length).toBe(1);
      }
  }, 90000); // ~21 s locally, ~34 s on the GitHub runner

  it("overlap (Review Focus 1): perturbing only A's cells leaves the whole [A burn, B scratch] output identical", () => {
    const src = noisyImg(W, H, 34);
    const A: RectRegion = { id: 1, kind: 'rect', x: 40, y: 60, w: 100, h: 60, analog: 'burn' };
    const B: RectRegion = { id: 2, kind: 'rect', x: 100, y: 80, w: 100, h: 60, analog: 'scratch' };
    const s: Settings = { ...DEFAULTS, technique: 'analog', seed: 4 };
    const core = coreOf(A, W, H, MCU)!;
    expectDetailIndependent(src, [A, B], (img) => perturbCells(img, core, cellSize(core.core, MCU)), s);
  });
});

describe('analog fuzz', () => {
  /** Random rect (may hang past the edges) or random brush blob, with a random effect. */
  function randomRegion(rng: Rng, Wf: number, Hf: number): Region {
    const effect = (['burn', 'tear', 'scratch', 'mirror'] as const)[rng.randrange(4)];
    if (rng.random() < 0.5) {
      return {
        id: 1,
        kind: 'rect',
        x: rng.randrange(Wf + 40) - 20,
        y: rng.randrange(Hf + 40) - 20,
        w: 1 + rng.randrange(140),
        h: 1 + rng.randrange(100),
        analog: effect,
      };
    }
    const cols = Math.ceil(Wf / MCU);
    const rows = Math.ceil(Hf / MCU);
    const blocks = new Uint8Array(cols * rows);
    let i = rng.randrange(cols);
    let j = rng.randrange(rows);
    for (let s = 0, steps = 1 + rng.randrange(12); s < steps; s++) {
      blocks[j * cols + i] = 1;
      i = Math.min(cols - 1, Math.max(0, i + rng.randint(-2, 2)));
      j = Math.min(rows - 1, Math.max(0, j + rng.randint(-2, 2)));
    }
    return { id: 1, kind: 'brush', blocks, cols, rows, analog: effect };
  }

  it('fuzz: 200 random cases -> detail independence', () => {
    const rng = new Rng(20261130); // fixed driver seed: failures reproduce
    const Wf = 333; // odd size, so edge clamping is exercised too
    const Hf = 247;
    for (let n = 0; n < 200; n++) {
      const region = randomRegion(rng, Wf, Hf);
      const a: AnalogSettings = {
        burnSize: rng.random(),
        burnRim: rng.random(),
        tearRough: rng.random(),
        tearPaper: rng.random(),
        scratchViolence: rng.random(),
        scratchWidth: rng.random(),
        scratchSpread: rng.random(),
      };
      const s = analogSettings(rng.randrange(1000000), a);
      const src = noisyImg(Wf, Hf, 50 + n);
      const core = coreOf(region, Wf, Hf, MCU);
      if (core === null) continue; // a rect drawn entirely outside the image hides nothing
      const desc = `case ${n}: ${JSON.stringify({ region: { ...region, blocks: undefined }, a, seed: s.seed })}`;
      const ref = renderAll(src, [region], s).image;
      const perturbed = cloneImg(src);
      perturbCells(perturbed, core, analogCell(core));
      const out = renderAll(perturbed, [region], s).image.data;
      expect(out.every((v, i) => v === ref.data[i]), `${desc}: whole output differs`).toBe(true);
    }
  }, 60000); // 200 full analog renders
});

describe('analog edges (Review Focus 2)', () => {
  const s: Settings = { ...DEFAULTS, technique: 'analog', seed: 9, analog: { ...ANALOG_DEFAULTS } };
  const CASES: RectRegion[] = [
    { id: 1, kind: 'rect', x: 100, y: 100, w: 5, h: 5, analog: 'burn' }, // a 1x1-block box
    { id: 1, kind: 'rect', x: -30, y: -30, w: 60, h: 60, analog: 'scratch' }, // past the top-left corner
    { id: 1, kind: 'rect', x: W - 30, y: -30, w: 60, h: 60, analog: 'tear' }, // top-right
    { id: 1, kind: 'rect', x: -30, y: H - 30, w: 60, h: 60, analog: 'burn' }, // bottom-left
    { id: 1, kind: 'rect', x: W - 30, y: H - 30, w: 60, h: 60, analog: 'scratch' }, // bottom-right
    { id: 1, kind: 'rect', x: -10, y: -10, w: W + 20, h: H + 20, analog: 'tear' }, // covers the whole image
  ];
  for (const R of CASES) {
    it(`no throw, containment, detail independence: box (${R.x},${R.y}) ${R.w}x${R.h} ${R.analog}`, () => {
      const src = noisyImg(W, H, 41);
      const r = renderAll(src, [R], s);
      expect(r.dirty.length).toBe(1);
      expect(outsideDirtyDiffers(r, src)).toBe(0);
      const core = coreOf(R, W, H, MCU)!;
      expectDetailIndependent(src, [R], (img) => perturbCells(img, core, cellSize(core.core, MCU)), s);
    });
  }
});
