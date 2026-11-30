import { padOf } from './pad.ts';
import { type Img, type Rect } from '../img.ts';
import type { Rng } from '../rng.ts';
import { DARK } from './dark.ts';
import { shade } from './height.ts';
import { fbm, valueNoise } from './noise.ts';
import { patchesOf } from './patches.ts';
import type { AnalogSettings, Core } from '../types.ts';

/** One burn hole (one per patch since round 6). Rect holes are a per-bin polar
 *  outline — a lean base ellipse under three noise scales (2-3 big asymmetric
 *  lobes, 5-8 medium bumps, fine rags), floored bin-by-bin at the dilated
 *  containment profile so coverage stays exact while the tight outline stays
 *  organic; the spread-1 bays rest on a wavy smoothed envelope that never
 *  echoes the box, and a seeded dipole plus a guaranteed x push make one side
 *  reach clearly further than the other (owner: no mirror symmetry, no egg).
 *  Brush holes grow from the painted blocks' smooth field, one block out, so
 *  thin strokes stay thin and no outline follows a 16 px step.
 *  Spread: 0 is the target shrunk inward by 80% of the *local* char width, so
 *  the crust covers the target's edge and the hole sits just inside it; 1 is
 *  the full lobed outline above; the two blend by k^2, so the default is a
 *  modest burn. Every target
 *  pixel is therefore hole or char, never the softened erase.
 *  Zones inside out: a near-black cracked char crust whose width swings from
 *  hair-thin to a thick lumpy one, into which 2-5 irregular flaps of charred
 *  paper curl; a melted-emulsion stretch (few-px warp, faint glossy smears, a
 *  rare popped blister); an asymmetric scorch band (warm brown → tan → pale
 *  yellow, wider on the seeded smoke side) carrying soot flecks; then the wide
 *  heat-damaged photo — blotchy yellowing/browning, grey-brown stains, sparse
 *  varied blisters and farther soot — fading irregularly into clean photo. */
type Blob = {
  cx: number; cy: number;
  seed: number;
  r: Float32Array | null; // per-bin polar radius (null → the patch's D-field)
  containS: Float32Array | null; // dilated box profile per bin; null → anchor 2
  fineAmp: number; // fine ragged noise of the edge
  invF: number; // fine fbm feature scale
  reach: number; // max hole radius + fine amp + 2
  rimW: number; // mean char rim width
  invM: number; // rim width noise feature scale
  invCrack: number; // coarse crackle cell scale
  invGrain: number; // fine grain / crumb scale
  invSoot: number; // soot speck cell scale
  upX: number; // the side the scorch reaches further on (smoke rising)
  upY: number;
  melt: boolean; // melted-emulsion zone (mains only: secondaries are too small)
  invW: number; // warp field scale
  invSm: number; // smear streak scale
  invB1: number; // small blister scale
  invB2: number; // large blister scale
  invD: number; // discolouration blotch scale
  invD2: number; // grey-brown patch scale
  scorchBand: number; // beyond the rim's outer edge, noisy width per pixel
  invSc: number; // scorch width noise feature scale
  haloBand: number; // beyond the scorch
  damageBand: number; // wide heat-damaged photo beyond the scorch (0 = none)
  invDmg: number; // damage blotch / boundary scale
};

/** One 8-connected hide patch: its main blob plus seeded secondary spots, the
 *  brush field-model growth parameters, all canvas-local px. */
type Patch = {
  mask: Uint8Array;
  bx0: number; by0: number; bx1: number; by1: number;
  cx: number; cy: number;
  seed: number;
  polar: boolean;
  k: number; // Spread blend: 0 = target minus most of the local char width, 1 = full lobed ellipse
  spread: number; // k^2: the hole-size blend toward the target, both models
  main: Blob;
  secs: Blob[];
  // field model growth, all on top of the rounded base
  sd: Float32Array | null; // signed distance to the smooth base outline
  nLow: Float32Array | null; // normalised angular lobes, same tables as the box path
  nMed: Float32Array | null; // normalised angular medium bumps
  pad: number;
  bulge: number; // minimum organic offset, so the edge never echoes the blocks
  lobeAmp: number; // low-frequency lobes of the growth
  medAmp: number; // medium bumps of the growth
  bayAmp: number; // the rounded base's own swing: a straight side must bend
  invBay: number; // bay feature scale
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

/** One separable box pass of a scalar field (edge-replicated), the smoothing
 *  half of the brush base. Two of these, one per axis, per pass. */
function boxField(src: Float32Array, dst: Float32Array, cw: number, ch: number, radius: number, horizontal: boolean): void {
  const inv = 1 / (2 * radius + 1);
  if (horizontal) {
    for (let y = 0; y < ch; y++) {
      const row = y * cw;
      let s = 0;
      for (let d = -radius; d <= radius; d++) s += src[row + Math.min(cw - 1, Math.max(0, d))]!;
      for (let x = 0; x < cw; x++) {
        if (x > 0) s += src[row + Math.min(cw - 1, x + radius)]! - src[row + Math.max(0, x - 1 - radius)]!;
        dst[row + x] = s * inv;
      }
    }
    return;
  }
  for (let x = 0; x < cw; x++) {
    let s = 0;
    for (let d = -radius; d <= radius; d++) s += src[Math.min(ch - 1, Math.max(0, d)) * cw + x]!;
    for (let y = 0; y < ch; y++) {
      if (y > 0) s += src[Math.min(ch - 1, y + radius) * cw + x]! - src[Math.max(0, y - 1 - radius) * cw + x]!;
      dst[y * cw + x] = s * inv;
    }
  }
}

/** Signed distance (<= 0 inside) to the brush base: two box blurs of the block
 *  distance field (a triangular kernel, so the level set's curvature is
 *  continuous), then the level set one block out, swinging with a seeded bay
 *  noise so a straight painted side cannot leave a straight burn edge.
 *  Blurring pushes the level set out at corners and the offset leaves every
 *  block well inside, so each block corner becomes a curve while the base
 *  still holds every block. */
function smoothBase(D: Float32Array, sd: Float32Array, cw: number, ch: number, off: number, radius: number, bayAmp: number, invBay: number, seed: number): void {
  for (let pass = 0; pass < 2; pass++) {
    boxField(D, sd, cw, ch, radius, true);
    boxField(sd, D, cw, ch, radius, false);
  }
  // the level set's sign, in place; D is the blurred field, free after this
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      const bay = 2 * (0.7 * valueNoise((x + 11.3) * invBay, (y - 7.7) * invBay, seed ^ 0x2c1b3c6d) + 0.3 * valueNoise((x - 4.1) * invBay * 2.7, (y + 5.9) * invBay * 2.7, seed ^ 0x5d3f8a21)) - 1;
      sd[i] = D[i]! <= off + bayAmp * bay ? -1 : 1;
    }
  }
  // its distance: the sign boundary is the seed set
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      const in0 = sd[i]! < 0;
      // a base clipped by the canvas is off the field: its border pixels are the
      // boundary, so they stay hole; an outside border pixel is no seed at all
      const edge =
        (in0 && (x === 0 || x === cw - 1 || y === 0 || y === ch - 1)) ||
        (x > 0 && (sd[i - 1]! < 0) !== in0) ||
        (x < cw - 1 && (sd[i + 1]! < 0) !== in0) ||
        (y > 0 && (sd[i - cw]! < 0) !== in0) ||
        (y < ch - 1 && (sd[i + cw]! < 0) !== in0);
      D[i] = edge ? 0 : FAR;
    }
  }
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      if (D[i] === 0) continue;
      let v = D[i]!;
      if (y > 0) {
        if (D[i - cw]! + 1 < v) v = D[i - cw]! + 1;
        if (x > 0 && D[i - cw - 1]! + DIAG < v) v = D[i - cw - 1]! + DIAG;
        if (x < cw - 1 && D[i - cw + 1]! + DIAG < v) v = D[i - cw + 1]! + DIAG;
      }
      if (x > 0 && D[i - 1]! + 1 < v) v = D[i - 1]! + 1;
      D[i] = v;
    }
  }
  for (let y = ch - 1; y >= 0; y--) {
    for (let x = cw - 1; x >= 0; x--) {
      const i = y * cw + x;
      if (D[i] === 0) continue;
      let v = D[i]!;
      if (y < ch - 1) {
        if (D[i + cw]! + 1 < v) v = D[i + cw]! + 1;
        if (x < cw - 1 && D[i + cw + 1]! + DIAG < v) v = D[i + cw + 1]! + DIAG;
        if (x > 0 && D[i + cw - 1]! + DIAG < v) v = D[i + cw - 1]! + DIAG;
      }
      if (x < cw - 1 && D[i + 1]! + 1 < v) v = D[i + 1]! + 1;
      D[i] = v;
    }
  }
  for (let i = 0; i < D.length; i++) sd[i] = sd[i]! < 0 ? -D[i]! : D[i]!;
}

/** Interpolated value of a normalised angular-noise table in direction (dx,dy),
 *  the same per-bin blend the box path's polar radius uses. */
function angularAt(t: Float32Array, dx: number, dy: number): number {
  let f = (Math.atan2(dy, dx) + Math.PI) * (NB / (2 * Math.PI)) - 0.5;
  let b0 = Math.floor(f);
  const fr = f - b0;
  if (b0 < 0) b0 += NB;
  const b1 = b0 + 1 === NB ? 0 : b0 + 1;
  return t[b0]! + (t[b1]! - t[b0]!) * fr;
}

/** The brush hole's growth beyond the rounded base: a minimum bulge, the box
 *  path's normalised angular lobes and medium bumps, and fine fbm rags. Always
 *  >= 0, so the hole holds the base (and the base holds every block): coverage
 *  stays exact. Spread opens the lobes and adds its padding. */
function grow(x: number, y: number, p: Patch): number {
  const dx = x - p.cx;
  const dy = y - p.cy;
  const open = 0.35 + 0.65 * p.k; // Spread 0 keeps small organic lobes, as on boxes
  return (
    p.bulge +
    open * (p.lobeAmp * angularAt(p.nLow!, dx, dy) + p.medAmp * angularAt(p.nMed!, dx, dy)) +
    p.main.fineAmp * fbm(x * p.main.invF, y * p.main.invF, p.seed + 13, 3)
  );
}

/** The polar containment profile of the blocks' bbox, binned and dilated: the
 *  bin edges upper-bound the true profile (coverage stays exact) and the
 *  dilation rounds the box-corner kinks so a clamped outline has no corner. */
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

/** Seeded angular noise around the circle, normalised to [0,1]: a circle of
 *  radius f in noise space carries ~ 2*pi*f features, and the per-blob
 *  normalisation is what makes the lobes actually reach their amplitude
 *  budget — raw value noise on a small circle barely leaves its midrange,
 *  which is how the old outline read as a symmetric egg. */
