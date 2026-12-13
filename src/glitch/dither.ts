import type { Img, Rect } from '../img.ts';
import { hashSeed, Rng } from '../rng.ts';
import { eraseAnalog } from '../analog/apply.ts';
import { DITHER_DEFAULTS, MCU, type Core, type DitherSettings, type Region, type Settings } from '../types.ts';
import { coreOf } from './geometry.ts';
import { haloOf } from './halo.ts';

type RGB = [number, number, number];

const BLACK: RGB = [0, 0, 0];
const WHITE: RGB = [255, 255, 255];
const BAYER = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
];

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lum = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

/** Trust boundary: Dither settings arrive over the worker protocol. Numbers are
 *  clamped to [0,1] (non-finite/missing -> default); discrete words snap to the
 *  known values (anything else -> default), like sanitizeAnalog. */
export function sanitizeDither(x: unknown): DitherSettings {
  const o = x !== null && typeof x === 'object' ? (x as Record<string, unknown>) : {};
  const num = (key: 'size' | 'overflow' | 'ragged' | 'shape'): number => {
    const v = o[key];
    return typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : DITHER_DEFAULTS[key];
  };
  const palette = o.palette === '4' || o.palette === '8' ? o.palette : 'bw';
  const pattern = o.pattern === 'diffuse' ? 'diffuse' : 'grid';
  return { size: num('size'), palette, pattern, overflow: num('overflow'), ragged: num('ragged'), shape: num('shape') };
}

/** Per-cell speckle threshold in [0,1): a fixed function of the seed and cell. */
function speck(seed: number, x: number, y: number): number {
  let h = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2f);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Mean RGB over a cell clipped to the image, or null when it covers nothing. */
function cellMean(img: Img, x0: number, y0: number, x1: number, y1: number): RGB | null {
  const cx0 = clamp(x0, 0, img.width);
  const cx1 = clamp(x1, 0, img.width);
  const cy0 = clamp(y0, 0, img.height);
  const cy1 = clamp(y1, 0, img.height);
  if (cx1 <= cx0 || cy1 <= cy0) return null;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = cy0; y < cy1; y++) {
    for (let x = cx0; x < cx1; x++) {
      const p = (y * img.width + x) * 4;
      r += img.data[p];
      g += img.data[p + 1];
      b += img.data[p + 2];
      n++;
    }
  }
  return [r / n, g / n, b / n];
}

/**
 * k-means palette over the ring around the box (design: "median cut or k-means
 * over the ring"). Deterministic for a given seed and image. Entries are pushed
 * apart from their mean so the dither texture reads at the dot size.
 */
function paletteOf(img: Img, k: number, rng: Rng, outer: Rect, inner: Rect): RGB[] {
  const pts: RGB[] = [];
  const x0 = Math.max(0, outer.x0);
  const x1 = Math.min(img.width, outer.x1);
  const y0 = Math.max(0, outer.y0);
  const y1 = Math.min(img.height, outer.y1);
  for (let y = y0; y < y1; y += 11) {
    for (let x = x0; x < x1; x += 11) {
      if (x >= inner.x0 && x < inner.x1 && y >= inner.y0 && y < inner.y1) continue;
      const p = (y * img.width + x) * 4;
      pts.push([img.data[p], img.data[p + 1], img.data[p + 2]]);
    }
  }
  if (pts.length === 0) {
    const grey: RGB[] = [];
    for (let i = 0; i < k; i++) {
      const v = Math.round((i / (k - 1)) * 255);
      grey.push([v, v, v]);
    }
    return grey;
  }
  const centers: RGB[] = [pts[rng.randrange(pts.length)]];
  while (centers.length < k) {
    let best = 0;
    let bestD = -1;
    for (let i = 0; i < 300; i++) {
      const c = pts[rng.randrange(pts.length)];
      let d = Infinity;
      for (const q of centers) d = Math.min(d, (c[0] - q[0]) ** 2 + (c[1] - q[1]) ** 2 + (c[2] - q[2]) ** 2);
      if (d > bestD) {
        bestD = d;
        best = rng.randrange(pts.length);
      }
    }
    centers.push(pts[best]);
  }
  const sums = centers.map(() => [0, 0, 0, 0]);
  for (let pass = 0; pass < 8; pass++) {
    for (const s of sums) s.fill(0);
    for (const c of pts) {
      let bi = 0;
      let bd = Infinity;
      for (let i = 0; i < centers.length; i++) {
        const q = centers[i];
        const d = (c[0] - q[0]) ** 2 + (c[1] - q[1]) ** 2 + (c[2] - q[2]) ** 2;
        if (d < bd) {
          bd = d;
          bi = i;
        }
      }
      const s = sums[bi];
      s[0] += c[0];
      s[1] += c[1];
      s[2] += c[2];
      s[3]++;
    }
    for (let i = 0; i < centers.length; i++) {
      const s = sums[i];
      if (s[3] > 0) centers[i] = [Math.round(s[0] / s[3]), Math.round(s[1] / s[3]), Math.round(s[2] / s[3])];
    }
  }
  const mean: RGB = [0, 0, 0];
  for (const c of centers) for (let i = 0; i < 3; i++) mean[i] += c[i] / centers.length;
  const pop = k <= 4 ? 1.35 : 1.5;
  return centers.map((c) => c.map((v, i) => Math.round(clamp(mean[i] + (v - mean[i]) * pop, 0, 255))) as RGB);
}

