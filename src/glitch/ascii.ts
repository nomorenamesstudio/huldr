import type { Img, Rect } from '../img.ts';
import { hashSeed, Rng } from '../rng.ts';
import { eraseAnalog } from '../analog/apply.ts';
import { ASCII_DEFAULTS, MCU, type AsciiChars, type AsciiSettings, type Core, type Region, type Settings } from '../types.ts';
import { coreOf } from './geometry.ts';
import { haloOf } from './halo.ts';
import { GLYPHS } from './font.ts';

type RGB = [number, number, number];

const BLACK: RGB = [0, 0, 0];
const LIGHT_INK: RGB = [235, 230, 210]; // warm near-white, as in the prototype
const DARK_INK: RGB = [25, 23, 20];

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lum = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

/** Trust boundary: ASCII settings arrive over the worker protocol. Numbers are
 *  clamped to [0,1] (non-finite/missing -> default); discrete words snap to the
 *  known values (anything else -> default), like sanitizeDither. */
export function sanitizeAscii(x: unknown): AsciiSettings {
  const o = x !== null && typeof x === 'object' ? (x as Record<string, unknown>) : {};
  const num = (key: 'size' | 'overflow' | 'ragged' | 'shape'): number => {
    const v = o[key];
    return typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, 1) : ASCII_DEFAULTS[key];
  };
  const ink = o.ink === 'colour' ? 'colour' : 'light';
  const ground = o.ground === 'photo' ? 'photo' : 'black';
  const chars: AsciiChars = o.chars === 'numbers' || o.chars === 'binary' || o.chars === 'kana' ? o.chars : 'symbols';
  return { size: num('size'), ink, ground, chars, overflow: num('overflow'), ragged: num('ragged'), shape: num('shape') };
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

/** Ink colour for a cell: near-white on a dark ground, near-black on a bright
 *  one; 'colour' lifts the cell's own tint away from the ground instead. */
function inkOf(m: RGB, a: AsciiSettings): RGB {
  const light = a.ground === 'black' || lum(m) <= 128;
  if (a.ink === 'light') return light ? LIGHT_INK : DARK_INK;
  const mc = Math.max(m[0], m[1], m[2], 1);
  const lift = (light ? 215 : 55) / mc;
  return [Math.min(255, m[0] * lift), Math.min(255, m[1] * lift), Math.min(255, m[2] * lift)];
}

/**
 * Paint a colour over part of a cell. Hidden pixels are always opaque (a box
 * never has holes); faded pixels blend by their halo strength, and a dropped
 * cell paints only the hidden pixels.
 */
