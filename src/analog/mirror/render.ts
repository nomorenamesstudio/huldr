import type { Img, Rect } from '../../img.ts';
import type { Rng } from '../../rng.ts';
import type { AnalogSettings } from '../../types.ts';
import { DARK } from '../dark.ts';
import type { Impact } from './impacts.ts';
import type { Shard } from './web.ts';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const WHITE = 255;
/** crack tones, mixed toward white / DARK */
const LIGHT = 0.35;
const DARK_TONE = 0.45;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Draw the shards of a Mirror web into the joint canvas crop `o`, in place:
 * per-shard offset / rotation / scale / brightness about its owner impact,
 * bilinear samples of the post-erase crop, missing shards as DARK with a
 * darker inner edge, cracks on shard-label boundaries, then glass splinters
 * around each impact. Values pinned by the design (Shattered Mirror).
 */
export function renderMirror(o: Img, labels: Int32Array, shards: Shard[], impacts: Impact[], canvas: Rect, a: AnalogSettings, rng: Rng): void {
  const w = o.width;
  const h = o.height;
  const n = shards.length;
  if (n === 0 || w === 0 || h === 0) return;

  const shatter = clamp01(a.mirrorShatter ?? 0.5);
  const missing = clamp01(a.mirrorMissing ?? 0.15);
  const src = new Uint8ClampedArray(o.data); // samples come from the post-erase crop only
  const [dr, dg, db] = DARK;

  // One seeded transform per shard, about its owner impact (crop-local px).
  const cx = new Float64Array(n);
  const cy = new Float64Array(n);
  const cosR = new Float64Array(n);
  const sinR = new Float64Array(n);
  const invS = new Float64Array(n);
  const offX = new Float64Array(n);
  const offY = new Float64Array(n);
  const bright = new Float64Array(n);
  const gone = new Uint8Array(n);
  const dist = new Float64Array(n);
  for (const sh of shards) {
    const id = sh.id;
    const imp = impacts[sh.owner]!;
    const d = clamp01(sh.d);
    dist[id] = d;
    cx[id] = imp.x - canvas.x0;
    cy[id] = imp.y - canvas.y0;
    const f = d <= 0 ? 1 : (1 - d) * (1 - d);
    const offMag = 0.025 * imp.strength * shatter * f * rng.random();
    const offAng = rng.random() * TAU;
    offX[id] = Math.cos(offAng) * offMag;
    offY[id] = Math.sin(offAng) * offMag;
    const rot = 2 * DEG * shatter * f * (2 * rng.random() - 1);
    cosR[id] = Math.cos(rot);
    sinR[id] = Math.sin(rot);
    invS[id] = 1 / (1 + 0.03 * shatter * f * (2 * rng.random() - 1));
    bright[id] = 1 + 0.06 * (0.5 + 0.5 * f) * (2 * rng.random() - 1);
    gone[id] = rng.random() < 0.6 * missing * (d <= 0 ? 1 : 1 - d) ? 1 : 0;
  }

  // Shards: inverse-map each pixel through its shard's transform and sample.
  const data = o.data;
  for (let py = 0, i = 0; py < h; py++) {
    for (let px = 0; px < w; px++, i++) {
      const id = labels[i]!;
      if (id < 0) continue;
      const p = i * 4;
      if (gone[id] === 1) {
        const edge = (px > 0 && labels[i - 1] !== id) || (px < w - 1 && labels[i + 1] !== id) || (py > 0 && labels[i - w] !== id) || (py < h - 1 && labels[i + w] !== id);
        const k = edge ? 0.75 : 1;
        data[p] = dr * k;
        data[p + 1] = dg * k;
        data[p + 2] = db * k;
        continue;
      }
      const dx = px + 0.5 - cx[id]! - offX[id]!;
      const dy = py + 0.5 - cy[id]! - offY[id]!;
      const c = cosR[id]!;
      const sn = sinR[id]!;
      const inv = invS[id]!;
      // owner impact + R(-rot)·(p - owner - offset) / scale, pixel-centre space
      let fx = cx[id]! + (dx * c + dy * sn) * inv - 0.5;
      let fy = cy[id]! + (-dx * sn + dy * c) * inv - 0.5;
      fx = fx < 0 ? 0 : fx > w - 1 ? w - 1 : fx;
      fy = fy < 0 ? 0 : fy > h - 1 ? h - 1 : fy;
      const ix = fx | 0;
      const iy = fy | 0;
      const tx = fx - ix;
      const ty = fy - iy;
      const ix1 = ix + 1 < w ? ix + 1 : ix;
      const iy1 = iy + 1 < h ? iy + 1 : iy;
      const q00 = (iy * w + ix) * 4;
      const q10 = (iy * w + ix1) * 4;
      const q01 = (iy1 * w + ix) * 4;
      const q11 = (iy1 * w + ix1) * 4;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const b = bright[id]!;
      data[p] = (src[q00]! * w00 + src[q10]! * w10 + src[q01]! * w01 + src[q11]! * w11) * b;
      data[p + 1] = (src[q00 + 1]! * w00 + src[q10 + 1]! * w10 + src[q01 + 1]! * w01 + src[q11 + 1]! * w11) * b;
      data[p + 2] = (src[q00 + 2]! * w00 + src[q10 + 2]! * w10 + src[q01 + 2]! * w01 + src[q11 + 2]! * w11) * b;
    }
  }

  // Cracks on label boundaries: a light line, then a dark line 1 px down-right
  // (two passes so no dark tone is lightened by a later light line).
  const lw = Math.max(1, Math.round(Math.max(w, h) / 1500));
  const rad = lw / 2;
  const span = Math.ceil(rad + 0.5);
  for (let pass = 0; pass < 2; pass++) {
    const light = pass === 0;
    for (let py = 0, i = 0; py < h; py++) {
      for (let px = 0; px < w; px++, i++) {
        const id = labels[i]!;
        if (id < 0) continue;
        const right = px + 1 < w && labels[i + 1]! >= 0 && labels[i + 1] !== id;
        const below = py + 1 < h && labels[i + w]! >= 0 && labels[i + w] !== id;
        if (!right && !below) continue;
        const al = 1 - 0.5 * dist[id]!;
        // vertical crack at x = px + 1; its dark line sits 1 px right and down
        const vc = light ? px + 1 : px + 2;
        const vr = light ? py : py + 1;
        if (right) {
          for (let k = -span; k <= span; k++) {
            const xx = vc + k - 1;
            if (xx >= 0 && xx < w && vr < h) {
              const cov = clamp01(rad + 0.5 - Math.abs(xx + 0.5 - vc));
              if (cov > 0) tone(data, (vr * w + xx) * 4, cov * al, light);
            }
          }
        }
        // horizontal crack at y = py + 1; its dark line sits 1 px down and right
        const hc = light ? py + 1 : py + 2;
        const hcol = light ? px : px + 1;
        if (below) {
          for (let k = -span; k <= span; k++) {
            const yy = hc + k - 1;
            if (yy >= 0 && yy < h && hcol < w) {
              const cov = clamp01(rad + 0.5 - Math.abs(yy + 0.5 - hc));
              if (cov > 0) tone(data, (yy * w + hcol) * 4, cov * al, light);
            }
          }
        }
      }
    }
  }

  // Splinters: short two-tone strokes crushed around each impact.
  for (const imp of impacts) {
    const imx = imp.x - canvas.x0;
    const imy = imp.y - canvas.y0;
    const count = rng.randint(20, 40);
    for (let s = 0; s < count; s++) {
      const sa = rng.random() * TAU;
      const sr = rng.random() * 0.3 * imp.strength;
      const x0 = imx + Math.cos(sa) * sr;
      const y0 = imy + Math.sin(sa) * sr;
      const da = rng.random() * TAU;
      const len = Math.max(2, imp.strength * (0.03 + 0.09 * rng.random()));
      const x1 = x0 + Math.cos(da) * len;
      const y1 = y0 + Math.sin(da) * len;
      stroke(data, w, h, x0, y0, x1, y1, 0, 0);
      stroke(data, w, h, x0, y0, x1, y1, 1, 1);
    }
  }
}

