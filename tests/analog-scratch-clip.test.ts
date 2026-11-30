import { describe, expect, it } from 'vitest';
import { createImg, type Img, type Rect } from '../src/img.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { lastStrokeAngles } from '../src/analog/scratch.ts';
import {
  ANALOG_DEFAULTS,
  DEFAULTS,
  MCU,
  type BrushRegion,
  type RectRegion,
  type Region,
  type Settings,
} from '../src/types.ts';

// Owner fix 1 "scratch has a clipping container": no stroke may be cut by a
// canvas side that is not an image border, so the 10 px band inside every such
// side must still equal the flat grey source exactly. Canvas sides that sit
// on the image edge are photo edges: strokes run off there.
const W = 320;
const H = 240;
const BAND = 10;
const GREY = 128;

const RECT: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 60 };

// brush with two separate painted patches (same shape as the coverage matrix)
const BRUSH: BrushRegion = (() => {
  const cols = W / MCU;
  const rows = H / MCU;
  const blocks = new Uint8Array(cols * rows);
  for (let j = 8; j <= 10; j++) for (let i = 8; i <= 10; i++) blocks[j * cols + i] = 1;
  for (let j = 3; j <= 4; j++) for (let i = 15; i <= 17; i++) blocks[j * cols + i] = 1;
  return { id: 2, kind: 'brush', blocks, cols, rows };
})();

// Owner fix 2 "one painted area with two patches hatches the whole rectangle
// around both": each 8-connected patch gets its own strokes, so the photo
// between far-apart patches stays photo.
const FW = 1200;
const FH = 900;
const FAR_COLS = Math.ceil(FW / MCU);
const FAR_ROWS = Math.ceil(FH / MCU);

// two solid rectangular patches, far apart diagonally
const A: Rect = { x0: 19 * MCU, y0: 39 * MCU, x1: 30 * MCU, y1: 42 * MCU }; // x 304..480, y 624..672
const B: Rect = { x0: 45 * MCU, y0: 14 * MCU, x1: 56 * MCU, y1: 17 * MCU }; // x 720..896, y 224..272

const FAR_BRUSH: BrushRegion = (() => {
  const blocks = new Uint8Array(FAR_COLS * FAR_ROWS);
  for (const P of [A, B])
    for (let y = P.y0; y < P.y1; y += MCU)
      for (let x = P.x0; x < P.x1; x += MCU) blocks[(y / MCU) * FAR_COLS + x / MCU] = 1;
  return { id: 3, kind: 'brush', blocks, cols: FAR_COLS, rows: FAR_ROWS };
})();

/** Euclidean pixel distance to a pixel rect (0 inside). */
function rectDist(x: number, y: number, r: Rect): number {
  const dx = Math.max(r.x0 - x, x - (r.x1 - 1), 0);
  const dy = Math.max(r.y0 - y, y - (r.y1 - 1), 0);
  return Math.hypot(dx, dy);
}

function flatImg(w: number, h: number, v: number): Img {
  const img = createImg(w, h);
  for (let p = 0; p < w * h; p++) {
    img.data[p * 4] = v;
    img.data[p * 4 + 1] = v;
    img.data[p * 4 + 2] = v;
  }
  return img;
}

function scratchSettings(seed: number, scratchViolence: number, scratchWidth: number, scratchSpread: number = ANALOG_DEFAULTS.scratchSpread ?? 0.35): Settings {
  return { ...DEFAULTS, technique: 'analog', seed, analog: { ...ANALOG_DEFAULTS, scratchViolence, scratchWidth, scratchSpread } };
}

describe('scratch clip: no clipping container', () => {
  // matrix: scratch × seeds {1,2,3} × rect and 2-patch brush × violence/width at {0,1}
  for (const seed of [1, 2, 3])
    for (const region of [RECT, BRUSH] as const)
      for (const scratchViolence of [0, 1])
        for (const scratchWidth of [0, 1]) {
          const label = `seed ${seed}, ${region === RECT ? 'rect' : 'brush 2 patches'}, violence ${scratchViolence}, width ${scratchWidth}`;
          it(`10 px band inside every non-image-border canvas side equals the source (${label})`, () => {
            const r: Region = { ...region, analog: 'scratch' };
            const { image, dirty } = renderAll(flatImg(W, H, GREY), [r], scratchSettings(seed, scratchViolence, scratchWidth));
            expect(dirty.length).toBe(1);
            const c = dirty[0]!;
            // a canvas side is an image border only when it sits on the image edge
            const bands: Rect[] = [];
            if (c.x0 > 0) bands.push({ x0: c.x0, y0: c.y0, x1: c.x0 + BAND, y1: c.y1 });
            if (c.x1 < W) bands.push({ x0: c.x1 - BAND, y0: c.y0, x1: c.x1, y1: c.y1 });
            if (c.y0 > 0) bands.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y0 + BAND });
            if (c.y1 < H) bands.push({ x0: c.x0, y0: c.y1 - BAND, x1: c.x1, y1: c.y1 });
            let bad = 0;
            let first = '';
            for (const b of bands)
              for (let y = b.y0; y < b.y1; y++)
                for (let x = b.x0; x < b.x1; x++) {
                  const p = (y * W + x) * 4;
                  if (image.data[p] === GREY && image.data[p + 1] === GREY && image.data[p + 2] === GREY && image.data[p + 3] === 255) continue;
                  bad++;
                  if (!first) first = `x=${x} y=${y}`;
                }
            expect(bad, `${label}: band pixels differ from the source (first ${first})`).toBe(0);
          });
        }
});

