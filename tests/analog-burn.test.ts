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

/** Coverage ground truth is hidePixels, never anything the engine reports.
 *  Round 8 look rule: every target pixel is covered by the hole (exact
 *  backdrop) or by the char crust (dark). From spread 0.75 up the hole still
 *  contains the whole target, so there the older exact-backdrop rule holds. */
function expectHoleCoverage(region: Region, s: Settings, backdrop: Backdrop): Img {
  const src = noisyImg(W, H, 31);
  const out = renderAll(src, [region], s).image;
  const hide = hidePixels(region, W, H);
  const [r, g, b, a] = backdropRgba(backdrop);
  const strict = (s.analog?.burnSize ?? ANALOG_DEFAULTS.burnSize) >= 0.75;
  if (strict) {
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
  // round 8: >= 99% of the target is hole or char, and anything more than 4 px
  // inside the target edge must be one of the two (only edge crumbs may differ)
  const nearEdge = new Uint8Array(W * H).fill(255);
  const queue: number[] = [];
  for (let i = 0; i < W * H; i++)
    if (hide[i] === 0) {
      nearEdge[i] = 0;
      queue.push(i);
    }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]!;
    const d = nearEdge[i]!;
    if (d >= 6) continue;
    const x = i % W;
    const y = (i / W) | 0;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const k = ny * W + nx;
      if (hide[k] === 0 || nearEdge[k] !== 255) continue;
      nearEdge[k] = d + 1;
      queue.push(k);
    }
  }
  let total = 0;
  let uncovered = 0;
  let interiorBad = 0;
  let first = '';
  for (let i = 0; i < W * H; i++) {
    if (hide[i] === 0) continue;
    total++;
    const p = i * 4;
    const exact = out.data[p] === r && out.data[p + 1] === g && out.data[p + 2] === b && out.data[p + 3] === a;
    const luma = 0.299 * out.data[p]! + 0.587 * out.data[p + 1]! + 0.114 * out.data[p + 2]!;
    // char ash can sit above 80 luma; the erase's grey is ~128
    if (exact || luma <= 110) continue;
    uncovered++;
    if (nearEdge[i]! > 5 && luma > 110) {
      interiorBad++;
      if (first === '') first = `uncovered interior target pixel at (${i % W},${(i / W) | 0})`;
    }
  }
  expect(uncovered / total, `uncovered target pixels ${uncovered}/${total}`).toBeLessThanOrEqual(0.01);
  expect(interiorBad, first).toBe(0);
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
  // round 8: at low Spread the crust covers most of the target, so the hole is
  // smaller than the hide area; it must still be punched through
  expect(holes, 'the burn hole(s) are punched through').toBeGreaterThan(0);
}

