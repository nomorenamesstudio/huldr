import { describe, expect, it } from 'vitest';
import { createImg, type Img } from '../src/img.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { backdropRgba } from '../src/analog/backdrop.ts';
import { hidePixels } from '../src/analog/patches.ts';
import { noisyImg } from './helpers.ts';
import {
  ANALOG_DEFAULTS,
  DEFAULTS,
  MCU,
  type AnalogSettings,
  type Backdrop,
  type BrushRegion,
  type RectRegion,
  type Region,
  type Settings,
} from '../src/types.ts';

const W = 320;
const H = 240;

const RECT: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 60, analog: 'burn' };

// the harness's two-patch brush: close enough that one patch's scorch and halo
// reach the other's hole, which is what the union-skip inside burn protects
const BRUSH: BrushRegion = (() => {
  const cols = W / MCU; // 20
  const rows = H / MCU; // 15
  const blocks = new Uint8Array(cols * rows);
  for (let j = 8; j <= 10; j++) for (let i = 8; i <= 10; i++) blocks[j * cols + i] = 1;
  for (let j = 3; j <= 4; j++) for (let i = 15; i <= 17; i++) blocks[j * cols + i] = 1;
  return { id: 2, kind: 'brush', blocks, cols, rows, analog: 'burn' };
})();

const hideCount = (region: Region): number => hidePixels(region, W, H).reduce((n, v) => n + v, 0);

/** Coverage ground truth is hidePixels, never anything the engine reports.
 *  Every hide pixel must equal backdropRgba(backdrop) exactly, all 4 channels. */
function expectHoleCoverage(region: Region, s: Settings, backdrop: Backdrop): Img {
  const src = noisyImg(W, H, 31);
  const out = renderAll(src, [region], s).image;
  const hide = hidePixels(region, W, H);
  const [r, g, b, a] = backdropRgba(backdrop);
  let bad = 0;
  let first = '';
  for (let i = 0; i < W * H; i++) {
    if (hide[i] === 0) continue;
    const p = i * 4;
    if (out.data[p] !== r || out.data[p + 1] !== g || out.data[p + 2] !== b || out.data[p + 3] !== a) {
      bad++;
      if (first === '') first = `first mismatch at (${i % W},${(i / W) | 0})`;
    }
  }
  expect(bad, first).toBe(0);
  return out;
}

/** Review Focus 3: with Transparent, every alpha-0 pixel keeps the paper RGB —
 *  a viewer that drops the alpha channel must never see anything of the photo. */
function expectTransparentRgb(out: Img, region: Region): void {
  let holes = 0;
  let bad = 0;
  let first = '';
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    if (out.data[p + 3] !== 0) continue;
    holes++;
    if (out.data[p] !== 242 || out.data[p + 1] !== 238 || out.data[p + 2] !== 228) {
      bad++;
      if (first === '') first = `first bad RGB at (${i % W},${(i / W) | 0})`;
    }
  }
  expect(bad, first).toBe(0);
  expect(holes, 'the burn hole(s) are punched through').toBeGreaterThanOrEqual(hideCount(region));
}

