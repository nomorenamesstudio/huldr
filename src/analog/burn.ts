import { type Img, type Rect } from '../img.ts';
import type { Rng } from '../rng.ts';
import { backdropRgba } from './backdrop.ts';
import { shade } from './height.ts';
import { fbm, valueNoise, worley } from './noise.ts';
import { patchesOf } from './patches.ts';
import type { AnalogSettings, Core } from '../types.ts';

/** One 8-connected hide patch: geometry model, zone budget and noise seeds,
 *  all canvas-local px. Rect patches use the polar model — an ellipse through
 *  the bbox corners with seeded lobes, containment-clamped so coverage stays
 *  exact (review round 2: the hole must be an organic blob, not the box with
 *  a ragged edge). Brush patches keep the distance-field model so thin
 *  strokes stay thin, with the same lobing on the growth. */
type Patch = {
  mask: Uint8Array; // block mask on the core grid, from patchesOf
  bx0: number; by0: number; bx1: number; by1: number; // block bbox, canvas-local px
  cx: number; cy: number; // bbox centre
  seed: number;
  lam: number; // lobe frequency on the unit circle: 2-4 lobes
  polar: boolean;
  // polar model
  ax: number; ay: number; // ellipse semi-axes: half bbox extents × sqrt(2), through the corners
  A: number; // lobe amplitude, share of the radius
  padFull: number; // the spread-1 outline's padding beyond the lobed ellipse
  k: number; // Spread blend: 0 = tightest organic burn containing the box, 1 = full lobed ellipse
  tightAmp: number; // the tight outline's outward wobble
  fineAmp: number; // fine ragged noise of the edge
  containS: Float32Array | null; // dilated polar containment profile of the blocks
  // field model
  pad: number;
  bulge: number; // minimum organic offset, so the edge never echoes the blocks
  lobeAmp: number; // low-frequency lobes of the growth
  // shared
  invF: number; // fine fbm feature scale
  rimW: number; // mean char rim width, varies along the edge (plan: 3 + 12 × burnRim)
  invM: number; // rim width noise feature scale
  invBs: number; // Worley bubble cell scale
  scorchBand: number; // beyond the rim's outer edge, noisy width per pixel
  invSc: number; // scorch width noise feature scale
  haloBand: number; // beyond the scorch
};

const FAR = 1e9;
const DIAG = Math.SQRT2;
const NB = 512; // containment profile bins, 0.7 deg each

/** 3-4 chamfer distance in px from every canvas pixel to the patch's block
 *  pixels: exactly 0 on them, which is what the field model's
 *  hole-contains-blocks guarantee rests on. */
function blockDistance(D: Float32Array, cw: number, ch: number, c: Core, canvas: Rect, p: Patch): void {
  const cols = Math.ceil((c.core.x1 - c.core.x0) / c.b);
  const rows = Math.ceil((c.core.y1 - c.core.y0) / c.b);
  D.fill(FAR);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      if (p.mask[j * cols + i] === 0) continue;
      // blocks clip at the core's image clip exactly like hidePixels does
      const x0 = c.core.x0 + i * c.b - canvas.x0;
      const x1 = Math.min(c.core.x0 + (i + 1) * c.b, c.core.x1) - canvas.x0;
      const y0 = c.core.y0 + j * c.b - canvas.y0;
      const y1 = Math.min(c.core.y0 + (j + 1) * c.b, c.core.y1) - canvas.y0;
      for (let y = y0; y < y1; y++) D.fill(0, y * cw + x0, y * cw + x1);
    }
  }
  for (let y = 0; y < ch; y++) {
    const row = y * cw;
    for (let x = 0; x < cw; x++) {
      const i = row + x;
      if (D[i] === 0) continue;
      let v = D[i];
      if (y > 0) {
        if (D[i - cw] + 1 < v) v = D[i - cw] + 1;
        if (x > 0 && D[i - cw - 1] + DIAG < v) v = D[i - cw - 1] + DIAG;
        if (x < cw - 1 && D[i - cw + 1] + DIAG < v) v = D[i - cw + 1] + DIAG;
      }
      if (x > 0 && D[i - 1] + 1 < v) v = D[i - 1] + 1;
      D[i] = v;
    }
  }
  for (let y = ch - 1; y >= 0; y--) {
    const row = y * cw;
    for (let x = cw - 1; x >= 0; x--) {
      const i = row + x;
      if (D[i] === 0) continue;
      let v = D[i];
      if (y < ch - 1) {
        if (D[i + cw] + 1 < v) v = D[i + cw] + 1;
        if (x < cw - 1 && D[i + cw + 1] + DIAG < v) v = D[i + cw + 1] + DIAG;
        if (x > 0 && D[i + cw - 1] + DIAG < v) v = D[i + cw - 1] + DIAG;
      }
      if (x < cw - 1 && D[i + 1] + 1 < v) v = D[i + 1] + 1;
      D[i] = v;
    }
  }
}

