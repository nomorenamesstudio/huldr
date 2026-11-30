import { padOf } from './pad.ts';
import { type Img, type Rect } from '../img.ts';
import type { Rng } from '../rng.ts';
import { backdropRgba } from './backdrop.ts';
import { shade } from './height.ts';
import { fbm, valueNoise, worley } from './noise.ts';
import { patchesOf } from './patches.ts';
import type { AnalogSettings, Core } from '../types.ts';

/** One burn hole: a patch's main blob or a secondary spot. Rect mains are a
 *  per-bin polar outline — a lean base ellipse under three noise scales
 *  (2-3 big asymmetric lobes, 5-8 medium bumps, fine rags), floored bin-by-bin
 *  at the dilated containment profile so coverage stays exact while the
 *  tight outline stays organic; the spread-1 bays (where the burn did not
 *  reach) rest on a wavy smoothed envelope that never echoes the box, and a
 *  seeded dipole plus a guaranteed x push make one side reach clearly
 *  further than the other (owner: no mirror symmetry, no egg). Secondaries
 *  are free small polar blobs near the main hole, merging into it as bites
 *  (rect patches; painted spots stay clear so their union has no sharp
 *  junction); brush mains grow from the painted blocks' smooth field, one
 *  block out, so thin strokes stay thin and no outline follows a 16 px step.
 *  Zones inside out: char rim of wildly varying width with an ash lip
 *  at the edge (thin and crisp vs thick and crusty with bubbles), a
 *  melted-emulsion stretch inside the scorch band (few-px warp, glossy
 *  smears, blisters — some popped into craters), blotchy heat discolouration,
 *  faint halo. */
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
  invBs: number; // rim bubble cell scale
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
};

/** One 8-connected hide patch: its main blob plus seeded secondary spots, the
 *  brush field-model growth parameters, all canvas-local px. */