describe('scratch clip: per-patch hatching', () => {
  // slider extremes only: the 1200x900 renders are the expensive ones
  for (const seed of [1, 2])
    for (const [scratchViolence, scratchWidth] of [[0, 0], [1, 1]] as const) {
      const label = `seed ${seed}, violence ${scratchViolence}, width ${scratchWidth}`;
        it(`far-apart patches hatch separately, midpoint stays photo, coverage holds per patch (${label})`, () => {
          // dark source: only a real gouge can lift a hide pixel to luma >= 160
          const src = flatImg(FW, FH, 40);
          const { image } = renderAll(src, [{ ...FAR_BRUSH, analog: 'scratch' }], scratchSettings(seed, scratchViolence, scratchWidth));

          // the midpoint between the two patches is still photo
          const mx = Math.round((A.x0 + A.x1 + B.x0 + B.x1) / 4);
          const my = Math.round((A.y0 + A.y1 + B.y0 + B.y1) / 4);
          const mp = (my * FW + mx) * 4;
          expect([image.data[mp], image.data[mp + 1], image.data[mp + 2], image.data[mp + 3]], `${label}: midpoint`).toEqual([40, 40, 40, 255]);

          // >= 95% of pixels farther than the patch's long side from any
          // painted block equal the source
          const L = Math.max(A.x1 - A.x0, A.y1 - A.y0, B.x1 - B.x0, B.y1 - B.y0);
          let far = 0;
          let farBad = 0;
          let firstFar = '';
          for (let y = 0; y < FH; y++)
            for (let x = 0; x < FW; x++) {
              if (rectDist(x, y, A) <= L || rectDist(x, y, B) <= L) continue;
              far++;
              const p = (y * FW + x) * 4;
              if (image.data[p] === 40 && image.data[p + 1] === 40 && image.data[p + 2] === 40 && image.data[p + 3] === 255) continue;
              farBad++;
              if (!firstFar) firstFar = `x=${x} y=${y}`;
            }
          expect(far, `${label}: far-set size sanity`).toBeGreaterThan(100000);
          expect(farBad / far, `${label}: far pixels differ from the source (first ${firstFar})`).toBeLessThanOrEqual(0.05);

          // coverage >= 85% (luma >= 160) for each patch separately
          const luma = (p: number): number => 0.299 * image.data[p] + 0.587 * image.data[p + 1] + 0.114 * image.data[p + 2];
          for (const [name, P] of [
            ['A', A],
            ['B', B],
          ] as const) {
            let total = 0;
            let ok = 0;
            for (let y = P.y0; y < P.y1; y++)
              for (let x = P.x0; x < P.x1; x++) {
                total++;
                if (luma((y * FW + x) * 4) >= 160) ok++;
              }
            expect(ok / total, `${label}: patch ${name} coverage`).toBeGreaterThanOrEqual(0.85);
          }
        });
      }
});

describe('painted shapes: no photo windows inside (owner phone test)', () => {
  it('strokes cross the unpainted blocks inside an L-shaped painted area', () => {
    const w = 640, h = 480, cols = w / MCU, rows = h / MCU;
    const src = createImg(w, h);
    for (let i = 0; i < w * h; i++) src.data.fill(90, i * 4, i * 4 + 3);
    const blocks = new Uint8Array(cols * rows);
    // an L: a bar along the top, a leg down the left; the bottom-right of its bbox is unpainted
    for (let c = 10; c < 30; c++) for (let r = 10; r < 13; r++) blocks[r * cols + c] = 1;
    for (let c = 10; c < 13; c++) for (let r = 13; r < 20; r++) blocks[r * cols + c] = 1;
    const R: BrushRegion = { id: 1, kind: 'brush', blocks, cols, rows, analog: 'scratch' };
    const out = renderAll(src, [R], { ...DEFAULTS, technique: 'analog', seed: 4 }).image;
    let n = 0, touched = 0;
    for (let y = 13 * MCU; y < 20 * MCU; y++)
      for (let x = 13 * MCU; x < 30 * MCU; x++) {
        n++;
        if (out.data[(y * w + x) * 4] !== 90) touched++;
      }
    expect(touched / n).toBeGreaterThan(0.3);
  });
});

// Owner fix 3 "eye bands covered the whole face": Spread drives how far
// gouges reach past the painted area, and stroke directions follow the
// shape (second-moment axis per patch).
const TW = 640;
const TH = 480;
const DEG = Math.PI / 180;

