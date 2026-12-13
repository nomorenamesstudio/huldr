import type { Img, Rect } from '../img.ts';
import { hashSeed, Rng } from '../rng.ts';
import { eraseAnalog } from '../analog/apply.ts';
import { valueNoise } from '../analog/noise.ts';
import { coreOf } from './geometry.ts';
import { MCU, MELT_DEFAULTS, type Core, type MeltSettings, type Region, type Settings } from '../types.ts';

/** Tuning constants (the look is tuned by eye, design section "Owner feedback after round 1"). */
const REACH_HEIGHT = 1.5; // max Reach lift, in box heights
const DRIP_MIN = 0.25; // Drip 0 still runs a little
const DRIP_SPAN = 3.75; // Drip 1 reaches about 4 box heights below the box
const DRIP_TAIL = 1.8; // > 1: most strands moderate, a good share far
const STRAND_MIN = 2; // px
const STRAND_MAX = 8; // px
const STRETCH_NOISE = 0.14; // x frequency of the smooth strand-scale pull
const STRETCH_FINE = 0.7; // x frequency of the fine pull jitter
const STRETCH_BASE = 0.78; // vertical source step per output row, before noise
const STRETCH_SPAN = 0.5;
const STRETCH_JITTER = 0.1;
const STRETCH_MIN = 0.22;
const STRETCH_MAX = 0.85;
const WOBBLE_PX = 16; // sideways sway at Wobble 1
const WOBBLE_X = 0.055; // sway frequency across x
const WOBBLE_Y = 0.022; // sway frequency down y
const WOBBLE_FINE = 2.5; // px of fine sway at Wobble 1
const DRIFT_MAX = 4; // max per-channel tint of a moved strand
const DRIFT_SPAN = 1; // travel, in box heights, for the tint to reach full strength
const PHASE_OFF = 14; // px of per-strand source-row offset (visible bands on smooth sources)
const DEPTH_NOISE = 0.33; // x frequency of the smooth taper depth field
const DEPTH_FINE = 1.1; // x frequency of its fine jitter
const START_NOISE = 0.25; // x frequency of the smooth top-edge field
const START_FINE = 0.9; // x frequency of its fine jitter
const SORT_MIN_RUN = 4; // px; shorter in-band stretches are left alone
const SORT_STAGGER = 0.9; // max per-strand sort-top offset at Sort 1, in box heights

/** Trust boundary: Melt settings arrive over the worker protocol. Numbers clamped
 *  to [0,1], non-finite/missing -> default (same shape as sanitizeAnalog). */
export function sanitizeMelt(m: unknown): MeltSettings {
  const o = m !== null && typeof m === 'object' ? (m as Record<string, unknown>) : {};
  const num = (key: keyof MeltSettings): number => {
    const v = o[key];
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : MELT_DEFAULTS[key];
  };
  return { reach: num('reach'), drip: num('drip'), wobble: num('wobble'), taper: num('taper'), sort: num('sort') };
}

/** Pixel-sort in-band vertical runs inside each melted column; no-op at Sort 0. */
function sortDrips(out: Img, x0: number, runTop: Int32Array, front: Int32Array, active: Uint8Array, w: number, sort: number): void {
  const W = out.width;
  const data = out.data;
  const band = Math.round(128 * sort);
  const lo = 128 - band;
  const hi = 128 + band;
  let maxSpan = 0;
  for (let x = 0; x < w; x++) if (active[x] && front[x] - runTop[x] > maxSpan) maxSpan = front[x] - runTop[x];
  if (maxSpan < SORT_MIN_RUN) return;
  const tmp = new Uint8ClampedArray(maxSpan * 4);
  const order = new Uint32Array(maxSpan);
  const counts = new Int32Array(256);
  const offsets = new Int32Array(256);
  for (let x = 0; x < w; x++) {
    if (!active[x]) continue;
    const ax = x0 + x;
    const end = front[x];
    let y = runTop[x];
    while (y < end) {
      let p = (y * W + ax) * 4;
      let l = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
      if (l < lo || l > hi) {
        y++;
        continue;
      }
      const runStart = y;
      while (y < end) {
        p = (y * W + ax) * 4;
        l = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
        if (l < lo || l > hi) break;
        y++;
      }
      const len = y - runStart;
      if (len < SORT_MIN_RUN) continue;
      counts.fill(0);
      for (let k = 0; k < len; k++) {
        const pp = ((runStart + k) * W + ax) * 4;
        const t = k * 4;
        tmp[t] = data[pp];
        tmp[t + 1] = data[pp + 1];
        tmp[t + 2] = data[pp + 2];
        tmp[t + 3] = data[pp + 3];
        counts[(tmp[t] * 77 + tmp[t + 1] * 150 + tmp[t + 2] * 29) >> 8]++;
      }
      let acc = 0;
      for (let i = 0; i < 256; i++) {
        offsets[i] = acc;
        acc += counts[i];
      }
      for (let k = 0; k < len; k++) {
        const t = k * 4;
        order[offsets[(tmp[t] * 77 + tmp[t + 1] * 150 + tmp[t + 2] * 29) >> 8]++] = k;
      }
      // ascending luminance: dark at the top, light at the bottom of the drip
      for (let k = 0; k < len; k++) {
        const s = order[k] * 4;
        const pp = ((runStart + k) * W + ax) * 4;
        data[pp] = tmp[s];
        data[pp + 1] = tmp[s + 1];
        data[pp + 2] = tmp[s + 2];
        data[pp + 3] = tmp[s + 3];
      }
    }
  }
}

