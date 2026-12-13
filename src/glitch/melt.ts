import type { Img, Rect } from '../img.ts';
import { hashSeed, Rng } from '../rng.ts';
import { eraseAnalog } from '../analog/apply.ts';
import { valueNoise } from '../analog/noise.ts';
import { coreOf } from './geometry.ts';
import { MAX_SCALE, MCU, MELT_DEFAULTS, type Core, type MeltSettings, type Region, type Settings } from '../types.ts';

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
const TIP_ROUND = 0.8; // how far the strand edges finish above its centre, in strand widths
const TIP_BULB_X = 0.7; // droplet radius across, in strand widths
const TIP_BULB_Y = 0.9; // droplet radius down, in strand widths
const TOP_FADE = 24; // px of Reach zone that blend into the untouched photo above
const PHASE_OFF = 14; // px of per-strand source-row offset (visible bands on smooth sources)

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
  const scale = Math.max(1, Math.min(MAX_SCALE, Math.round(s.scale) || 1));
  const B = MCU * scale;
  const m = sanitizeMelt(s.melt);
  const sorted = [...regions].sort((a, b) => a.id - b.id);

  // 1. wipe every box before any melting, so a zone reaching into another box
  //    can only ever drag wiped pixels
  const cores: { c: Core; seed: number }[] = [];
  for (const region of sorted) {
    const c = coreOf(region, W, H, B);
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

  // 2. per-pixel hidden span: the drawn box (rect) or the painted B blocks (brush).
  //    B only decides what was wiped; the melt's own strands are 2..8 px wide.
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

  // 3. fronts: variable-width strands, heavy-tailed depth, each with its own tint
  const front = new Int32Array(w);
  const start = new Int32Array(w);
  const driftR = new Int8Array(w);
  const driftG = new Int8Array(w);
  const driftB = new Int8Array(w);
  const phaseOff = new Int16Array(w);
  const strands: { x0: number; x1: number; base: number; dr: number; dg: number; db: number; depth: number }[] = [];
  const strandRng = new Rng(seed ^ 0x9e3779b9);
  const dripRange = c.h * (DRIP_MIN + DRIP_SPAN * m.drip);
  for (let x = 0; x < w; ) {
    const width = Math.min(w - x, STRAND_MIN + strandRng.randrange(STRAND_MAX - STRAND_MIN + 1));
    const u = strandRng.random();
    const depth = Math.round(dripRange * (0.15 + 0.85 * Math.pow(u, DRIP_TAIL)));
    const dr = strandRng.randint(-DRIFT_MAX, DRIFT_MAX);
    const dg = strandRng.randint(-DRIFT_MAX, DRIFT_MAX);
    const db = strandRng.randint(-DRIFT_MAX, DRIFT_MAX);
    const off = strandRng.randint(0, PHASE_OFF);
    const startOff = lift > 0 ? strandRng.randint(0, Math.min(28, lift)) : 0;
    const cap = Math.max(1, Math.round(width * TIP_ROUND));
    const cx = (x + x + width - 1) >> 1;
    strands.push({ x0: x, x1: x + width, base: Math.min(H, bottom[cx] + depth), dr, dg, db, depth });
    for (let xx = x; xx < x + width; xx++) {
      if (!active[xx]) continue;
      const r = xx - x;
      const tip = Math.round(cap * (1 - Math.sin((Math.PI * (r + 0.5)) / width)));
      front[xx] = Math.min(H, Math.max(bottom[xx] + 1, bottom[xx] + depth - tip));
      start[xx] = Math.min(top[xx], zoneTop[xx] + startOff);
      driftR[xx] = dr;
      driftG[xx] = dg;
      driftB[xx] = db;
      phaseOff[xx] = off;
    }
    x += width;
  }

  // 4. the smooth per-x pull (source rows per output row) and the band phase
  const k = new Float64Array(w);
  const phase = new Float64Array(w);
  const sy = new Float64Array(w);
  let minTop = H;
  let maxBottom = 0;
  let maxFront = 0;
  let activeCount = 0;
  for (let x = 0; x < w; x++) {
    if (!active[x]) continue;
    activeCount++;
    const span = bottom[x] - start[x];
    if (span <= 0) {
      active[x] = 0;
      continue;
    }
    const n = valueNoise(x * STRETCH_NOISE, 0, seed);
    const jitter = valueNoise(x * STRETCH_FINE, 5, seed) * 2 - 1;
    const kk = Math.max(STRETCH_MIN, Math.min(STRETCH_MAX, STRETCH_BASE - STRETCH_SPAN * n - STRETCH_JITTER * jitter));
    k[x] = kk;
    phase[x] = valueNoise(x * 0.63, 9.1, seed) + phaseOff[x];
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
  const fadeEnd = new Int32Array(w);
  for (let x = 0; x < w; x++) if (active[x]) fadeEnd[x] = lift > 0 ? Math.min(top[x], start[x] + TOP_FADE) : start[x];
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
      const fe = fadeEnd[x];
      if (y < fe) {
        // ease the top of the Reach zone into the untouched photo above
        const t = (y - start[x]) / (fe - start[x]);
        const oi = ((y - br.y0) * bw + (c.core.x0 + x - br.x0)) * 4;
        r = r * t + src[oi] * (1 - t);
        g = g * t + src[oi + 1] * (1 - t);
        bl = bl * t + src[oi + 2] * (1 - t);
      }
      data[di] = r;
      data[di + 1] = g;
      data[di + 2] = bl;
      data[di + 3] = src[si + 3];
      sy[x] += k[x];
    }
  }

  // 7. a droplet bulb at each long strand's tip: the cue that reads as paint
  //    rather than a sliced column. Sources stay the snapshot's wiped/photo pixels.
  let maxY = maxFront;
  for (const st of strands) {
    const width = st.x1 - st.x0;
    const depth = st.depth;
    if (depth < 6 || st.base >= H) continue;
    const cx = (st.x0 + st.x1 - 1) >> 1;
    if (!active[cx]) continue;
    const fc = front[cx];
    const by = fc - 1;
    const rx = Math.max(1, Math.round(width * TIP_BULB_X));
    const ry = Math.max(1, Math.round(width * TIP_BULB_Y));
    const stc = start[cx];
    const bc = bottom[cx];
    const tip = Math.min(bc - 1, stc + (fc - 1 - stc) * k[cx] + phase[cx]);
    const syi = Math.max(stc, Math.min(bc - 1, Math.floor(tip)));
    const wob = Math.round(
      (valueNoise((c.core.x0 + cx) * WOBBLE_X, by * WOBBLE_Y, seedW) * 2 - 1) * m.wobble * WOBBLE_PX +
        (valueNoise((c.core.x0 + cx) * 0.37, by * 0.13, seedW2) * 2 - 1) * m.wobble * WOBBLE_FINE,
    );
    const sxBase = c.core.x0 + cx + wob;
    const travel = Math.min(1, Math.max(0, (fc - 1 - tip) * driftScale));
    for (let yy = -ry; yy <= ry; yy++) {
      const yyN = (yy + ry + 1) / (2 * ry + 2);
      for (let xx = -rx; xx <= rx; xx++) {
        if ((xx * xx) / ((rx + 0.5) * (rx + 0.5)) + (yy * yy) / ((ry + 0.5) * (ry + 0.5)) > 1) continue;
        const px = cx + xx;
        if (px < 0 || px >= w || !active[px]) continue;
        const py = by + yy;
        if (py < 0 || py >= H) continue;
        let sx = sxBase + xx;
        if (sx < br.x0) sx = br.x0;
        else if (sx >= br.x1) sx = br.x1 - 1;
        const si = ((syi - br.y0) * bw + (sx - br.x0)) * 4;
        const di = (py * W + c.core.x0 + px) * 4;
        const tint = 0.4 + 0.6 * travel;
        const shade = Math.round(7 * yyN);
        data[di] = src[si] + Math.round(st.dr * tint) - shade;
        data[di + 1] = src[si + 1] + Math.round(st.dg * tint) - shade;
        data[di + 2] = src[si + 2] + Math.round(st.db * tint) - shade;
        data[di + 3] = src[si + 3];
      }
    }
    if (by + ry + 1 > maxY) maxY = by + ry + 1;
  }
  if (maxY > H) maxY = H;

  return { x0: c.core.x0, y0: minTop, x1: c.core.x1, y1: maxY };
}