function paint(out: Img, x0: number, y0: number, x1: number, y1: number, rect: Rect, rw: number, strength: Float32Array, keep: boolean, c: RGB): void {
  const ax0 = Math.max(x0, rect.x0, 0);
  const ay0 = Math.max(y0, rect.y0, 0);
  const ax1 = Math.min(x1, rect.x1, out.width);
  const ay1 = Math.min(y1, rect.y1, out.height);
  for (let y = ay0; y < ay1; y++) {
    const row = (y - rect.y0) * rw - rect.x0;
    for (let x = ax0; x < ax1; x++) {
      const s = strength[row + x];
      const a = s >= 1 ? 1 : keep ? s : 0;
      if (a <= 0) continue;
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
 * ASCII: the box becomes a grid of characters picked by cell brightness, with
 * the same ragged overflow as Dither. Every box is wiped first (privacy: only
 * wiped box pixels or the visible photo feed a cell). Per region in id order,
 * the glyph set's cell size follows the region height, glyphs scale to the cell
 * by nearest neighbour, and cells are painted over the shared halo.
 * In place; returns the union of halo rects, or null when no region hides anything.
 */
export function applyAscii(out: Img, regions: Region[], s: Settings): Rect | null {
  const W = out.width;
  const H = out.height;
  const a = sanitizeAscii(s.ascii);
  const sorted = [...regions].sort((x, y) => x.id - y.id);

  // 1. wipe every box before any drawing, like Melt, Analog and Dither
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
    const rect = asciiCore(out, c, seed, a);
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

/** Draw one wiped core over its halo; returns the halo rect it may write. */
function asciiCore(out: Img, c: Core, seed: number, a: AsciiSettings): Rect | null {
  const W = out.width;
  const H = out.height;
  const { strength, rect } = haloOf(c, W, H, a.overflow, a.ragged, seed, a.shape);
  const rw = rect.x1 - rect.x0;
  if (rw <= 0 || rect.y1 - rect.y0 <= 0) return null;

  // design: rows per box height from 16 at Size 0 to 5 at Size 1; cell height
  // never below 1 px, and the cell width follows the active set's glyph aspect
  const glyphs = GLYPHS[a.chars];
  const probe = glyphs[0];
  if (probe === undefined || probe.w < 1 || probe.h < 1) return null;
  const rows = Math.max(1, Math.round(lerp(16, 5, a.size)));
  const ch = Math.max(1, Math.round(c.h / rows));
  const cw = Math.max(1, Math.round((ch * probe.w) / probe.h));

  // nearest-neighbour glyph sampling, shared by every cell in this region; a
  // 1 px inset keeps adjacent characters from merging into long bars
  const gw = Math.max(1, cw - 2);
  const gh = Math.max(1, ch - 2);
  const ox = (cw - gw) >> 1;
  const oy = (ch - gh) >> 1;
  const mapX = new Int32Array(gw);
  for (let x = 0; x < gw; x++) mapX[x] = Math.floor((x * probe.w) / gw);
  const mapY = new Int32Array(gh);
  for (let y = 0; y < gh; y++) mapY[y] = Math.floor((y * probe.h) / gh);

  const gx0 = Math.floor(rect.x0 / cw);
  const gx1 = Math.ceil(rect.x1 / cw);
  const gy0 = Math.floor(rect.y0 / ch);
  const gy1 = Math.ceil(rect.y1 / ch);

  for (let gy = gy0; gy < gy1; gy++) {
    for (let gx = gx0; gx < gx1; gx++) {
      const x0 = gx * cw;
      const y0 = gy * ch;
      const x1 = x0 + cw;
      const y1 = y0 + ch;
      const cx = clamp(x0 + (cw >> 1), rect.x0, rect.x1 - 1);
      const cy = clamp(y0 + (ch >> 1), rect.y0, rect.y1 - 1);
      const q = strength[(cy - rect.y0) * rw + cx - rect.x0];
      if (q <= 0) continue;
      const keep = q >= 1 || q > speck(seed ^ 0x6c8e9cf5, gx, gy);
      const m = cellMean(out, x0, y0, x1, y1);
      if (m === null) continue;

      // ground, unless the photo shows through this cell
      if (a.ground === 'black') paint(out, x0, y0, x1, y1, rect, rw, strength, keep, BLACK);
      if (!keep) continue;

      const g = glyphs[Math.min(glyphs.length - 1, Math.round((lum(m) / 255) * (glyphs.length - 1)))]!;
      const ink = inkOf(m, a);
      const ax0 = Math.max(x0 + ox, rect.x0, 0);
      const ay0 = Math.max(y0 + oy, rect.y0, 0);
      const ax1 = Math.min(x0 + ox + gw, rect.x1, W);
      const ay1 = Math.min(y0 + oy + gh, rect.y1, H);
      for (let y = ay0; y < ay1; y++) {
        const gRow = mapY[y - y0 - oy] * g.w;
        const row = (y - rect.y0) * rw - rect.x0;
        for (let x = ax0; x < ax1; x++) {
          if (g.bits[gRow + mapX[x - x0 - ox]] !== 1) continue;
          const st = strength[row + x];
          if (st <= 0) continue;
          const p = (y * W + x) * 4;
          const alpha = st >= 1 ? 1 : st;
          if (alpha >= 1) {
            out.data[p] = ink[0];
            out.data[p + 1] = ink[1];
            out.data[p + 2] = ink[2];
          } else {
            out.data[p] = out.data[p] * (1 - alpha) + ink[0] * alpha;
            out.data[p + 1] = out.data[p + 1] * (1 - alpha) + ink[1] * alpha;
            out.data[p + 2] = out.data[p + 2] * (1 - alpha) + ink[2] * alpha;
          }
        }
      }
    }
  }
  return rect;
}
