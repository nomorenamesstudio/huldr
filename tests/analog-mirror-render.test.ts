import { describe, expect, it } from 'vitest';
import { createImg, cropImg, type Img } from '../src/img.ts';
import { Rng } from '../src/rng.ts';
import { coreOf } from '../src/glitch/geometry.ts';
import { DARK } from '../src/analog/dark.ts';
import { impactsOf } from '../src/analog/mirror/impacts.ts';
import { buildLabels, mirrorCanvas, reachRadius } from '../src/analog/mirror/web.ts';
import { renderMirror } from '../src/analog/mirror/render.ts';
import { noisyImg, smoothImg } from './helpers.ts';
import { ANALOG_DEFAULTS, MCU, type AnalogSettings, type RectRegion } from '../src/types.ts';

const W = 480;
const H = 360;

/** A 200x120 box in the middle; a 480x360 photo leaves plenty of untouched photo around it. */
const BOX: RectRegion = { id: 1, kind: 'rect', x: 140, y: 120, w: 200, h: 120, analog: 'mirror', seed: 7 };

const A = (over: Partial<AnalogSettings>): AnalogSettings => ({ ...ANALOG_DEFAULTS, mirrorReach: 0.5, ...over });

/** DARK fill is modulated by ±4% noise, so classify within its range, not by exact equality. */
const isDark = (o: Img, i: number): boolean => {
  const p = i * 4;
  return Math.abs(o.data[p]! - DARK[0]) <= 6 && Math.abs(o.data[p + 1]! - DARK[1]) <= 6 && Math.abs(o.data[p + 2]! - DARK[2]) <= 6;
};

/** Direct render of one Mirror box: crop -> labels -> render (the joint pass without the erase). */
function run(src: Img, a: AnalogSettings, region: RectRegion = BOX) {
  const core = coreOf(region, src.width, src.height, MCU)!;
  const reach = a.mirrorReach ?? 0.2;
  const shatter = a.mirrorShatter ?? 0.5;
  const impacts = impactsOf(core, new Rng(region.seed ?? 7));
  const canvas = mirrorCanvas(impacts, reach, src.width, src.height);
  const srcCrop = cropImg(src, canvas);
  const o = cropImg(src, canvas);
  const { labels, shards } = buildLabels(impacts, canvas, reach, shatter, src.width, src.height, impacts.map((_, i) => 11 + i));
  renderMirror(o, labels, shards, impacts, canvas, a, new Rng(12));
  return { src, srcCrop, o, labels, shards, impacts, canvas, region };
}

/** Share of the shard's labelled pixels that read as DARK. */
function darkShare({ o, labels }: ReturnType<typeof run>, id: number): { share: number; area: number } {
  let total = 0;
  let darkPx = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== id) continue;
    total++;
    if (isDark(o, i)) darkPx++;
  }
  return { share: total === 0 ? 0 : darkPx / total, area: total };
}

function meanAbsDiff(a: Uint8ClampedArray, b: Uint8ClampedArray, pixels: number[]): number {
  if (pixels.length === 0) return 0;
  let sum = 0;
  for (const p of pixels) sum += Math.abs(a[p]! - b[p]!) + Math.abs(a[p + 1]! - b[p + 1]!) + Math.abs(a[p + 2]! - b[p + 2]!);
  return sum / (pixels.length * 3);
}

/** Label boundaries (both sides in the web) as pixel indices. */
function boundaryPixels(labels: Int32Array, w: number, h: number): Uint8Array {
  const edge = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const l = labels[i]!;
      if (l < 0) continue;
      if (x + 1 < w && labels[i + 1]! >= 0 && labels[i + 1] !== l) {
        edge[i] = 1;
        edge[i + 1] = 1;
      }
      if (y + 1 < h && labels[i + w]! >= 0 && labels[i + w] !== l) {
        edge[i] = 1;
        edge[i + w] = 1;
      }
    }
  }
  return edge;
}

/** Grey photo with a hard left/dark-right/light gradient strictly inside `box`. */
function boxGradient(w: number, h: number, box: RectRegion): Img {
  const img = createImg(w, h);
  const mid = box.x + box.w / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
      const v = inside ? (x < mid ? 32 : 224) : 128;
      const p = (y * w + x) * 4;
      img.data[p] = v;
      img.data[p + 1] = v;
      img.data[p + 2] = v;
    }
  }
  return img;
}

/** Mean red of the box's left / right half in crop coordinates. */
function halfMeans(img: Img, canvas: ReturnType<typeof run>['canvas'], box: RectRegion): { left: number; right: number } {
  const x0 = box.x - canvas.x0;
  const x1 = box.x + box.w - canvas.x0;
  const y0 = box.y - canvas.y0;
  const y1 = box.y + box.h - canvas.y0;
  const mid = (x0 + x1) >> 1;
  let l = 0;
  let lc = 0;
  let r = 0;
  let rc = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const v = img.data[(y * img.width + x) * 4]!;
      if (x < mid) {
        l += v;
        lc++;
      } else {
        r += v;
        rc++;
      }
    }
  }
  return { left: l / lc, right: r / rc };
}