function nearest(pal: RGB[], r: number, g: number, b: number): RGB {
  let bi = 0;
  let bd = Infinity;
  for (let i = 0; i < pal.length; i++) {
    const d = (r - pal[i][0]) ** 2 + (g - pal[i][1]) ** 2 + (b - pal[i][2]) ** 2;
    if (d < bd) {
      bd = d;
      bi = i;
    }
  }
  return pal[bi];
}

/** Add a Floyd–Steinberg share to the neighbour cell, or drop it at the halo edge. */
function spread(err: Float32Array, gw: number, gx: number, gy: number, gx0: number, gy0: number, gx1: number, gy1: number, ox: number, oy: number, f: number, v: number): void {
  const nx = gx + ox;
  const ny = gy + oy;
  if (nx < gx0 || nx >= gx1 || ny < gy0 || ny >= gy1) return;
  err[(ny - gy0) * gw + nx - gx0] += v * f;
}

/**
 * Paint one dot cell. Hidden pixels are always fully painted (a box never has
 * holes); faded pixels are painted only when the cell's centre beat the seeded
 * threshold, at an alpha equal to that strength — dot-sized speckle, not dust.
 */
function paint(out: Img, cell: Rect, rect: Rect, rw: number, strength: Float32Array, q: number, keep: boolean, c: RGB): void {
  const x0 = Math.max(cell.x0, rect.x0, 0);
  const y0 = Math.max(cell.y0, rect.y0, 0);
  const x1 = Math.min(cell.x1, rect.x1, out.width);
  const y1 = Math.min(cell.y1, rect.y1, out.height);
  for (let y = y0; y < y1; y++) {
    const row = (y - rect.y0) * rw - rect.x0;
    for (let x = x0; x < x1; x++) {
      const s = strength[row + x];
      const a = s >= 1 ? 1 : keep ? q : 0;
      if (a === 0) continue;
      const p = (y * out.width + x) * 4;
      if (a >= 1) {
        out.data[p] = c[0];
        out.data[p + 1] = c[1];
        out.data[p + 2] = c[2];
      } else {
        out.data[p] = out.data[p] * (1 - a) + c[0] * a;
        out.data[p + 1] = out.data[p + 1] * (1 - a) + c[1] * a;
        out.data[p + 2] = out.data[p + 2] * (1 - a) + c[2] * a;
      }
    }
  }
}

/**
 * Dither: the box becomes a dot pattern that spreads past it into the photo.
 * Every box is wiped first (privacy: the overflow only reads wiped box pixels or
 * the visible photo). Per region in id order, dot cells are sampled from the
 * current output, quantised to black/white or a photo palette by ordered Bayer
 * ('grid') or Floyd–Steinberg ('diffuse'), and painted over the shared halo.
 * In place; returns the union of halo rects, or null when no region hides anything.
 */
export function applyDither(out: Img, regions: Region[], s: Settings): Rect | null {
  const W = out.width;
  const H = out.height;
  const d = sanitizeDither(s.dither);
  const sorted = [...regions].sort((a, b) => a.id - b.id);

  // 1. wipe every box before any drawing, like Melt and Analog
  const cores: { c: Core; seed: number }[] = [];
  for (const region of sorted) {
    const c = coreOf(region, W, H, MCU);
    if (c === null) continue;
    const seed = region.seed ?? hashSeed(s.seed, region.id);
    eraseAnalog(out, c, c.core, new Rng(seed));
    cores.push({ c, seed });
  }
  if (cores.length === 0) return null;

  let union: Rect | null = null;
  for (const { c, seed } of cores) {
    const rect = ditherCore(out, c, seed, d);
    if (rect === null) continue;
    union = union === null ? rect : {
      x0: Math.min(union.x0, rect.x0),
      y0: Math.min(union.y0, rect.y0),
      x1: Math.max(union.x1, rect.x1),
      y1: Math.max(union.y1, rect.y1),
    };
  }
  return union;
}

