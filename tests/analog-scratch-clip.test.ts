import { describe, expect, it } from 'vitest';
import { createImg, type Img, type Rect } from '../src/img.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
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

function scratchSettings(seed: number, scratchViolence: number, scratchWidth: number): Settings {
  return { ...DEFAULTS, technique: 'analog', seed, analog: { ...ANALOG_DEFAULTS, scratchViolence, scratchWidth } };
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
