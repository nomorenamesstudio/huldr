import type { Img, Rect } from '../img.ts';
import { hashSeed, Rng } from '../rng.ts';
import { eraseAnalog } from '../analog/apply.ts';
import { valueNoise } from '../analog/noise.ts';
import { coreOf } from './geometry.ts';
import { MAX_SCALE, MCU, MELT_DEFAULTS, type Core, type MeltSettings, type Region, type Settings } from '../types.ts';

/** Tuning constants (the look is tuned by eye, plan Task 4). */
const REACH_HEIGHT = 1.5; // max Reach lift, in box heights
const DRIP_MIN = 0.25; // Drip never 0: the box always runs a little
const DRIP_SPAN = 1.75; // added by Drip 1
const PULL_MIN = 0.5; // block pull per pass, in B
const PULL_SPAN = 1.5; // added by the column's noise
const NOISE_DEPTH = 0.35; // column frequency for the ragged front
const NOISE_PULL = 0.5; // column frequency for the downward pull
const NOISE_WOBBLE = 0.7; // block-row frequency for the sideways wobble
const WEAR_SHIFT = 6; // each move pulls a pixel 1/2^WEAR_SHIFT toward its block mean (light wear)
const WEAR_KEEP = (1 << WEAR_SHIFT) - 1;
const WEAR_HALF = 1 << (WEAR_SHIFT - 1);
const WEAR_DRIFT = 1; // max per-channel colour drift per move
const PASS_MIN = 10;
const PASS_MAX = 30;

type Column = {
  index: number;
  x0: number;
  x1: number;
  zoneTop: number;
  front: number;
  pull: number;
};

type MeltCore = { c: Core; seed: number; columns: Column[]; bbox: Rect };

/** Trust boundary: Melt settings arrive over the worker protocol. Numbers clamped
 *  to [0,1], non-finite/missing -> default (same shape as sanitizeAnalog). */
export function sanitizeMelt(m: unknown): MeltSettings {
  const o = m !== null && typeof m === 'object' ? (m as Record<string, unknown>) : {};
  const num = (key: keyof MeltSettings): number => {
    const v = o[key];
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : MELT_DEFAULTS[key];
  };
  return { reach: num('reach'), drip: num('drip'), wobble: num('wobble') };
}

/** Plan each column of a core: the hidden block span, its Reach lift, its ragged
 *  Drip front and its constant downward pull. */
function planCore(c: Core, seed: number, m: MeltSettings, W: number, H: number, B: number): MeltCore {
  const cols = Math.ceil((c.core.x1 - c.core.x0) / B);
  const rows = Math.ceil((c.core.y1 - c.core.y0) / B);
  const columns: Column[] = [];
  let top = H;
  let bottom = 0;
  for (let i = 0; i < cols; i++) {
    let first = -1;
    let last = -1;
    if (c.hide === null) {
      first = c.core.y0;
      last = c.core.y1;
    } else {
      for (let j = 0; j < rows; j++) {
        if (c.hide[j * cols + i] === 0) continue;
        if (first < 0) first = c.core.y0 + j * B;
        last = Math.min(c.core.y1, c.core.y0 + (j + 1) * B);
      }
    }
    if (first < 0) continue; // an empty painted column never melts
    const lift = Math.round((m.reach * REACH_HEIGHT * c.h) / B) * B;
    const zoneTop = Math.max(0, first - lift);
    const depth = c.h * (DRIP_MIN + DRIP_SPAN * m.drip) * (0.5 + 0.5 * valueNoise(i * NOISE_DEPTH, 0, seed));
    const front = Math.min(H, last + Math.round(depth));
    const pull = Math.max(1, Math.round(B * (PULL_MIN + PULL_SPAN * valueNoise(i * NOISE_PULL, 1, seed))));
    columns.push({ index: i, x0: c.core.x0 + i * B, x1: Math.min(c.core.x1, c.core.x0 + (i + 1) * B), zoneTop, front, pull });
    if (zoneTop < top) top = zoneTop;
    if (front > bottom) bottom = front;
  }
  return { c, seed, columns, bbox: { x0: c.core.x0, y0: top, x1: c.core.x1, y1: bottom } };
}

/** Copy a buffer rect into `out` (buffer-local coordinates via br). */
function writeBack(out: Img, buf: Uint8ClampedArray, br: Rect, r: Rect, W: number): void {
  const bw = br.x1 - br.x0;
  const run = (r.x1 - r.x0) * 4;
  for (let y = r.y0; y < r.y1; y++) {
    const src = ((y - br.y0) * bw + (r.x0 - br.x0)) * 4;
    const dst = (y * W + r.x0) * 4;
    out.data.set(buf.subarray(src, src + run), dst);
  }
}

/**
 * Melt: a downward datamosh. Every box is wiped first (privacy: a Reach that
 * enters another box drags only wiped pixels), then each box's B-px blocks are
 * dragged down over seeded per-column pulls, building repeated texture, with
 * per-move wear and a per-column ragged front. In place; returns the union of
 * every melt zone, or null when no region hides anything.
 */