/** Blend one crack pixel toward the tone's colour. */
function tone(data: Uint8ClampedArray, p: number, k: number, light: boolean): void {
  const a = (light ? LIGHT : DARK_TONE) * k;
  for (let c = 0; c < 3; c++) {
    const target = light ? WHITE : c === 0 ? DARK[0] : c === 1 ? DARK[1] : DARK[2];
    data[p + c] = data[p + c]! + (target - data[p + c]!) * a;
  }
}

/** One antialiased tone of a short stroke, offset by (ox, oy): light for both 0, dark for (1,1). */
function stroke(data: Uint8ClampedArray, w: number, h: number, x0: number, y0: number, x1: number, y1: number, ox: number, oy: number): void {
  const ax = x0 + ox;
  const ay = y0 + oy;
  const bx = x1 + ox;
  const by = y1 + oy;
  const xa = Math.max(0, Math.floor(Math.min(ax, bx) - 1));
  const xb = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + 1));
  const ya = Math.max(0, Math.floor(Math.min(ay, by) - 1));
  const yb = Math.min(h - 1, Math.ceil(Math.max(ay, by) + 1));
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  const light = ox === 0;
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) {
      let t = len2 > 0 ? ((x + 0.5 - ax) * vx + (y + 0.5 - ay) * vy) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x + 0.5 - (ax + t * vx);
      const ey = y + 0.5 - (ay + t * vy);
      const cov = Math.min(1, Math.max(0, 1.1 - Math.sqrt(ex * ex + ey * ey)));
      if (cov === 0) continue;
      const p = (y * w + x) * 4;
      const k = (light ? LIGHT : DARK_TONE) * cov;
      for (let c = 0; c < 3; c++) {
        const target = light ? WHITE : c === 0 ? DARK[0] : c === 1 ? DARK[1] : DARK[2];
        data[p + c] = data[p + c]! + (target - data[p + c]!) * k;
      }
    }
  }
}