function angularNoise(f: number, seed: number): Float32Array {
  const out = new Float32Array(NB);
  let lo = Infinity;
  let hi = -Infinity;
  for (let bn = 0; bn < NB; bn++) {
    const th = ((bn + 0.5) / NB) * 2 * Math.PI;
    const v = fbm(Math.cos(th) * f + 31.7, Math.sin(th) * f - 17.3, seed, 2);
    out[bn] = v;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const span = hi - lo || 1;
  for (let bn = 0; bn < NB; bn++) out[bn] = (out[bn] - lo) / span;
  return out;
}

/** Rotate the angular noise so its maximum lands on the pushed side's
 *  diagonal — the roomy direction, away from the canvas caps: the opposite
 *  diagonal then sits on the pattern's low phase, which guarantees a large
 *  mirror-odd radius difference for every seed (aimed at the flank, the
 *  biggest lobe slams into the canvas limit and leaves a straight wall). */
function aimAtSide(n: Float32Array, sgn: number, up: boolean, targetRad: number): void {
  let maxBn = 0;
  let mx = -1;
  for (let bn = 0; bn < NB; bn++)
    if (n[bn]! > mx) {
      mx = n[bn]!;
      maxBn = bn;
    }
  // atan2-space angle of the target: pushed side, above or below the axis
  const th = sgn > 0 ? (up ? targetRad : 2 * Math.PI - targetRad) : up ? Math.PI - targetRad : Math.PI + targetRad;
  const target = Math.round((th / (2 * Math.PI)) * NB) % NB;
  const t = new Float32Array(NB);
  for (let bn = 0; bn < NB; bn++) t[(bn + target - maxBn + NB) % NB] = n[bn]!;
  n.set(t);
}

/** How much of a zone survives near the canvas border: zero in the outermost
 *  2 px (the ring stays the source), full 6-12 px in. Mid-photo the zone
 *  budgets already keep everything well inside, so this only pinches zones
 *  where they would run across an image-clipped canvas side. */
function edgeFade(x: number, y: number, cw: number, ch: number): number {
  const e = Math.min(x, cw - 1 - x, y, ch - 1 - y);
  return e <= 1 ? 0 : Math.min(1, (e - 1) / 6);
}

/** The char rim's width at a pixel: a thresholded coarse octave, so the crust
 *  runs hair-thin for long stretches and jumps to a thick lumpy one elsewhere
 *  (round 6), plus a fine raggedness. Never below 6.5 px: the char immediately
 *  around the hole is black everywhere in the references, and the 6 px char
 *  band is what the colour test measures. */
function rimWidthAt(x: number, y: number, seed: number, rimW: number, invM: number): number {
  const n = valueNoise(x * invM, y * invM, seed + 913);
  const n2 = valueNoise(x * invM * 3.1 + 7.7, y * invM * 3.1 - 3.3, seed + 917);
  return Math.max(6.5, rimW * (0.12 + 1.2 * smooth01((n - 0.44) / 0.16) + 0.25 * n2));
}
function rimWidth(x: number, y: number, b: Blob): number {
  return rimWidthAt(x, y, b.seed, b.rimW, b.invM);
}

/** Per-pixel outer edge of the scorch: irregular, and clearly wider on the
 *  seeded "smoke rising" side, narrowing on the opposite one. */
function scorchEnd(x: number, y: number, b: Blob, rw: number): number {
  const dx = x - b.cx;
  const dy = y - b.cy;
  const R = Math.sqrt(dx * dx + dy * dy) || 1e-3;
  const side = Math.max(0, (dx * b.upX + dy * b.upY) / R); // 0 opposite, 1 on the up side
  const n = valueNoise(x * b.invSc, y * b.invSc, b.seed + 555);
  const n2 = valueNoise(x * b.invSc * 0.33 + 8.3, y * b.invSc * 0.33 - 4.9, b.seed + 557);
  const n3 = valueNoise(x * b.invSc * 2.6 - 2.7, y * b.invSc * 2.6 + 6.1, b.seed + 559);
  const reach = Math.min(1.65, (0.3 + 0.95 * n) * (0.62 + 0.6 * side) * (0.7 + 0.5 * n2 + 0.25 * n3));
  return rw + b.scorchBand * reach;
}

const smooth01 = (v: number): number => {
  const t = v < 0 ? 0 : v > 1 ? 1 : v;
  return t * t * (3 - 2 * t);
};

/** A low-frequency noise field sampled on a coarse grid and bilinearly read.
 *  Burn's wide stains vary over tens of px, so per-pixel hashing is wasted. */
type NoiseField = { data: Float32Array; cols: number; rows: number; x0: number; y0: number; step: number; flags?: Uint8Array };
function noiseField(x0: number, y0: number, x1: number, y1: number, step: number, fn: (x: number, y: number) => number): NoiseField {
  const cols = Math.ceil((x1 - x0) / step) + 1;
  const rows = Math.ceil((y1 - y0) / step) + 1;
  const data = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) data[j * cols + i] = fn(x0 + i * step, y0 + j * step);
  return { data, cols, rows, x0, y0, step };
}
function fieldAt(f: NoiseField, x: number, y: number): number {
  const fx = Math.max(0, Math.min(f.cols - 1, (x - f.x0) / f.step));
  const fy = Math.max(0, Math.min(f.rows - 1, (y - f.y0) / f.step));
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = Math.min(f.cols - 1, x0 + 1), y1 = Math.min(f.rows - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  const a = f.data[y0 * f.cols + x0]! + (f.data[y0 * f.cols + x1]! - f.data[y0 * f.cols + x0]!) * tx;
  const b = f.data[y1 * f.cols + x0]! + (f.data[y1 * f.cols + x1]! - f.data[y1 * f.cols + x0]!) * tx;
  return a + (b - a) * ty;
}

/** Read the seven interleaved damage factors (dmgF in drawBlob): one weight
 *  and index setup, then seven bilinear fetches sharing them. Results land in
 *  the reused DMG array. */
const DMG = new Float64Array(7);
function dmgAt(f: NoiseField, x: number, y: number): Float64Array {
  const fx = Math.max(0, Math.min(f.cols - 1, (x - f.x0) / f.step));
  const fy = Math.max(0, Math.min(f.rows - 1, (y - f.y0) / f.step));
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const jx = Math.min(f.cols - 1, ix + 1), jy = Math.min(f.rows - 1, iy + 1);
  const tx = fx - ix, ty = fy - iy;
  const d = f.data, c = f.cols;
  const p00 = (iy * c + ix) * 7, p10 = (iy * c + jx) * 7, p01 = (jy * c + ix) * 7, p11 = (jy * c + jx) * 7;
  for (let k = 0; k < 7; k++) {
    const a = d[p00 + k]! + (d[p10 + k]! - d[p00 + k]!) * tx;
    const b = d[p01 + k]! + (d[p11 + k]! - d[p01 + k]!) * tx;
    DMG[k] = a + (b - a) * ty;
  }
  return DMG;
}

/** Soft clamp to `cap` over the last `knee` px: the outline eases into the
 *  canvas margin instead of flat-topping against it — a hard min leaves
 *  straight flanks (vision review round 1). Pure ease-in (u²): never above
 *  the incoming value. */
const softCap = (v: number, cap: number, knee: number): number => {
  const t = (v - (cap - knee)) / knee;
  if (t <= 0) return v;
  const u = t > 1 ? 1 : t;
  return cap - knee + knee * u * u;
};

/** 32-bit avalanche hash of a lattice cell (noise.ts keeps its hash private;
 *  the char only needs cell identity, and Voronoi cells are discontinuous by
 *  nature). */
function cellHash(i: number, j: number, seed: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(j ^ 0xc2b2ae35, 0x27d4eb2f) ^ Math.imul(seed | 0, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}
const cellUnit = (i: number, j: number, seed: number): number => cellHash(i, j, seed) / 4294967296;

/** Nearest and second-nearest feature-point distance (cell units) plus the
 *  nearest cell's random value. d2-d1 is ~0 on a cell boundary: the crack. */
const VORO = { d1: 0, d2: 0, id: 0 };
function voroAt(x: number, y: number, seed: number): typeof VORO {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let d1 = 1e9;
  let d2 = 1e9;
  let id = 0;
  // The own cell and its 24 neighbours: a 3x3 search clips the Worley cells
  // along their borders and changes the crust texture, so the look stays as
  // the owner tuned it (the 25 cells are cheap next to the crust band).
  for (let j = yi - 2; j <= yi + 2; j++) {
    for (let i = xi - 2; i <= xi + 2; i++) {
      const dx = x - (i + cellUnit(i, j, seed));
      const dy = y - (j + cellUnit(i, j, seed ^ 0x68bc21eb));
      const d = dx * dx + dy * dy;
      if (d < d1) {
        d2 = d1;
        d1 = d;
        id = cellUnit(i, j, seed ^ 0x5bd1e995);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  VORO.d1 = Math.sqrt(d1);
  VORO.d2 = Math.sqrt(d2);
  VORO.id = id;
  return VORO;
}

/** Nearest feature point only, searched in the 3x3 own-and-adjacent cells:
 *  exact whenever the nearest point is within 1 cell unit — anything farther
 *  sits outside the window by definition — which covers every threshold the
 *  soot applies (flecks have d1 < 0.26). The scorch and damage rings run this
 *  per pixel; the 25-cell search there was wasted. */
const NEAR = { d1: 0, id: 0 };
function voroNear(x: number, y: number, seed: number): typeof NEAR {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let d1 = 1e9;
  let id = 0;
  for (let j = yi - 1; j <= yi + 1; j++) {
    for (let i = xi - 1; i <= xi + 1; i++) {
      const dx = x - (i + cellUnit(i, j, seed));
      const dy = y - (j + cellUnit(i, j, seed ^ 0x68bc21eb));
      const d = dx * dx + dy * dy;
      if (d < d1) {
        d1 = d;
        id = cellUnit(i, j, seed ^ 0x5bd1e995);
      }
    }
  }
  NEAR.d1 = Math.sqrt(d1);
  NEAR.id = id;
  return NEAR;
}

/** Cracked char surface at one pixel (vision review round 6): two Voronoi
 *  crackle scales (coarse lumps, a finer network in patches) give cells of very
 *  different sizes with thin lighter cracks between them; each coarse cell is
 *  lifted by its own random amount, some with a lump or a crumb on top.
 *  Returns the height for shade() (the print light turns the lifted cells and
 *  their raised top-left edges glossy) plus the lift and crack the colour pass
 *  reuses. */
const CHAR = { h: 0, lift: 0, crack: 0 };
function charSurface(x: number, y: number, b: Blob): typeof CHAR {
  const c = voroAt(x * b.invCrack, y * b.invCrack, b.seed + 4211);
  const crackC = 1 - smooth01((c.d2 - c.d1) / 0.12);
  const lift = c.id;
  // the fine network only opens up in patches, so cell sizes vary a lot
  const region = valueNoise(x * b.invCrack * 0.24 + 3.1, y * b.invCrack * 0.24 - 5.3, b.seed + 4301);
  const f = voroAt(x * b.invCrack * 4.6 + 11.3, y * b.invCrack * 4.6 - 7.7, b.seed + 4217);
  const crackF = 1 - smooth01((f.d2 - f.d1) / 0.16);
  const crack = Math.max(crackC, crackF * smooth01((region - 0.42) / 0.3) * 0.45);
  const lump = lift > 0.72 ? 0.75 * smooth01((0.55 - c.d1) / 0.3) : 0;
  const crumb = smooth01((0.34 - f.d1) / 0.24) * (f.id > 0.55 ? 0.5 : 0.15);
  CHAR.h =
    0.3 +
    1.5 * lift +
    1.0 * lump +
    1.6 * crumb +
    0.5 * (fbm(x * b.invGrain, y * b.invGrain, b.seed + 4337, 2) - 0.5) * 2 -
    1.0 * crack;
  CHAR.lift = lift;
  CHAR.crack = crack;
  return CHAR;
}

/** Soot falling out of the smoke: 1-4 px dark flecks and crumbs in the scorch
 *  zone, far denser near the char (u = 0 at the char edge, 1 at the fade). */
function sootAt(x: number, y: number, b: Blob, u: number): number {
  const near = Math.max(0, 1 - u);
  const far = u > 1.5; // beyond the scorch: far fewer, fainter specks
  const v = voroNear(x * b.invSoot, y * b.invSoot, b.seed + 6101);
  if (v.id > (far ? 0.82 : 0.6) && v.d1 < 0.12 + 0.14 * v.id) return (0.24 + 0.32 * v.id) * (0.45 + 0.55 * near) * (far ? 0.65 : 1);
  return valueNoise(x * 0.55, y * 0.55, b.seed + 6203) > (far ? 0.986 : 0.92) - 0.03 * near ? (far ? 0.2 : 0.26) : 0;
}

// scorch tint stops (round 6): the char is black, so the warm ramp only starts
// in the scorch — dark brown → tan → pale yellow, blended TOWARD the target so
// dark subjects lighten visibly (a multiply-only tint vanishes on dark skin)
const STAIN: readonly (readonly [number, number, number])[] = [
  [96, 56, 28],
  [152, 96, 50],
  [206, 166, 110],
  [236, 218, 172],
];
// the thin, slightly grey ash that sits in the char's cracks
const ASH = [1, 0.95, 0.88] as const;
// heat halo: slight warmth only
const WARM = [0.035, 0.006, -0.028];
// colour-separation hints inside the scorch band (owner: a hint, never a wash)
const MAGENTA = [0.05, -0.025, 0.06];
const CYAN = [-0.035, 0.015, 0.055];

/**
 * Burn (plan Task 3, vision round 6): film melting in a projector gate. Per
 * 8-connected hide patch one organically lobed hole showing the backdrop —
 * rect patches as a per-bin polar outline with 2-3 big asymmetric lobes plus
 * 5-8 medium bumps (containment-floored, so it never echoes the box), brush
 * patches as a lobed growth from the painted blocks' rounded field. Around
 * every hole: a near-black char crust of wildly varying width (Voronoi crackle
 * cells of very different sizes, lifted and shaded, crumbling a few px into the
 * hole), 2-5 curled char flaps outside the hidden box, a melted-emulsion
 * stretch (few-px warp, faint smears, a rare popped blister), an asymmetric
 * scorch band that browns/lifts the photo with soot flecks, and a wide blob of
 * heat-damaged photo (yellowing, grey-brown stains, sparse blisters, soot) that
 * fades irregularly into the clean photo, plus a faint warm halo. Every tint
 * fades to exactly the original well inside the canvas. Spread 0 starts from
 * the target minus most of the local char width (the crust owns the target's
 * edge), Spread 1 is the full lobed outline, and a repair pass guarantees that
 * no target pixel is left as the softened erase.
 * Draws in place on the canvas crop `o` and reads only the erased and softened
 * crop, the settings and the rng, so applyAnalog's detail-independence argument
 * holds.
 */
export function burn(o: Img, canvas: Rect, c: Core, a: AnalogSettings, rng: Rng): void {
  const cw = o.width;
  const ch = o.height;
  if (cw <= 0 || ch <= 0) return;
  const masks = patchesOf(c);
  if (masks.length === 0) return; // unreachable: the core always has a block
  const [dr, dg, db, da] = DARK;
  const n = cw * ch;
  // the brush base's scratch fields, built only for painted regions: a rect
  // render never reads them, and two full-canvas Float32Arrays are real time
  const D: Float32Array | null = c.hide !== null ? new Float32Array(n) : null;
  const sd: Float32Array | null = c.hide !== null ? new Float32Array(n) : null; // the brush base's signed distance, rebuilt per patch
  const unionHole = new Uint8Array(n);
  const claim = new Uint8Array(n);

  // the hidden pixels in canvas coords (hidePixels, union of every patch): the
  // curled flaps may cover the hole's backdrop but never one of these, or
  // coverage breaks
  const blocked = new Uint8Array(n);
  {
    const cols = Math.ceil((c.core.x1 - c.core.x0) / c.b);
    const rows = Math.ceil((c.core.y1 - c.core.y0) / c.b);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        if (c.hide !== null && c.hide[j * cols + i] === 0) continue;
        const x0 = Math.max(0, c.core.x0 + i * c.b - canvas.x0);
        const x1 = Math.min(cw, Math.min(c.core.x0 + (i + 1) * c.b, c.core.x1) - canvas.x0);
        const y0 = Math.max(0, c.core.y0 + j * c.b - canvas.y0);
        const y1 = Math.min(ch, Math.min(c.core.y0 + (j + 1) * c.b, c.core.y1) - canvas.y0);
        for (let y = y0; y < y1; y++) blocked.fill(1, y * cw + x0, y * cw + x1);
      }
    }
  }

  // apply.ts's burn canvas pad (0.6 × core long side, review round 2),
  // recomputed to tell mid-photo canvas sides (the zones must end inside
  // those) from image-clipped sides, where the burn runs off the photo
  const padCanvas = padOf(c, 'burn');
  const mid = (v: number, want: number) => v === want;
  const polar = c.hide === null; // rect patches: the polar model; brush: the field model
  const k = a.burnSize;
  const baseOff = c.b; // the rounded base's level set, one block out (>= 0.75 block)
  const blurR = Math.max(4, Math.round(0.375 * c.b)); // smooths every block corner into a curve

  // five rng draws per patch, top-left first, so renders stay deterministic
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
    const cx = (bx0 + bx1) / 2;
    const cy = (by0 + by1) / 2;
    const seed = rng.randrange(0x7fffffff);
    // multi-scale lobe frequencies: 2-3 big lobes at fLow, 5-8 bumps at fMed
    const fLow = 0.32 + 0.16 * rng.random();
    const fMed = 0.8 + 0.45 * rng.random();
    const aDraw = 0.22 + 0.18 * rng.random(); // big-lobe amplitude, share of the radius
    const Am = 0.06 + 0.07 * rng.random(); // medium-bump amplitude share
    // smoke rises: the scorch reaches clearly further on one seeded, mostly
    // upward side and narrows on the opposite one (round 6)
    const upAng = -Math.PI / 2 + (rng.random() - 0.5) * 1.3;
    const upX = Math.cos(upAng);
    const upY = Math.sin(upAng);

    // scorch (review round 2): 6-25 px, scaled with the hole and burnRim, visible
    const scorchOf = (holeR: number, soft: number): number =>
      Math.min(Math.max(8, 0.09 * (1 + a.burnRim) * holeR), 45 * (0.6 + 0.4 * a.burnRim), soft);

    let main: Blob;
    let pad = 0;
    let bulge = 0;
    let lobeAmp = 0;
    let medAmp = 0;
    let nLow: Float32Array | null = null;
    let nMed: Float32Array | null = null;
    let bayAmp = 0;
    let invBay = 1;

    if (polar) {
      // the base ellipse through the box corners (lead round 4): even at
      // Spread 0 every bay rests near it, never at the box outline
      const ax = ((bx1 - bx0) / 2) * Math.SQRT2;
      const ay = ((by1 - by0) / 2) * Math.SQRT2;
      const roomX = mid(canvas.x0, c.core.x0 - padCanvas) ? cx : Infinity;
      const roomXr = mid(canvas.x1, c.core.x1 + padCanvas) ? cw - cx : Infinity;
      const roomY = mid(canvas.y0, c.core.y0 - padCanvas) ? cy : Infinity;
      const roomYr = mid(canvas.y1, c.core.y1 + padCanvas) ? ch - cy : Infinity;
      const rx = Math.min(roomX, roomXr);
      const ry = Math.min(roomY, roomYr);
      const fineAmp = Math.min(2 + 0.015 * (ax + ay), 10);
      // owner: the rim read tight even at max; it now grows with the hole too
      const rimW = Math.min(5 + 32 * a.burnRim + 0.12 * a.burnRim * 0.5 * (ax + ay), 0.28 * Math.max(4, Math.min(rx, ry)));
      const haloBand = Math.max(0, Math.min(0.05 * Math.max(ax, ay) + 3, 0.12 * Math.min(rx, ry)));
      // how softly a lobe eases into the canvas margin before the cap
      const knee = Math.min(110, Math.max(45, 0.3 * Math.min(rx, ry)));
      // dipole: a broad seeded push plus a guaranteed mirror-odd x push, so
      // one side reaches clearly further than the other (owner) whatever the
      // noise phase; the biggest lobes aim at the pushed side's DIAGONAL —
      // the roomy direction, away from the canvas caps
      const dip = 0.12 * ((ax + ay) / 2);
      const pushX = dip * (0.7 + 0.5 * rng.random()) * (rng.random() < 0.5 ? -1 : 1);
      const aimUp = rng.random() < 0.5;
      const aimT = 0.55 + 0.6 * rng.random(); // 31-66 deg off the x axis
      // the heat stain (lead round 4): a wide, clearly visible band scaled
      // with the hole — a thin one disappears at viewing size; the minimum
      // only binds boxes small enough that a fixed band would crowd the canvas
      const soft = Math.max(0, Math.min(rx, ry) - 5 - 2.05 * rimW - haloBand - fineAmp - 2);
      const scorchBand = Math.max(0, Math.min(Math.max(10, 0.1 * Math.max(ax, ay)) * (0.8 + 0.4 * a.burnRim), 60, 0.75 * soft));
      // the spread-1 padding: puts the full outline at roughly 1.6-2x the
      // box's long side across (owner); lobes and dipole are clamped per bin
      // against the canvas sides instead of shrinking to fit
      const zones = 2.05 * rimW + 1.65 * scorchBand + haloBand + fineAmp + 2;
      const padFull = Math.min(0.3 * Math.max(ax, ay), // owner: Spread must visibly grow eye-box burns too
 Math.max(0, rx - zones - ax), Math.max(0, ry - zones - ay));
      // the lobes may spend the canvas slack plus half the soft-knee share —
      // the strong inner stain must always end inside the canvas; only its
      // faint outer fade may thin out toward a border (a stain clipped mid-band
      // or a flat-capped lobe reads as a straight cut)
      const dipMax = 1.2 * (dip + Math.abs(pushX));
      const roomA = Math.max(0, Math.min((rx - zones - padFull - dipMax - ax + 0.5 * knee) / ax, (ry - zones - padFull - dipMax - ay + 0.5 * knee) / ay));
      const A0 = 0.09 + 0.07 * rng.random(); // Spread 0 lobes: uneven from the start
      const A = Math.max(A0, Math.min(aDraw, roomA));
      const Amm = Am;
      // what the outline itself keeps clear of mid-photo canvas sides: a
      // partial reservation — the zones' own fade plus edgeFade soften any
      // small overshoot, and a full reservation would wall the outline in
      const fit = 0.55 * rimW + 0.4 * scorchBand + 0.4 * haloBand + fineAmp + 2;
      const containS = containProfile((bx1 - bx0) / 2, (by1 - by0) / 2);
      const nLow = angularNoise(fLow, seed ^ 0x71a2bf3);
      const nMed = angularNoise(fMed, seed ^ 0x3c9c2f7d);
      const nDip = angularNoise(0.35, seed ^ 0x5f356495);
      aimAtSide(nLow, pushX >= 0 ? 1 : -1, aimUp, aimT);
      aimAtSide(nMed, pushX >= 0 ? 1 : -1, aimUp, aimT);
      aimAtSide(nDip, pushX >= 0 ? 1 : -1, aimUp, aimT);
      const r = new Float32Array(NB);
      const today = new Float32Array(NB);
      const floorOld = new Float32Array(NB);
      const limA = new Float32Array(NB);
      let rMaxT = 0;
      // pass 1: the Spread-1 shape at this slider position. Round 8 blends it
      // toward the inset target, so keep it per bin as the outer endpoint.
      for (let bn = 0; bn < NB; bn++) {
        const th = ((bn + 0.5) / NB) * 2 * Math.PI;
        const co = Math.cos(th);
        const si = Math.sin(th);
        // canvas fit per bin: mid-photo canvas sides keep the outline clear;
        // image-clipped sides may be crossed (tear's lim rule)
        let lim = Infinity;
        if (co < 0 && mid(canvas.x0, c.core.x0 - padCanvas)) lim = Math.min(lim, (cx - fit) / -co);
        if (co > 0 && mid(canvas.x1, c.core.x1 + padCanvas)) lim = Math.min(lim, (cw - fit - cx) / co);
        if (si < 0 && mid(canvas.y0, c.core.y0 - padCanvas)) lim = Math.min(lim, (cy - fit) / -si);
        if (si > 0 && mid(canvas.y1, c.core.y1 + padCanvas)) lim = Math.min(lim, (ch - fit - cy) / si);
        const nl = 2 * nLow[bn]! - 1;
        const nm = 2 * nMed[bn]! - 1;
        const ndl = 2 * nDip[bn]! - 1;
        const ell = 1 / (Math.hypot(co / ax, si / ay) || 1e-3);
        const w = 0.5 + 0.5 * (0.62 * nl + 0.38 * nm);
        // one shape across the Spread range: the corner-ellipse under growing
        // lobes and medium bumps, the dipole and spread padding in absolute px
        const Ak = A0 + (A - A0) * k;
        const base = ell * (1 + Ak * nl + Amm * nm) + 1.2 * (dip * ndl + pushX * co) + padFull * k;
        // bays rest near a wavy dip of the corner ellipse — never at the box;
        // containment still wins exactly (the floor is per-bin and interpolated)
        const floor = Math.max(ell * (0.9 + 0.11 * w), containS[bn]! + 2 + fineAmp);
        const rr = Math.max(softCap(base, lim, knee), floor);
        today[bn] = rr;
        floorOld[bn] = floor;
        limA[bn] = lim;
        if (rr > rMaxT) rMaxT = rr;
      }
      // pass 2: Spread 0 is the target shrunk by 80% of the *thinnest* local
      // char width on that ray, so the crust always covers the target edge;
      // higher Spread blends back to the pass-1 shape, and the floor follows so
      // the ragged edge can never eat into the coverage margin.
      const spread = k * k; // 0.5 -> only a quarter of the way to the full outline
      const invM = 1 / Math.max(10, 0.22 * rMaxT);
      let rMax = 0;
      for (let bn = 0; bn < NB; bn++) {
        const th = ((bn + 0.5) / NB) * 2 * Math.PI;
        const co = Math.cos(th);
        const si = Math.sin(th);
        const cs = containS[bn]!;
        let rwT = rimWidthAt(cx + co * cs, cy + si * cs, seed, rimW, invM);
        const bx2 = cx + co * (cs - 0.45 * rwT);
        const by2 = cy + si * (cs - 0.45 * rwT);
        const rw2 = rimWidthAt(bx2, by2, seed, rimW, invM);
        if (rw2 < rwT) rwT = rw2;
        const bx3 = cx + co * (cs - 0.9 * rwT);
        const by3 = cy + si * (cs - 0.9 * rwT);
        const rw3 = rimWidthAt(bx3, by3, seed, rimW, invM);
        if (rw3 < rwT) rwT = rw3;
        const inner = Math.max(1, cs - 0.8 * rwT);
        const blended = inner + (today[bn]! - inner) * spread;
        const floor = inner + (floorOld[bn]! - inner) * spread;
        const rr = Math.max(softCap(blended, limA[bn]!, knee), floor);
        r[bn] = rr;
        if (rr > rMax) rMax = rr;
      }
      // wide heat damage (round 7): blotchy discolouration, faint soot and
      // sparse blisters reaching 0.5-1.2x the hole radius past the scorch,
      // clamped to the room left inside the canvas so it never meets a border
      // the canvas is too tight to reserve this zone per side, so its own
      // per-pixel fade backs off before a mid-photo canvas side instead
      const damageBand = Math.min((0.5 + 0.7 * cellUnit(seed, 71, 5)) * rMax, 1.25 * rMax);
      main = {
        cx, cy, seed, r, containS, fineAmp,
        invF: 1 / Math.min(30, Math.max(10, 0.06 * (ax + ay))),
        reach: rMax + fineAmp + 2,
        rimW,
        invM,
        invCrack: 1 / Math.min(44, Math.max(12, rimW * 0.8)),
        invGrain: 1 / 2.5,
        invSoot: 1 / 8,
        upX,
        upY,
        melt: true,
        invW: 1 / Math.max(8, 0.5 * scorchBand + 4),
        invSm: 1 / Math.max(6, 0.3 * scorchBand + 3),
        invB1: 1 / 9,
        invB2: 1 / 22,
        invD: 1 / Math.max(10, 0.7 * scorchBand),
        invD2: 1 / Math.max(16, 1.5 * scorchBand),
        scorchBand,
        invSc: 1 / (40 + 0.35 * rMax),
        haloBand,
        damageBand,
        invDmg: 1 / Math.max(16, Math.min(48, 0.14 * rMax + 10)),
      };
    } else {
      // field model (brush): the painted blocks are rounded into a smooth base
      // first, so the outline (and its rim, stain, melt and blisters) follows
      // curves, never the paint's 16 px steps
      const long = Math.max(bx1 - bx0, by1 - by0);
      const short = Math.max(1, Math.min(bx1 - bx0, by1 - by0));
      const S = 0.5 * Math.sqrt(long * short); // patch radius scale
      // the level set sits a whole block out and the blur pushes it a few px
      // further at every block corner: that reach is reserved before the zones
      const baseR = baseOff + 0.25 * baseOff + 6;
      // the base already adds a block of margin on every side, so the Spread
      // padding only makes up the difference: the footprint does not grow
      const padReq = Math.max(0, k * 0.4 * long - baseR);
      const room = Math.min(
        mid(canvas.x0, c.core.x0 - padCanvas) ? bx0 : Infinity,
        mid(canvas.y0, c.core.y0 - padCanvas) ? by0 : Infinity,
        mid(canvas.x1, c.core.x1 + padCanvas) ? cw - bx1 : Infinity,
        mid(canvas.y1, c.core.y1 + padCanvas) ? ch - by1 : Infinity,
      );
      const R = room === Infinity ? 4 * (S + padReq) + 40 : room;
      const rimW = Math.min(3 + 22 * a.burnRim + 0.12 * a.burnRim * S, (0.3 * R) / 2.05);
      const organic = 0.62 * Math.max(0, R - baseR); // the hole's wobble budget: bulge, bays, lobes, rags, then padding
      bulge = Math.min(0.02 * S + 1.5, 0.06 * organic);
      const fineAmp = Math.min(0.07 * S + 2, 0.22 * organic);
      // a straight base side must bend: the bays share the box path's lobe cap,
      // so the burn's footprint stays where it was before the base existed
      const cap = 0.55 * S + 14;
      bayAmp = 0.25 * baseOff;
      const share = Math.max(0, Math.min(cap, organic - bulge - fineAmp));
      lobeAmp = 0.78 * share;
      medAmp = 0.22 * share;
      pad = Math.max(0, Math.min(padReq, organic - bulge - fineAmp - share));
      const soft = Math.max(0, R - 5 - 2.05 * rimW - baseR - organic);
      const openAmp = (0.35 + 0.65 * k) * (lobeAmp + medAmp);
      const growMax = bulge + openAmp + fineAmp;
      const holeR = S + baseR + k * pad + growMax / 2;
      const scorchBand = Math.min(0.75 * soft, scorchOf(holeR, Infinity));
      const haloBand = Math.max(0, Math.min(soft - scorchBand, 0.07 * holeR + 3));
      // wide heat damage past the scorch, clamped to the room left inside the
      // canvas (image-clipped sides may run off the photo)
      const damageBand = Math.min((0.5 + 0.7 * cellUnit(seed, 73, 5)) * holeR, 1.25 * holeR);
      nLow = angularNoise(fLow, seed ^ 0x71a2bf3);
      nMed = angularNoise(fMed, seed ^ 0x3c9c2f7d);
      invBay = 1 / Math.max(34, 0.9 * S + 24);
      main = {
        cx, cy, seed, r: null, containS: null, fineAmp,
        invF: 1 / Math.max(6, Math.min(16, 0.09 * S + 5)),
        reach: baseR + k * pad + growMax + 2,
        rimW,
        invM: 1 / Math.max(10, 0.22 * holeR),
        invCrack: 1 / Math.min(44, Math.max(12, rimW * 0.8)),
        invGrain: 1 / 2.5,
        invSoot: 1 / 8,
        upX,
        upY,
        melt: true,
        invW: 1 / Math.max(6, 0.35 * scorchBand + 2),
        invSm: 1 / Math.max(6, 0.3 * scorchBand + 3),
        invB1: 1 / 6.5,
        invB2: 1 / 15,
        invD: 1 / Math.max(10, 0.7 * scorchBand),
        invD2: 1 / Math.max(16, 1.5 * scorchBand),
        scorchBand,
        invSc: 1 / (30 + 0.35 * holeR),
        haloBand,
        damageBand,
        invDmg: 1 / Math.max(14, Math.min(44, 0.12 * holeR + 8)),
      };
    }

    // Round 6 drops the satellite burns: against the black crust a separate
    // little hole reads as a fried egg (its own round char ring plus a scorch
    // ring), and the refs show one ragged hole per burn. Kept as an empty list
    // so the phase loops stay blob-generic.
    const secs: Blob[] = [];

    return { mask, bx0, by0, bx1, by1, cx, cy, seed, polar, k, spread: k * k, main, secs, sd: polar ? null : sd, nLow, nMed, pad, bulge, lobeAmp, medAmp, bayAmp, invBay };
  });

  /** Load one patch's field into the shared buffers (both phases need it). */
  const loadField = (p: Patch): void => {
    if (p.polar || D === null || sd === null) return;
    blockDistance(D, cw, ch, c, canvas, p);
    smoothBase(D, sd, cw, ch, baseOff, blurR, p.bayAmp, p.invBay, p.seed);
  };

  /** Signed px distance from a blob's hole edge (<= 0 inside the hole). */
  const distAt = (x: number, y: number, i: number, p: Patch, b: Blob): number => {
    if (b.r === null) {
      // the smooth base is the bays' floor; lobes, rags and Spread grow outward
      // from it, and edgeFade collapses only the growth on the canvas ring.
      // Round 8: Spread 0 erodes the base by most of the local char width, so
      // the crust covers the painted target and the hole sits inside it; the
      // <= 0.8x cap and a shrunk growth keep every target pixel hole-or-char.
      const spread = p.spread;
      // keep 85% of the organic growth even at Spread 0, and add a fine wobble
      // (<= 0.15x the local char width, so coverage keeps its 20% margin): a
      // small hole eroded straight out of the base would inherit its straight
      // sides and corners
      const rw = rimWidth(x, y, b);
      const wobAmp = Math.max(2.2, 0.18 * rw);
      const wob = (1 - spread) * wobAmp * (valueNoise(x * 0.3 + 3.1, y * 0.3 - 5.7, b.seed + 771) - 0.5) * 2;
      const inner = -0.8 * rw; // the painted target's edge minus most of the char
      const boundary = inner + (p.k * p.pad + grow(x, y, p) - inner) * spread + wob;
      return p.sd![i]! - boundary * edgeFade(x, y, cw, ch);
    }
    const dx = x - b.cx;
    const dy = y - b.cy;
    const R = Math.sqrt(dx * dx + dy * dy) || 1e-3;
    // per-bin interpolation; both endpoints of every bin sit at or above the
    // containment floor, and the blend is linear, so the interpolation cannot
    // dip below the interpolated floor (coverage stays exact)
    let f = (Math.atan2(dy, dx) + Math.PI) * (NB / (2 * Math.PI)) - 0.5;
    let b0 = Math.floor(f);
    const fr = f - b0;
    if (b0 < 0) b0 += NB;
    const b1 = b0 + 1 === NB ? 0 : b0 + 1;
    // at low spread the hole sits just inside the target: quiet the ragged
    // overshoot so the smaller hole still reads as "the target, not bigger"
    const ragF = Math.min(1, 0.4 + 1.2 * p.k);
    const rags = b.fineAmp * ragF * (fbm(x * b.invF, y * b.invF, b.seed + 13, 3) - 0.5) * 2;
    const rr = b.r![b0]! + (b.r![b1]! - b.r![b0]!) * fr + rags;
    let c = 0;
    if (b.containS !== null) c = b.containS[b0]! + (b.containS[b1]! - b.containS[b0]!) * fr;
    // containment wins inside the blend too: at the canvas border the radius
    // collapses to the anchor, which the rags can never eat
    return R - (c + 2 + (rr - c - 2) * edgeFade(x, y, cw, ch));
  };

  const bandOf = (b: Blob, p: Patch, reach: number): [number, number, number, number] => {
    const x0 = b.r !== null ? b.cx - reach : p.bx0 - reach;
    const y0 = b.r !== null ? b.cy - reach : p.by0 - reach;
    const x1 = b.r !== null ? b.cx + reach : p.bx1 + reach;
    const y1 = b.r !== null ? b.cy + reach : p.by1 + reach;
    return [
      Math.max(0, Math.floor(x0)),
      Math.max(0, Math.floor(y0)),
      Math.min(cw, Math.ceil(x1)),
      Math.min(ch, Math.ceil(y1)),
    ];
  };

  /** Curled flaps of charred paper sticking into the hole (round 6): a seeded
   *  tongue growing from the hole edge inward, rooted where the hole runs
   *  clearly past the hidden box. Hidden pixels are never touched, so coverage
   *  stays exact; the print light puts a thin glossy highlight on the flap's
   *  upper-left edge, and it drops a soft shadow on the backdrop below-right. */
  /** How far the hole edge is from the blob centre along a direction. */
  const holeEdge = (p: Patch, b: Blob, ux: number, uy: number): number => {
    let last = 0;
    for (let R = 3; R <= b.reach + 2; R += 2) {
      const xx = Math.round(b.cx + ux * R);
      const yy = Math.round(b.cy + uy * R);
      if (xx < 1 || yy < 1 || xx >= cw - 1 || yy >= ch - 1) break;
      if (distAt(xx, yy, yy * cw + xx, p, b) <= 0) last = R;
      else if (R - last > 6) break;
    }
    return last;
  };
  const drawFlaps = (p: Patch, b: Blob, dMap: Float32Array, x0: number, y0: number, bw: number, bh: number): void => {
    // small brush holes stay flap-free too (a near-hole-sized
    // tongue can pinch the outline into crumbs the blockiness test rejects)
    // at the smallest Spread the hole is a small inset fill inside the crust:
    // a flap would be proportionally huge and can pinch off pieces of it
    if (b.reach < 26 || p.k < 0.35 || (!p.polar && b.reach < 120)) return;
    const pr = (k: number): number => cellUnit(k + 1, 31337, b.seed);
    const halfW = Math.max(1, (p.bx1 - p.bx0) / 2);
    const halfH = Math.max(1, (p.by1 - p.by0) / 2);
    const flapH = new Float32Array(bw * bh);
    let any = false;
    const nWant = 2 + Math.floor(pr(0) * 4); // 2-5 flaps per hole
    for (let f = 0; f < nWant; f++) {
      // pick the roomiest of a few seeded angles: the flap must sit where the
      // hole extends past the box, or almost all of it would be hidden
      let bestOver = 0;
      let bestAng = 0;
      for (let a = 0; a < 5; a++) {
        const ang = 2 * Math.PI * (pr(10 + f * 5 + a) + 0.19 * f);
        const ux = Math.cos(ang);
        const uy = Math.sin(ang);
        const boxR = Math.min(halfW / Math.max(1e-6, Math.abs(ux)), halfH / Math.max(1e-6, Math.abs(uy)));
        const over = holeEdge(p, b, ux, uy) - boxR;
        if (over > bestOver) {
          bestOver = over;
          bestAng = ang;
        }
      }
      if (bestOver < 5) continue;
      const ux = Math.cos(bestAng);
      const uy = Math.sin(bestAng);
      const inX = -ux; // inward
      const inY = -uy;
      const crX = -uy; // across
      const crY = ux;
      const re = holeEdge(p, b, ux, uy);
      const L = Math.max(10, Math.min(bestOver * (0.7 + 0.7 * pr(2 + f)), 0.7 * re, 80));
      const wa = L * (0.3 + 0.35 * pr(3 + f));
      const curl = (2 * pr(4 + f) - 1) * L * 0.32;
      const lift = 0.9 + 0.9 * pr(5 + f);
      const ax = b.cx + ux * (re - 2);
      const ay = b.cy + uy * (re - 2);
      const ex = ax + inX * L;
      const ey = ay + inY * L;
      const m = wa + Math.abs(curl) + 3;
      const fx0 = Math.max(x0, Math.floor(Math.min(ax, ex) - m));
      const fx1 = Math.min(x0 + bw, Math.ceil(Math.max(ax, ex) + m));
      const fy0 = Math.max(y0, Math.floor(Math.min(ay, ey) - m));
      const fy1 = Math.min(y0 + bh, Math.ceil(Math.max(ay, ey) + m));
      for (let y = fy0; y < fy1; y++) {
        for (let x = fx0; x < fx1; x++) {
          const i = y * cw + x;
          if (blocked[i] === 1) continue; // coverage: never on a hidden pixel
          const li = (y - y0) * bw + (x - x0);
          // strictly inside the hole: the exact-backdrop edge row stays intact,
          // or a flap could flatten the hole's outline along the box side
          if (dMap[li]! > -1.2) continue;
          const qx = x - ax;
          const qy = y - ay;
          const along = qx * inX + qy * inY;
          if (along < -1.5 || along > L) continue;
          const across = qx * crX + qy * crY;
          // the free edge is ragged: each across line has its own length
          const tip = L * (0.55 + 0.28 * valueNoise(across * 0.045, f * 7.3, b.seed + 1471) + 0.17 * valueNoise(across * 0.22, f * 3.1, b.seed + 1477));
          if (along > tip) continue;
          const tt = along > 0 ? along / Math.max(1, tip) : 0;
          const wob = 0.7 + 0.6 * valueNoise(along * 0.1 + f * 13.7, across * 0.14, b.seed + 1411);
          const half = wa * (1 - 0.32 * tt) * wob;
          if (half <= 0.5) continue;
          const e = Math.abs(across - curl * Math.sin(tt * Math.PI * 0.85)) / half;
          if (e > 1) continue;
          // a curled, crumpled sheet: a ridge along its middle, lumps on top
          const hf =
            lift * (1 - 0.6 * e * e) * (0.5 + 0.5 * Math.sin(Math.PI * Math.min(1, tt * 1.25))) +
            0.6 * (valueNoise(x * 0.08, y * 0.08, b.seed + 1451) - 0.5) +
            0.35 * (valueNoise(x * 0.2, y * 0.2, b.seed + 1453) - 0.5);
          if (hf > flapH[li]!) flapH[li] = hf;
          any = true;
        }
      }
    }
    if (!any) return;
    const fLit = shade(flapH, bw, bh, 1.3);
    for (let y = y0; y < y0 + bh; y++) {
      for (let x = x0; x < x0 + bw; x++) {
        const i = y * cw + x;
        const li = (y - y0) * bw + (x - x0);
        const d = dMap[li]!;
        const q = i * 4;
        if (d <= -1.2 && blocked[i] === 0 && flapH[li] === 0) {
          // soft shadow on the backdrop, cast below-right
          let sh = 0;
          if (x - x0 >= 2 && y - y0 >= 2) sh = flapH[li - 2 * bw - 2]!;
          if (x - x0 >= 2 && y - y0 >= 3 && flapH[li - 3 * bw - 2]! > sh) sh = flapH[li - 3 * bw - 2]!;
          if (sh > 0.02) {
            const cg = 1 - 0.42 * Math.min(1, sh);
            o.data[q] *= cg;
            o.data[q + 1] *= cg;
            o.data[q + 2] *= cg;
          }
        }
        if (flapH[li] === 0 || blocked[i] === 1) continue;
        const kk = fLit[li]!;
        const hi = Math.max(0, kk - 1.14);
        const base = 7 + 6 * Math.min(1.4, flapH[li]!);
        // the flap's own silhouette edge, lit from the top-left: a thin glossy
        // rim along whichever side faces up-left
        const lip = flapH[li]! > 0.15 ? Math.max(0, 1 - Math.abs(flapH[li]! - 0.35) / 0.35) : 0;
        for (let ch2 = 0; ch2 < 3; ch2++) {
          const c = base * (0.8 + 0.3 * kk) + hi * (ch2 === 0 ? 72 : ch2 === 1 ? 66 : 58) + lip * (ch2 === 0 ? 34 : ch2 === 1 ? 31 : 26);
          o.data[q + ch2] = c * 0.92 + 0.08 * o.data[q + ch2]!;
        }
      }
    }
  };

  // phase 1: the exact union of all holes (mains and secondaries), so one
  // blob's rim, scorch or halo can never tint another blob's hole (coverage:
  // those pixels must stay the exact backdrop colour). Each blob's sampled
  // fields are built once here and shared with drawBlob; the union marks the
  // hole from the field plus the exact edge band, which is bit-identical to
  // the per-pixel distAt walk it replaces (the field error is under 1 px, the
  // exact band is never under 14.5 px).
  const fieldsOf = new Map<Blob, { rimField: NoiseField; endField: NoiseField; distField: NoiseField; warpField: NoiseField; csField: NoiseField; gsField: NoiseField; meltField: NoiseField; exactBand: number; cutD: number }>();
  for (const p of patches) {
    loadField(p);
    for (const b of [p.main, ...p.secs]) {
      const reach = b.reach + 2.05 * b.rimW + 1.65 * b.scorchBand + b.haloBand + b.damageBand + 2;
      const [x0, y0, x1, y1] = bandOf(b, p, reach);
      if (x1 <= x0 || y1 <= y0) continue;
      const rimField = noiseField(x0, y0, x1, y1, 4, (x, y) => rimWidth(x, y, b));
      const endField = noiseField(x0, y0, x1, y1, 4, (x, y) => scorchEnd(x, y, b, rimWidth(x, y, b)));
      // the signed distance is smooth away from the edge: sample it at 4 px,
      // exact distAt calls happen only in the hole/char band (drawBlob).
      const distField = noiseField(x0, y0, x1, y1, 4, (x, y) => {
        const xx = Math.min(x1 - 1, x), yy = Math.min(y1 - 1, y);
        return distAt(xx, yy, yy * cw + xx, p, b);
      });
      // the scorch ramp's warp and colour hints, and the melt reach: all vary
      // over the scorch scale (tens of px), so they sample on the same grid
      const warpField = noiseField(x0, y0, x1, y1, 4, (x, y) => valueNoise(x * b.invD, y * b.invD, b.seed + 606));
      const csField = noiseField(x0, y0, x1, y1, 4, (x, y) => valueNoise(x * b.invD, y * b.invD, b.seed + 777));
      const gsField = noiseField(x0, y0, x1, y1, 4, (x, y) => valueNoise(x * b.invD2, y * b.invD2, b.seed + 888));
      const meltField = noiseField(x0, y0, x1, y1, 4, (x, y) => valueNoise(x * b.invSc * 0.8 + 11, y * b.invSc * 0.8 - 7, b.seed + 333));
      // rimWidthAt's ceiling; the owner's coverage and outline rules live
      // inside this band, outside it the fields drive only wide shading
      const exactBand = Math.max(6.5, 1.57 * b.rimW) + 8;
      // past the outermost zone nothing is drawn: cut the band rect's corners
      const cutD = 2.05 * b.rimW + 1.65 * b.scorchBand + b.haloBand + b.damageBand + 2.5;
      fieldsOf.set(b, { rimField, endField, distField, warpField, csField, gsField, meltField, exactBand, cutD });
      // same rect the exact walk used: the hole's own extent, never the zones
      const [hx0, hy0, hx1, hy1] = bandOf(b, p, b.reach);
      for (let y = hy0; y < hy1; y++) {
        for (let x = hx0; x < hx1; x++) {
          const ds = fieldAt(distField, x, y);
          const d = Math.abs(ds) < exactBand ? distAt(x, y, y * cw + x, p, b) : ds;
          if (d <= 0) unionHole[y * cw + x] = 1;
        }
      }
    }
  }

  /** Draw one blob's zones: hole backdrop + rim/melt height, shade, then the
   *  colour passes. Band-local buffers: secondaries shade over a tiny band
   *  instead of the whole canvas. The sampled fields come from the union phase
   *  (fieldsOf): each blob builds them exactly once, and the exact band keeps
   *  the hole and char crust pixel-exact where the owner's rules measure
   *  them; past cutD nothing is drawn, so the band rect's corners are cut
   *  before any field read (skipped pixels leave dMap at 0, which pass 2
   *  treats as the hole it never paints). */
  const drawBlob = (p: Patch, b: Blob): void => {
    const reach = b.reach + 2.05 * b.rimW + 1.65 * b.scorchBand + b.haloBand + b.damageBand + 2;
    const [x0, y0, x1, y1] = bandOf(b, p, reach);
    const bw = x1 - x0;
    const bh = y1 - y0;
    if (bw <= 0 || bh <= 0) return;
    const { rimField, endField, distField, warpField, csField, gsField, meltField, exactBand, cutD } = fieldsOf.get(b)!;
    // one pooled allocation for the band's scratch maps (subarray views share
    // it): dMap, hMap, cLift, cCrack, mMap, bMap, bubH, then charMask
    const bnSz = bw * bh;
    const pool = new Float32Array(bnSz * 8);
    const dMap = pool.subarray(0, bnSz);
    const hMap = pool.subarray(bnSz, bnSz * 2);
    const cLift = pool.subarray(bnSz * 2, bnSz * 3); // char cell lift, for the colour pass
    const cCrack = pool.subarray(bnSz * 3, bnSz * 4); // char crack amount
    const mMap = b.melt ? pool.subarray(bnSz * 4, bnSz * 5) : null; // melt end, 0 = not in the melt
    const bMap = b.melt ? pool.subarray(bnSz * 5, bnSz * 6) : null; // blister dome, negative = popped
    const bubH = b.damageBand >= 20 ? pool.subarray(bnSz * 6, bnSz * 7) : null; // damage blister height, for its own softer light
    const charMask = new Uint8Array(bnSz); // where the crust was painted
    // mid-photo canvas sides: the stain thins to nothing before them (a tint
    // clipped at the canvas border reads as a straight cut); image-clipped
    // sides may be crossed — the burn runs off the photo
    const mL = mid(canvas.x0, c.core.x0 - padCanvas);
    const mR = mid(canvas.x1, c.core.x1 + padCanvas);
    const mT = mid(canvas.y0, c.core.y0 - padCanvas);
    const mB = mid(canvas.y1, c.core.y1 + padCanvas);
    const ca = Math.cos((b.seed % 97) / 97 * Math.PI); // smear streak direction, seeded
    const sa = Math.sin((b.seed % 97) / 97 * Math.PI);
    // blisters elongate along their own seeded direction (vision review: round
    // same-size dots read as a stamp brush)
    const bC = Math.cos(((b.seed % 23) / 23) * Math.PI);
    const bS = Math.sin(((b.seed % 23) / 23) * Math.PI);

    // pass 1: hole backdrop + rim/melt height map (d stashed for pass 2)
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const li = (y - y0) * bw + (x - x0);
        const i = y * cw + x;
        const ds = fieldAt(distField, x, y);
        if (ds > cutD) continue;
        const d = Math.abs(ds) < exactBand ? distAt(x, y, i, p, b) : ds;
        dMap[li] = d;
        if (d <= 0) {
          const q = i * 4;
          o.data[q] = dr;
          o.data[q + 1] = dg;
          o.data[q + 2] = db;
          o.data[q + 3] = da;
          continue;
        }
        const rw = d <= exactBand ? rimWidth(x, y, b) : fieldAt(rimField, x, y);
        if (d <= rw) {
          // cracked, crumbly char crust: lifted Voronoi cells with thin
          // shadowed cracks, no round blisters (round 6)
          const s = charSurface(x, y, b);
          hMap[li] = s.h;
          cLift[li] = s.lift;
          cCrack[li] = s.crack;
          continue;
        }
        const end = fieldAt(endField, x, y);
        // the melt stretch: reach varies a lot around the hole (owner), wider
        // on the smoke side; meltEnd < end always, so the gate skips the
        // meltEnd noise past the scorch
        if (b.melt && d <= end) {
          const meltEnd = rw + (end - rw) * (0.45 + 0.5 * fieldAt(meltField, x, y));
          if (d <= meltEnd) {
            mMap![li] = meltEnd;
            const fo = smooth01(1 - (d - rw) / (meltEnd - rw));
            // heat blisters are rare now and vary wildly in size: one soft island
            // per patch of hot emulsion, most of them popped (round 6)
            const sel = valueNoise(x * b.invD2 * 0.7 + 5.3, y * b.invD2 * 0.7 - 2.1, b.seed + 208);
            const bu = x * bC - y * bS;
            const bv = x * bS + y * bC;
            const dm = smooth01((sel - 0.72) / 0.1) * fo * (0.7 + 1.4 * valueNoise(bu * b.invB1, bv * b.invB1, b.seed + 31));
            const pop = valueNoise(bu * b.invB2, bv * b.invB2, b.seed + 5) > 0.8;
            bMap![li] = pop ? -dm : dm;
            hMap[li] += pop ? -0.45 * dm : 0.7 * dm;
            // faint glossy smears: fbm bands elongated along a seeded direction
            const sm = fbm((x * ca - y * sa) * b.invSm * 3.4, (x * sa + y * ca) * b.invSm, b.seed + 131, 2);
            const ridge = smooth01(0.5 - Math.abs(sm - 0.5) * 3.2) * fo;
            hMap[li] += 0.3 * ridge * ridge;
          }
        }
      }
    }
    // blisters in the damaged photo (round 7): a seeded scatter — a few
    // clusters plus singles — so sizes (3-25 px), spacing and pockmarks vary
    // and never read as a pattern. They sit past the scorch, where the damage
    // pass applies their shaded relief.
    if (b.damageBand >= 20) {
      const pr = (k: number): number => cellUnit(k + 3, 9127, b.seed);
      type Bub = { x: number; y: number; r: number; squash: number; ang: number; peak: number; popped: boolean };
      const bubs: Bub[] = [];
      const add = (ang: number, off: number, r: number, seq: number): void => {
        const ux = Math.cos(ang);
        const uy = Math.sin(ang);
        const sd = Math.max(0, ux * b.upX + uy * b.upY);
        if (pr(300 + seq * 3) > 0.3 + 0.7 * sd) return; // denser on the smoke side
        const re = holeEdge(p, b, ux, uy);
        if (re <= 2) return;
        const dist = re + 1.35 * b.rimW + 0.9 * b.scorchBand + off;
        const x = b.cx + ux * dist;
        const y = b.cy + uy * dist;
        if (x < 6 || y < 6 || x >= cw - 6 || y >= ch - 6) return;
        // keep every blister outside the scorch, where the damage pass shades it
        const i = Math.round(y) * cw + Math.round(x);
        const d0 = distAt(Math.round(x), Math.round(y), i, p, b);
        if (d0 < scorchEnd(Math.round(x), Math.round(y), b, rimWidth(Math.round(x), Math.round(y), b)) + 1) return;
        const k = bubs.length;
        bubs.push({
          x, y, r,
          squash: 0.55 + 0.55 * pr(200 + k * 5),
          ang: 2 * Math.PI * pr(201 + k * 5),
          peak: 0.7 + 0.045 * r,
          popped: pr(202 + k * 5) > 0.8,
        });
      };
      const nCl = 2 + Math.floor(pr(0) * 3); // 2-4 clusters
      for (let c = 0; c < nCl; c++) {
        const ang = 2 * Math.PI * pr(20 + c * 7);
        const off0 = b.damageBand * (0.03 + 0.3 * pr(22 + c * 7));
        const n = 3 + Math.floor(pr(23 + c * 7) * 4); // 3-6 per cluster
        for (let i = 0; i < n; i++)
          add(ang + (pr(30 + c * 9 + i) - 0.5) * 0.3, off0 + (pr(40 + c * 9 + i) - 0.5) * b.damageBand * 0.14, 4 + 18 * Math.pow(pr(50 + c * 9 + i), 2.2), c * 8 + i);
      }
      const nS = Math.max(6, Math.min(18, Math.round(b.damageBand / 10)));
      for (let i = 0; i < nS * 3 && bubs.length < nCl * 6 + nS; i++) {
        const ang = 2 * Math.PI * pr(90 + i * 7);
        const off = b.damageBand * (0.03 + 0.85 * pr(92 + i * 7));
        add(ang, off, 4 + 18 * Math.pow(pr(93 + i * 7), 2.2), 200 + i);
      }
      for (const bp of bubs) {
        const ext = bp.r * 1.3 + 2;
        const gx0 = Math.max(x0, Math.floor(bp.x - ext));
        const gx1 = Math.min(x0 + bw, Math.ceil(bp.x + ext) + 1);
        const gy0 = Math.max(y0, Math.floor(bp.y - ext));
        const gy1 = Math.min(y0 + bh, Math.ceil(bp.y + ext) + 1);
        const ca = Math.cos(bp.ang);
        const sa = Math.sin(bp.ang);
        for (let y = gy0; y < gy1; y++) {
          for (let x = gx0; x < gx1; x++) {
            const i = y * cw + x;
            if (unionHole[i] === 1) continue;
            const dx = x - bp.x;
            const dy = y - bp.y;
            const u = (dx * ca + dy * sa) / bp.squash;
            const v = -dx * sa + dy * ca;
            const th = Math.atan2(v, u);
            const wob =
              0.66 +
              0.4 * valueNoise(th * 2.1 + bp.x * 0.017, bp.y * 0.017 + th * 0.7, b.seed + 871) +
              0.24 * valueNoise(th * 5.3 - bp.y * 0.011, bp.x * 0.011, b.seed + 873);
            const e = Math.hypot(u, v) / (bp.r * wob);
            if (e >= 1) continue;
            const h = bp.peak * (1 - e * e);
            const li = (y - y0) * bw + (x - x0);
            hMap[li] += bp.popped ? -0.4 * h : h;
            if (bMap !== null && h > Math.abs(bMap[li]!)) bMap[li] = bp.popped ? -h : h;
            if (bubH !== null && h > bubH[li]!) bubH[li] = h;
          }
        }
      }
    }
    const light = shade(hMap, bw, bh, 1.9);
    // the damage blisters get a softer light than the char crust: their own
    // field, so a steep little dome is a gentle highlight, not a white egg
    const bubLit = bubH !== null ? shade(bubH, bw, bh, 1.15) : null;

    // Wide heat damage is low-frequency: every factor the zone paints varies
    // over tens of px (all its inputs are coarse noise), so they are combined
    // once per 4-px grid point — fall, the three stain factors, the colour
    // hints and the mask — and bilinearly shared per pixel with one read.
    // Per pixel only the ramps (cut, fade), the grain, the far soot, the
    // blister relief and the photo blend remain.
    const dmgF: NoiseField | null = b.damageBand > 0 ? (() => {
      const cols = Math.ceil((x1 - x0) / 4) + 1;
      const rows = Math.ceil((y1 - y0) / 4) + 1;
      const data = new Float32Array(cols * rows * 7);
      for (let j = 0; j < rows; j++) {
        const gy = Math.min(y1 - 1, y0 + j * 4);
        for (let i = 0; i < cols; i++) {
          const gx = Math.min(x1 - 1, x0 + i * 4);
          // grid points of distField/endField are exact (sampled with distAt)
          const d = fieldAt(distField, gx, gy);
          const end = fieldAt(endField, gx, gy);
          const dx = gx - b.cx, dy = gy - b.cy;
          const R = Math.sqrt(dx * dx + dy * dy) || 1e-3;
          const side = Math.max(0, (dx * b.upX + dy * b.upY) / R);
          // irregular outer boundary, reaching further on the smoke side
          const q = (d - end) / b.damageBand / (0.62 + 0.55 * side)
            + 0.45 * (fbm(gx * b.invDmg * 1.4, gy * b.invDmg * 1.4, b.seed + 811, 2) - 0.5)
            + 0.22 * (valueNoise(gx * b.invDmg * 6.1, gy * b.invDmg * 6.1, b.seed + 813) - 0.5);
          const fall = q >= 1 ? 0 : smooth01(1 - Math.max(0, q));
          // blotches, not a ring: big clean gaps between the stained patches
          const patch = smooth01((fbm(gx * b.invDmg, gy * b.invDmg, b.seed + 803, 3) - 0.18) / 0.5);
          // a finer mottle on top of the big blotches: dirt, not an airbrush
          const tex = fbm(gx * b.invDmg * 3.4 + 4.3, gy * b.invDmg * 3.4 - 8.9, b.seed + 805, 2);
          const sideW = 0.5 + 0.7 * side; // the smoke side is the damaged side
          const greyMix = smooth01((valueNoise(gx * b.invDmg * 2.3 + 5.1, gy * b.invDmg * 2.3 - 3.7, b.seed + 827) - 0.52) / 0.24);
          const brownMix = smooth01((valueNoise(gx * b.invDmg * 1.3 + 2.7, gy * b.invDmg * 1.3 - 6.3, b.seed + 829) - 0.56) / 0.22);
          const cs = valueNoise(gx * b.invDmg * 1.9, gy * b.invDmg * 1.9, b.seed + 777);
          const base = (j * cols + i) * 7;
          data[base] = fall;
          data[base + 1] = 0.45 * fall * sideW * (0.22 + 0.78 * patch) * (0.55 + 0.85 * tex);
          data[base + 2] = 0.24 * fall * sideW * brownMix * (0.5 + 0.8 * tex);
          data[base + 3] = 0.15 * fall * sideW * greyMix * (0.6 + 0.6 * tex);
          data[base + 4] = smooth01((cs - 0.68) / 0.16) * fall * 0.45;
          data[base + 5] = smooth01((0.32 - cs) / 0.16) * fall * 0.45;
          data[base + 6] = fall * (0.16 + 0.84 * patch) * (0.5 + 0.9 * tex);
        }
      }
      // Cells whose four corner grid points all have fall = 0 can never
      // paint (bilinear of zeros): most of the outer ring is rejected there,
      // so this flag lets the per-pixel pass skip them before any read.
      // Each nonzero point marks the four cells that bilinearly read it.
      const dflags = new Uint8Array(cols * rows);
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          if (data[(j * cols + i) * 7]! <= 0) continue;
          for (let dj = -1; dj <= 0; dj++) {
            for (let di = -1; di <= 0; di++) {
              const a = i + di, bb = j + dj;
              if (a >= 0 && bb >= 0 && a < cols && bb < rows) dflags[bb * cols + a] = 1;
            }
          }
        }
      }
      return { data, cols, rows, x0, y0, step: 4, flags: dflags };
    })() : null;

    // snapshot after pass 1 (holes punched): the melt warp reads it, so the
    // photo slides a few px without dragging anything pass-2 wrote
    let snap: Uint8ClampedArray | null = null;
    if (b.melt) {
      snap = new Uint8ClampedArray(bnSz * 4);
      for (let y = 0; y < bh; y++) {
        const src = ((y0 + y) * cw + x0) * 4;
        snap.set(o.data.subarray(src, src + bw * 4), y * bw * 4);
      }
    }

    // pass 2: shaded char rim, melt warp and relief, scorch, halo — zones exclusive by d
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const li = (y - y0) * bw + (x - x0);
        const i = y * cw + x;
        const d = dMap[li];
        if (d <= 0) continue; // hole written in pass 1
        const q = i * 4;
        const rw = d <= exactBand ? rimWidth(x, y, b) : fieldAt(rimField, x, y);
        if (d <= rw) {
          if (unionHole[i] === 1) continue; // a neighbouring blob's hole keeps its backdrop
          const fade = edgeFade(x, y, cw, ch);
          if (fade <= 0) continue;
          const t = d / rw;
          const kk = Math.min(2.1, Math.max(0.3, light[li]));
          const lift = cLift[li]!;
          const crack = cCrack[li]!;
          // matte, near-black char: cells hold different greys, the cracks
          // between them are thin lighter ash lines, and the print light puts
          // a soft gloss on the raised cells' top-left edges
          const lit = 0.82 + 0.3 * kk;
          const spec = 36 * Math.max(0, kk - 1.1);
          // raised cells dry to a grey ash sheen, as in the photos
          const ashTop = 30 * smooth01((hMap[li]! - 0.8) / 0.6);
          // a scatter of pale ash specks on the smoked surface
          const fleck = valueNoise(x * 0.42, y * 0.42, b.seed + 4409) > 0.89 ? 20 : 0;
          const glow = crack * (9 + 8 * lift);
          const edgeAsh = (1 - smooth01(t / 0.08)) * crack * 16;
          // the hottest edge is the blackest: a little lift toward the scorch
          const body = 1 - 0.22 * (1 - t);
          for (let ch2 = 0; ch2 < 3; ch2++) {
            const photo = o.data[q + ch2]!;
            let char =
              (6 + 8 * lift * (0.85 + 0.15 * t)) * body * lit + spec + (ashTop + fleck) * ASH[ch2]! + glow * ASH[ch2]! + edgeAsh * ASH[ch2]!;
            char *= 0.92 + 0.16 * (photo / 255); // a whisper of the paper's texture
            o.data[q + ch2] = photo * (1 - fade) + char * fade;
          }
          charMask[li] = 1;
          claim[i] = 1;
          continue;
        }
        // the scorch reaches further where the heat did: noisy band width,
        // wider on the seeded smoke side, thinned before a mid-photo canvas side
        let end = fieldAt(endField, x, y);
        if (mL) end = Math.min(end, x - 3);
        if (mR) end = Math.min(end, cw - 4 - x);
        if (mT) end = Math.min(end, y - 3);
        if (mB) end = Math.min(end, ch - 4 - y);
        if (end <= rw + 0.5) continue;
        if (d <= end) {
          if (unionHole[i] === 1 || claim[i] === 1) continue;
          const fade = edgeFade(x, y, cw, ch);
          if (fade <= 0) continue;
          const meltEnd = mMap !== null ? mMap[li]! : 0;
          if (meltEnd > rw && d <= meltEnd) {
            // melted emulsion ran: the photo is smeared and pulled toward
            // the hole a few px (lead round 4), fading out
            const fo = smooth01(1 - (d - rw) / (meltEnd - rw));
            const wamp = 3.2 * fo * fade;
            if (wamp > 0.05) {
              const dx = x - b.cx;
              const dy = y - b.cy;
              const R = Math.sqrt(dx * dx + dy * dy) || 1e-3;
              const ox = Math.round(((dx / R) * 0.75 + (fbm(x * b.invW, y * b.invW, b.seed + 41, 2) - 0.5) * 1.3) * wamp);
              const oy = Math.round(((dy / R) * 0.75 + (fbm(x * b.invW + 7.7, y * b.invW - 3.1, b.seed + 97, 2) - 0.5) * 1.3) * wamp);
              const sx = Math.min(bw - 1, Math.max(0, x - x0 + ox));
              const sy = Math.min(bh - 1, Math.max(0, y - y0 + oy));
              const sq = (sy * bw + sx) * 4;
              // never drag the backdrop out of the hole: it would leave fake
              // hole-coloured specks in the smear
              const dragBackdrop = snap![sq] === dr && snap![sq + 1] === dg && snap![sq + 2] === db && snap![sq + 3] === da;
              if (!dragBackdrop) {
                o.data[q] = snap![sq];
                o.data[q + 1] = snap![sq + 1];
                o.data[q + 2] = snap![sq + 2];
                o.data[q + 3] = snap![sq + 3];
              }
            }
            // shaded relief of the heat blisters and smears (subtler than the
            // char, which must read first — round 6)
            const g = 1 + (light[li]! - 1) * 0.6 * fade;
            o.data[q] *= g;
            o.data[q + 1] *= g;
            o.data[q + 2] *= g;
            // popped blisters: dark crater floor, light curled ring
            const bl = bMap![li]!;
            if (bl < 0) {
              const dome = -bl;
              if (dome > 0.45) {
                const t2 = (dome - 0.45) / 0.55;
                const cg = 1 - 0.35 * t2 * t2 * fade;
                o.data[q] *= cg;
                o.data[q + 1] *= cg;
                o.data[q + 2] *= cg;
              } else if (dome > 0.12) {
                const cg = 1 + 0.1 * smooth01((dome - 0.12) / 0.33) * fade;
                o.data[q] *= cg;
                o.data[q + 1] *= cg;
                o.data[q + 2] *= cg;
              }
            }
          }
          // the heat stain: a blotch-warped walk down the warm ramp, blended
          // toward the target colour (lightens dark subjects, browns light ones)
          let u = (d - rw) / (end - rw);
          u += 0.22 * (fieldAt(warpField, x, y) - 0.5);
          if (u < 0) u = 0;
          else if (u > 1) u = 1;
          let s0: number, s1: number, fu: number;
          if (u <= 0.45) {
            s0 = 0;
            s1 = 1;
            fu = u / 0.45;
          } else if (u <= 0.8) {
            s0 = 1;
            s1 = 2;
            fu = (u - 0.45) / 0.35;
          } else {
            s0 = 2;
            s1 = 3;
            fu = (u - 0.8) / 0.2;
          }
          const str = 0.72 * (1 - smooth01((u - 0.6) / 0.4)) * fade;
          if (str > 0.004) {
            for (let ch2 = 0; ch2 < 3; ch2++) {
              const t0 = STAIN[s0]![ch2]!;
              const t1 = STAIN[s1]![ch2]!;
              o.data[q + ch2] = o.data[q + ch2] * (1 - str) + (t0 + (t1 - t0) * fu) * str;
            }
          }
          // blotchy colour shifts on top: magenta/cyan hints near the rim,
          // desaturated grey-brown patches
          const cs = fieldAt(csField, x, y);
          const mS = smooth01((cs - 0.62) / 0.2) * (1 - u);
          const cS = smooth01((0.38 - cs) / 0.2) * (1 - u);
          const gS = smooth01((fieldAt(gsField, x, y) - 0.6) / 0.25) * 0.7 * fade;
          if (mS > 0 || cS > 0 || gS > 0) {
            const lum = 0.35 * o.data[q]! + 0.5 * o.data[q + 1]! + 0.15 * o.data[q + 2]!;
            for (let ch2 = 0; ch2 < 3; ch2++) {
              let f = 1 + mS * MAGENTA[ch2] + cS * CYAN[ch2];
              f += (lum * 0.92 - o.data[q + ch2]!) * gS / (o.data[q + ch2]! || 1); // pull toward grey-brown
              o.data[q + ch2] *= f;
            }
          }
          // soot: dark flecks and crumbs in the scorch, denser near the char
          const so = sootAt(x, y, b, u) * fade;
          if (so > 0) {
            const cg = 1 - so;
            o.data[q] *= cg;
            o.data[q + 1] *= cg;
            o.data[q + 2] *= cg;
          }
          continue;
        }
        // wide heat damage (round 7): blotchy yellowing/browning, grey-brown
        // patches, colour separation, faint soot and shaded blisters reaching
        // far past the scorch, so the burn sits in the photo instead of on it
        if (b.damageBand > 0 && d > end && d <= end + b.damageBand) {
          if (unionHole[i] === 1 || claim[i] === 1) continue;
          // zero-fall cells (outside the noisy boundary) paint nothing: skip
          // them before any field read — blisters are exempt, their relief
          // reaches past the boundary
          const hasBub = bMap !== null && bMap[li] !== 0;
          if (!hasBub && dmgF!.flags![Math.min(dmgF!.rows - 1, ((y - dmgF!.y0) / 4) | 0) * dmgF!.cols + Math.min(dmgF!.cols - 1, ((x - dmgF!.x0) / 4) | 0)] === 0) continue;
          const fade = edgeFade(x, y, cw, ch);
          if (fade <= 0) continue;
          // stop the zone softly before a mid-photo canvas side (never a line)
          let cut = 1;
          if (mL) cut = Math.min(cut, (x - 2) / 30);
          if (mR) cut = Math.min(cut, (cw - 1 - x - 2) / 30);
          if (mT) cut = Math.min(cut, (y - 2) / 30);
          if (mB) cut = Math.min(cut, (ch - 1 - y - 2) / 30);
          if (cut <= 0) continue;
          cut = Math.min(1, cut);
          // every smooth factor comes from the 4-px grid: [fall, stain, brown,
          // grey, magenta, cyan, mask]; fall = 0 past the irregular boundary
          const g = dmgAt(dmgF!, x, y);
          const fall = g[0]!;
          const str = 0.52 * g[6]! * cut * fade;
          if (str <= 0.002 && !hasBub) continue;
          const qd = i * 4;
          // three overlaid stains give the damage structure: a warm yellow
          // lift (yellows paper, lifts dark skin), darker brown patches, and
          // desaturated grey-brown patches, each on its own blotch mask;
          // a fine grain keeps the stain from reading as an airbrushed smudge
          const grain = 0.85 + 0.3 * cellUnit(x | 0, y | 0, b.seed + 807);
          const stain = g[1]! * grain * cut * fade;
          const brown = g[2]! * cut * fade;
          const greyS = g[3]! * cut * fade;
          const lum = 0.35 * o.data[qd]! + 0.5 * o.data[qd + 1]! + 0.15 * o.data[qd + 2]!;
          for (let ch2 = 0; ch2 < 3; ch2++) {
            const target = ch2 === 0 ? 220 : ch2 === 1 ? 200 : 142;
            let v = o.data[qd + ch2]! * (1 - stain) + target * stain;
            v *= 1 - brown;
            v += (lum * 1.02 - v) * greyS;
            o.data[qd + ch2] = v;
          }
          // a hint of magenta/cyan separation inside the stain
          const mS = g[4]!;
          const cS = g[5]!;
          if (mS > 0 || cS > 0)
            for (let ch2 = 0; ch2 < 3; ch2++) o.data[qd + ch2] *= 1 + mS * MAGENTA[ch2] + cS * CYAN[ch2];
          // blisters: shaded relief, popped ones dark in the middle
          const dl = bubLit !== null ? (bubLit[li]! - 1) * 60 : 0;
          o.data[qd] += dl;
          o.data[qd + 1] += dl;
          o.data[qd + 2] += dl;
          const bl = bMap !== null ? bMap[li]! : 0;
          if (bl < 0) {
            const dome = -bl;
            if (dome > 0.5) {
              const t2 = (dome - 0.5) / 0.7;
              const cg = 1 - 0.2 * t2 * t2 * Math.min(1, fall * 2);
              o.data[qd] *= cg;
              o.data[qd + 1] *= cg;
              o.data[qd + 2] *= cg;
            } else if (dome > 0.12) {
              const cg = 1 + 0.06 * smooth01((dome - 0.12) / 0.38) * Math.min(1, fall * 2);
              o.data[qd] *= cg;
              o.data[qd + 1] *= cg;
              o.data[qd + 2] *= cg;
            }
          }
          // the voro flecks of the far soot are stamped after the whole band
          // (drawFarSoot below); its faint 1-px white-noise dust stays here,
          // it has no grid
          const so2 = valueNoise(x * 0.55, y * 0.55, b.seed + 6203) > 0.986 ? 0.2 * 0.45 * 0.65 * fall * 0.7 : 0;
          if (so2 > 0) {
            const cg = 1 - so2;
            o.data[qd] *= cg;
            o.data[qd + 1] *= cg;
            o.data[qd + 2] *= cg;
          }
          continue;
        }
        if (b.haloBand > 0 && d <= end + b.haloBand) {
          if (unionHole[i] === 1 || claim[i] === 1) continue;
          const t = (1 - (d - end) / b.haloBand) * edgeFade(x, y, cw, ch);
          if (t <= 0) continue;
          for (let ch2 = 0; ch2 < 3; ch2++) o.data[q + ch2] *= 1 + t * WARM[ch2];
        }
      }
    }

    // Far soot, rasterized: 1-4 px flecks at the soot Voronoi points past the
    // scorch, a constant value each — roughly one cell in five makes one, so
    // walk the cells and stamp the few discs instead of searching Voronoi per
    // pixel. Each disc keeps the damage block's gates (past the scorch,
    // inside the noisy boundary, not a hole or a claim, fade > 0) and
    // composes after the stains, exactly where the per-pixel version did.
    // shortcut: rare corner pixels whose true nearest point sits in another
    // cell keep this cell's fleck — sub-2 px crescents on sparse specks.
    if (dmgF !== null) {
      const inv = b.invSoot;
      const s6 = b.seed + 6101;
      const ci0 = Math.max(0, Math.floor((x0 - 1) * inv));
      const ci1 = Math.ceil(x1 * inv);
      const cj0 = Math.max(0, Math.floor((y0 - 1) * inv));
      const cj1 = Math.ceil(y1 * inv);
      for (let cj = cj0; cj < cj1; cj++) {
        for (let ci = ci0; ci < ci1; ci++) {
          const id = cellUnit(ci, cj, s6 ^ 0x5bd1e995);
          if (id <= 0.82) continue; // this cell's point makes no fleck
          const rad = (0.12 + 0.14 * id) / inv; // fleck radius in px
          const pxc = (ci + cellUnit(ci, cj, s6)) / inv;
          const pyc = (cj + cellUnit(ci, cj, s6 ^ 0x68bc21eb)) / inv;
          const so = (0.24 + 0.32 * id) * 0.45 * 0.65 * 0.7; // near = 0 out here; fall × 0.7 per pixel
          const gy0 = Math.max(y0, Math.floor(pyc - rad));
          const gy1 = Math.min(y1, Math.ceil(pyc + rad) + 1);
          const gx0 = Math.max(x0, Math.floor(pxc - rad));
          const gx1 = Math.min(x1, Math.ceil(pxc + rad) + 1);
          for (let y = gy0; y < gy1; y++) {
            for (let x = gx0; x < gx1; x++) {
              const ddx = x - pxc, ddy = y - pyc;
              if (ddx * ddx + ddy * ddy > rad * rad) continue;
              const i = y * cw + x;
              if (unionHole[i] === 1 || claim[i] === 1) continue;
              const li = (y - y0) * bw + (x - x0);
              const end = fieldAt(endField, x, y);
              if (dMap[li]! <= end || dMap[li]! > end + b.damageBand) continue;
              if (edgeFade(x, y, cw, ch) <= 0) continue;
              const fall = dmgAt(dmgF, x, y)[0]!;
              if (fall <= 0) continue;
              const cg = 1 - so * fall;
              const qd = i * 4;
              o.data[qd] *= cg;
              o.data[qd + 1] *= cg;
              o.data[qd + 2] *= cg;
            }
          }
        }
      }
    }
    // Round 8 coverage guarantee: every target pixel ends up in the hole or in
    // the char crust. A handful can slip past the crust where the local char
    // width is thinner than the radial inset; fill them with the same cracked
    // char, so the softened erase never shows through the target.
    const maskCols = Math.ceil((c.core.x1 - c.core.x0) / c.b);
    const maskRows = Math.ceil((c.core.y1 - c.core.y0) / c.b);
    const owned = (x: number, y: number): boolean => {
      const ci = Math.floor((x - x0 + x0 + canvas.x0 - c.core.x0) / c.b); // canvas-local x
      const cj = Math.floor((y + canvas.y0 - c.core.y0) / c.b);
      if (ci < 0 || cj < 0 || ci >= maskCols || cj >= maskRows) return false;
      return p.mask[cj * maskCols + ci] === 1;
    };
    for (let y = y0; y < y0 + bh; y++) {
      for (let x = x0; x < x0 + bw; x++) {
        const i = y * cw + x;
        if (blocked[i] === 0 || !owned(x + canvas.x0, y + canvas.y0)) continue;
        const li = (y - y0) * bw + (x - x0);
        if (dMap[li]! <= 0 || charMask[li] === 1) continue; // hole or already crust
        const s = charSurface(x, y, b);
        const q = i * 4;
        for (let ch2 = 0; ch2 < 3; ch2++) {
          const photo = o.data[q + ch2]!;
          const char = (5 + 7 * s.lift * 0.85) * 0.8 + s.crack * (8 + 7 * s.lift) * ASH[ch2]!;
          o.data[q + ch2] = char * (0.92 + 0.16 * (photo / 255));
        }
      }
    }
    // curled flaps sit on top of the char and the hole's backdrop
    if (b === p.main) drawFlaps(p, b, dMap, x0, y0, bw, bh);
  };

  // phase 2: every blob of every patch, main first then its secondaries
  for (const p of patches) {
    loadField(p);
    for (const b of [p.main, ...p.secs]) drawBlob(p, b);
  }
}