export function applyMelt(out: Img, regions: Region[], s: Settings): Rect | null {
  const W = out.width;
  const H = out.height;
  const scale = Math.max(1, Math.min(MAX_SCALE, Math.round(s.scale) || 1));
  const B = MCU * scale;
  const m = sanitizeMelt(s.melt);
  const sorted = [...regions].sort((a, b) => a.id - b.id);

  // 1. wipe every box before any melting, so a zone reaching into another box
  //    can only ever drag wiped pixels
  const cores: MeltCore[] = [];
  for (const region of sorted) {
    const c = coreOf(region, W, H, B);
    if (c === null) continue;
    const seed = region.seed ?? hashSeed(s.seed, region.id);
    eraseAnalog(out, c, c.core, new Rng(seed));
    cores.push(planCore(c, seed, m, W, H, B));
  }
  if (cores.length === 0) return null;

  // 2. one pass count for the whole photo, from its tallest zone and mean pull
  let maxHeight = 0;
  let pullSum = 0;
  let columnCount = 0;
  for (const mc of cores)
    for (const col of mc.columns) {
      maxHeight = Math.max(maxHeight, col.front - col.zoneTop);
      pullSum += col.pull;
      columnCount++;
    }
  if (columnCount === 0) return null;
  const passes = Math.max(PASS_MIN, Math.min(PASS_MAX, Math.round(maxHeight / (pullSum / columnCount))));

  let union: Rect | null = null;
  for (const mc of cores) {
    const { c, seed, columns, bbox } = mc;
    if (columns.length === 0) continue;
    // read margin: a block at the zone top may read up to one max pull above it,
    // and wobble may push a block sideways by up to half a block
    const pullMax = Math.ceil(B * (PULL_MIN + PULL_SPAN));
    const wobbleMax = Math.ceil(B / 2);
    const br: Rect = {
      x0: Math.max(0, bbox.x0 - wobbleMax),
      y0: Math.max(0, bbox.y0 - pullMax),
      x1: Math.min(W, bbox.x1 + wobbleMax),
      y1: Math.min(H, bbox.y1),
    };
    const bw = br.x1 - br.x0;
    const bh = br.y1 - br.y0;
    if (bw <= 0 || bh <= 0) continue;

    // double buffer, seeded from the wiped image
    let read = new Uint8ClampedArray(bw * bh * 4);
    let write = new Uint8ClampedArray(bw * bh * 4);
    for (let y = 0; y < bh; y++) {
      const src = ((br.y0 + y) * W + br.x0) * 4;
      read.set(out.data.subarray(src, src + bw * 4), y * bw * 4);
    }
    write.set(read);

    const wear = new Rng(seed ^ 0x9e3779b9);
    for (let pass = 0; pass < passes; pass++) {
      for (const col of columns) {
        const cw = col.x1 - col.x0;
        for (let y = col.zoneTop; y < col.front; y += B) {
          const chh = Math.min(B, col.front - y);
          const row = (y - c.core.y0) / B;
          const wob = Math.round((valueNoise(col.index, row * NOISE_WOBBLE, seed ^ pass) * 2 - 1) * m.wobble * B / 2);
          // source clamped into the image, so edges never read out of range
          const sx = Math.max(0, Math.min(W - cw, col.x0 + wob));
          const sy = Math.max(0, Math.min(H - chh, y - col.pull));
          const sxl = sx - br.x0;
          const syl = sy - br.y0;

          // integer block mean: the wear's detail loss
          let mr = 0;
          let mg = 0;
          let mb = 0;
          for (let yy = 0; yy < chh; yy++) {
            let p = ((syl + yy) * bw + sxl) * 4;
            for (let xx = 0; xx < cw; xx++) {
              mr += read[p];
              mg += read[p + 1];
              mb += read[p + 2];
              p += 4;
            }
          }
          const n = cw * chh;
          mr = Math.round(mr / n);
          mg = Math.round(mg / n);
          mb = Math.round(mb / n);
          const dr = wear.randint(-WEAR_DRIFT, WEAR_DRIFT);
          const dg = wear.randint(-WEAR_DRIFT, WEAR_DRIFT);
          const db = wear.randint(-WEAR_DRIFT, WEAR_DRIFT);

          // move the block down by this column's pull; hard B-px edges stay hard
          for (let yy = 0; yy < chh; yy++) {
            let src = ((syl + yy) * bw + sxl) * 4;
            let dst = (((y - br.y0) + yy) * bw + (col.x0 - br.x0)) * 4;
            for (let xx = 0; xx < cw; xx++) {
              write[dst] = ((WEAR_KEEP * read[src] + mr + WEAR_HALF) >> WEAR_SHIFT) + dr;
              write[dst + 1] = ((WEAR_KEEP * read[src + 1] + mg + WEAR_HALF) >> WEAR_SHIFT) + dg;
              write[dst + 2] = ((WEAR_KEEP * read[src + 2] + mb + WEAR_HALF) >> WEAR_SHIFT) + db;
              write[dst + 3] = read[src + 3];
              src += 4;
              dst += 4;
            }
          }
        }
      }
      const swap = read;
      read = write;
      write = swap;
    }

    writeBack(out, read, br, bbox, W);
    union = union === null ? { ...bbox } : {
      x0: Math.min(union.x0, bbox.x0),
      y0: Math.min(union.y0, bbox.y0),
      x1: Math.max(union.x1, bbox.x1),
      y1: Math.max(union.y1, bbox.y1),
    };
  }
  return union;
}