type Patch = {
  mask: Uint8Array;
  bx0: number; by0: number; bx1: number; by1: number;
  cx: number; cy: number;
  seed: number;
  polar: boolean;
  k: number; // Spread blend: 0 = tightest organic burn containing the box, 1 = full lobed ellipse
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

/** The char rim's width at a pixel: one coarse full-range octave, so the rim
 *  runs thin and crisp in places and thick and crusty in others (0.25..2x the
 *  mean), never a uniform band. */
function rimWidth(x: number, y: number, b: Blob): number {
  return b.rimW * (0.25 + 1.75 * valueNoise(x * b.invM, y * b.invM, b.seed + 913));
}

const smooth01 = (v: number): number => {
  const t = v < 0 ? 0 : v > 1 ? 1 : v;
  return t * t * (3 - 2 * t);
};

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

// scorch tint stops (lead round 4): near-black char edge → dark brown →
// amber/yellow → faint yellowed paper, blended TOWARD the target so dark
// subjects lighten visibly — a multiply-only tint vanishes on dark skin
const STAIN: readonly (readonly [number, number, number])[] = [
  [58, 40, 26],
  [122, 78, 42],
  [206, 158, 88],
  [228, 206, 150],
];
// heat halo: slight warmth only
const WARM = [0.035, 0.006, -0.028];
// colour-separation hints inside the scorch band (owner: a hint, never a wash)
const MAGENTA = [0.05, -0.025, 0.06];
const CYAN = [-0.035, 0.015, 0.055];

/**
 * Burn (plan Task 3): film melting in a projector gate. Per 8-connected hide
 * patch one organically lobed hole showing the backdrop — rect patches as a
 * per-bin polar outline with 2-3 big asymmetric lobes plus 5-8 medium bumps
 * (containment-floored, so it never echoes the box), brush patches as a lobed
 * growth from the painted blocks' rounded field — plus 1-3 seeded secondary
 * spots (bites merging into a box's outline or small separate scorch holes,
 * each with its own rim). Around every hole: a crusty char rim whose width
 * varies wildly along the edge, a melted-emulsion stretch (few-px warp of the
 * photo, glossy smears, blisters — some popped into craters), a scorch band
 * that browns the photo with an irregular, blotchy reach (amber staining,
 * magenta/cyan hints, desaturated grey-brown patches) and a faint warm halo.
 * Every tint fades to exactly the original well inside the canvas. Draws in
 * place on the canvas crop `o` and reads only the erased and softened crop,
 * the settings and the rng, so applyAnalog's detail-independence argument holds.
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
  const sd = new Float32Array(n); // the brush base's signed distance, rebuilt per patch
  const unionHole = new Uint8Array(n);
  const claim = new Uint8Array(n);

  // apply.ts's burn canvas pad (0.6 × core long side, review round 2),
  // recomputed to tell mid-photo canvas sides (the zones must end inside
  // those) from image-clipped sides, where the burn runs off the photo
  const padCanvas = padOf(c, 'burn');
  const mid = (v: number, want: number) => v === want;
  const polar = c.hide === null; // rect patches: the polar model; brush: the field model
  const bubbleAmp = 0.8 + 0.6 * a.burnRim;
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

    // scorch (review round 2): 6-25 px, scaled with the hole and burnRim, visible
    const scorchOf = (holeR: number, soft: number): number =>
      Math.min(Math.max(6, 0.055 * (1 + a.burnRim) * holeR), 25 * (0.6 + 0.4 * a.burnRim), soft);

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
      const rimW = Math.min(3 + 22 * a.burnRim + 0.12 * a.burnRim * 0.5 * (ax + ay), 0.25 * Math.max(4, Math.min(rx, ry)));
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
      const scorchBand = Math.max(0, Math.min(Math.max(12, 0.17 * Math.max(ax, ay)) * (0.8 + 0.4 * a.burnRim), 90, 0.75 * soft));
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
      let rMax = 0;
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
        r[bn] = rr;
        if (rr > rMax) rMax = rr;
      }
      main = {
        cx, cy, seed, r, containS, fineAmp,
        invF: 1 / Math.min(30, Math.max(10, 0.06 * (ax + ay))),
        reach: rMax + fineAmp + 2,
        rimW,
        invM: 1 / Math.max(10, 0.35 * rMax),
        invBs: 1 / Math.min(14, Math.max(6, rimW * 1.3)),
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
      nLow = angularNoise(fLow, seed ^ 0x71a2bf3);
      nMed = angularNoise(fMed, seed ^ 0x3c9c2f7d);
      invBay = 1 / Math.max(34, 0.9 * S + 24);
      main = {
        cx, cy, seed, r: null, containS: null, fineAmp,
        invF: 1 / Math.max(6, Math.min(16, 0.09 * S + 5)),
        reach: baseR + k * pad + growMax + 2,
        rimW,
        invM: 1 / Math.max(10, 0.35 * holeR),
        invBs: 1 / Math.min(14, Math.max(6, rimW * 1.3)),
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
      };
    }

    // secondary burns (owner): 1-3 seeded spots near the main hole — placed
    // inside its outline they merge as bites, further out they stand alone as
    // small scorch holes; each with its own rim and scorch, never covering
    // anything (containment is the main blob's job alone)
    const secs: Blob[] = [];
    const holeR = main.reach;
    const nSec = holeR >= 25 ? Math.min(3, 1 + Math.floor(3 * rng.random() * Math.min(1, holeR / 140))) : 0;
    for (let s = 0; s < nSec; s++) {
      const sSeed = rng.randrange(0x7fffffff);
      const ang = 2 * Math.PI * rng.random();
      // a rect spot inside the outline merges as a bite; on the rounded brush
      // base a bite leaves a sharp junction in the union, so painted spots stay
      // clear of the main hole and read as their own little burns
      const distF = polar ? 0.5 + 0.9 * rng.random() : 1.25 + 0.45 * rng.random();
      const sRf = 0.05 + 0.06 * rng.random();
      const A2 = 0.3 + 0.25 * rng.random();
      const rimF = 0.45 + 0.3 * rng.random();
      const scF = 0.6 + 0.5 * rng.random();
      const sR = Math.max(5, sRf * holeR);
      const n2 = angularNoise(0.45 + 0.3 * ((sSeed % 13) / 13), sSeed ^ 0x71a2bf3);
      const m2 = angularNoise(1.1, sSeed ^ 0x3c9c2f7d);
      const rimW2 = Math.max(1.5, rimF * main.rimW);
      const scorch2 = Math.max(3, scF * main.scorchBand);
      // a real scorch ring, not a dot: each spot browns a visible band around itself
      const halo2 = Math.max(4, Math.min(0.6 * main.haloBand, 0.08 * sR + 2));
      const fineAmp2 = Math.min(2 + 0.02 * sR, 5);
      const r2 = new Float32Array(NB);
      let rMax2 = 0;
      for (let bn = 0; bn < NB; bn++) {
        const nl = 2 * n2[bn]! - 1;
        const nm = 2 * m2[bn]! - 1;
        const rT2 = sR * (1.05 + 0.5 * (0.5 + 0.5 * (0.62 * nl + 0.38 * nm)));
        const rF2 = Math.max(sR * (1 + A2 * nl + 0.12 * nm), 0.55 * sR);
        const rr = rT2 + (rF2 - rT2) * k;
        r2[bn] = rr;
        if (rr > rMax2) rMax2 = rr;
      }
      const reach2 = rMax2 + fineAmp2 + 2;
      // keep every zone of the spot clear of the canvas ring (owner: inside
      // the canvas like everything else)
      const M = 3 + reach2 + 2.05 * rimW2 + 1.65 * scorch2 + halo2;
      const sx = cx + Math.cos(ang) * distF * holeR;
      const sy = cy + Math.sin(ang) * distF * holeR;
      if (sx < M || sx > cw - M || sy < M || sy > ch - M) continue; // no room for this seed
      secs.push({
        cx: sx, cy: sy, seed: sSeed, r: r2, containS: null, fineAmp: fineAmp2,
        invF: 1 / Math.max(5, 0.3 * sR),
        reach: reach2,
        rimW: rimW2,
        invM: 1 / Math.max(8, 0.5 * sR),
        invBs: 1 / Math.min(14, Math.max(5, rimW2 * 1.3)),
        melt: false,
        invW: 0, invSm: 0, invB1: 0, invB2: 0,
        invD: 1 / Math.max(10, 0.7 * scorch2),
        invD2: 1 / Math.max(16, 1.5 * scorch2),
        scorchBand: scorch2,
        invSc: 1 / (18 + 0.4 * sR),
        haloBand: halo2,
      });
    }

    return { mask, bx0, by0, bx1, by1, cx, cy, seed, polar, k, main, secs, sd: polar ? null : sd, nLow, nMed, pad, bulge, lobeAmp, medAmp, bayAmp, invBay };
  });

  /** Load one patch's field into the shared buffers (both phases need it). */
  const loadField = (p: Patch): void => {
    if (p.polar) return;
    blockDistance(D, cw, ch, c, canvas, p);
    smoothBase(D, p.sd!, cw, ch, baseOff, blurR, p.bayAmp, p.invBay, p.seed);
  };

  /** Signed px distance from a blob's hole edge (<= 0 inside the hole). */
  const distAt = (x: number, y: number, i: number, p: Patch, b: Blob): number => {
    if (b.r === null) {
      // the smooth base is the bays' floor; lobes, rags and Spread grow outward
      // from it, and edgeFade collapses only the growth on the canvas ring
      return p.sd![i]! - (p.k * p.pad + grow(x, y, p)) * edgeFade(x, y, cw, ch);
    }
    const dx = x - b.cx;
    const dy = y - b.cy;
    const R = Math.hypot(dx, dy) || 1e-3;
    // per-bin interpolation; both endpoints of every bin sit at or above the
    // containment floor, and the blend is linear, so the interpolation cannot
    // dip below the interpolated floor (coverage stays exact)
    let f = (Math.atan2(dy, dx) + Math.PI) * (NB / (2 * Math.PI)) - 0.5;
    let b0 = Math.floor(f);
    const fr = f - b0;
    if (b0 < 0) b0 += NB;
    const b1 = b0 + 1 === NB ? 0 : b0 + 1;
    const rags = b.fineAmp * (fbm(x * b.invF, y * b.invF, b.seed + 13, 3) - 0.5) * 2;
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

  // phase 1: the exact union of all holes (mains and secondaries), so one
  // blob's rim, scorch or halo can never tint another blob's hole (coverage:
  // those pixels must stay the exact backdrop colour)
  for (const p of patches) {
    loadField(p);
    for (const b of [p.main, ...p.secs]) {
      const [x0, y0, x1, y1] = bandOf(b, p, b.reach);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * cw + x;
          if (distAt(x, y, i, p, b) <= 0) unionHole[i] = 1;
        }
      }
    }
  }

  /** Draw one blob's zones: hole backdrop + rim/melt height, shade, then the
   *  colour passes. Band-local buffers: secondaries shade over a tiny band
   *  instead of the whole canvas. */
  const drawBlob = (p: Patch, b: Blob): void => {
    const reach = b.reach + 2.05 * b.rimW + 1.65 * b.scorchBand + b.haloBand + 2;
    const [x0, y0, x1, y1] = bandOf(b, p, reach);
    const bw = x1 - x0;
    const bh = y1 - y0;
    if (bw <= 0 || bh <= 0) return;
    const dMap = new Float32Array(bw * bh);
    const hMap = new Float32Array(bw * bh);
    // the melted-emulsion stretch ends inside the scorch band, per pixel
    const mMap = b.melt ? new Float32Array(bw * bh) : null; // melt end, 0 = not in the melt
    const bMap = b.melt ? new Float32Array(bw * bh) : null; // blister dome, negative = popped
    const bnSz = bw * bh;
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
    const bStr1 = 1 + 1.6 * ((b.seed % 11) / 11);
    const bStr2 = 1 + 2.2 * ((b.seed % 17) / 17);

    // pass 1: hole backdrop + rim/melt height map (d stashed for pass 2)
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const li = (y - y0) * bw + (x - x0);
        const i = y * cw + x;
        const d = distAt(x, y, i, p, b);
        dMap[li] = d;
        if (d <= 0) {
          const q = i * 4;
          o.data[q] = dr;
          o.data[q + 1] = dg;
          o.data[q + 2] = db;
          o.data[q + 3] = da;
          continue;
        }
        const rw = rimWidth(x, y, b);
        if (d <= rw) {
          const dome = Math.max(0, 1 - worley(x * b.invBs, y * b.invBs, b.seed ^ 0x5bd1e995) / 0.62);
          // lifted char lip at the hole edge + blisters, crusty only where the rim runs thick
          hMap[li] = 1.3 * (1 - d / rw) ** 2 + bubbleAmp * Math.min(1.6, rw / b.rimW) * dome * dome;
          continue;
        }
        if (!b.melt) continue;
        // the melt stretch: reach varies a lot around the hole (owner)
        const end = rw + b.scorchBand * (0.3 + 1.5 * valueNoise(x * b.invSc, y * b.invSc, b.seed + 555));
        const meltEnd = rw + (end - rw) * (0.45 + 0.5 * valueNoise(x * b.invSc * 0.8 + 11, y * b.invSc * 0.8 - 7, b.seed + 333));
        if (d > meltEnd) continue;
        mMap![li] = meltEnd;
        const fo = smooth01(1 - (d - rw) / (meltEnd - rw));
        // raised emulsion blisters: fbm islands at two scales, elongated along
        // a seeded direction, denser near the rim, a few larger ones further
        // out, some popped into craters — sized to read at phone viewing
        // distance (lead round 4)
        const mask = valueNoise(x * b.invD2, y * b.invD2, b.seed + 202);
        const bu = x * bC - y * bS;
        const bv = x * bS + y * bC;
        const dome1 = smooth01((fbm(bu * bStr1 * b.invB1, bv * b.invB1, b.seed + 31, 2) - 0.62) / 0.14) * fo * smooth01((mask - 0.3) / 0.25);
        const dome2 = smooth01((fbm(bu * bStr2 * b.invB2, bv * b.invB2, b.seed + 87, 2) - 0.66) / 0.13) * (1 - fo) * smooth01((mask - 0.5) / 0.25);
        const dm = dome1 * 1.5 + dome2 * 1.9;
        const pop = valueNoise(x * b.invB2, y * b.invB2, b.seed + 5) > 0.78;
        bMap![li] = pop ? -dm : dm;
        hMap[li] += pop ? -0.75 * dm : dm;
        // glossy smears: fbm bands elongated along a seeded direction
        const sm = fbm((x * ca - y * sa) * b.invSm * 3.4, (x * sa + y * ca) * b.invSm, b.seed + 131, 2);
        const ridge = smooth01(0.5 - Math.abs(sm - 0.5) * 3.2) * fo;
        hMap[li] += 0.55 * ridge * ridge;
      }
    }
    const light = shade(hMap, bw, bh, 1.3);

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
        const rw = rimWidth(x, y, b);
        if (d <= rw) {
          if (unionHole[i] === 1) continue; // a neighbouring blob's hole keeps its backdrop
          const fade = edgeFade(x, y, cw, ch);
          if (fade <= 0) continue;
          const t = d / rw;
          const kk = Math.min(2.1, Math.max(0.3, light[li]));
          // ash lip at the hottest edge: paper -> ash -> char -> scorch, the
          // zone order of a real burn (vision review round 5)
          const ash = 1 - smooth01((t - 0.16) / 0.14);
          for (let ch2 = 0; ch2 < 3; ch2++) {
            // char keeps a whisper of the photo's own texture: it darkened,
            // it did not get painted over (vision review round 4)
            let char = ((ch2 === 0 ? 9 + 73 * t : ch2 === 1 ? 6 + 40 * t : 4 + 20 * t) + 0.15 * o.data[q + ch2]) * kk; // near black -> dark brown
            if (ash > 0) char = char * (1 - ash) + ((ch2 === 0 ? 168 : ch2 === 1 ? 158 : 146) + 0.3 * o.data[q + ch2]) * 0.62 * kk * ash;
            o.data[q + ch2] = o.data[q + ch2] * (1 - fade) + char * fade;
          }
          claim[i] = 1;
          continue;
        }
        // the scorch reaches further where the heat did: noisy band width,
        // thinned to nothing before a mid-photo canvas side
        let end = rw + b.scorchBand * (0.3 + 1.5 * valueNoise(x * b.invSc, y * b.invSc, b.seed + 555));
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
            const wamp = 7 * fo * fade;
            if (wamp > 0.05) {
              const dx = x - b.cx;
              const dy = y - b.cy;
              const R = Math.hypot(dx, dy) || 1e-3;
              const ox = Math.round(((dx / R) * 0.75 + (fbm(x * b.invW, y * b.invW, b.seed + 41, 2) - 0.5) * 1.3) * wamp);
              const oy = Math.round(((dy / R) * 0.75 + (fbm(x * b.invW + 7.7, y * b.invW - 3.1, b.seed + 97, 2) - 0.5) * 1.3) * wamp);
              const sx = Math.min(bw - 1, Math.max(0, x - x0 + ox));
              const sy = Math.min(bh - 1, Math.max(0, y - y0 + oy));
              const sq = (sy * bw + sx) * 4;
              // never drag the see-through hole out over the photo (Transparent)
              if (!(snap![sq + 3] === 0 && o.data[q + 3] !== 0)) {
                o.data[q] = snap![sq];
                o.data[q + 1] = snap![sq + 1];
                o.data[q + 2] = snap![sq + 2];
                o.data[q + 3] = snap![sq + 3];
              }
            }
            // shaded relief of blisters and smears (top-left light, like the
            // rim; stronger than the rim — blisters must read at phone size)
            const g = 1 + (light[li]! - 1) * 1.15 * fade;
            o.data[q] *= g;
            o.data[q + 1] *= g;
            o.data[q + 2] *= g;
            // popped blisters: dark crater floor, light curled ring
            const bl = bMap![li]!;
            if (bl < 0) {
              const dome = -bl;
              if (dome > 0.45) {
                const t2 = (dome - 0.45) / 0.55;
                const cg = 1 - 0.5 * t2 * t2 * fade;
                o.data[q] *= cg;
                o.data[q + 1] *= cg;
                o.data[q + 2] *= cg;
              } else if (dome > 0.12) {
                const cg = 1 + 0.14 * smooth01((dome - 0.12) / 0.33) * fade;
                o.data[q] *= cg;
                o.data[q + 1] *= cg;
                o.data[q + 2] *= cg;
              }
            }
          }
          // the heat stain: a blotch-warped walk down the warm ramp, blended
          // toward the target colour (lightens dark subjects, browns light ones)
          let u = (d - rw) / (end - rw);
          u += 0.22 * (valueNoise(x * b.invD, y * b.invD, b.seed + 606) - 0.5);
          if (u < 0) u = 0;
          else if (u > 1) u = 1;
          let s0: number, s1: number, fu: number;
          if (u <= 0.35) {
            s0 = 0;
            s1 = 1;
            fu = u / 0.35;
          } else if (u <= 0.75) {
            s0 = 1;
            s1 = 2;
            fu = (u - 0.35) / 0.4;
          } else {
            s0 = 2;
            s1 = 3;
            fu = (u - 0.75) / 0.25;
          }
          const str = 0.75 * (1 - smooth01((u - 0.55) / 0.45)) * fade;
          if (str > 0.004) {
            for (let ch2 = 0; ch2 < 3; ch2++) {
              const t0 = STAIN[s0]![ch2]!;
              const t1 = STAIN[s1]![ch2]!;
              o.data[q + ch2] = o.data[q + ch2] * (1 - str) + (t0 + (t1 - t0) * fu) * str;
            }
          }
          // blotchy colour shifts on top: magenta/cyan hints near the rim,
          // desaturated grey-brown patches
          const cs = valueNoise(x * b.invD, y * b.invD, b.seed + 777);
          const mS = smooth01((cs - 0.62) / 0.2) * (1 - u);
          const cS = smooth01((0.38 - cs) / 0.2) * (1 - u);
          const gS = smooth01((valueNoise(x * b.invD2, y * b.invD2, b.seed + 888) - 0.6) / 0.25) * 0.7 * fade;
          if (mS > 0 || cS > 0 || gS > 0) {
            const lum = 0.35 * o.data[q]! + 0.5 * o.data[q + 1]! + 0.15 * o.data[q + 2]!;
            for (let ch2 = 0; ch2 < 3; ch2++) {
              let f = 1 + mS * MAGENTA[ch2] + cS * CYAN[ch2];
              f += (lum * 0.92 - o.data[q + ch2]!) * gS / (o.data[q + ch2]! || 1); // pull toward grey-brown
              o.data[q + ch2] *= f;
            }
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
  };

  // phase 2: every blob of every patch, main first then its secondaries
  for (const p of patches) {
    loadField(p);
    for (const b of [p.main, ...p.secs]) drawBlob(p, b);
  }
}
