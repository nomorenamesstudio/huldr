import { describe, expect, it } from 'vitest';
import type { Img, Rect } from '../src/img.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { hidePixels } from '../src/analog/patches.ts';
import { backdropRgba } from '../src/analog/backdrop.ts';
import { MCU, type AnalogSettings, type Backdrop, type BrushRegion, type RectRegion, type Region } from '../src/types.ts';
import { noisyImg } from './helpers.ts';

const W = 320;
const H = 240;
const BACKDROPS: Backdrop[] = ['white', 'dark', 'transparent'];

// rect + brush with two 8-connected... two far-apart painted patches
const RECT: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 60, analog: 'tear' };
const BRUSH: BrushRegion = (() => {
  const cols = W / MCU;
  const rows = H / MCU;
  const blocks = new Uint8Array(cols * rows);
  for (let j = 8; j <= 10; j++) for (let i = 8; i <= 10; i++) blocks[j * cols + i] = 1;
  for (let j = 3; j <= 4; j++) for (let i = 15; i <= 17; i++) blocks[j * cols + i] = 1;
  return { id: 2, kind: 'brush', blocks, cols, rows, analog: 'tear' };
})();

const ANALOG_DEFAULTS_SAFE = { backdrop: 'white' as Backdrop, burnSize: 0.5, burnRim: 0.5, tearRough: 0.5, scratchViolence: 0.5, scratchWidth: 0.5 };

function renderTear(src: Img, region: Region, seed: number, a: Partial<AnalogSettings>): { image: Img; dirty: Rect[] } {
  const analog: AnalogSettings = { ...ANALOG_DEFAULTS_SAFE, ...a };
  return renderAll(src, [region], { technique: 'analog', seed, analog, intensity: 0.7, bleed: 1, jag: 2, scramble: true, scale: 1, colour: 'auto' });
}

describe('tear coverage', () => {
  for (const seed of [1, 2, 3]) {
    for (const region of [RECT, BRUSH] as const) {
      for (const backdrop of BACKDROPS) {
        for (const tearRough of [0, 1] as const) {
          it(`every hidePixels pixel equals backdropRgba(${backdrop}) (seed ${seed}, ${region.kind}, tearRough ${tearRough})`, () => {
            const src = noisyImg(W, H, 31);
            const { image } = renderTear(src, region, seed, { backdrop, tearRough });
            const hide = hidePixels(region, W, H);
            const [r, g, b, al] = backdropRgba(backdrop);
            let checked = 0;
            for (let i = 0; i < W * H; i++) {
              if (hide[i] === 0) continue;
              checked++;
              const p = i * 4;
              expect([image.data[p], image.data[p + 1], image.data[p + 2], image.data[p + 3]], `pixel ${i % W},${Math.floor(i / W)}`).toEqual([r, g, b, al]);
            }
            expect(checked).toBeGreaterThan(0);
          });
        }
      }
    }
  }
});

describe('tear near an edge', () => {
  const s: AnalogSettings = { ...ANALOG_DEFAULTS_SAFE, backdrop: 'transparent', tearRough: 0.5 };

  function outsideDirtyDiffers(render: { image: Img; dirty: Rect[] }, source: Img): number {
    let bad = 0;
    for (let y = 0; y < source.height; y++) {
      for (let x = 0; x < source.width; x++) {
        if (render.dirty.some((r) => x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1)) continue;
        const p = (y * source.width + x) * 4;
        for (let c = 0; c < 4; c++)
          if (render.image.data[p + c] !== source.data[p + c]) {
            bad++;
            break;
          }
      }
    }
    return bad;
  }

  function checks(src: Img, region: RectRegion, borderSide: 'left' | 'bottom-right'): void {
    const render = renderAll(src, [region], { technique: 'analog', seed: 9, analog: s, intensity: 0.7, bleed: 1, jag: 2, scramble: true, scale: 1, colour: 'auto' });

    // coverage holds
    const hide = hidePixels(region, W, H);
    const [r, g, b, al] = backdropRgba(s.backdrop);
    for (let i = 0; i < W * H; i++) {
      if (hide[i] === 0) continue;
      const p = i * 4;
      expect([render.image.data[p], render.image.data[p + 1], render.image.data[p + 2], render.image.data[p + 3]]).toEqual([r, g, b, al]);
    }

    // containment: outside the returned dirty rect equals the source
    expect(render.dirty.length).toBe(1);
    expect(outsideDirtyDiffers(render, src)).toBe(0);

    // the torn area reaches the image border
    const borderPixels: number[] = [];
    if (borderSide === 'left') {
      for (let y = 0; y < H; y++) borderPixels.push(y * W); // x = 0
    } else {
      for (let y = 0; y < H; y++) borderPixels.push(y * W + (W - 1)); // right
      for (let x = 0; x < W; x++) borderPixels.push((H - 1) * W + x); // bottom
    }
    const reached = borderPixels.some((i) => {
      const p = i * 4;
      return (
        render.image.data[p] !== src.data[p] ||
        render.image.data[p + 1] !== src.data[p + 1] ||
        render.image.data[p + 2] !== src.data[p + 2] ||
        render.image.data[p + 3] !== src.data[p + 3]
      );
    });
    expect(reached, 'torn area reaches the image border').toBe(true);
  }

  it('a box touching the left edge', () => {
    checks(noisyImg(W, H, 41), { id: 1, kind: 'rect', x: 0, y: 90, w: 90, h: 60, analog: 'tear' }, 'left');
  });

  it('a box in the bottom-right corner', () => {
    checks(noisyImg(W, H, 41), { id: 1, kind: 'rect', x: W - 60, y: H - 50, w: 60, h: 50, analog: 'tear' }, 'bottom-right');
  });
});

