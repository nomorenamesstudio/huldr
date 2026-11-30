import { describe, expect, it } from 'vitest';
import { createImg, type Img } from '../src/img.ts';
import { hidePixels } from '../src/analog/patches.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import {
  ANALOG_DEFAULTS,
  DEFAULTS,
  MCU,
  type Backdrop,
  type BrushRegion,
  type RectRegion,
  type Region,
  type Settings,
} from '../src/types.ts';

// Task 4 scratch coverage. Ground truth is hidePixels (what the test itself
// created), never anything the engine reports. Source is dark (all RGB 40),
// so only a real gouge can lift a hide pixel to luma >= 160.
const W = 320;
const H = 240;
const SCRATCH_FLOOR = 0.85;

const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

const RECT: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 60 };

// brush with two separate painted patches (plan matrix: "brush with two patches")
const BRUSH: BrushRegion = (() => {
  const cols = W / MCU;
  const rows = H / MCU;
  const blocks = new Uint8Array(cols * rows);
  for (let j = 8; j <= 10; j++) for (let i = 8; i <= 10; i++) blocks[j * cols + i] = 1;
  for (let j = 3; j <= 4; j++) for (let i = 15; i <= 17; i++) blocks[j * cols + i] = 1;
  return { id: 2, kind: 'brush', blocks, cols, rows };
})();

// a 1x1-block box: exactly one painted/drawn 16 px block
const ONE_BLOCK: RectRegion = { id: 1, kind: 'rect', x: 96, y: 96, w: MCU, h: MCU };

function darkImg(w: number, h: number, v = 40): Img {
  const img = createImg(w, h);
  for (let p = 0; p < w * h; p++) {
    img.data[p * 4] = v;
    img.data[p * 4 + 1] = v;
    img.data[p * 4 + 2] = v;
  }
  return img;
}

function scratchSettings(seed: number, backdrop: Backdrop, scratchViolence: number, scratchWidth: number): Settings {
  return { ...DEFAULTS, technique: 'analog', seed, analog: { ...ANALOG_DEFAULTS, backdrop, scratchViolence, scratchWidth } };
}

/** Share of hidePixels whose rendered luma is >= 160. */
function scratchCoverage(region: Region, s: Settings, Wf = W, Hf = H): number {
  const hide = hidePixels(region, Wf, Hf);
  const out = renderAll(darkImg(Wf, Hf), [region], s).image;
  let total = 0;
  let ok = 0;
  for (let p = 0; p < Wf * Hf; p++) {
    if (hide[p] === 0) continue;
    total++;
    if (luma(out.data[p * 4]!, out.data[p * 4 + 1]!, out.data[p * 4 + 2]!) >= 160) ok++;
  }
  return total === 0 ? 1 : ok / total;
}

const BACKDROPS: Backdrop[] = ['white', 'dark', 'transparent'];

// matrix: scratch × seeds {1,2,3} × region × backdrop × scratchViolence/scratchWidth at {0,1}
function scratchMatrix(regions: Region[]): { region: Region; s: Settings; label: string }[] {
  const out: { region: Region; s: Settings; label: string }[] = [];
  for (const seed of [1, 2, 3])
    for (const region of regions)
      for (const backdrop of BACKDROPS)
        for (const scratchViolence of [0, 1])
          for (const scratchWidth of [0, 1]) {
            const base = region.kind === 'brush' ? `brush ${region.id}` : `rect ${region.id}`;
            out.push({
              region: { ...region, analog: 'scratch' },
              s: scratchSettings(seed, backdrop, scratchViolence, scratchWidth),
              label: `seed ${seed}, ${base}, ${backdrop}, violence ${scratchViolence}, width ${scratchWidth}`,
            });
          }
  return out;
}

describe('scratch coverage', () => {
  // dark source (all RGB 40): at least 85% of hidePixels have luma >= 160
  for (const { region, s, label } of scratchMatrix([RECT, BRUSH])) {
    it(`scratch coverage (${label})`, () => {
      expect(scratchCoverage(region, s), label).toBeGreaterThanOrEqual(SCRATCH_FLOOR);
    });
  }
});

describe('scratch coverage (Review Focus 2)', () => {
  // the same on a 1x1-block box and a 2-patch brush
  for (const { region, s, label } of scratchMatrix([ONE_BLOCK, BRUSH])) {
    it(`scratch coverage holds on a 1x1-block box and a 2-patch brush (${label})`, () => {
      expect(scratchCoverage(region, s), label).toBeGreaterThanOrEqual(SCRATCH_FLOOR);
    });
  }
});


describe('scratch canvas-edge rule', () => {
  // anything added outside the damage fades to exactly zero before the canvas
  // border; the outermost 2 px ring of every canvas equals the source exactly.
  it('outermost 2 px ring of every canvas equals the source on flat grey', () => {
    const Wg = 160;
    const Hg = 160;
    const grey = 128;
    const img = createImg(Wg, Hg);
    for (let p = 0; p < Wg * Hg; p++) {
      img.data[p * 4] = grey;
      img.data[p * 4 + 1] = grey;
      img.data[p * 4 + 2] = grey;
    }
    const region: Region = { id: 1, kind: 'rect', x: 48, y: 48, w: 64, h: 64, analog: 'scratch' };
    const s = scratchSettings(1, 'white', 1, 1);
    const { image, dirty } = renderAll(img, [region], s);
    expect(dirty.length).toBe(1);
    for (const c of dirty) {
      const cw = c.x1 - c.x0;
      const ch = c.y1 - c.y0;
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          const borderDist = Math.min(x, y, cw - 1 - x, ch - 1 - y);
          if (borderDist >= 2) continue;
          const px = (c.x0 + x) * 4 + (c.y0 + y) * Wg * 4;
          expect(image.data[px], `ring x=${x} y=${y}`).toBe(grey);
          expect(image.data[px + 1], `ring x=${x} y=${y}`).toBe(grey);
          expect(image.data[px + 2], `ring x=${x} y=${y}`).toBe(grey);
          expect(image.data[px + 3], `ring x=${x} y=${y}`).toBe(255);
        }
      }
    }
  });
});