describe('burn', () => {
  // plan matrix M, burn only: seeds × rect and 2-patch brush × backdrops × both burn sliders at {0,1}
  for (const seed of [1, 2, 3])
    for (const region of [RECT, BRUSH] as const)
      for (const backdrop of ['white', 'dark', 'transparent'] as const)
        for (const burnSize of [0, 1])
          for (const burnRim of [0, 1]) {
            const a: AnalogSettings = { ...ANALOG_DEFAULTS, backdrop, burnSize, burnRim };
            const s: Settings = { ...DEFAULTS, technique: 'analog', seed, analog: a };
            it(`burn coverage: seed ${seed}, ${region.kind === 'rect' ? 'rect' : 'brush 2 patches'}, ${backdrop}, size ${burnSize}, rim ${burnRim}`, () => {
              const out = expectHoleCoverage(region, s, backdrop);
              if (backdrop === 'transparent') expectTransparentRgb(out, region);
            });
          }

  it('burn: two far-apart painted patches give two holes; the midpoint pixel equals the source', () => {
    // patches in opposite corners: even at size 1 / rim 1 no zone of one reaches the other
    const cols = W / MCU;
    const rows = H / MCU;
    const blocks = new Uint8Array(cols * rows);
    for (let j = 2; j <= 4; j++) for (let i = 2; i <= 4; i++) blocks[j * cols + i] = 1; // blocks 32..80, 32..80
    for (let j = 12; j <= 14; j++) for (let i = 16; i <= 18; i++) blocks[j * cols + i] = 1; // 256..304, 192..240
    const FAR: BrushRegion = { id: 3, kind: 'brush', blocks, cols, rows, analog: 'burn' };
    const s: Settings = {
      ...DEFAULTS,
      technique: 'analog',
      seed: 5,
      analog: { ...ANALOG_DEFAULTS, burnSize: 1, burnRim: 1 },
    };
    const src = noisyImg(W, H, 77);
    const out = renderAll(src, [FAR], s).image;
    const [r, g, b, a] = backdropRgba('white');
    for (const [cx, cy] of [
      [56, 56], // patch A's centre
      [280, 216], // patch B's centre
    ]) {
      const p = (cy * W + cx) * 4;
      expect([out.data[p], out.data[p + 1], out.data[p + 2], out.data[p + 3]], `hole at (${cx},${cy})`).toEqual([r, g, b, a]);
    }
    const m = (136 * W + 168) * 4; // midway between the two patches
    expect([out.data[m], out.data[m + 1], out.data[m + 2], out.data[m + 3]], 'midpoint (168,136) equals the source').toEqual([
      src.data[m],
      src.data[m + 1],
      src.data[m + 2],
      src.data[m + 3],
    ]);
  });

  // Review Focus 2: a 1×1-block box and boxes hanging over each image corner keep coverage,
  // at the tightest sliders (size 0 rim 0) and the widest (size 1 rim 1, transparent)
  const EDGE: RectRegion[] = [
    { id: 1, kind: 'rect', x: 100, y: 100, w: 5, h: 5, analog: 'burn' }, // a 1×1-block box
    { id: 1, kind: 'rect', x: -30, y: -30, w: 60, h: 60, analog: 'burn' }, // past the top-left corner
    { id: 1, kind: 'rect', x: W - 30, y: -30, w: 60, h: 60, analog: 'burn' }, // top-right
    { id: 1, kind: 'rect', x: -30, y: H - 30, w: 60, h: 60, analog: 'burn' }, // bottom-left
    { id: 1, kind: 'rect', x: W - 30, y: H - 30, w: 60, h: 60, analog: 'burn' }, // bottom-right
  ];
  for (const region of EDGE)
    for (const [burnSize, burnRim, backdrop] of [
      [0, 0, 'white'],
      [1, 1, 'transparent'],
    ] as const) {
      it(`burn coverage: ${region.w}x${region.h} box at (${region.x},${region.y}), size ${burnSize} rim ${burnRim} ${backdrop}`, () => {
        const s: Settings = {
          ...DEFAULTS,
          technique: 'analog',
          seed: 9,
          analog: { ...ANALOG_DEFAULTS, backdrop, burnSize, burnRim },
        };
        expectHoleCoverage(region, s, backdrop);
      });
    }

  // review round 1: the scorch/halo tints must fade to exactly zero well
  // before the canvas border — never a straight edge, never a rectangle
  describe('burn canvas ring untouched', () => {
    const ONE: RectRegion = { id: 1, kind: 'rect', x: 100, y: 100, w: 5, h: 5, analog: 'burn' };
    for (const region of [RECT, BRUSH, ONE] as const)
      for (const [burnSize, burnRim, backdrop] of [
        [0, 0, 'white'],
        [1, 1, 'transparent'],
      ] as const) {
        it(`outermost 2 px of the canvas equal the source: ${region.kind === 'rect' ? `box (${region.x},${region.y})` : 'brush 2 patches'}, size ${burnSize} rim ${burnRim} ${backdrop}`, () => {
          // flat grey: any tint reaching the border would read as a straight line
          const src = createImg(W, H);
          for (let p = 0; p < W * H; p++) {
            src.data[p * 4] = 128;
            src.data[p * 4 + 1] = 128;
            src.data[p * 4 + 2] = 128;
          }
          const s: Settings = {
            ...DEFAULTS,
            technique: 'analog',
            seed: 9,
            analog: { ...ANALOG_DEFAULTS, backdrop, burnSize, burnRim },
          };
          const { image: out, dirty } = renderAll(src, [region], s);
          expect(dirty.length).toBe(1);
          const r = dirty[0]!;
          const ring = (x: number, y: number) => {
            const p = (y * W + x) * 4;
            for (let ch = 0; ch < 4; ch++)
              expect(out.data[p + ch], `ring pixel (${x},${y}) channel ${ch}`).toBe(src.data[p + ch]);
          };
          for (let x = r.x0; x < r.x1; x++) {
            ring(x, r.y0);
            ring(x, r.y0 + 1);
            ring(x, r.y1 - 1);
            ring(x, r.y1 - 2);
          }
          for (let y = r.y0; y < r.y1; y++) {
            ring(r.x0, y);
            ring(r.x0 + 1, y);
            ring(r.x1 - 1, y);
            ring(r.x1 - 2, y);
          }
        });
      }
  });
});