describe('Review Focus 4 — two far-apart patches', () => {
  it('midpoint pixel equals the source', () => {
    const src = noisyImg(W, H, 77);
    const region: BrushRegion = (() => {
      const cols = W / MCU;
      const rows = H / MCU;
      const blocks = new Uint8Array(cols * rows);
      for (let j = 4; j <= 6; j++) for (let i = 4; i <= 6; i++) blocks[j * cols + i] = 1; // top-left patch
      for (let j = 12; j <= 14; j++) for (let i = 14; i <= 16; i++) blocks[j * cols + i] = 1; // far bottom-right patch
      return { id: 3, kind: 'brush', blocks, cols, rows, analog: 'tear' };
    })();
    for (const backdrop of BACKDROPS) {
      const { image } = renderTear(src, region, 5, { backdrop, tearRough: 1 });
      // a pixel midway between the two patch centres is untouched
      const c1x = 5 * MCU + 8;
      const c1y = 5 * MCU + 8;
      const c2x = 15 * MCU + 8;
      const c2y = 13 * MCU + 8;
      const mx = Math.floor((c1x + c2x) / 2);
      const my = Math.floor((c1y + c2y) / 2);
      const p = (my * W + mx) * 4;
      expect([image.data[p], image.data[p + 1], image.data[p + 2], image.data[p + 3]], `midpoint (${mx},${my}) backdrop ${backdrop}`).toEqual([
        src.data[p],
        src.data[p + 1],
        src.data[p + 2],
        src.data[p + 3],
      ]);
    }
  });
});

describe('canvas-edge rule (lead)', () => {
  // Review requirement 1: no backdrop pixel touches the canvas border unless that canvas border is also the image border.
  const Wf = 320;
  const Hf = 240;
  const flat: Img = { width: Wf, height: Hf, data: new Uint8ClampedArray(Wf * Hf * 4).fill(0) };
  (() => {
    for (let i = 0; i < Wf * Hf; i++) {
      flat.data[i * 4] = 128;
      flat.data[i * 4 + 1] = 128;
      flat.data[i * 4 + 2] = 128;
      flat.data[i * 4 + 3] = 255;
    }
  })();

  const CASES: { name: string; region: Region }[] = [
    { name: 'centered', region: { id: 1, kind: 'rect', x: 100, y: 60, w: 120, h: 100, analog: 'tear' } },
    { name: 'left edge', region: { id: 1, kind: 'rect', x: 0, y: 60, w: 90, h: 60, analog: 'tear' } },
    { name: 'bottom-right corner', region: { id: 1, kind: 'rect', x: Wf - 60, y: Hf - 60, w: 60, h: 60, analog: 'tear' } },
    { name: 'top-left corner', region: { id: 1, kind: 'rect', x: 0, y: 0, w: 60, h: 60, analog: 'tear' } },
  ];

  for (const backdrop of BACKDROPS) {
    for (const { name, region } of CASES) {
      it(`no backdrop pixel on a non-image canvas border (${name}, ${backdrop})`, () => {
        const { image, dirty } = renderAll(flat, [region], { technique: 'analog', seed: 5, analog: { ...ANALOG_DEFAULTS_SAFE, backdrop }, intensity: 0.7, bleed: 1, jag: 2, scramble: true, scale: 1, colour: 'auto' });
        const [r, g, b, a] = backdropRgba(backdrop);
        const r0 = dirty[0]!;
        const cw = r0.x1 - r0.x0;
        const chh = r0.y1 - r0.y0;
        const bd = (x: number, y: number): boolean => {
          const p = ((r0.y0 + y) * Wf + (r0.x0 + x)) * 4;
          return image.data[p] === r && image.data[p + 1] === g && image.data[p + 2] === b && image.data[p + 3] === a;
        };
        let viol = 0;
        for (let y = 0; y < chh; y++) {
          if (bd(0, y) && r0.x0 !== 0) viol++;
          if (bd(cw - 1, y) && r0.x1 !== Wf) viol++;
        }
        for (let x = 0; x < cw; x++) {
          if (bd(x, 0) && r0.y0 !== 0) viol++;
          if (bd(x, chh - 1) && r0.y1 !== Hf) viol++;
        }
        expect(viol).toBe(0);
      });
    }
  }
});