describe('burn', () => {
  // plan matrix M, burn only: seeds × rect and 2-patch brush × backdrops × both
  // burn sliders at {0,1}. Spread 1 still contains the whole target exactly;
  // from 0.75 down the crust starts covering the target edge (see the flat
  // mid-grey coverage test for that range).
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

  // Round 8 look rule: the erase alone is no longer hidden — every target
  // pixel is covered by the hole or the char crust. On a flat mid-grey source
  // (so the erase is mid-grey) an uncovered target pixel is obvious.
  it('burn: every target pixel is hole or char crust at every spread (flat mid-grey)', () => {
    const src = createImg(W, H);
    for (let p = 0; p < W * H; p++) {
      src.data[p * 4] = 128;
      src.data[p * 4 + 1] = 128;
      src.data[p * 4 + 2] = 128;
    }
    const cols = W / MCU;
    const rows = H / MCU;
    const brushOf = (cells: [number, number][]): BrushRegion => {
      const mask = new Uint8Array(cols * rows);
      for (const [c, r] of cells) mask[r * cols + c] = 1;
      return { id: 1, kind: 'brush', blocks: mask, cols, rows, analog: 'burn' };
    };
    const L = brushOf([
      ...([4, 5, 6, 7] as const).map((r): [number, number] => [8, r]),
      ...([9, 10, 11] as const).map((c): [number, number] => [c, 7]),
    ]);
    const regions: { name: string; region: Region }[] = [
      { name: 'rect', region: RECT },
      { name: 'brush 2 patches', region: BRUSH },
      { name: 'painted L', region: L },
    ];
    // how deep inside the target each pixel is: 4-neighbour distance to the
    // first non-target pixel (6 = 5 px inside the target edge)
    const depth = (region: Region): Uint8Array => {
      const hide = hidePixels(region, W, H);
      const near = new Uint8Array(W * H).fill(255);
      const queue: number[] = [];
      for (let i = 0; i < W * H; i++)
        if (hide[i] === 0) {
          near[i] = 0;
          queue.push(i);
        }
      for (let q = 0; q < queue.length; q++) {
        const i = queue[q]!;
        const d = near[i]!;
        if (d >= 6) continue;
        const x = i % W;
        const y = (i / W) | 0;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const k = ny * W + nx;
          if (hide[k] === 0 || near[k] !== 255) continue;
          near[k] = d + 1;
          queue.push(k);
        }
      }
      return near;
    };
    const [dr, dg, db, da] = backdropRgba('dark');
    for (const { name, region } of regions) {
      const hide = hidePixels(region, W, H);
      const near = depth(region);
      for (const seed of [1, 2, 3])
        for (const burnSize of [0, 0.5, 1])
          for (const burnRim of [0, 1]) {
            const s: Settings = {
              ...DEFAULTS,
              technique: 'analog',
              seed,
              analog: { ...ANALOG_DEFAULTS, backdrop: 'dark', burnSize, burnRim },
            };
            const out = renderAll(src, [region], s).image;
            const label = `${name}, seed ${seed}, size ${burnSize}, rim ${burnRim}`;
            let total = 0;
            let dark = 0;
            let interiorBad = 0;
            let first = '';
            for (let i = 0; i < W * H; i++) {
              if (hide[i] === 0) continue;
              total++;
              const p = i * 4;
              const r = out.data[p]!;
              const g = out.data[p + 1]!;
              const b = out.data[p + 2]!;
              const a = out.data[p + 3]!;
              const luma = 0.299 * r + 0.587 * g + 0.114 * b;
              if (luma <= 80) dark++;
              if (near[i]! > 5) {
                const exact = r === dr && g === dg && b === db && a === da;
                if (!exact && luma > 110) {
                  interiorBad++;
                  if (first === '') first = `first at (${i % W},${(i / W) | 0})`;
                }
              }
            }
            expect(total, `${label}: the target has pixels`).toBeGreaterThan(0);
            expect(dark / total, `${label}: only ${dark}/${total} target pixels are hole or char (${first})`).toBeGreaterThanOrEqual(0.99);
            expect(interiorBad, `${label}: ${interiorBad} interior target pixels show the erase; ${first}`).toBe(0);
          }
    }
  }, 60_000);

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
      analog: { ...ANALOG_DEFAULTS, backdrop: 'white', burnSize: 1, burnRim: 1 },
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

  it('burn: the hole is not mirror-symmetric (owner: too geometric), 20 seeds', () => {
    // box centred on the canvas and small enough that the outline never leans
    // on the canvas caps — the test measures the shape, not the canvas fit
    const CENTRED: RectRegion = { id: 1, kind: 'rect', x: 120, y: 96, w: 80, h: 48, analog: 'burn' };
    const [r, g, b, a] = backdropRgba('white');
    for (let seed = 1; seed <= 20; seed++) {
      const s: Settings = {
        ...DEFAULTS,
        technique: 'analog',
        seed,
        analog: { ...ANALOG_DEFAULTS, backdrop: 'white', burnSize: 0.5, burnRim: 0.5 },
      };
      const out = renderAll(noisyImg(W, H, seed), [CENTRED], s).image;
      const hole = (x: number, y: number): boolean => {
        const p = (y * W + x) * 4;
        return out.data[p] === r && out.data[p + 1] === g && out.data[p + 2] === b && out.data[p + 3] === a;
      };
      let diff = 0;
      let total = 0;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W / 2; x++) {
          const l = hole(x, y);
          const rr = hole(W - 1 - x, y);
          if (l !== rr) diff++;
          if (l) total++;
          if (rr) total++;
        }
      }
      expect(total, `seed ${seed}: a hole was rendered`).toBeGreaterThan(1000);
      expect(diff / total, `seed ${seed}: hole is mirror-symmetric`).toBeGreaterThan(0.05);
    }
  });

  // vision review round 6: the owner's photos of real burns show a near-black,
  // matte, cracked char band — brown belongs to the scorch *outside* it. The
  // 6 px ring just outside the hole must read as char, not molten chocolate.
  it('burn: the char band just outside the hole is near-black and desaturated', () => {
    // centred box: its whole char band sits inside the canvas, no image border
    const BOX: RectRegion = { id: 1, kind: 'rect', x: 120, y: 96, w: 80, h: 48, analog: 'burn' };
    const [r, g, b, a] = backdropRgba('white');
    for (const seed of [1, 2, 3])
      for (const burnRim of [0.5, 1]) {
        const s: Settings = {
          ...DEFAULTS,
          technique: 'analog',
          seed,
          analog: { ...ANALOG_DEFAULTS, backdrop: 'white', burnSize: 0.5, burnRim },
        };
        const out = renderAll(noisyImg(W, H, seed), [BOX], s).image;
        const hole = new Uint8Array(W * H);
        for (let i = 0; i < W * H; i++) {
          const p = i * 4;
          if (out.data[p] === r && out.data[p + 1] === g && out.data[p + 2] === b && out.data[p + 3] === a) hole[i] = 1;
        }
        // 4-neighbour distance from the hole: <= 6 means within 6 px Euclidean
        // of it too, so the ring is char band on every side
        const dist = new Int8Array(W * H).fill(-1);
        const queue: number[] = [];
        for (let i = 0; i < W * H; i++)
          if (hole[i] === 1) {
            dist[i] = 0;
            queue.push(i);
          }
        for (let head = 0; head < queue.length; head++) {
          const i = queue[head]!;
          const d = dist[i]!;
          if (d >= 6) continue;
          const x = i % W;
          const y = (i / W) | 0;
          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
            const k = ny * W + nx;
            if (dist[k] !== -1) continue;
            dist[k] = d + 1;
            queue.push(k);
          }
        }
        let n = 0;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        for (let i = 0; i < W * H; i++) {
          if (dist[i]! < 1 || dist[i]! > 6) continue;
          const p = i * 4;
          sr += out.data[p]!;
          sg += out.data[p + 1]!;
          sb += out.data[p + 2]!;
          n++;
        }
        expect(n, `seed ${seed} rim ${burnRim}: a char band was measured`).toBeGreaterThan(200);
        const mr = sr / n;
        const mg = sg / n;
        const mb = sb / n;
        const luma = 0.299 * mr + 0.587 * mg + 0.114 * mb;
        const spread = Math.max(mr, mg, mb) - Math.min(mr, mg, mb);
        expect(luma, `seed ${seed} rim ${burnRim}: char band luma ${luma.toFixed(1)} (${mr.toFixed(0)},${mg.toFixed(0)},${mb.toFixed(0)})`).toBeLessThanOrEqual(50);
        expect(spread, `seed ${seed} rim ${burnRim}: char band channel spread ${spread.toFixed(1)}`).toBeLessThanOrEqual(35);
      }
  });

  // lead round 5: a capped lobe or a clamped bay leaves a straight wall on
  // the hole edge — no 40+ px run of edge pixels may lie on one straight line
  it('burn: the hole edge never runs straight (no capped walls), seeds x spread', () => {
    // centred box: its canvas is unclipped on all four sides, so no image
    // border can masquerade as a straight edge
    const BOX: RectRegion = { id: 1, kind: 'rect', x: 110, y: 90, w: 100, h: 60, analog: 'burn' };
    const [r, g, b, a] = backdropRgba('white');
    for (const seed of [1, 2, 3])
      for (const burnSize of [0, 0.5, 1]) {
        const s: Settings = {
          ...DEFAULTS,
          technique: 'analog',
          seed,
          analog: { ...ANALOG_DEFAULTS, backdrop: 'white', burnSize, burnRim: 0.5 },
        };
        const out = renderAll(noisyImg(W, H, 31), [BOX], s).image;
        const hole = new Uint8Array(W * H);
        for (let i = 0; i < W * H; i++) {
          const p = i * 4;
          if (out.data[p] === r && out.data[p + 1] === g && out.data[p + 2] === b && out.data[p + 3] === a) hole[i] = 1;
        }
        const longest = (get: (i: number) => number, n: number): number => {
          let best = 0;
          let run = 0;
          for (let i = 0; i < n; i++) {
            const v = get(i);
            if (v >= 0 && i > 0 && get(i - 1) === v) run++;
            else run = 1;
            if (run > best) best = run;
          }
          return best;
        };
        // per-row left/right edge, per-column top/bottom edge of the hole
        const rowEdge = (y: number, left: boolean): number => {
          for (let x = 0; x < W; x++)
            if (hole[y * W + x] === 1) return left ? x : (() => { let m = x; for (let x2 = x; x2 < W; x2++) if (hole[y * W + x2] === 1) m = x2; return m; })();
          return -1;
        };
        const colEdge = (x: number, top: boolean): number => {
          for (let y = 0; y < H; y++)
            if (hole[y * W + x] === 1) return top ? y : (() => { let m = y; for (let y2 = y; y2 < H; y2++) if (hole[y2 * W + x] === 1) m = y2; return m; })();
          return -1;
        };
        const runs = [
          longest((y) => rowEdge(y, true), H),
          longest((y) => rowEdge(y, false), H),
          longest((x) => colEdge(x, true), W),
          longest((x) => colEdge(x, false), W),
        ];
        expect(Math.max(...runs), `seed ${seed} size ${burnSize}: straight edge runs L/R/T/B ${runs.join('/')}`).toBeLessThan(40);
      }
  });

  // owner's phone screenshot: on a painted area the burn's hole and rim followed
  // the paint's 16 px block steps — straight 16 px walls and right-angle corners.
  // The hole now grows from the painted blocks' rounded field, so its edge holds
  // neither: no 24 px straight vertical/horizontal wall, and no right angle where
  // two straight edge runs (>= 4 px each) meet. A one-pixel raster step or a small
  // charred fleck is not a block corner, so both are measured on the hole's traced
  // outline: straight runs by collinear edge pixels, corners by run direction.
  describe('burn: painted holes are organic, never blocky', () => {
    type Block = [number, number];
    const SHAPES: Record<string, Block[]> = {
      'L shape': [
        ...([4, 5, 6, 7] as const).map((r): Block => [8, r]),
        ...([9, 10, 11] as const).map((c): Block => [c, 7]),
      ],
      'diagonal stroke': [
        [8, 4],
        [9, 5],
        [10, 6],
        [11, 7],
      ],
      'round blob': (() => {
        const out: Block[] = [];
        for (let r = 4; r <= 6; r++) for (let c = 8; c <= 10; c++) out.push([c, r]);
        return out;
      })(),
    };

    const brushOf = (blocks: Block[]): BrushRegion => {
      const cols = W / MCU;
      const rows = H / MCU;
      const mask = new Uint8Array(cols * rows);
      for (const [c, r] of blocks) mask[r * cols + c] = 1;
      return { id: 1, kind: 'brush', blocks: mask, cols, rows, analog: 'burn' };
    };

    /** Moore-neighbour trace of one 8-connected component, in boundary order. */
    const trace = (hole: Uint8Array, sx: number, sy: number): [number, number][] => {
      const inside = (x: number, y: number) => x >= 0 && x < W && y >= 0 && y < H && hole[y * W + x] === 1;
      const n8 = [
        [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
      ];
      const out: [number, number][] = [];
      let cx = sx;
      let cy = sy;
      let back = 7; // the top-left start pixel is entered from the west
      while (out.length < W * H * 8) {
        out.push([cx, cy]);
        let dir = -1;
        for (let k = 1; k <= 8; k++) {
          const d = (back + k) % 8;
          if (inside(cx + n8[d]![0]!, cy + n8[d]![1]!)) {
            dir = d;
            break;
          }
        }
        if (dir < 0) break; // an isolated pixel has no outline
        back = (dir + 4) % 8;
        cx += n8[dir]![0]!;
        cy += n8[dir]![1]!;
        if (cx === sx && cy === sy) break;
      }
      return out;
    };

    /** Every 8-connected hole component's outer outline. */
    const outlines = (hole: Uint8Array): [number, number][][] => {
      const seen = new Uint8Array(W * H);
      const out: [number, number][][] = [];
      for (let i = 0; i < W * H; i++) {
        if (hole[i] === 0 || seen[i]) continue;
        // flood the component (so interior pixels are not re-traced) ...
        const stack = [i];
        seen[i] = 1;
        let sx = i % W;
        let sy = (i / W) | 0;
        while (stack.length > 0) {
          const j = stack.pop()!;
          const x = j % W;
          const y = (j / W) | 0;
          if (y < sy || (y === sy && x < sx)) {
            sx = x;
            sy = y;
          }
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
              const k = ny * W + nx;
              if (seen[k] === 0 && hole[k] === 1) {
                seen[k] = 1;
                stack.push(k);
              }
            }
        }
        out.push(trace(hole, sx, sy)); // ... then trace from its top-left pixel
      }
      return out;
    };

    /** Longest run of consecutive outline pixels on one vertical/horizontal line. */
    const straightRuns = (pts: [number, number][]): { x: number; y: number } => {
      let runX = 1;
      let runY = 1;
      let x = 1;
      let y = 1;
      for (let i = 1; i < pts.length; i++) {
        x = pts[i]![0] === pts[i - 1]![0] ? x + 1 : 1;
        y = pts[i]![1] === pts[i - 1]![1] ? y + 1 : 1;
        runX = Math.max(runX, x);
        runY = Math.max(runY, y);
      }
      return { x: runX, y: runY };
    };

    /** Largest turn between two straight edge runs of at least 4 px each. */
    const sharpestCorner = (pts: [number, number][]): number => {
      const n = pts.length;
      const steps: string[] = [];
      for (let i = 0; i < n; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % n]!;
        steps.push(`${Math.sign(b[0] - a[0])},${Math.sign(b[1] - a[1])}`);
      }
      const runs: { d: string; len: number }[] = [];
      for (const d of steps) {
        const last = runs[runs.length - 1];
        if (last !== undefined && last.d === d) last.len++;
        else runs.push({ d, len: 1 });
      }
      if (runs.length > 1 && runs[0]!.d === runs[runs.length - 1]!.d) {
        runs[0]!.len += runs[runs.length - 1]!.len;
        runs.pop();
      }
      let worst = 0;
      for (let i = 0; i < runs.length; i++) {
        const a = runs[i]!;
        const b = runs[(i + 1) % runs.length]!;
        if (a.len < 4 || b.len < 4) continue;
        const [ax, ay] = a.d.split(',').map(Number);
        const [bx, by] = b.d.split(',').map(Number);
        const turn = Math.abs((Math.atan2(ax! * by! - ay! * bx!, ax! * bx! + ay! * by!) * 180) / Math.PI);
        if (turn > worst) worst = turn;
      }
      return worst;
    };

    const [br, bg, bb, ba] = backdropRgba('white');
    for (const [name, blocks] of Object.entries(SHAPES))
      for (const seed of [1, 2, 3])
        for (const burnSize of [0, 0.5, 1]) {
          it(`painted ${name}: no block wall or right angle, seed ${seed}, size ${burnSize}`, () => {
            const s: Settings = {
              ...DEFAULTS,
              technique: 'analog',
              seed,
              analog: { ...ANALOG_DEFAULTS, backdrop: 'white', burnRim: 0.5, burnSize },
            };
            const out = renderAll(noisyImg(W, H, 31), [brushOf(blocks)], s).image;
            const hole = new Uint8Array(W * H);
            let count = 0;
            for (let i = 0; i < W * H; i++) {
              const p = i * 4;
              if (out.data[p] === br && out.data[p + 1] === bg && out.data[p + 2] === bb && out.data[p + 3] === ba) {
                hole[i] = 1;
                count++;
              }
            }
            expect(count, 'a hole was punched').toBeGreaterThan(2000);
            const shapes = outlines(hole).map((pts) => ({ pts, run: straightRuns(pts), corner: sharpestCorner(pts) }));
            for (const { pts, run, corner } of shapes) {
              // Below Spread 1 the hole is the target shrunk inward: a small
              // near-target-shaped hole legitimately has rounded corners and
              // raster crumbs, so there only the paint's 16 px walls matter.
              // Spread 1 keeps the full organic checks, including corners.
              if (burnSize < 1) {
                if (pts.length <= 20) continue; // a crumb, not a hole edge
                expect(run.x, `${name} seed ${seed} size ${burnSize}: a ${run.x} px straight vertical hole edge`).toBeLessThan(24);
                expect(run.y, `${name} seed ${seed} size ${burnSize}: a ${run.y} px straight horizontal hole edge`).toBeLessThan(24);
                continue;
              }
              expect(run.x, `${name} seed ${seed} size ${burnSize}: a ${run.x} px straight vertical hole edge`).toBeLessThan(24);
              expect(run.y, `${name} seed ${seed} size ${burnSize}: a ${run.y} px straight horizontal hole edge`).toBeLessThan(24);
              expect(corner, `${name} seed ${seed} size ${burnSize}: a ${corner.toFixed(0)} deg corner in the hole edge`).toBeLessThan(80);
              expect(pts.length, 'the outline is a real outline').toBeGreaterThan(20);
            }
          });
        }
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