describe('mirror render', () => {
  it('missing 0: no DARK shard outside the box', () => {
    const { o, canvas } = run(noisyImg(W, H, 3), A({ mirrorMissing: 0 }));
    for (let y = 0; y < o.height; y++) {
      for (let x = 0; x < o.width; x++) {
        const ix = canvas.x0 + x;
        const iy = canvas.y0 + y;
        if (ix >= BOX.x && ix < BOX.x + BOX.w && iy >= BOX.y && iy < BOX.y + BOX.h) continue;
        expect(isDark(o, y * o.width + x), `DARK at ${ix},${iy}`).toBe(false);
      }
    }
  });

  it('centre is scrambled', () => {
    const src = boxGradient(W, H, BOX);
    // Full Shatter has the most tiny shards: the hardest case for a coherent feature to survive.
    const out = run(src, A({ mirrorMissing: 0, mirrorShatter: 1 }));
    const before = halfMeans(src, out.canvas, BOX);
    const after = halfMeans(out.o, out.canvas, BOX);
    const origDiff = Math.abs(before.left - before.right);
    const newDiff = Math.abs(after.left - after.right);
    expect(origDiff).toBeGreaterThan(100);
    expect(newDiff).toBeLessThan(0.25 * origDiff);
  });

  it('missing 1: at least 3 whole shards are DARK', () => {
    const out = run(noisyImg(W, H, 5), A({ mirrorMissing: 1 }));
    let whole = 0;
    for (const s of out.shards) {
      const { share, area } = darkShare(out, s.id);
      if (area >= 8 && share > 0.5) whole++;
    }
    expect(whole).toBeGreaterThanOrEqual(3);
  });

  it('big shards never drop', () => {
    const out = run(noisyImg(W, H, 5), A({ mirrorMissing: 1 }));
    let checked = 0;
    for (const s of out.shards) {
      const { share, area } = darkShare(out, s.id);
      const imp = out.impacts[s.owner]!;
      if (area <= 0.015 * Math.PI * imp.rx * imp.ry) continue;
      checked++;
      expect(share, `shard ${s.id} (area ${area}) fell out`).toBeLessThan(0.05);
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('missing favours the box', () => {
    const out = run(noisyImg(W, H, 5), A({ mirrorMissing: 1 }));
    let near = 0;
    let far = 0;
    for (const s of out.shards) {
      const { share, area } = darkShare(out, s.id);
      if (area < 8 || share <= 0.5) continue;
      if (s.d <= 0) near++;
      else if (s.d > 0.5) far++;
    }
    expect(near).toBeGreaterThan(far);
  });

  it('shatter 0 leaves photo shards near-identical far out', () => {
    // 640x480 with a 200x120 box at Reach 1: the outer 10% of the reach is well
    // covered (a pixel's normalised distance d, cracks excluded).
    const w = 640;
    const h = 480;
    const box: RectRegion = { id: 1, kind: 'rect', x: 220, y: 180, w: 200, h: 120, analog: 'mirror', seed: 7 };
    const opts = A({ mirrorMissing: 0, mirrorShatter: 0, mirrorReach: 1 });
    const { srcCrop, o, labels, impacts, canvas } = run(smoothImg(w, h), opts, box);
    const imp = impacts[0]!;
    const R = reachRadius(imp, 1, w, h);
    const edge = boundaryPixels(labels, o.width, o.height);
    const far: number[] = [];
    for (let py = 0; py < o.height; py++) {
      for (let px = 0; px < o.width; px++) {
        const i = py * o.width + px;
        if (labels[i]! < 0 || edge[i] === 1) continue;
        const d = (Math.hypot(canvas.x0 + px - imp.x, canvas.y0 + py - imp.y) - imp.strength) / (R - imp.strength);
        if (d > 0.9) far.push(i * 4);
      }
    }
    expect(far.length).toBeGreaterThan(500);
    // brightness is still ±6% at Shatter 0; geometry is what goes still.
    expect(meanAbsDiff(o.data, srcCrop.data, far)).toBeLessThan(8);
  });

  it('cracks are drawn on label boundaries', () => {
    const source = smoothImg(W, H);
    const { srcCrop, o, labels } = run(source, A({ mirrorMissing: 0, mirrorShatter: 0, mirrorReach: 0.7 }));
    const edge = boundaryPixels(labels, o.width, o.height);
    const boundary: number[] = [];
    const inside: number[] = [];
    for (let i = 0; i < labels.length; i++) {
      if (labels[i]! < 0) continue;
      (edge[i] === 1 ? boundary : inside).push(i * 4);
    }
    expect(boundary.length).toBeGreaterThan(100);
    expect(meanAbsDiff(o.data, srcCrop.data, boundary)).toBeGreaterThan(meanAbsDiff(o.data, srcCrop.data, inside));
  });
});