describe('the white band exists', () => {
  // flat mid-grey on the Dark backdrop: the hole shows dark, so the only
  // paper-coloured pixels outside the hide area are the torn paper itself
  // (peel band, lip, fibres), not the backdrop showing through
  const flat: Img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let i = 0; i < W * H; i++) {
    flat.data[i * 4] = 128;
    flat.data[i * 4 + 1] = 128;
    flat.data[i * 4 + 2] = 128;
    flat.data[i * 4 + 3] = 255;
  }

  for (const seed of [1, 2, 3]) {
    for (const tearRough of [0, 1] as const) {
      it(`paper pixels outside the hide area (seed ${seed}, tearRough ${tearRough})`, () => {
        const { image, dirty } = renderTear(flat, RECT, seed, { backdrop: 'dark', tearRough });
        expect(dirty.length).toBe(1);
        const r0 = dirty[0]!;
        const hide = hidePixels(RECT, W, H);
        let paper = 0;
        let total = 0;
        for (let y = r0.y0; y < r0.y1; y++) {
          for (let x = r0.x0; x < r0.x1; x++) {
            if (hide[y * W + x] !== 0) continue;
            total++;
            const p = (y * W + x) * 4;
            if (
              image.data[p + 3] === 255 &&
              Math.abs(image.data[p]! - 242) <= 12 &&
              Math.abs(image.data[p + 1]! - 238) <= 12 &&
              Math.abs(image.data[p + 2]! - 228) <= 12
            ) paper++;
          }
        }
        expect(total).toBeGreaterThan(0);
        expect(paper / total, `paper share ${(100 * paper) / total}%`).toBeGreaterThanOrEqual(0.03);
      });
    }
  }
});

describe('Review Focus 3 — transparent backdrop', () => {
  it('every alpha-0 pixel has RGB (242,238,228)', () => {
    const src = noisyImg(W, H, 99);
    for (const region of [RECT, BRUSH] as const) {
      const { image } = renderTear(src, region, 2, { backdrop: 'transparent', tearRough: 0.5 });
      let anyTransparent = false;
      for (let i = 0; i < W * H; i++) {
        const p = i * 4;
        if (image.data[p + 3] !== 0) continue;
        anyTransparent = true;
        expect([image.data[p], image.data[p + 1], image.data[p + 2]], `pixel ${i % W},${Math.floor(i / W)}`).toEqual([242, 238, 228]);
      }
      expect(anyTransparent).toBe(true);
    }
  });
});