/**
 * Melt: a downward datamosh in narrow strands. Every box is wiped first
 * (privacy: a Reach that enters another box drags only wiped pixels). Then each
 * box column is stretched down over a smooth, per-x pull and cut off at its own
 * heavy-tailed strand front, so long drips repeat source rows into vertical
 * streaks while the bottom becomes a fringe of thin tongues. No block cells:
 * the motion field is per pixel, not per B-px block. In place; returns the
 * union of every melt zone, or null when no region hides anything.
 */
export function applyMelt(out: Img, regions: Region[], s: Settings): Rect | null {
  const W = out.width;
  const H = out.height;
  const m = sanitizeMelt(s.melt);
  const sorted = [...regions].sort((a, b) => a.id - b.id);

  // 1. wipe every box before any melting, so a zone reaching into another box
  //    can only ever drag wiped pixels
  const cores: { c: Core; seed: number }[] = [];
  for (const region of sorted) {
    // always 16 px, like Analog: Block size must never grow what Melt wipes past what was drawn or painted
    const c = coreOf(region, W, H, MCU);
    if (c === null) continue;
    const seed = region.seed ?? hashSeed(s.seed, region.id);
    eraseAnalog(out, c, c.core, new Rng(seed));
    cores.push({ c, seed });
  }
  if (cores.length === 0) return null;

  let union: Rect | null = null;
  for (const { c, seed } of cores) {
    const rect = meltCore(out, c, seed, m);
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

/** Per-pixel melt one core; returns the zone bbox it wrote, or null. */
function meltCore(out: Img, c: Core, seed: number, m: MeltSettings): Rect | null {
  const W = out.width;
  const H = out.height;
  const w = c.core.x1 - c.core.x0;
  const h = c.core.y1 - c.core.y0;
  if (w <= 0 || h <= 0) return null;

  // 2. per-pixel hidden span: the drawn box (rect) or the painted 16 px blocks (brush).
  //    The melt's own strands are 2..8 px wide.
  const top = new Int32Array(w);
  const bottom = new Int32Array(w);
  const active = new Uint8Array(w);
  if (c.hide === null) {
    top.fill(c.core.y0);
    bottom.fill(c.core.y1);
    active.fill(1);
  } else {
    const bCols = Math.ceil(w / c.b);
    const rows = Math.ceil(h / c.b);
    for (let bx = 0; bx < bCols; bx++) {
      let first = -1;
      let last = -1;
      for (let j = 0; j < rows; j++) {
        if (c.hide[j * bCols + bx] === 0) continue;
        if (first < 0) first = j;
        last = j;
      }
      if (first < 0) continue;
      const t = c.core.y0 + first * c.b;
      const b = Math.min(c.core.y1, c.core.y0 + (last + 1) * c.b);
      const xe = Math.min(w, (bx + 1) * c.b);
      for (let x = bx * c.b; x < xe; x++) {
        top[x] = t;
        bottom[x] = b;
        active[x] = 1;
      }
    }
  }

  // per-column Reach lift (no block snapping: block size no longer shapes Melt)
  const lift = Math.round(m.reach * REACH_HEIGHT * c.h);
  const zoneTop = new Int32Array(w);
  for (let x = 0; x < w; x++) zoneTop[x] = active[x] ? Math.max(0, top[x] - lift) : 0;

  // 3. strands: variable widths, one heavy-tailed depth and one tint each. Also
  //    precompute the smooth-across-x fields the Taper slider blends in.
  const front = new Int32Array(w);
  const start = new Int32Array(w);
  const driftR = new Int8Array(w);
  const driftG = new Int8Array(w);
  const driftB = new Int8Array(w);
  const phaseOff = new Int16Array(w);
  const strandK = new Float64Array(w);
  const strandPhase = new Float64Array(w);
  const strandDepth = new Float64Array(w);
  const kSmooth = new Float64Array(w);
  const phaseBase = new Float64Array(w);
  const depthSmooth = new Float64Array(w);
  const startSmooth = new Int32Array(w);
  const sortOff = new Int32Array(w);
  const sortTop = new Int32Array(w);
  const dripRange = c.h * (DRIP_MIN + DRIP_SPAN * m.drip);
  const maxStart = lift > 0 ? Math.min(28, lift) : 0;
  const maxStartSmooth = lift > 0 ? lift : 0;
  for (let x = 0; x < w; x++) {
    const n = valueNoise(x * STRETCH_NOISE, 0, seed);
    const jitter = valueNoise(x * STRETCH_FINE, 5, seed) * 2 - 1;
    kSmooth[x] = Math.max(STRETCH_MIN, Math.min(STRETCH_MAX, STRETCH_BASE - STRETCH_SPAN * n - STRETCH_JITTER * jitter));
    phaseBase[x] = valueNoise(x * 0.63, 9.1, seed);
    const u = valueNoise(x * DEPTH_NOISE, 3.7, seed) * 0.75 + valueNoise(x * DEPTH_FINE, 8.3, seed) * 0.25;
    depthSmooth[x] = dripRange * (0.15 + 0.85 * Math.pow(u, DRIP_TAIL));
    const us = valueNoise(x * START_NOISE, 5.7, seed) * 0.7 + valueNoise(x * START_FINE, 2.3, seed) * 0.3;
    startSmooth[x] = maxStartSmooth > 0 ? Math.min(top[x], zoneTop[x] + Math.round(us * maxStartSmooth)) : top[x];
  }
  const strandRng = new Rng(seed ^ 0x9e3779b9);
  const sortRng = new Rng(seed ^ 0x6c8e9cf5);
  const sortMax = Math.round(c.h * SORT_STAGGER * m.sort);
  for (let x = 0; x < w; ) {
    const width = Math.min(w - x, STRAND_MIN + strandRng.randrange(STRAND_MAX - STRAND_MIN + 1));
    const u = strandRng.random();
    const depth = Math.round(dripRange * (0.15 + 0.85 * Math.pow(u, DRIP_TAIL)));
    const dr = strandRng.randint(-DRIFT_MAX, DRIFT_MAX);
    const dg = strandRng.randint(-DRIFT_MAX, DRIFT_MAX);
    const db = strandRng.randint(-DRIFT_MAX, DRIFT_MAX);
    const off = strandRng.randint(0, PHASE_OFF);
    const startOff = maxStart > 0 ? strandRng.randint(0, maxStart) : 0;
    const soff = m.sort > 0 && sortMax > 0 ? sortRng.randint(0, sortMax) : 0;
    const xc = (x + x + width - 1) >> 1;
    const kc = kSmooth[xc];
    const pc = phaseBase[xc];
    for (let xx = x; xx < x + width; xx++) {
      if (!active[xx]) continue;
      strandK[xx] = kc;
      strandPhase[xx] = pc;
      strandDepth[xx] = depth;
      start[xx] = Math.min(top[xx], zoneTop[xx] + startOff);
      driftR[xx] = dr;
      driftG[xx] = dg;
      driftB[xx] = db;
      phaseOff[xx] = off;
      sortOff[xx] = soff;
    }
    x += width;
  }

  // 4. per-column pull, band phase and front. Taper 0 keeps the strand's constant
  //    pull and flat front (square cuts at both ends); Taper 1 uses the smooth
  //    across-x fields, so the dragged streaks and drip ends both come to points.
  const k = new Float64Array(w);
  const phase = new Float64Array(w);
  const sy = new Float64Array(w);
  const taper = m.taper;
  let minTop = H;
  let maxBottom = 0;
  let maxFront = 0;
  let activeCount = 0;
  for (let x = 0; x < w; x++) {
    if (!active[x]) continue;
    activeCount++;
    start[x] = Math.round(start[x] + (startSmooth[x] - start[x]) * taper);
    const span = bottom[x] - start[x];
    if (span <= 0) {
      active[x] = 0;
      continue;
    }
    k[x] = strandK[x] + (kSmooth[x] - strandK[x]) * taper;
    phase[x] = strandPhase[x] + (phaseBase[x] - strandPhase[x]) * taper + phaseOff[x];
    const depth = strandDepth[x] + (depthSmooth[x] - strandDepth[x]) * taper;
    front[x] = Math.min(H, Math.max(bottom[x] + 1, bottom[x] + Math.round(depth)));
    sortTop[x] = Math.min(front[x] - 1, start[x] + sortOff[x]);
    sy[x] = start[x] + phase[x];
    if (start[x] < minTop) minTop = start[x];
    if (bottom[x] > maxBottom) maxBottom = bottom[x];
    if (front[x] > maxFront) maxFront = front[x];
  }
  if (activeCount === 0 || maxFront <= minTop) return null;

  // 5. snapshot the allowed sources (photo outside boxes and wiped box) so the
  //    writes never feed back into later samples. Wobble can reach sideways.
  const wobbleMax = Math.ceil(m.wobble * (WOBBLE_PX + WOBBLE_FINE)) + 2;
  const br: Rect = {
    x0: Math.max(0, c.core.x0 - wobbleMax),
    y0: minTop,
    x1: Math.min(W, c.core.x1 + wobbleMax),
    y1: maxBottom,
  };
  const bw = br.x1 - br.x0;
  const bh = br.y1 - br.y0;
  if (bw <= 0 || bh <= 0) return null;
  const src = new Uint8ClampedArray(bw * bh * 4);
  for (let y = 0; y < bh; y++) {
    const p = ((br.y0 + y) * W + br.x0) * 4;
    src.set(out.data.subarray(p, p + bw * 4), y * bw * 4);
  }

  // 6. stretch each column down its own front; one source row can repeat for
  //    several output rows, which is what draws the vertical streaks.
  const seedW = seed ^ 0x51ed270b;
  const seedW2 = seed ^ 0x27d4eb2f;
  const data = out.data;
  const driftScale = 1 / Math.max(1, c.h * DRIFT_SPAN);
  for (let y = minTop; y < maxFront; y++) {
    const rowDst = y * W;
    const wobY = y * WOBBLE_Y;
    for (let x = 0; x < w; x++) {
      if (!active[x] || y < start[x] || y >= front[x]) continue;
      const b = bottom[x];
      let s = sy[x];
      if (s > b - 1) s = b - 1;
      const syi = Math.floor(s);
      const wob = Math.round(
        (valueNoise((c.core.x0 + x) * WOBBLE_X, wobY, seedW) * 2 - 1) * m.wobble * WOBBLE_PX +
          (valueNoise((c.core.x0 + x) * 0.37, y * 0.13, seedW2) * 2 - 1) * m.wobble * WOBBLE_FINE,
      );
      let sx = c.core.x0 + x + wob;
      if (sx < br.x0) sx = br.x0;
      else if (sx >= br.x1) sx = br.x1 - 1;
      const si = ((syi - br.y0) * bw + (sx - br.x0)) * 4;
      const di = (rowDst + c.core.x0 + x) * 4;
      let travel = (y - s) * driftScale;
      if (travel < 0) travel = 0;
      else if (travel > 1) travel = 1;
      let r = src[si] + Math.round(driftR[x] * (0.4 + 0.6 * travel));
      let g = src[si + 1] + Math.round(driftG[x] * (0.4 + 0.6 * travel));
      let bl = src[si + 2] + Math.round(driftB[x] * (0.4 + 0.6 * travel));
      const shade = Math.round(4 * travel);
      r -= shade;
      g -= shade;
      bl -= shade;
      data[di] = r;
      data[di + 1] = g;
      data[di + 2] = bl;
      data[di + 3] = src[si + 3];
      sy[x] += k[x];
    }
  }

  if (m.sort > 0) sortDrips(out, c.core.x0, sortTop, front, active, w, m.sort);

  const maxY = Math.min(H, maxFront);

  return { x0: c.core.x0, y0: minTop, x1: c.core.x1, y1: maxY };
}
