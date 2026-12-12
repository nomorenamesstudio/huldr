import type { Img, Rect } from '../../img.ts';
import type { Rng } from '../../rng.ts';
import type { AnalogSettings } from '../../types.ts';
import { DARK } from '../dark.ts';
import { valueNoise } from '../noise.ts';
import type { Impact } from './impacts.ts';
import type { Shard } from './web.ts';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const WHITE = 255;
/** crack tones, mixed toward white / DARK */
const LIGHT = 0.35;
const DARK_TONE = 0.45;
/** centre shards are rebuilt from unrelated samples: big offset/rotation/scale */
const CENTRE_ROT = 20 * DEG;
/** photo shards outside the box: small offset, slight rotation */
const OUT_ROT = 3 * DEG;
/** wavelength of the fill's brightness noise, px */
const FILL_NOISE = 1 / 48;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Seeded per-pair crack strength: ±30% about 1, from the two shard labels. */
function pairTone(a: number, b: number): number {
  let h = Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 1, 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 13;
  return 0.7 + 0.6 * ((h >>> 0) / 4294967296);
}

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

  const maxX = w - 1;
  const maxY = h - 1;
  // One pass over the labels: pixel area per shard (a missing shard must be
  // small relative to its box's dense zone, so a big outer shard never falls
  // out), the label boundaries (so cracks need no second scan), and the
  // horizontal same-label runs that the shard render walks.
  const area = new Uint32Array(n);
  const edges: number[] = []; // pixel index << 1 | 0 right / 1 below
  const runStart: number[] = [];
  const runEnd: number[] = [];
  const runId: number[] = [];
  for (let py = 0, i = 0; py < h; py++) {
    let start = -1;
    let cur = -2;
    for (let px = 0; px < w; px++, i++) {
      const id = labels[i]!;
      if (id < 0) {
        if (start >= 0) {
          runStart.push(start);
          runEnd.push(i);
          runId.push(cur);
          start = -1;
          cur = -2;
        }
        continue;
      }
      area[id]!++;
      if (px < maxX) {
        const nb = labels[i + 1]!;
        if (nb >= 0 && nb !== id) edges.push(i << 1);
      }
      if (py < maxY) {
        const nb = labels[i + w]!;
        if (nb >= 0 && nb !== id) edges.push((i << 1) | 1);
      }
      if (id !== cur) {
        if (start >= 0) {
          runStart.push(start);
          runEnd.push(i);
          runId.push(cur);
        }
        start = i;
        cur = id;
      }
    }
    if (start >= 0) {
      runStart.push(start);
      runEnd.push(i);
      runId.push(cur);
    }
  }

  // One seeded transform per shard, about its owner impact (crop-local px).
  // x' = ax*px + bx*py + ex, y' = cx*px + dx*py + fx, precomputed once.
  const ax = new Float64Array(n);
  const bx = new Float64Array(n);
  const ex = new Float64Array(n);
  const cy = new Float64Array(n);
  const dy = new Float64Array(n);
  const ey = new Float64Array(n);
  const bright = new Float64Array(n);
  const gone = new Uint8Array(n);
  const dist = new Float64Array(n);
  const fillSeed = rng.randrange(0x7fffffff);
  for (const sh of shards) {
    const id = sh.id;
    const imp = impacts[sh.owner]!;
    const d = clamp01(sh.d);
    dist[id] = d;
    const ox = imp.x - canvas.x0;
    const oy = imp.y - canvas.y0;
    let offX: number;
    let offY: number;
    let rot: number;
    let inv: number;
    let b: number;
    if (d <= 0) {
      // Dense zone: sample somewhere else in the box, so no feature survives.
      offX = (rng.random() * 2 - 1) * 0.5 * imp.rx;
      offY = (rng.random() * 2 - 1) * 0.5 * imp.ry;
      rot = CENTRE_ROT * (2 * rng.random() - 1);
      inv = 1 / (0.85 + 0.3 * rng.random());
      b = 1 + 0.1 * (2 * rng.random() - 1);
    } else {
      const f = (1 - d) * (1 - d);
      const mag = 0.06 * imp.strength * (0.4 + 0.6 * shatter) * f * rng.random();
      const ang = rng.random() * TAU;
      offX = Math.cos(ang) * mag;
      offY = Math.sin(ang) * mag;
      rot = OUT_ROT * f * (2 * rng.random() - 1);
      inv = 1;
      b = 1 + 0.06 * (2 * rng.random() - 1);
    }
    const c = Math.cos(rot);
    const sn = Math.sin(rot);
    const k0 = inv * c;
    const k1 = inv * sn;
    ax[id] = k0;
    bx[id] = k1;
    ex[id] = ox - 0.5 + k0 * (0.5 - ox - offX) + k1 * (0.5 - oy - offY);
    cy[id] = -k1;
    dy[id] = k0;
    ey[id] = oy - 0.5 - k1 * (0.5 - ox - offX) + k0 * (0.5 - oy - offY);
    bright[id] = b;
    const p = 0.45 * missing * (d <= 0 ? 1 : 1 - d);
    gone[id] = area[id]! <= 0.015 * Math.PI * imp.rx * imp.ry && rng.random() < p ? 1 : 0;
  }

  // Shards: inverse-map each pixel through its shard's affine transform and
  // bilinear-sample; missing shards are DARK with low-frequency brightness.
  // Walking label runs means the shard's constants live in locals and only
  // the sample coordinates advance per pixel.
  const data = o.data;
  for (let r = 0; r < runId.length; r++) {
    const id = runId[r]!;
    const s = runStart[r]!;
    const e = runEnd[r]!;
    const py = (s / w) | 0;
    let px = s - py * w;
    if (gone[id] === 1) {
      const ny = py * FILL_NOISE;
      for (let i = s; i < e; i++, px++) {
        let k = 1 + 0.04 * (2 * valueNoise(px * FILL_NOISE, ny, fillSeed) - 1);
        const top = py === 0 || labels[i - w] !== id;
        const left = px === 0 || labels[i - 1] !== id;
        const below = py < maxY && labels[i + w] !== id;
        const right = px < maxX && labels[i + 1] !== id;
        // 2 px darker rim inside the hole
        if (top || left || below || right || (px >= 2 && labels[i - 2] !== id) || (px < w - 2 && labels[i + 2] !== id) || (py >= 2 && labels[i - 2 * w] !== id) || (py < h - 2 && labels[i + 2 * w] !== id)) k *= 0.8;
        let cr = dr * k;
        let cg = dg * k;
        let cb = db * k;
        // 1 px light catch on the hole's top/left edge
        if (top || left) {
          cr += (WHITE - cr) * 0.25;
          cg += (WHITE - cg) * 0.25;
          cb += (WHITE - cb) * 0.25;
        }
        const p = i * 4;
        data[p] = cr;
        data[p + 1] = cg;
        data[p + 2] = cb;
      }
      continue;
    }
    const cAx = ax[id]!;
    const cBx = bx[id]!;
    const cEx = ex[id]!;
    const cCy = cy[id]!;
    const cDy = dy[id]!;
    const cEy = ey[id]!;
    const cBright = bright[id]!;
    let sx = cAx * px + cBx * py + cEx;
    let sy = cCy * px + cDy * py + cEy;
    for (let i = s; i < e; i++, px++, sx += cAx, sy += cCy) {
      let lx = sx;
      let ly = sy;
      if (lx < 0) lx = 0;
      else if (lx > maxX) lx = maxX;
      if (ly < 0) ly = 0;
      else if (ly > maxY) ly = maxY;
      const ix = lx | 0;
      const iy = ly | 0;
      const tx = lx - ix;
      const ty = ly - iy;
      const ix1 = ix < maxX ? ix + 1 : ix;
      const iy1 = iy < maxY ? iy + 1 : iy;
      const q00 = (iy * w + ix) * 4;
      const q10 = q00 + (ix1 - ix) * 4;
      const q01 = (iy1 * w + ix) * 4;
      const q11 = q01 + (ix1 - ix) * 4;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const p = i * 4;
      data[p] = (src[q00]! * w00 + src[q10]! * w10 + src[q01]! * w01 + src[q11]! * w11) * cBright;
      data[p + 1] = (src[q00 + 1]! * w00 + src[q10 + 1]! * w10 + src[q01 + 1]! * w01 + src[q11 + 1]! * w11) * cBright;
      data[p + 2] = (src[q00 + 2]! * w00 + src[q10 + 2]! * w10 + src[q01 + 2]! * w01 + src[q11 + 2]! * w11) * cBright;
    }
  }

  // Cracks on the collected label boundaries: a light line, then a dark line
  // 1 px down-right. Each pair gets its own seeded alpha; the dense zone is
  // toned down so it does not turn into a white mesh.
  const lw = Math.max(1, Math.round(Math.max(w, h) / 1500));
  const rad = lw / 2;
  const span = Math.ceil(rad + 0.5);
  const offs: number[] = [];
  const covs: number[] = [];
  for (let k = -span; k <= span; k++) {
    const cov = clamp01(rad + 0.5 - Math.abs(k - 0.5));
    if (cov > 0) {
      offs.push(k);
      covs.push(cov);
    }
  }
  const no = offs.length;
  for (let e = 0; e < edges.length; e++) {
    const v = edges[e]!;
    const i = v >>> 1;
    const py = (i / w) | 0;
    const px = i - py * w;
    const id = labels[i]!;
    const isBelow = (v & 1) === 1;
    const nb = isBelow ? labels[i + w]! : labels[i + 1]!;
    const dense = dist[id]! <= 0 && dist[nb]! <= 0;
    const al = (1 - 0.5 * Math.max(dist[id]!, dist[nb]!)) * pairTone(id, nb) * (dense ? 0.6 : 1);
    if (isBelow) {
      for (let j = 0; j < no; j++) {
        const yy = py + offs[j]!;
        if (yy >= 0 && yy < h) tone(data, (yy * w + px) * 4, covs[j]! * al, true);
      }
      const hcol = px + 1;
      if (hcol < w) {
        for (let j = 0; j < no; j++) {
          const yy = py + offs[j]! + 1;
          if (yy >= 0 && yy < h) tone(data, (yy * w + hcol) * 4, covs[j]! * al, false);
        }
      }
    } else {
      const row = py * w;
      for (let j = 0; j < no; j++) {
        const xx = px + offs[j]!;
        if (xx >= 0 && xx < w) tone(data, (row + xx) * 4, covs[j]! * al, true);
      }
      if (py < maxY) {
        const row1 = row + w;
        for (let j = 0; j < no; j++) {
          const xx = px + offs[j]! + 1;
          if (xx >= 0 && xx < w) tone(data, (row1 + xx) * 4, covs[j]! * al, false);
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