describe('roughness changes the rip itself, not just its tone', () => {
  // Flat mid-grey photo on the Dark backdrop: the surface under the print is
  // near black, the paper band is near white and the photo is neither, so both
  // measurements read straight off the rendered pixels — no engine internals.
  const Rw = 640;
  const Rh = 480;
  const flat: Img = { width: Rw, height: Rh, data: new Uint8ClampedArray(Rw * Rh * 4) };
  for (let i = 0; i < Rw * Rh; i++) {
    flat.data[i * 4] = 128;
    flat.data[i * 4 + 1] = 128;
    flat.data[i * 4 + 2] = 128;
    flat.data[i * 4 + 3] = 255;
  }
  // a box with room around it, so the tear's own shape is not clipped by the canvas
  const RIP: RectRegion = { id: 1, kind: 'rect', x: 240, y: 195, w: 160, h: 90, analog: 'tear' };

  const luma = (img: Img, x: number, y: number): number => {
    const p = (y * img.width + x) * 4;
    return 0.299 * img.data[p]! + 0.587 * img.data[p + 1]! + 0.114 * img.data[p + 2]!;
  };

  /** Perimeter of the hole's outer outline ÷ perimeter of its convex hull. */
  function holeOutlineRatio(img: Img, r: Rect): number {
    const cw = r.x1 - r.x0;
    const chh = r.y1 - r.y0;
    const dark = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < cw && y < chh && luma(img, r.x0 + x, r.y0 + y) < 100;
    // one open + one close: the paper lip's dithered fibres are 1 px specks, and
    // the outline we compare must be the tear's shape, not pixel noise on it
    const er = new Uint8Array(cw * chh);
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        let all = 1;
        for (let j = -1; j <= 1 && all === 1; j++) for (let k = -1; k <= 1 && all === 1; k++) if (!dark(x + k, y + j)) all = 0;
        er[y * cw + x] = all;
      }
    const dilated = new Uint8Array(cw * chh);
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        let any = 0;
        for (let j = -1; j <= 1 && any === 0; j++) for (let k = -1; k <= 1 && any === 0; k++) if (er[Math.min(chh - 1, Math.max(0, y + j)) * cw + Math.min(cw - 1, Math.max(0, x + k))]) any = 1;
        dilated[y * cw + x] = any;
      }
    const solid = new Uint8Array(cw * chh);
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        let all = 1;
        for (let j = -1; j <= 1 && all === 1; j++) for (let k = -1; k <= 1 && all === 1; k++) if (!dilated[Math.min(chh - 1, Math.max(0, y + j)) * cw + Math.min(cw - 1, Math.max(0, x + k))]) all = 0;
        solid[y * cw + x] = all;
      }
    const inSolid = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < cw && y < chh && solid[y * cw + x] === 1;
    let per = 0;
    const pts: [number, number][] = [];
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        if (!inSolid(x, y)) continue;
        pts.push([x, y]);
        if (!inSolid(x - 1, y)) per++;
        if (!inSolid(x + 1, y)) per++;
        if (!inSolid(x, y - 1)) per++;
        if (!inSolid(x, y + 1)) per++;
      }
    expect(pts.length).toBeGreaterThan(0);
    // convex hull (monotone chain) of the hole's pixels
    const sorted = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o: [number, number], a: [number, number], b: [number, number]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: [number, number][] = [];
    for (const q of sorted) {
      while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop();
      lower.push(q);
    }
    const upper: [number, number][] = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
      const q = sorted[i]!;
      while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop();
      upper.push(q);
    }
    const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
    let hullPer = 0;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i]!;
      const b = hull[(i + 1) % hull.length]!;
      hullPer += Math.hypot(a[0] - b[0], a[1] - b[1]);
    }
    expect(hullPer).toBeGreaterThan(0);
    return per / hullPer;
  }

  /** Pixels of exposed paper (peel band, lip, fibres) outside the hidden box. */
  function paperPixels(img: Img, r: Rect): number {
    const hide = hidePixels(RIP, Rw, Rh);
    let paper = 0;
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) {
        if (hide[y * Rw + x] !== 0) continue;
        const p = (y * Rw + x) * 4;
        if (img.data[p + 3] === 255 && luma(img, x, y) > 190) paper++;
      }
    return paper;
  }

  // Paper 0: the tear line on its own (Paper's white lip would smooth the dark outline)
  function metrics(seed: number, tearRough: number, tearPaper = 0): { ratio: number; paper: number } {
    const { image, dirty } = renderTear(flat, RIP, seed, { backdrop: 'dark', tearRough, tearPaper });
    expect(dirty.length).toBe(1);
    const r = dirty[0]!;
    return { ratio: holeOutlineRatio(image, r), paper: paperPixels(image, r) };
  }

  /** Share of 64 rays from the hole's centre that reach plain photo without crossing
   *  white paper: where the tear has no white at all. */
  function bareEdge(seed: number, tearPaper: number): number {
    const { image } = renderTear(flat, RIP, seed, { backdrop: 'dark', tearRough: 0.5, tearPaper });
    const cx = RIP.x + RIP.w / 2, cy = RIP.y + RIP.h / 2;
    let bare = 0;
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * 2 * Math.PI;
      let white = false, photoRun = 0, lastDark = -1;
      for (let t = 0; t < 220; t += 0.5) {
        const x = Math.round(cx + Math.cos(a) * t), y = Math.round(cy + Math.sin(a) * t);
        if (x < 0 || y < 0 || x >= Rw || y >= Rh) break;
        const l = luma(image, x, y);
        if (l < 100) lastDark = t;
        // paper (even shaded) right at the hole's edge; a crack further out doesn't count
        if (l > 150 && lastDark >= 0 && t - lastDark <= 4) white = true;
        photoRun = l > 118 && l < 138 ? photoRun + 1 : 0;
        if (photoRun >= 6) break; // reached plain photo
      }
      if (!white) bare++;
    }
    return bare / 64;
  }

  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: Paper adds white: more at 1 than 0, and from 0.5 up white runs all the way round (owner)`, () => {
      expect(metrics(seed, 0.5, 1).paper).toBeGreaterThan(metrics(seed, 0.5, 0).paper * 1.5);
      expect(bareEdge(seed, 0.5), 'share of rays meeting no white').toBe(0);
      expect(bareEdge(seed, 0), 'Paper 0 keeps bare stretches').toBeGreaterThan(0.05);
    });
  }

  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: a violent rip's outline is at least 25% more ragged and its paper band at least 1.8× wider`, () => {
      const clean = metrics(seed, 0);
      const mid = metrics(seed, 0.5);
      const violent = metrics(seed, 1);
      expect(violent.ratio, `outline perimeter/hull: clean ${clean.ratio.toFixed(2)}, violent ${violent.ratio.toFixed(2)}`).toBeGreaterThanOrEqual(clean.ratio * 1.25);
      expect(violent.paper, `exposed paper px: clean ${clean.paper}, violent ${violent.paper}`).toBeGreaterThanOrEqual(clean.paper * 1.8);
      // in between it scales: more paper and more raggedness than the clean rip
      expect(mid.paper).toBeGreaterThan(clean.paper);
      expect(mid.paper).toBeLessThan(violent.paper);
      expect(mid.ratio).toBeGreaterThan(clean.ratio);
    });
  }
});