/** The field model's hole growth beyond the blocks: minimum bulge, seeded
 *  lobes of the angle, fine fbm rags. Always >= 0, so on the blocks
 *  (distance 0) the hole always wins: coverage stays exact. */
function grow(x: number, y: number, p: Patch): number {
  const dx = x - p.cx;
  const dy = y - p.cy;
  const r = Math.hypot(dx, dy) || 1e-3; // the centre is inside the blocks anyway
  return (
    p.bulge +
    p.lobeAmp * valueNoise((p.lam * dx) / r, (p.lam * dy) / r, p.seed ^ 0x71a2bf3) +
    p.fineAmp * fbm(x * p.invF, y * p.invF, p.seed + 13, 3)
  );
}

/** The polar containment profile of the blocks' bbox, binned and dilated: the
 *  bin edges upper-bound the true profile (coverage stays exact) and the
 *  dilation rounds the box-corner kinks so the clamped outline has no corner
 *  (review round 2). */
function containProfile(halfW: number, halfH: number): Float32Array {
  const step = (2 * Math.PI) / NB;
  const boxR = (t: number): number => {
    const c = Math.max(1e-9, Math.abs(Math.cos(t)));
    const s = Math.max(1e-9, Math.abs(Math.sin(t)));
    return Math.min(halfW / c, halfH / s);
  };
  const edges = new Float32Array(NB);
  for (let k = 0; k < NB; k++) {
    const t0 = -Math.PI + k * step;
    edges[k] = Math.max(boxR(t0), boxR(t0 + step));
  }
  const out = new Float32Array(NB);
  for (let k = 0; k < NB; k++) {
    let m = 0;
    for (let j = -6; j <= 6; j++) m = Math.max(m, edges[(k + j + NB) % NB]); // ~ +/- 4.2 deg
    // a hair above the true profile: a corner pixel's hypot can exceed the
    // profile's division by an ulp, and at the canvas border the edge fade
    // drops the +2 margin, so containment itself must always win
    out[k] = m * 1.000001;
  }
  return out;
}

/** How much of a zone survives near the canvas border: zero in the outermost
 *  2 px (the ring stays the source), full 6-12 px in. Mid-photo the zone
 *  budgets already keep everything well inside, so this only pinches zones
 *  where they would run across an image-clipped canvas side. */
function edgeFade(x: number, y: number, cw: number, ch: number): number {
  const e = Math.min(x, cw - 1 - x, y, ch - 1 - y);
  return e <= 1 ? 0 : Math.min(1, (e - 1) / 6);
}

/** The char rim's width at a pixel: noisy along the edge, 0.65..1.25 × the mean. */
function rimWidth(x: number, y: number, p: Patch): number {
  return p.rimW * (0.65 + 0.6 * valueNoise(x * p.invM, y * p.invM, p.seed + 913));
}

const smooth01 = (v: number): number => {
  const t = v < 0 ? 0 : v > 1 ? 1 : v;
  return t * t * (3 - 2 * t);
};