/** One solid painted band on the block grid, and the exact rect it covers. */
function bandRegion(id: number, x0: number, y0: number, x1: number, y1: number): { region: BrushRegion; rect: Rect } {
  const cols = TW / MCU;
  const rows = TH / MCU;
  const blocks = new Uint8Array(cols * rows);
  const i0 = Math.floor(x0 / MCU);
  const i1 = Math.ceil(x1 / MCU);
  const j0 = Math.floor(y0 / MCU);
  const j1 = Math.ceil(y1 / MCU);
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) blocks[j * cols + i] = 1;
  return {
    region: { id, kind: 'brush', blocks, cols, rows, analog: 'scratch' },
    rect: { x0: i0 * MCU, y0: j0 * MCU, x1: i1 * MCU, y1: j1 * MCU },
  };
}

/** Angle difference of two π-periodic directions, in [0, π/2]. */
function dirDist(a: number, b: number): number {
  let d = Math.abs(a - b) % Math.PI;
  return d > Math.PI / 2 ? Math.PI - d : d;
}

describe('scratch: Spread control (owner phone test)', () => {
  // a thin horizontal painted band, like the owner's eye bands
  const { region, rect } = bandRegion(1, 176, 208, 480, 256);

  /** Share of pixels farther than 24 px from the band that differ from the flat source. */
  const farDiffers = (image: Img): number => {
    let n = 0;
    let bad = 0;
    for (let y = 0; y < TH; y++)
      for (let x = 0; x < TW; x++) {
        if (rectDist(x, y, rect) <= 24) continue;
        n++;
        const p = (y * TW + x) * 4;
        if (image.data[p] === GREY && image.data[p + 1] === GREY && image.data[p + 2] === GREY && image.data[p + 3] === 255) continue;
        bad++;
      }
    return bad / n;
  };

  it('spread 0 stays tight: >= 98% of pixels farther than 24 px from the band equal the source; with 1 fewer do', () => {
    const tight = farDiffers(renderAll(flatImg(TW, TH, GREY), [region], scratchSettings(1, 0.5, 0.5, 0)).image);
    expect(tight).toBeLessThanOrEqual(0.02);
    expect(farDiffers(renderAll(flatImg(TW, TH, GREY), [region], scratchSettings(1, 0.5, 0.5, 1)).image)).toBeGreaterThan(tight);
  });

  it('spread 0 still covers >= 85% of the band with gouges (dark source: luma >= 160)', () => {
    const image = renderAll(flatImg(TW, TH, 40), [region], scratchSettings(1, 0.5, 0.5, 0)).image;
    let total = 0;
    let ok = 0;
    for (let y = rect.y0; y < rect.y1; y++)
      for (let x = rect.x0; x < rect.x1; x++) {
        total++;
        const p = (y * TW + x) * 4;
        if (0.299 * image.data[p] + 0.587 * image.data[p + 1] + 0.114 * image.data[p + 2] >= 160) ok++;
      }
    expect(ok / total).toBeGreaterThanOrEqual(0.85);
  });
});

describe('scratch: direction follows the shape', () => {
  /** Circular mean of π-periodic stroke angles. */
  const circMean = (angles: number[]): number => {
    let sx = 0;
    let sy = 0;
    for (const a of angles) {
      sx += Math.cos(2 * a);
      sy += Math.sin(2 * a);
    }
    return Math.atan2(sy, sx) / 2;
  };

  /** Largest empty gap between sorted stroke directions, in degrees. A band's
   *  strokes fill a ±25° wedge plus random crossers (small gap); a cross-hatched
   *  box leaves a huge empty wedge between its dominant directions. */
  const maxGap = (angles: number[]): number => {
    const s = [...angles].sort((a, b) => a - b);
    let g = Math.PI - (s[s.length - 1]! - s[0]!);
    for (let i = 1; i < s.length; i++) g = Math.max(g, s[i]! - s[i - 1]!);
    return g / DEG;
  };

  it('elongated shapes scratch along their length; a square box is not dominated by one direction', () => {
    const cases: { name: string; region: BrushRegion; axis: number | null }[] = [
      { name: 'horizontal 300x48 band', region: bandRegion(2, 176, 208, 480, 256).region, axis: 0 },
      { name: 'vertical 48x300 band', region: bandRegion(3, 288, 80, 336, 400).region, axis: Math.PI / 2 },
      { name: '160x160 box', region: bandRegion(4, 240, 160, 400, 320).region, axis: null },
    ];
    for (const { name, region, axis } of cases) {
      renderAll(flatImg(TW, TH, GREY), [region], scratchSettings(2, 0.5, 0.5));
      const angles = lastStrokeAngles();
      expect(angles.length, `${name}: stroke sample`).toBeGreaterThanOrEqual(20);
      if (axis === null) {
        // today's all-direction cross-hatching: a huge empty wedge between clusters
        expect(maxGap(angles), `${name}: one direction dominates`).toBeGreaterThan(90);
      } else {
        expect(dirDist(circMean(angles), axis), `${name}: mean stroke angle off the band's axis`).toBeLessThanOrEqual(30 * DEG);
        expect(maxGap(angles), `${name}: scratches do not hug the band`).toBeLessThan(90);
      }
    }
  });
});