describe('the peel band is uneven, not an outline drawn round the hole', () => {
  // Same flat grey photo and dark backdrop as the white-band test: paper is the
  // only thing brighter than 150, so the exposed core can be measured per ray.
  const lumaOf = (img: Img, x: number, y: number): number => {
    const p = (y * img.width + x) * 4;
    return 0.299 * img.data[p]! + 0.587 * img.data[p + 1]! + 0.114 * img.data[p + 2]!;
  };

  function bandWidths(seed: number): number[] {
    const flat: Img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
    for (let i = 0; i < W * H; i++) {
      flat.data[i * 4] = 128;
      flat.data[i * 4 + 1] = 128;
      flat.data[i * 4 + 2] = 128;
      flat.data[i * 4 + 3] = 255;
    }
    const { image, dirty } = renderTear(flat, RECT, seed, { backdrop: 'dark', tearRough: 1 });
    const r = dirty[0]!;
    const cw = r.x1 - r.x0;
    const chh = r.y1 - r.y0;
    const dark = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < cw && y < chh && lumaOf(image, r.x0 + x, r.y0 + y) < 100;
    // centre of the hole, by the backdrop pixels it is filled with
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++)
        if (dark(x, y)) {
          sx += x;
          sy += y;
          n++;
        }
    expect(n).toBeGreaterThan(0);
    const cx = sx / n;
    const cy = sy / n;
    const out: number[] = [];
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * 2 * Math.PI;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      // the hole's outer edge along this ray; the paper lip lives inside it
      let lastHole = -1;
      for (let t = 2; t < 300; t++) {
        const x = Math.round(cx + dx * t);
        const y = Math.round(cy + dy * t);
        if (x < 0 || y < 0 || x >= cw || y >= chh) break;
        if (dark(x, y)) lastHole = t;
      }
      expect(lastHole, `ray ${k} crosses the hole`).toBeGreaterThan(0);
      // how far the paper (core, then the greyer layer) runs past that edge
      let width = 0;
      for (let t = lastHole + 1; t <= lastHole + 70; t++) {
        const x = Math.round(cx + dx * t);
        const y = Math.round(cy + dy * t);
        if (x < 0 || y < 0 || x >= cw || y >= chh) break;
        const p = (r.y0 + y) * W + (r.x0 + x);
        // a crack hairline is light too, so only clear paper counts as band
        if (image.data[p * 4 + 3] !== 255 || lumaOf(image, r.x0 + x, r.y0 + y) <= 210) break;
        width++;
      }
      out.push(width);
    }
    return out;
  }

  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: the band swings from wide flaps to nothing, not a smooth ring`, () => {
      const widths = bandWidths(seed);
      expect(widths.length).toBe(64);
      const mean = widths.reduce((t, w) => t + w, 0) / widths.length;
      const sd = Math.sqrt(widths.reduce((t, w) => t + (w - mean) ** 2, 0) / widths.length);
      const bare = widths.filter((w) => w <= 1).length / widths.length;
      expect(mean).toBeGreaterThan(0);
      expect(sd / mean, `width mean ${mean.toFixed(1)} sd ${sd.toFixed(1)}`).toBeGreaterThanOrEqual(0.6);
      expect(bare, `bare share ${(100 * bare).toFixed(0)}%`).toBeGreaterThanOrEqual(0.15);
      // and the wide side is really wide, not a hairline everywhere
      expect(Math.max(...widths)).toBeGreaterThanOrEqual(15);
    });
  }
});

describe('cracks in the print stay; no loose hairs in the hole (owner)', () => {
  // Flat mid-grey photo, Dark backdrop: the print is 128, paper is near 242, the
  // surface under the hole is near 30, so a single luminance threshold per pixel
  // separates a crack hairline (~180) from paper and from the photo.
  const details = (seed: number): { cracks: number; fibres: number } => {
    const flat: Img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
    for (let i = 0; i < W * H; i++) {
      flat.data[i * 4] = 128;
      flat.data[i * 4 + 1] = 128;
      flat.data[i * 4 + 2] = 128;
      flat.data[i * 4 + 3] = 255;
    }
    const { image, dirty } = renderTear(flat, RECT, seed, { backdrop: 'dark', tearRough: 1 });
    const r = dirty[0]!;
    const luma = (x: number, y: number): number => {
      const p = (y * W + x) * 4;
      return 0.299 * image.data[p]! + 0.587 * image.data[p + 1]! + 0.114 * image.data[p + 2]!;
    };
    let cracks = 0;
    let fibres = 0;
    for (let y = r.y0; y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) {
        const p = (y * W + x) * 4;
        if (image.data[p + 3] !== 255) continue;
        const l = luma(x, y);
        let photoNeighbours = 0;
        let darkNeighbours = 0;
        let paperNeighbours = 0;
        for (let j = -1; j <= 1; j++)
          for (let k = -1; k <= 1; k++) {
            if (j === 0 && k === 0) continue;
            const xx = x + k;
            const yy = y + j;
            if (xx < r.x0 || yy < r.y0 || xx >= r.x1 || yy >= r.y1) continue;
            const nl = luma(xx, yy);
            if (nl > 95 && nl < 145) photoNeighbours++; // photo grey
            if (nl < 90) darkNeighbours++; // the surface under the hole
            if (nl > 210) paperNeighbours++; // the white peel band / lip
          }
        // a crack: a light hairline in the photo, never touching the peel band
        if (l > 145 && l < 205 && photoNeighbours >= 4 && paperNeighbours === 0) cracks++;
        // a fibre: a light thread in the hole, surrounded by the dark surface
        if (l > 165 && darkNeighbours >= 5) fibres++;
      }
    return { cracks, fibres };
  };

  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: hairline cracks are there and no hairs reach into the hole at tearRough 1`, () => {
      const { cracks, fibres } = details(seed);
      expect(cracks, `crack pixels ${cracks}`).toBeGreaterThanOrEqual(40);
      // only the lip's dithered specks remain (27-37); the old hairs gave 80-108
      expect(fibres, `fibre-like pixels ${fibres}`).toBeLessThan(55);
    });
  }
});