// scorch tint, as multipliers (review round 2): strongly dark brown at the
// rim, then warm saturated amber/sepia, fading back to the original
const BROWN = [0.4, 0.34, 0.26];
const AMBER = [0.85, 0.73, 0.55];
// heat halo: slight warmth only
const WARM = [0.035, 0.006, -0.028];

/**
 * Burn (plan Task 3): film melting in a projector gate. Per 8-connected hide
 * patch an organically lobed hole showing the backdrop — rect patches as an
 * ellipse through the box corners with 2-4 seeded lobes (containment-clamped,
 * so it never echoes the box), brush patches as a lobed growth around the
 * blocks (thin strokes stay thin) — then a crusty char rim (near black at the
 * hole edge, dark brown outward, width varying along the edge, Worley
 * bubbles and a lifted lip shaded by `shade`), a scorch band that browns the
 * photo itself with an irregular width, and a faint warm halo. Every tint
 * fades to exactly the original well inside the canvas. Draws in place on the
 * canvas crop `o` and reads only the erased and softened crop, the settings
 * and the rng, so applyAnalog's detail-independence argument holds.
 */
export function burn(o: Img, canvas: Rect, c: Core, a: AnalogSettings, rng: Rng): void {
  const cw = o.width;
  const ch = o.height;
  if (cw <= 0 || ch <= 0) return;
  const masks = patchesOf(c);
  if (masks.length === 0) return; // unreachable: the core always has a block
  const [dr, dg, db, da] = backdropRgba(a.backdrop);
  const n = cw * ch;
  const D = new Float32Array(n);
  const dMap = new Float32Array(n);
  const height = new Float32Array(n);
  const unionHole = new Uint8Array(n);
  const claim = new Uint8Array(n);

  // apply.ts's burn canvas pad (0.6 × core long side, review round 2),
  // recomputed to tell mid-photo canvas sides (the zones must end inside
  // those) from image-clipped sides, where the burn runs off the photo
  const padCanvas = Math.ceil((0.6 * Math.max(c.core.x1 - c.core.x0, c.core.y1 - c.core.y0)) / c.b) * c.b;
  const mid = (v: number, want: number) => v === want;
  const polar = c.hide === null; // rect patches: the ellipse model; brush: the field model

  // three rng draws per patch, top-left first, so renders stay deterministic
  const patches: Patch[] = masks.map((mask) => {
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = 0;
    let by1 = 0;
    const cols = Math.ceil((c.core.x1 - c.core.x0) / c.b);
    const rows = Math.ceil((c.core.y1 - c.core.y0) / c.b);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        if (mask[j * cols + i] === 0) continue;
        bx0 = Math.min(bx0, c.core.x0 + i * c.b - canvas.x0);
        by0 = Math.min(by0, c.core.y0 + j * c.b - canvas.y0);
        bx1 = Math.max(bx1, Math.min(c.core.x0 + (i + 1) * c.b, c.core.x1) - canvas.x0);
        by1 = Math.max(by1, Math.min(c.core.y0 + (j + 1) * c.b, c.core.y1) - canvas.y0);
      }
    }
    const long = Math.max(bx1 - bx0, by1 - by0);
    const short = Math.max(1, Math.min(bx1 - bx0, by1 - by0));
    const S = 0.5 * Math.sqrt(long * short); // patch radius scale
    const cx = (bx0 + bx1) / 2;
    const cy = (by0 + by1) / 2;
    const seed = rng.randrange(0x7fffffff);
    const lam = 0.35 + 0.35 * rng.random(); // 2-4 lobes around the hole
    const aDraw = 0.3 + 0.1 * rng.random(); // lobe amplitude, +/- 30-40% of the radius

    // scorch (review round 2): 6-25 px, scaled with the hole and burnRim, visible
    const scorchOf = (holeR: number, soft: number): number =>
      Math.min(Math.max(6, 0.055 * (1 + a.burnRim) * holeR), 25 * (0.6 + 0.4 * a.burnRim), soft);
    // Spread (owner): 0 = the smallest organic burn that still contains the
    // painted blocks, 1 = spread well past them
    const k = a.burnSize;

    if (polar) {
      // the ellipse through the bbox corners: semi-axes half extents × sqrt(2)
      const ax = ((bx1 - bx0) / 2) * Math.SQRT2;
      const ay = ((by1 - by0) / 2) * Math.SQRT2;
      const roomX = mid(canvas.x0, c.core.x0 - padCanvas) ? cx : Infinity;
      const roomXr = mid(canvas.x1, c.core.x1 + padCanvas) ? cw - cx : Infinity;
      const roomY = mid(canvas.y0, c.core.y0 - padCanvas) ? cy : Infinity;
      const roomYr = mid(canvas.y1, c.core.y1 + padCanvas) ? ch - cy : Infinity;
      const rx = Math.min(roomX, roomXr);
      const ry = Math.min(roomY, roomYr);
      const fineAmp = Math.min(2 + 0.015 * (ax + ay), 10);
      const rimW = Math.min(3 + 12 * a.burnRim, 0.25 * Math.max(4, Math.min(rx, ry)));
      const haloBand = Math.max(0, Math.min(0.05 * Math.max(ax, ay) + 3, 0.12 * Math.min(rx, ry)));
      // what is left beyond rim and halo caps the scorch; the lobes take their
      // share of the room first
      const soft = Math.max(0, Math.min(rx, ry) - 5 - 1.35 * rimW - haloBand - fineAmp - 2);
      const scorchBand = scorchOf(Math.max(ax, ay), 0.75 * soft);
      const zones = 1.35 * rimW + scorchBand + haloBand + fineAmp + 2;
      // the spread-1 padding: puts the full outline at roughly 1.6-2x the
      // box's long side across (owner); it claims its share of the room on
      // each axis first, the lobes take what is left
      const padFull = Math.min(0.1 * (ax + ay), Math.max(0, rx - zones - ax), Math.max(0, ry - zones - ay));
      const A = Math.max(0, Math.min(aDraw, (rx - zones - padFull - ax) / ax, (ry - zones - padFull - ay) / ay));
      const tightAmp = Math.min(12, Math.max(3, 0.06 * Math.min(ax, ay)));
      const rTightMax = Math.max(bx1 - bx0, by1 - by0) / 2 + 2 + fineAmp + tightAmp;
      const holeR = rTightMax + (Math.max(ax, ay) * (1 + A) + padFull - rTightMax) * k;
      return {
        mask, bx0, by0, bx1, by1, cx, cy, seed, lam, polar,
        ax, ay, A, padFull, k, tightAmp, fineAmp, containS: containProfile((bx1 - bx0) / 2, (by1 - by0) / 2),
        pad: 0, bulge: 0, lobeAmp: 0,
        invF: 1 / Math.min(30, Math.max(10, 0.06 * (ax + ay))),
        rimW,
        invM: 1 / Math.max(6, rimW * 1.2),
        invBs: 1 / Math.min(14, Math.max(6, rimW * 1.3)),
        scorchBand,
        invSc: 1 / (20 + 0.15 * holeR),
        haloBand,
      };
    }

    // field model (brush): round-1 allocator with the roomier burn pad
    const padReq = a.burnSize * 0.4 * long; // plan: 0.4 × patch long side at 1
    const room = Math.min(
      mid(canvas.x0, c.core.x0 - padCanvas) ? bx0 : Infinity,
      mid(canvas.y0, c.core.y0 - padCanvas) ? by0 : Infinity,
      mid(canvas.x1, c.core.x1 + padCanvas) ? cw - bx1 : Infinity,
      mid(canvas.y1, c.core.y1 + padCanvas) ? ch - by1 : Infinity,
    );
    const R = room === Infinity ? 4 * (S + padReq) + 40 : room;
    let rimW = Math.min(3 + 12 * a.burnRim, (0.3 * R) / 1.35);
    const organic = 0.62 * R; // the hole's wobble budget: bulge, lobes, rags, then padding
    const bulge = Math.min(0.03 * S + 2, 0.08 * organic);
    const fineAmp = Math.min(0.05 * S + 2, 0.15 * organic);
    const lobeAmp = Math.min(0.55 * S + 14, organic - bulge - fineAmp);
    const pad = Math.max(0, Math.min(padReq, organic - bulge - fineAmp - lobeAmp));
    const soft = Math.max(0, R - 5 - 1.35 * rimW - organic);
    const holeR = S + k * pad + (bulge + k * (lobeAmp + fineAmp)) / 2;
    const scorchBand = Math.min(0.75 * soft, scorchOf(holeR, Infinity));
    const haloBand = Math.max(0, Math.min(soft - scorchBand, 0.07 * holeR + 3));
    return {
      mask, bx0, by0, bx1, by1, cx, cy, seed, lam, polar,
      ax: 0, ay: 0, A: 0, padFull: 0, k, tightAmp: 0, fineAmp, containS: null,
      pad, bulge, lobeAmp,
      invF: 1 / Math.min(26, Math.max(8, 0.14 * S + 6)),
      rimW,
      invM: 1 / Math.max(6, rimW * 1.2),
      invBs: 1 / Math.min(14, Math.max(6, rimW * 1.3)),
      scorchBand,
      invSc: 1 / (20 + 0.15 * holeR),
      haloBand,
    };
  });

  /** Signed px distance from the hole edge (<= 0 inside the hole). */
  const holeD = (x: number, y: number, i: number, p: Patch): number => {
    if (!p.polar) {
      // the field model: lobes, rags and padding all scale with Spread, the
      // bulge keeps the minimum organic offset at 0
      const g = p.bulge + p.k * (grow(x, y, p) - p.bulge);
      return D[i] - (p.k * p.pad + g) * edgeFade(x, y, cw, ch);
    }
    const dx = x - p.cx;
    const dy = y - p.cy;
    const R = Math.hypot(dx, dy) || 1e-3;
    const cs = dx / R;
    const sn = dy / R;
    // one lobe noise field for the whole Spread range: the tight outline's
    // small wobble grows into the full ellipse's big lobes
    const wob = 2 * valueNoise(p.lam * cs, p.lam * sn, p.seed ^ 0x71a2bf3) - 1;
    const rags = p.fineAmp * (fbm(x * p.invF, y * p.invF, p.seed + 13, 3) - 0.5) * 2;
    let k = Math.floor((Math.atan2(dy, dx) + Math.PI) * (NB / (2 * Math.PI)));
    if (k >= NB) k = 0;
    const contain = p.containS![k];
    const floorR = contain + 2 + p.fineAmp;
    const rTight = floorR + p.tightAmp * (0.5 + 0.5 * wob);
    const e = 1 / (Math.hypot(cs / p.ax, sn / p.ay) || 1e-3); // the centre pixel: any large radius will do
    const rFull = Math.max(e * (1 + p.A * wob), floorR) + p.padFull;
    // containment wins inside the blend too: both ends sit at or above the
    // floor, which the rags can never eat (that is why it holds +2 besides fineAmp)
    const r = rTight + (rFull - rTight) * p.k + rags;
    return R - (contain + 2 + (r - contain - 2) * edgeFade(x, y, cw, ch));
  };

  const band = (p: Patch, reach: number): [number, number, number, number] => {
    const x0 = p.polar ? p.cx - reach : p.bx0 - reach;
    const y0 = p.polar ? p.cy - reach : p.by0 - reach;
    const x1 = p.polar ? p.cx + reach : p.bx1 + reach;
    const y1 = p.polar ? p.cy + reach : p.by1 + reach;
    return [
      Math.max(0, Math.floor(x0)),
      Math.max(0, Math.floor(y0)),
      Math.min(cw, Math.ceil(x1)),
      Math.min(ch, Math.ceil(y1)),
    ];
  };

  const holeReach = (p: Patch): number =>
    p.polar
      ? Math.max(p.ax, p.ay) * (1 + p.A) + p.padFull + p.fineAmp + 2
      : p.pad + p.bulge + p.lobeAmp + p.fineAmp + 2;

  // phase 1: the exact union of all holes, so one patch's scorch or halo can
  // never tint another patch's hole (coverage: those pixels must stay the
  // exact backdrop colour)
  for (const p of patches) {
    if (!p.polar) blockDistance(D, cw, ch, c, canvas, p);
    const [x0, y0, x1, y1] = band(p, holeReach(p));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * cw + x;
        if (holeD(x, y, i, p) <= 0) unionHole[i] = 1;
      }
    }
  }

  for (const p of patches) {
    if (!p.polar) blockDistance(D, cw, ch, c, canvas, p);
    height.fill(0);
    const reach = holeReach(p) + 1.35 * p.rimW + 1.4 * p.scorchBand + p.haloBand + 2;
    const [x0, y0, x1, y1] = band(p, reach);
    const bubbleAmp = 0.8 + 0.6 * a.burnRim;

    // pass 1: hole backdrop + the rim's bubbled height map (d stashed for pass 2)
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * cw + x;
        const d = holeD(x, y, i, p);
        dMap[i] = d;
        if (d <= 0) {
          const q = i * 4;
          o.data[q] = dr;
          o.data[q + 1] = dg;
          o.data[q + 2] = db;
          o.data[q + 3] = da;
        } else {
          const rw = rimWidth(x, y, p);
          if (d <= rw) {
            const dome = Math.max(0, 1 - worley(x * p.invBs, y * p.invBs, p.seed ^ 0x5bd1e995) / 0.62);
            // lifted char lip at the hole edge + blisters
            height[i] = 1.3 * (1 - d / rw) ** 2 + bubbleAmp * dome * dome;
          }
        }
      }
    }
    const light = shade(height, cw, ch, 1.3);

    // pass 2: shaded char rim, then scorch and halo, zones exclusive by d
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * cw + x;
        const d = dMap[i];
        if (d <= 0) continue; // hole written in pass 1
        const q = i * 4;
        const rw = rimWidth(x, y, p);
        if (d <= rw) {
          if (unionHole[i] === 1) continue; // a neighbouring patch's hole keeps its backdrop
          const fade = edgeFade(x, y, cw, ch);
          if (fade <= 0) continue;
          const t = d / rw;
          const k = Math.min(2.1, Math.max(0.3, light[i]));
          for (let ch2 = 0; ch2 < 3; ch2++) {
            const char = ch2 === 0 ? (9 + 73 * t) * k : ch2 === 1 ? (6 + 40 * t) * k : (4 + 20 * t) * k; // near black -> dark brown
            o.data[q + ch2] = o.data[q + ch2] * (1 - fade) + char * fade;
          }
          claim[i] = 1;
          continue;
        }
        // the scorch reaches further where the heat did: noisy band width
        const end = rw + p.scorchBand * (0.6 + 0.8 * valueNoise(x * p.invSc, y * p.invSc, p.seed + 555));
        if (d <= end) {
          if (unionHole[i] === 1 || claim[i] === 1) continue;
          const fade = edgeFade(x, y, cw, ch);
          if (fade <= 0) continue;
          // brown the photo: multiply strongly towards dark brown, through
          // amber/sepia, back to the original
          const pr = smooth01((d - rw) / (end - rw) / 0.55);
          const v = smooth01(((d - rw) / (end - rw) - 0.55) / 0.45);
          for (let ch2 = 0; ch2 < 3; ch2++) {
            let f = BROWN[ch2] + (AMBER[ch2] - BROWN[ch2]) * pr; // brown -> amber
            f += (1 - f) * v; // amber -> the original
            o.data[q + ch2] = o.data[q + ch2] * (1 + (f - 1) * fade);
          }
          continue;
        }
        if (p.haloBand > 0 && d <= end + p.haloBand) {
          if (unionHole[i] === 1 || claim[i] === 1) continue;
          const t = (1 - (d - end) / p.haloBand) * edgeFade(x, y, cw, ch);
          if (t <= 0) continue;
          for (let ch2 = 0; ch2 < 3; ch2++) o.data[q + ch2] = o.data[q + ch2] * (1 + t * WARM[ch2]);
        }
      }
    }
  }
}