/** Dither one wiped core over its halo; returns the halo rect it may write. */
function ditherCore(out: Img, c: Core, seed: number, d: DitherSettings): Rect | null {
  const W = out.width;
  const H = out.height;
  const { strength, rect } = haloOf(c, W, H, d.overflow, d.ragged, seed, d.shape);
  const rw = rect.x1 - rect.x0;
  if (rw <= 0 || rect.y1 - rect.y0 <= 0) return null;

  // design: dot = box height/60 at Size 0 .. box height/12 at Size 1, never below 1 px
  const dot = Math.max(1, Math.round(c.h / lerp(60, 12, d.size)));

  const k = d.palette === 'bw' ? 0 : d.palette === '4' ? 4 : 8;
  const pad = Math.round(Math.max(c.w, c.h) * 0.6);
  const ring: Rect = { x0: c.core.x0 - pad, y0: c.core.y0 - pad, x1: c.core.x1 + pad, y1: c.core.y1 + pad };
  const pal = k === 0 ? [BLACK, WHITE] : paletteOf(out, k, new Rng(seed ^ 0x51ed270b), ring, c.core);

  const gx0 = Math.floor(rect.x0 / dot);
  const gx1 = Math.ceil(rect.x1 / dot);
  const gy0 = Math.floor(rect.y0 / dot);
  const gy1 = Math.ceil(rect.y1 / dot);
  const gw = gx1 - gx0;
  const fs = d.pattern === 'diffuse';
  const errR = fs ? new Float32Array(gw * (gy1 - gy0)) : null;
  const errG = fs ? new Float32Array(gw * (gy1 - gy0)) : null;
  const errB = fs ? new Float32Array(gw * (gy1 - gy0)) : null;

  for (let gy = gy0; gy < gy1; gy++) {
    for (let gx = gx0; gx < gx1; gx++) {
      const cell: Rect = { x0: gx * dot, y0: gy * dot, x1: gx * dot + dot, y1: gy * dot + dot };
      const m = cellMean(out, cell.x0, cell.y0, cell.x1, cell.y1);
      if (m === null) continue;
      const cx = clamp(cell.x0 + (dot >> 1), rect.x0, rect.x1 - 1);
      const cy = clamp(cell.y0 + (dot >> 1), rect.y0, rect.y1 - 1);
      const q = strength[(cy - rect.y0) * rw + cx - rect.x0];
      const keep = q >= 1 || q > speck(seed ^ 0x6c8e9cf5, gx, gy);
      const bayer = (BAYER[(gy & 7) * 8 + (gx & 7)] + 0.5) / 64;
      let col: RGB;
      if (k === 0) {
        if (!fs) {
          col = lum(m) > bayer * 255 ? WHITE : BLACK;
        } else {
          const e = (gy - gy0) * gw + gx - gx0;
          const v = lum(m) + errR![e];
          errR![e] = 0;
          const on = v > 128;
          col = on ? WHITE : BLACK;
          const err = v - (on ? 255 : 0);
          spread(errR!, gw, gx, gy, gx0, gy0, gx1, gy1, 1, 0, 7 / 16, err);
          spread(errR!, gw, gx, gy, gx0, gy0, gx1, gy1, -1, 1, 3 / 16, err);
          spread(errR!, gw, gx, gy, gx0, gy0, gx1, gy1, 0, 1, 5 / 16, err);
          spread(errR!, gw, gx, gy, gx0, gy0, gx1, gy1, 1, 1, 1 / 16, err);
        }
      } else if (!fs) {
        const spread = 80;
        col = nearest(pal, m[0] + (bayer - 0.5) * spread, m[1] + (bayer - 0.5) * spread, m[2] + (bayer - 0.5) * spread);
      } else {
        const e = (gy - gy0) * gw + gx - gx0;
        const r = m[0] + errR![e];
        const g = m[1] + errG![e];
        const b = m[2] + errB![e];
        col = nearest(pal, r, g, b);
        spread(errR!, gw, gx, gy, gx0, gy0, gx1, gy1, 1, 0, 7 / 16, r - col[0]);
        spread(errG!, gw, gx, gy, gx0, gy0, gx1, gy1, 1, 0, 7 / 16, g - col[1]);
        spread(errB!, gw, gx, gy, gx0, gy0, gx1, gy1, 1, 0, 7 / 16, b - col[2]);
        spread(errR!, gw, gx, gy, gx0, gy0, gx1, gy1, -1, 1, 3 / 16, r - col[0]);
        spread(errG!, gw, gx, gy, gx0, gy0, gx1, gy1, -1, 1, 3 / 16, g - col[1]);
        spread(errB!, gw, gx, gy, gx0, gy0, gx1, gy1, -1, 1, 3 / 16, b - col[2]);
        spread(errR!, gw, gx, gy, gx0, gy0, gx1, gy1, 0, 1, 5 / 16, r - col[0]);
        spread(errG!, gw, gx, gy, gx0, gy0, gx1, gy1, 0, 1, 5 / 16, g - col[1]);
        spread(errB!, gw, gx, gy, gx0, gy0, gx1, gy1, 0, 1, 5 / 16, b - col[2]);
        spread(errR!, gw, gx, gy, gx0, gy0, gx1, gy1, 1, 1, 1 / 16, r - col[0]);
        spread(errG!, gw, gx, gy, gx0, gy0, gx1, gy1, 1, 1, 1 / 16, g - col[1]);
        spread(errB!, gw, gx, gy, gx0, gy0, gx1, gy1, 1, 1, 1 / 16, b - col[2]);
      }
      paint(out, cell, rect, rw, strength, q, keep, col);
    }
  }
  return rect;
}