describe('the tear follows the shape it hides', () => {
  // Flat photo, Dark backdrop: the hole is the near-black region, the print is
  // 128, so the hole's own silhouette can be measured off the render.
  const flatAt = (w: number, h: number): Img => {
    const img: Img = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    for (let i = 0; i < w * h; i++) {
      img.data[i * 4] = 128;
      img.data[i * 4 + 1] = 128;
      img.data[i * 4 + 2] = 128;
      img.data[i * 4 + 3] = 255;
    }
    return img;
  };
  const lumAt = (img: Img, x: number, y: number): number => {
    const p = (y * img.width + x) * 4;
    return 0.299 * img.data[p]! + 0.587 * img.data[p + 1]! + 0.114 * img.data[p + 2]!;
  };
  /** The hole itself: the biggest 4-connected region of backdrop pixels. Crack
   *  walls next to the tear darken a few pixels of the photo; they are specks
   *  and must not count as hole. */
  function holeComponent(img: Img, r: Rect): { x0: number; y0: number; x1: number; y1: number } {
    const cw = r.x1 - r.x0;
    const chh = r.y1 - r.y0;
    const seen = new Uint8Array(cw * chh);
    const dark = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < cw && y < chh && lumAt(img, r.x0 + x, r.y0 + y) < 60;
    let best = { x0: 0, y0: 0, x1: 0, y1: 0, n: 0 };
    const stack: number[] = [];
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        if (seen[y * cw + x] || !dark(x, y)) continue;
        stack.length = 0;
        stack.push(y * cw + x);
        seen[y * cw + x] = 1;
        let n = 0;
        let x0 = x;
        let x1 = x;
        let y0 = y;
        let y1 = y;
        while (stack.length > 0) {
          const i = stack.pop()!;
          const px = i % cw;
          const py = (i - px) / cw;
          n++;
          if (px < x0) x0 = px;
          if (px > x1) x1 = px;
          if (py < y0) y0 = py;
          if (py > y1) y1 = py;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            const nx = px + dx;
            const ny = py + dy;
            if (nx < 0 || ny < 0 || nx >= cw || ny >= chh || seen[ny * cw + nx]) continue;
            if (!dark(nx, ny)) continue;
            seen[ny * cw + nx] = 1;
            stack.push(ny * cw + nx);
          }
        }
        if (n > best.n) best = { x0: r.x0 + x0, y0: r.y0 + y0, x1: r.x0 + x1, y1: r.y0 + y1, n };
      }
    expect(best.n).toBeGreaterThan(0);
    return best;
  }

  for (const seed of [1, 2, 3]) {
    for (const tearRough of [0, 1] as const) {
      it(`a 600x60 band is torn as a strip, not a butterfly (seed ${seed}, tearRough ${tearRough})`, () => {
        const Wt = 800;
        const Ht = 600;
        const boxH = 60;
        const region: RectRegion = { id: 1, kind: 'rect', x: 100, y: 210, w: 600, h: boxH, analog: 'tear' };
        const { image, dirty } = renderTear(flatAt(Wt, Ht), region, seed, { backdrop: 'dark', tearRough });
        expect(dirty.length).toBe(0 + 1);
        const hole = holeComponent(image, dirty[0]!);
        const height = hole.y1 - hole.y0 + 1;
        expect(height, `hole height ${height} vs box ${boxH}`).toBeLessThanOrEqual(1.8 * boxH);
      });
    }
  }

  for (const seed of [1, 2, 3]) {
    it(`a band across the whole photo is torn right off both edges (seed ${seed})`, () => {
      const Wt = 320;
      const Ht = 240;
      const region: RectRegion = { id: 1, kind: 'rect', x: 0, y: 100, w: Wt, h: 60, analog: 'tear' };
      const { image } = renderTear(flatAt(Wt, Ht), region, seed, { backdrop: 'dark', tearRough: 0.5 });
      let left = 0;
      let right = 0;
      for (let y = 0; y < Ht; y++) {
        if (lumAt(image, 0, y) < 60) left++;
        if (lumAt(image, Wt - 1, y) < 60) right++;
      }
      expect(left, 'left column is torn off').toBeGreaterThan(0);
      expect(right, 'right column is torn off').toBeGreaterThan(0);
    });
  }
});

describe('a painted shape is torn along its own outline', () => {
  // Flat photo, Dark backdrop: the hole is the dark region, the print is 128.
  // The painted shapes sit away from the image borders so the near-edge cut-off
  // cannot grow the tear: what is measured is the shape-following outline.
  const Pw = 800;
  const Ph = 600;
  const pcols = Pw / MCU;
  const prows = Ph / MCU;
  function paintBlocksL(): BrushRegion {
    const b = new Uint8Array(pcols * prows);
    for (let r = 20; r <= 29; r++) for (let c = 26; c <= 28; c++) b[r * pcols + c] = 1;
    for (let r = 27; r <= 29; r++) for (let c = 26; c <= 34; c++) b[r * pcols + c] = 1;
    return { id: 1, kind: 'brush', blocks: b, cols: pcols, rows: prows, analog: 'tear' };
  }
  function paintBlocksDiag(): BrushRegion {
    const b = new Uint8Array(pcols * prows);
    for (let r = 20; r <= 31; r++) for (let c = 18; c <= 29; c++) if (Math.abs(c - r) <= 1) b[r * pcols + c] = 1;
    return { id: 1, kind: 'brush', blocks: b, cols: pcols, rows: prows, analog: 'tear' };
  }

  type Painted = { blocks: Uint8Array };
  function distField(seed: Uint8Array, w: number, h: number): Float32Array {
    const d = new Float32Array(w * h).fill(1e9);
    const q = new Int32Array(w * h);
    let qh = 0;
    let qt = 0;
    for (let i = 0; i < w * h; i++)
      if (seed[i]) {
        d[i] = 0;
        q[qt++] = i;
      }
    while (qh < qt) {
      const i = q[qh++]!;
      const x = i % w;
      const y = (i - x) / w;
      const nd = d[i]! + 1;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (nd < d[ni]!) {
          d[ni] = nd;
          q[qt++] = ni;
        }
      }
    }
    return d;
  }

  function inspect(seed: number, tearRough: number, region: BrushRegion, painted: Painted) {
    const flat: Img = { width: Pw, height: Ph, data: new Uint8ClampedArray(Pw * Ph * 4) };
    for (let i = 0; i < Pw * Ph; i++) {
      flat.data[i * 4] = 128;
      flat.data[i * 4 + 1] = 128;
      flat.data[i * 4 + 2] = 128;
      flat.data[i * 4 + 3] = 255;
    }
    const { image, dirty } = renderTear(flat, region, seed, { backdrop: 'dark', tearRough });
    const r = dirty[0]!;
    const cw = r.x1 - r.x0;
    const chh = r.y1 - r.y0;
    const lum = (x: number, y: number): number => {
      const p = (y * Pw + x) * 4;
      return 0.299 * image.data[p]! + 0.587 * image.data[p + 1]! + 0.114 * image.data[p + 2]!;
    };
    // the painted pixels inside this canvas, and how thick the paint is locally
    const paint = new Uint8Array(cw * chh);
    for (let y = 0; y < chh; y++)
      for (let x = 0; x < cw; x++) {
        const c = Math.floor((r.x0 + x) / MCU);
        const rw = Math.floor((r.y0 + y) / MCU);
        if (c >= 0 && rw >= 0 && c < pcols && rw < prows && painted.blocks[rw * pcols + c] === 1) paint[y * cw + x] = 1;
      }
    const notPaint = new Uint8Array(cw * chh);
    for (let i = 0; i < cw * chh; i++) if (paint[i] === 0) notPaint[i] = 1;
    const din = distField(notPaint, cw, chh);
    let half = 1;
    for (let i = 0; i < cw * chh; i++) if (paint[i] === 1 && din[i]! > half) half = din[i]!;
    const allow = 0.35 * 2 * half;
    const dPaint = distField(paint, cw, chh);
    // the hole: the largest 4-connected dark region
    const dark = new Uint8Array(cw * chh);
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) if (lum(r.x0 + x, r.y0 + y) < 60) dark[y * cw + x] = 1;
    const seen = new Uint8Array(cw * chh);
    let hole = new Uint8Array(cw * chh);
    let bestN = 0;
    const q = new Int32Array(cw * chh);
    for (let i = 0; i < cw * chh; i++) {
      if (dark[i] === 0 || seen[i]) continue;
      let qh = 0;
      let qt = 0;
      q[qt++] = i;
      seen[i] = 1;
      const comp = new Uint8Array(cw * chh);
      while (qh < qt) {
        const j = q[qh++]!;
        comp[j] = 1;
        const x = j % cw;
        const y = (j - x) / cw;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= cw || ny >= chh) continue;
          const ni = ny * cw + nx;
          if (dark[ni] === 0 || seen[ni]) continue;
          seen[ni] = 1;
          q[qt++] = ni;
        }
      }
      if (qt > bestN) {
        bestN = qt;
        hole = comp;
      }
    }
    let holeN = 0;
    let outside = 0;
    for (let i = 0; i < cw * chh; i++)
      if (hole[i] === 1) {
        holeN++;
        if (dPaint[i]! > allow) outside++;
      }
    // a straight run of >= 24 px on the 16 px block grid would show the blocks
    let gridRuns = 0;
    const edge = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < cw && y < chh && hole[y * cw + x] === 1;
    for (const side of [0, 1] as const) {
      let run = 0;
      let at = -1;
      for (let y = 0; y <= chh; y++) {
        let x = -1;
        if (y < chh) {
          for (let xx = 0; xx < cw; xx++) {
            const hit = side === 0 ? edge(xx, y) : edge(cw - 1 - xx, y);
            if (hit) {
              x = side === 0 ? xx : cw - 1 - xx;
              break;
            }
          }
        }
        if (x >= 0 && x === at) run++;
        else {
          if (at >= 0 && run >= 24 && (r.x0 + at) % MCU === 0) gridRuns++;
          at = x;
          run = x >= 0 ? 1 : 0;
        }
      }
    }
    for (const side of [0, 1] as const) {
      let run = 0;
      let at = -1;
      for (let x = 0; x <= cw; x++) {
        let y = -1;
        if (x < cw) {
          for (let yy = 0; yy < chh; yy++) {
            const hit = side === 0 ? edge(x, yy) : edge(x, chh - 1 - yy);
            if (hit) {
              y = side === 0 ? yy : chh - 1 - yy;
              break;
            }
          }
        }
        if (y >= 0 && y === at) run++;
        else {
          if (at >= 0 && run >= 24 && (r.y0 + at) % MCU === 0) gridRuns++;
          at = y;
          run = y >= 0 ? 1 : 0;
        }
      }
    }
    return { holeN, outside, gridRuns };
  }

  const CASES: { name: string; make: () => BrushRegion }[] = [
    { name: 'an L', make: paintBlocksL },
    { name: 'a diagonal stroke', make: paintBlocksDiag },
  ];
  for (const { name, make } of CASES) {
    for (const seed of [1, 2, 3]) {
      for (const tearRough of [0, 1] as const) {
        it(`${name}, seed ${seed}, tearRough ${tearRough}: the hole hugs the paint, not its bounding box`, () => {
          const region = make();
          const { holeN, outside, gridRuns } = inspect(seed, tearRough, region, { blocks: region.blocks });
          expect(holeN).toBeGreaterThan(0);
          expect(outside / holeN, `hole px outside the 0.35x thickness dilation: ${(100 * outside / holeN).toFixed(0)}%`).toBeLessThanOrEqual(0.25);
          expect(gridRuns, 'straight runs on the 16 px block grid').toBe(0);
        });
      }
    }
  }
});
