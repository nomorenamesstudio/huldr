/**
 * Tear: a piece containing the hidden area has been torn off the print.
 *
 * `tearRough` is the whole story of the rip: 0 is a fairly clean tear (a few
 * long runs, a slight bow, a fine tooth, a narrow peel band) and 1 is a
 * violent one (up to 12 runs, deep bays, 11–15 px jaggedness at two scales,
 * a wide stepped peel band, long fibres, forking cracks). Everything in
 * between scales linearly with it.
 *
 * The outline (`tornMask`) is ripped paper: 5–12 vertices at seeded angles
 * around the patch (radius = the corner ellipse × 1.0–1.4, count and spread
 * scaled by `tearRough`), joined by eased runs (a chord would sag back onto
 * the box and echo its rectangle, which reads as a cut-out), with jaggedness
 * at two scales, a seeded bow and a fine tooth on top. All of it is sampled
 * on circles around the patch, so it is periodic around the outline and its
 * features stay real px at any photo size. At high roughness deep bays bite
 * below the smooth containment envelope, down to containment itself. The
 * envelope floor otherwise holds, so coverage stays exact; near an image edge
 * the outline sweeps out past that border, so the piece is torn off the edge.
 * Pixels are tested against it directly, so the outline can never self-overlap
 * or show a straight canvas cut. Inside → `backdropRgba(a.backdrop)` with
 * fine texture (the surface under the print), never flat; the texture and the
 * shadow fade out before the hide area, whose pixels must stay exactly the
 * backdrop — otherwise the box would show as a straight edge in the hole.
 *
 * Around the tear: on the photo side the emulsion has peeled off in an
 * uneven paper band — long runs of peel, a narrower second layer where the
 * print split, cream-to-grey tonal streaks along the tear, a brighter core
 * right at the emulsion edge, a dark broken hairline for the film's
 * cross-section and a highlight where the lifted emulsion curls towards the
 * light. Inside the hole edge is a thin paper lip with its own fibres; at
 * `tearRough` ≥ 0.5 long (8–25 px) curved fibres stick out into the gap and
 * throw hairlines of shadow onto the surface. Thin emulsion cracks branch
 * from the edge into the photo: 1–2 px random walks, 5–50 px, forking more
 * often as roughness rises, each an exposed-paper hairline with a faint dark
 * line beside it, a few per 100 px of edge. The torn-paper lip and the
 * lifted emulsion edge are shaded with `shade`; on White/Dark a contact
 * shadow falls inside the hole — darkest and widest right at the torn edge,
 * offset 3–6 px down-right like the fixed top-left light
 * (never on Transparent). Everything drawn outside the hole fades to
 * exactly zero before a canvas side that is not an image side. Nothing reads
 * pre-erase pixels inside the core: `o` is already erased + softened, and
 * every value here is geometry, noise or the backdrop, so v0.1 detail
 * independence holds. Nothing writes outside `o`.
 *
 * Every hide pixel ends exactly at `backdropRgba(a.backdrop)`: the outline is
 * floored outside the patch, patch pixels sit clear of the edge ring, and
 * hide pixels are re-applied last.
 */
import type { Img, Rect } from '../img.ts';
import { Rng } from '../rng.ts';
import type { AnalogSettings, Core } from '../types.ts';
import { backdropRgba } from './backdrop.ts';
import { shade } from './height.ts';
import { fbm, valueNoise } from './noise.ts';
import { patchesOf } from './patches.ts';

/** Paper-white fibre colour (warm paper, same as White backdrop). */
const PAPER: readonly [number, number, number] = [242, 238, 228];
/** canvas inset so the torn area never touches a canvas border that isn't an image border (band + shadow). */
const CANVAS_MARGIN = 12;
const BORDER_MIN = 3; // paper lip inside the hole edge: width bounds, px
const BORDER_MAX = 6;
const SHADOW_SOFT = 15; // the hole shadow fades over this, past its 3–6 px offset
const RIDGE = 3; // px inside the hole edge: the torn-paper lip ridge
const LIFT = 5.5; // px past the band edge: the lifted emulsion edge
const BAND_MIN = 11; // peel band at tearRough 0: a narrow strip, px
const BAND_MAX = 35; // and at 1: a wide, very uneven one, px
const SPLIT_MAX = 10; // the second peel layer reaches this much further, px
const CRACK_DARK = 0.2; // faint dark seam beside a crack: the wall away from the light
/** patch bbox within this share of the image short side of an edge → edge-to-edge. */
const NEAR_EDGE = 0.15;

const BINS = 1440; // angular resolution of the outline (0.25° per bin)
const TOOTH = 1.1; // fine irregular tooth along the edge, px, never long spikes
const TOOTH_WAVELENGTH = 4.5; // px between tooth features
/** edge jaggedness, px: JAG_BASE at tearRough 0, + JAG_SPAN at 1, in two scales. */
const JAG_BASE = 3;
const JAG_SPAN = 11;
const JAG_WAVELENGTH = 55; // px between the long jags
const JAG2_SPAN = 6;
const JAG2_WAVELENGTH = 10; // px between the shorter ones
/** deep bays bitten out of the tear path at roughness 1, px and px apart. */
const NOTCH_DEPTH = 34;
const NOTCH_WAVELENGTH = 34;
/** how far a bay may cut below the smooth envelope, px (containment still holds it). */
const BAY_BELOW = 15;
/** vertex radii: the corner ellipse × (1 .. 1 + VERTEX_SPAN × spread); spread grows with `tearRough`. */
const VERTEX_SPAN = 0.4;
/** angular blend (bins) where a near-edge tear sweeps out to the image border. */
const CUT_BLEND = 100; // 25°
/** containment envelope half-width, bins (15°). */
const ENVELOPE = 60;
/** how far past the image border a near-edge tear reaches, so the edge itself is torn off. */
const EDGE_OVERSHOOT = 24;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

type PatchInfo = {
  mask: Uint8Array; // canvas-local patch pixels
  pixels: number[]; // canvas-local pixel indices
  pleft: number;
  ptop: number;
  pright: number; // exclusive
  pbottom: number; // exclusive
};

/** Block patch (core-grid mask) → canvas-local pixel mask + bbox. */
function patchInfo(mask: Uint8Array, cols: number, rows: number, c: Core, canvas: Rect, cw: number, ch: number): PatchInfo | null {
  const B = c.b;
  const pm = new Uint8Array(cw * ch);
  let pleft = Infinity,
    ptop = Infinity,
    pright = -1,
    pbottom = -1;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      if (mask[j * cols + i] === 0) continue;
      const bx0 = c.core.x0 + i * B;
      const by0 = c.core.y0 + j * B;
      const bx1 = Math.min(bx0 + B, c.core.x1);
      const by1 = Math.min(by0 + B, c.core.y1);
      if (bx1 <= bx0 || by1 <= by0) continue;
      const cx0 = Math.max(0, bx0 - canvas.x0);
      const cy0 = Math.max(0, by0 - canvas.y0);
      const cx1 = Math.min(cw, bx1 - canvas.x0);
      const cy1 = Math.min(ch, by1 - canvas.y0);
      for (let y = cy0; y < cy1; y++) for (let x = cx0; x < cx1; x++) pm[y * cw + x] = 1;
    }
  }
  const pixels: number[] = [];
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      if (pm[y * cw + x] === 0) continue;
      const idx = y * cw + x;
      pixels.push(idx);
      pleft = Math.min(pleft, x);
      ptop = Math.min(ptop, y);
      pright = Math.max(pright, x + 1);
      pbottom = Math.max(pbottom, y + 1);
    }
  if (pixels.length === 0) return null;
  return { mask: pm, pixels, pleft, ptop, pright, pbottom };
}

const smoothstep = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Circular box blur of a per-bin array. */
function blurBins(v: Float32Array, k: number): Float32Array {
  const out = new Float32Array(BINS);
  let acc = 0;
  for (let j = -k; j <= k; j++) acc += v[(j + BINS) % BINS]!;
  for (let b = 0; b < BINS; b++) {
    out[b] = acc / (2 * k + 1);
    acc += v[(b + k + 1) % BINS]! - v[(b - k + BINS) % BINS]!;
  }
  return out;
}

/**
 * The torn area of one patch, as a radius per angle around the patch centre,
 * tested per pixel (no polygon fill, so no self-overlap artefacts).
 *
 * The outline is a ripped-paper polygon: 5–12 vertices at seeded angles
 * (radius = max(ellipse through the patch bbox corners, containment
 * envelope) × 1.0–1.4 seeded), joined by long runs whose radius is computed
 * exactly along each chord (a straight line in image space, bowed), plus
 * jaggedness at two scales, deep notches at high roughness, and a fine tooth.
 * Then:
 * - containment: floored per bin by the smooth envelope over the farthest
 *   patch pixels (≥ containment everywhere, so linear interpolation between
 *   bins can't dip below it; the per-pixel test re-checks containment);
 * - near an image edge, the outline sweeps out past that border over a soft
 *   angular blend, so the piece is torn off the edge;
 * - canvas fit: on canvas sides that are not image borders, the outline stays
 *   CANVAS_MARGIN inside the canvas (containment still wins).
 */
function tornMask(info: PatchInfo, tearRough: number, nseed: number, cw: number, ch: number, canvas: Rect, W: number, H: number): Uint8Array {
  const cx = (info.pleft + info.pright) / 2;
  const cy = (info.ptop + info.pbottom) / 2;
  const a = ((info.pright - info.pleft) / 2) * Math.SQRT2;
  const b = ((info.pbottom - info.ptop) / 2) * Math.SQRT2;
  const binOf = (dx: number, dy: number): number => {
    const t = Math.atan2(dy, dx) / (2 * Math.PI);
    return Math.floor((t < 0 ? t + 1 : t) * BINS) % BINS;
  };

  // containment per bin: farthest patch pixel corner, max-filtered over ±3 bins
  const raw = new Float32Array(BINS);
  for (const idx of info.pixels) {
    const x = idx % cw;
    const y = (idx - x) / cw;
    const dx = x + 0.5 - cx;
    const dy = y + 0.5 - cy;
    const bin = binOf(dx, dy);
    const d = Math.hypot(dx, dy) + Math.SQRT1_2; // pixel corner
    if (d > raw[bin]!) raw[bin] = d;
  }
  const contain = new Float32Array(BINS);
  for (let bn = 0; bn < BINS; bn++) {
    let m = 0;
    for (let j = -3; j <= 3; j++) m = Math.max(m, raw[(bn + j + BINS) % BINS]!);
    contain[bn] = m + 2;
  }

  // a smooth envelope over the containment (≥ it everywhere: each blurred value
  // averages window maxima that all cover this bin), so the outline never
  // follows the box's straight sides or corners
  const wide = new Float32Array(BINS);
  for (let bn = 0; bn < BINS; bn++) {
    let mx = 0;
    for (let j = -ENVELOPE; j <= ENVELOPE; j++) mx = Math.max(mx, contain[(bn + j + BINS) % BINS]!);
    wide[bn] = mx;
  }
  const env = blurBins(wide, ENVELOPE);

  // canvas sides that are image borders may be crossed; the others keep a margin
  const imgL = canvas.x0 === 0, imgR = canvas.x1 === W, imgT = canvas.y0 === 0, imgB = canvas.y1 === H;
  const nearPx = NEAR_EDGE * Math.min(W, H);

  // --- vertices: 5–12 seeded angles, radii from the corner ellipse × 1.0–1.4 ---
  const prng = new Rng(nseed);
  // bigger torn areas get more vertices, so no single run is hundreds of px long;
  // roughness adds more, so a violent rip changes direction far more often
  const perim = 2 * Math.PI * Math.sqrt((a * a + b * b) / 2);
  const nv = clamp(5 + Math.round(perim / 280) + Math.round(3 * tearRough), 5, 12);
  const step = (2 * Math.PI) / nv;
  const spread = 0.2 + 0.8 * tearRough; // vertex spread grows with rough
  const vTh: number[] = [];
  const vR: number[] = [];
  const vBow: number[] = [];
  const vBin: number[] = [];
  for (let k = 0; k < nv; k++) {
    const th = (k + (prng.random() * 2 - 1) * (0.12 + 0.2 * tearRough)) * step;
    const co = Math.cos(th);
    const si = Math.sin(th);
    const bn = binOf(co, si);
    const ell = 1 / (Math.sqrt((co / a) ** 2 + (si / b) ** 2) || 1e-9);
    vTh.push(th);
    vR.push(Math.max(ell * 0.85, env[bn]!) * (1 + VERTEX_SPAN * spread * prng.random()));
    vBow.push((prng.random() * 2 - 1) * (3.5 + 7 * tearRough)); // each run bows, never a spike
    vBin.push(bn);
  }
  // per-bin run lookup: bins from vertex k to vertex k+1 sit on run k
  const chordOf = new Int32Array(BINS);
  const spanOf = new Int32Array(BINS);
  for (let k = 0; k < nv; k++) {
    const b0 = vBin[k]!;
    const b1 = vBin[(k + 1) % nv]!;
    const span = (b1 - b0 + BINS) % BINS;
    for (let j = 0; j < span; j++) {
      chordOf[(b0 + j) % BINS] = k;
      spanOf[(b0 + j) % BINS] = span;
    }
  }

  const ampJag = JAG_BASE + JAG_SPAN * tearRough;
  const r = new Float32Array(BINS);
  const jag = new Float32Array(BINS); // applied after the sweep, so swept runs stay ragged too
  const toImg = new Float32Array(BINS);
  const lim = new Float32Array(BINS);
  const cut = new Float32Array(BINS);
  for (let bn = 0; bn < BINS; bn++) {
    const th = ((bn + 0.5) / BINS) * 2 * Math.PI;
    const co = Math.cos(th), si = Math.sin(th);
    // radius along the run: eased between the two vertices (a torn edge curves;
    // a straight chord would sag onto the box and echo its rectangle)
    const k = chordOf[bn]!;
    const kn = (k + 1) % nv;
    const b0 = vBin[k]!;
    const runT = clamp((((bn - b0 + BINS) % BINS) + 0.5) / (spanOf[bn]! || 1), 0, 1);
    const ease = runT * runT * (3 - 2 * runT);
    const rr = vR[k]! * (1 - ease) + vR[kn]! * ease + vBow[k]! * Math.sin(Math.PI * runT);
    // jaggedness at two scales, sampled on the circle of the local radius: periodic
    // around the outline, and its features stay real px at any photo size
    const ring = env[bn]!;
    jag[bn] =
      (valueNoise(co * (ring / JAG_WAVELENGTH) + 4.7, si * (ring / JAG_WAVELENGTH) - 2.3, nseed ^ 0x4d4d) - 0.5) * 2 * ampJag +
      (valueNoise(co * (ring / JAG2_WAVELENGTH) - 1.9, si * (ring / JAG2_WAVELENGTH) + 6.1, nseed ^ 0x2e2e) - 0.5) * 2 * JAG2_SPAN * tearRough;
    r[bn] = Math.max(env[bn]!, rr);
    // distance along the ray to an image border that is also a canvas border
    let t = Infinity;
    if (imgL && co < 0) t = Math.min(t, -cx / co);
    if (imgR && co > 0) t = Math.min(t, (cw - cx) / co);
    if (imgT && si < 0) t = Math.min(t, -cy / si);
    if (imgB && si > 0) t = Math.min(t, (ch - cy) / si);
    toImg[bn] = t;
    // canvas fit on non-image sides
    let l = Infinity;
    if (!imgL && co < 0) l = Math.min(l, (CANVAS_MARGIN - cx) / co);
    if (!imgR && co > 0) l = Math.min(l, (cw - CANVAS_MARGIN - cx) / co);
    if (!imgT && si < 0) l = Math.min(l, (CANVAS_MARGIN - cy) / si);
    if (!imgB && si > 0) l = Math.min(l, (ch - CANVAS_MARGIN - cy) / si);
    lim[bn] = l;
    // sweep out to the border only where it is near and reachable inside the canvas
    cut[bn] = t - contain[bn]! <= nearPx && t + EDGE_OVERSHOOT <= l ? 1 : 0;
  }
  const cutW = blurBins(cut, CUT_BLEND);
  for (let bn = 0; bn < BINS; bn++) {
    const th = ((bn + 0.5) / BINS) * 2 * Math.PI;
    const co = Math.cos(th);
    const si = Math.sin(th);
    const w = smoothstep(cutW[bn]! * 2); // full sweep where the edge is clearly near
    const target = Math.min(toImg[bn]! + EDGE_OVERSHOOT, lim[bn]! - 1);
    if (w > 0 && target > r[bn]!) r[bn] = r[bn]! + (target - r[bn]!) * w;
    // deep bays bitten out of the path: the violent rip's notches, which may cut
    // below the smooth envelope (only containment still holds them). Not under an
    // edge sweep — there the piece is torn off the border, not bitten into.
    const ring = env[bn]!;
    const notch = smoothstep((valueNoise(co * (ring / NOTCH_WAVELENGTH), si * (ring / NOTCH_WAVELENGTH) + 8.1, nseed ^ 0x7a7a) - 0.5) * 2.6);
    const bay = NOTCH_DEPTH * tearRough * notch * Math.max(0, 1 - 2 * w);
    const floor = bay > 0 ? Math.max(contain[bn]!, env[bn]! - BAY_BELOW * tearRough) : env[bn]!;
    if (bay > 0) r[bn] = Math.max(floor, r[bn]! - bay);
    // jaggedness on top of everything, floored, capped by the canvas fit
    r[bn] = Math.max(floor, Math.min(r[bn]! + jag[bn]!, lim[bn]!));
    r[bn] = Math.max(contain[bn]!, r[bn]!);
  }

  const m = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const t = Math.atan2(dy, dx) / (2 * Math.PI);
      const f = (t < 0 ? t + 1 : t) * BINS - 0.5;
      const b0 = ((Math.floor(f) % BINS) + BINS) % BINS;
      const b1 = (b0 + 1) % BINS;
      const fr = f - Math.floor(f);
      const rr = r[b0]! * (1 - fr) + r[b1]! * fr;
      const cc = Math.max(contain[b0]!, contain[b1]!);
      // fine tooth: a 2D field in px, so its size is the same at every radius
      const tooth = (valueNoise(dx / TOOTH_WAVELENGTH, dy / TOOTH_WAVELENGTH, nseed ^ 0x1f1f) - 0.5) * 2 * (TOOTH + 1.6 * tearRough);
      if (Math.hypot(dx, dy) <= Math.max(cc, rr + tooth)) m[y * cw + x] = 1;
    }
  }
  return m;
}

/** Chamfer distance from each pixel to `seed`, 4-connected, plus the seed
 * pixel each distance came from — an along-edge coordinate for textures. */
function bfsDist(seed: Uint8Array, w: number, h: number): { d: Float32Array; o: Int32Array } {
  const n = w * h;
  const d = new Float32Array(n);
  const o = new Int32Array(n);
  d.fill(1e9);
  const q = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < n; i++)
    if (seed[i] !== 0) {
      d[i] = 0;
      o[i] = i;
      q[qt++] = i;
    }
  while (qh < qt) {
    const i = q[qh++]!;
    const nd = d[i]! + 1;
    const oi = o[i]!;
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0 && nd < d[i - 1]!) {
      d[i - 1] = nd;
      o[i - 1] = oi;
      q[qt++] = i - 1;
    }
    if (x < w - 1 && nd < d[i + 1]!) {
      d[i + 1] = nd;
      o[i + 1] = oi;
      q[qt++] = i + 1;
    }
    if (y > 0 && nd < d[i - w]!) {
      d[i - w] = nd;
      o[i - w] = oi;
      q[qt++] = i - w;
    }
    if (y < h - 1 && nd < d[i + w]!) {
      d[i + w] = nd;
      o[i + w] = oi;
      q[qt++] = i + w;
    }
  }
  return { d, o };
}

function putPx(data: Uint8ClampedArray, w: number, h: number, x: number, y: number, r: number, g: number, b: number, a: number): void {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= w || yi >= h) return;
  const p = (yi * w + xi) * 4;
  data[p] = r;
  data[p + 1] = g;
  data[p + 2] = b;
  data[p + 3] = a;
}

export function tear(o: Img, canvas: Rect, c: Core, a: AnalogSettings, rng: Rng, image: { W: number; H: number }): void {
  const cw = canvas.x1 - canvas.x0;
  const ch = canvas.y1 - canvas.y0;
  if (cw <= 0 || ch <= 0) return;
  const [br, bg, bb, ba] = backdropRgba(a.backdrop);
  const transparent = a.backdrop === 'transparent';
  const tearRough = a.tearRough;
  const W = image.W;
  const H = image.H;
  const B = c.b;
  const cols = Math.ceil((c.core.x1 - c.core.x0) / B);
  const rows = Math.ceil((c.core.y1 - c.core.y0) / B);
  const patches = patchesOf(c);
  const n = cw * ch;
  const data = o.data;
  const imgL = canvas.x0 === 0, imgR = canvas.x1 === W, imgT = canvas.y0 === 0, imgB = canvas.y1 === H;
  // additions outside the hole fade to exactly zero before a canvas side that is not an image side
  const sideFade = (x: number, y: number): number => {
    const e = Math.min(imgL ? 1e9 : x, imgR ? 1e9 : cw - 1 - x, imgT ? 1e9 : y, imgB ? 1e9 : ch - 1 - y);
    return e <= 1 ? 0 : Math.min(1, (e - 1) / 5);
  };
  // global hide-pixel mask in canvas coords, for final coverage re-apply
  const hideMask = new Uint8Array(n);

  for (const patchMask of patches) {
    // shared rng order: patches top-left first; one noise seed per patch
    const nseed = rng.randrange(1 << 30);
    const prng = new Rng(nseed ^ 0x9e3779); // per-patch params, off the shared rng
    const info = patchInfo(patchMask, cols, rows, c, canvas, cw, ch);
    if (info === null) continue;
    for (const idx of info.pixels) hideMask[idx] = 1;

    const torn = tornMask(info, tearRough, nseed, cw, ch, canvas, W, H);
    for (const idx of info.pixels) torn[idx] = 1; // belt & braces

    // --- boundary distances; origins give an along-edge coordinate ---
    const insideSeed = new Uint8Array(n);
    const outsideSeed = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (torn[i] !== 0) insideSeed[i] = 1;
      else outsideSeed[i] = 1;
    }
    const distInside = bfsDist(outsideSeed, cw, ch).d; // inside px → distance to outside
    const { d: distOutside, o: origin } = bfsDist(insideSeed, cw, ch);
    // hide pixels must stay exactly the backdrop, so the surface texture and the
    // shadow fade to nothing before that flat area: no box-shaped edge in the hole
    const distHide = bfsDist(info.mask, cw, ch).d;
    const openAir = (i: number): number => smoothstep((Math.min(distHide[i]!, 14) - 2) / 12);

    // --- the peel: one seeded pull direction per patch, and along-edge noise in
    // px. A print tears towards the side it was pulled to: the photo layer peels
    // back in broad flaps there and stays glued on the far side, so the exposed
    // paper is white on one side of the tear and absent on the other ---
    const cxT = (info.pleft + info.pright) / 2;
    const cyT = (info.ptop + info.pbottom) / 2;
    const Rbar = Math.max(12, (info.pright - info.pleft + info.pbottom - info.ptop) / 4);
    const pullA = prng.random() * 2 * Math.PI;
    const pullX = Math.cos(pullA);
    const pullY = Math.sin(pullA);
    // Everything the peel does depends only on the angle round the hole, so it
    // is tabulated once per patch: tens of thousands of noise lookups per band
    // otherwise. ABINS keeps a bin under 1 px even on a 24 MP tear.
    const ABINS = 2048;
    const abins = (th: number): number => {
      const f = (th / (2 * Math.PI) + 0.5) * ABINS;
      return ((f | 0) % ABINS + ABINS) % ABINS;
    };
    const tabPeel = new Float32Array(ABINS);
    const tabWander = new Float32Array(ABINS);
    const tabNotch = new Float32Array(ABINS);
    const tabFine = new Float32Array(ABINS);
    const tabSplit = new Float32Array(ABINS);
    const tabStreak = new Float32Array(ABINS);
    const tabZone = new Float32Array(ABINS);
    const tabDash = new Float32Array(ABINS);
    for (let b = 0; b < ABINS; b++) {
      const th = ((b + 0.5) / ABINS - 0.5) * 2 * Math.PI;
      const co = Math.cos(th);
      const si = Math.sin(th);
      // three scales along the edge, sampled on circles so they run round the
      // outline without a seam: broad stretches, flaps, fine raggedness
      const s1 = fbm(co * (Rbar / 45) + 5.7, si * (Rbar / 45) - 2.1, nseed ^ 0x31, 2);
      const s2 = fbm(co * (Rbar / 90) - 9.3, si * (Rbar / 90) + 4.4, nseed ^ 0x32, 2);
      const s3 = fbm(co * (Rbar / 14) + 1.7, si * (Rbar / 14) - 7.9, nseed ^ 0x33, 2);
      const dir = smoothstep((co * pullX + si * pullY + 0.85) / 1.1); // wide towards the pull
      const stretch = clamp(0.55 + 0.9 * s2 + 0.4 * (s3 - 0.5), 0.3, 1.3); // broad stretches
      const gap = smoothstep((s1 - 0.6) * 7); // short stretches where nothing lifted
      const step = s1 > 0.5 ? 1 : 0.7; // an abrupt step where a flap tore free
      tabPeel[b] = clamp(dir * stretch * (1 - 0.95 * gap) * step, 0, 1);
      // the peel's own outer edge: a slow wander plus notches and a fibrous fringe
      tabWander[b] =
        clamp((fbm(co * (Rbar / 70) + 2.3, si * (Rbar / 70) - 6.1, nseed ^ 0x35, 2) - 0.5) * 2.4, -1, 1) * (2.5 + 5 * tearRough) +
        clamp((fbm(co * (Rbar / 21) - 3.7, si * (Rbar / 21) + 1.9, nseed ^ 0x39, 2) - 0.5) * 2.4, -1, 1) * (1 + 1.6 * tearRough);
      tabNotch[b] = smoothstep((fbm(co * (Rbar / 27) + 8.9, si * (Rbar / 27), nseed ^ 0x36, 2) - 0.56) * 7) * (2 + 3 * tearRough);
      tabFine[b] = clamp((fbm(co * (Rbar / 9) + 3.3, si * (Rbar / 9) + 6.6, nseed ^ 0x37, 2) - 0.5) * 2.6, -1, 1);
      tabSplit[b] = smoothstep((fbm(co * (Rbar / 40) - 4.7, si * (Rbar / 40) + 8.2, nseed ^ 0x38, 2) - 0.44) * 3.4);
      tabStreak[b] = clamp((fbm(co * (Rbar / 7) + 6.2, si * (Rbar / 7) - 2.8, nseed ^ 0x76, 2) - 0.5) * 2.6, -1, 1);
      tabZone[b] = clamp((fbm(co * (Rbar / 120) - 5.1, si * (Rbar / 120) + 9.4, nseed ^ 0x74, 2) - 0.5) * 2.2, -1, 1);
      tabDash[b] = smoothstep((fbm(co * (Rbar / 16) + 4.4, si * (Rbar / 16) - 1.2, nseed ^ 0x7f, 2) - 0.35) * 4);
    }
    /** 0 where the print tore cleanly, up to 1 where a flap of paper lifted. */
    const peelAt = (th: number): number => tabPeel[abins(th)]!;
    // the paper lip inside the hole is only thick where the layer peeled back, and
    // absent where the print tore cleanly — so the white never rings the hole
    const lipWidthAt = (x: number, y: number): number => {
      const p = peelAt(Math.atan2(y + 0.5 - cyT, x + 0.5 - cxT));
      if (p <= 0.06) return 0;
      // a peeled edge frays at two scales, only where paper is exposed
      const fray =
        (fbm(x * 0.55 + 41.7, y * 0.55 - 13.2, nseed ^ 0x2c, 1) - 0.5) * 2 * 4.6 * tearRough * p +
        (fbm(x * 0.09 - 17.3, y * 0.09 + 7.7, nseed ^ 0x2d, 2) - 0.5) * 2 * 2.2 * tearRough * p;
      return Math.max(0.6, 0.6 + (BORDER_MAX - 1.2) * p + fray);
    };

    // --- fill backdrop: the surface the print sits on, finely textured, never flat ---
    for (let i = 0; i < n; i++) {
      if (torn[i] === 0) continue;
      const p = i * 4;
      if (!transparent) {
        const x = i % cw;
        const y = (i - x) / cw;
        // ±3–5 levels of grain and a slow mottle: a surface, not a colour fill
        const t = ((valueNoise(x * 0.9, y * 0.9, nseed ^ 0x6d) - 0.5) * 7 + (fbm(x * 0.05, y * 0.05, nseed ^ 0x6e, 2) - 0.5) * 5) * openAir(i);
        data[p] = clamp(Math.round(br + t), 0, 255);
        data[p + 1] = clamp(Math.round(bg + t), 0, 255);
        data[p + 2] = clamp(Math.round(bb + t), 0, 255);
      } else {
        data[p] = br;
        data[p + 1] = bg;
        data[p + 2] = bb;
      }
      data[p + 3] = ba;
    }

    // --- contact shadow inside the hole, offset 3–6 px down-right like the
    // top-left light: the print sits on the surface, so it is darkest and
    // widest right along the torn edge ---
    if (!transparent) {
      const shadowDark = a.backdrop === 'dark' ? 0.6 : 0.42; // the dark surface needs more to read as depth
      const kOff = 3 + prng.randrange(4);
      for (let i = 0; i < n; i++) {
        if (torn[i] === 0) continue; // shadow lands on backdrop inside
        if (hideMask[i] !== 0 || info.mask[i] !== 0) continue; // hide pixels stay pure
        const x = i % cw;
        const y = (i - x) / cw;
        // the paper lip covers the very edge; the shadow of the print starts
        // where the surface becomes visible and is darkest right there
        if (distInside[i]! > BORDER_MAX + SHADOW_SOFT + 3) continue; // too deep to be shadowed
        const past = distInside[i]! - lipWidthAt(x, y);
        if (past <= 0.5) continue;
        const qx = x - kOff;
        const qy = y - kOff;
        let s: number;
        if (qx < 0 || qy < 0 || qx >= cw || qy >= ch) {
          // off the canvas: the photo continues on non-image sides, ends on image sides
          s = (qx < 0 && !imgL) || (qy < 0 && !imgT) || (qx >= cw && !imgR) || (qy >= ch && !imgB) ? 1 : 0;
        } else {
          const qi = qy * cw + qx;
          s = torn[qi] === 0 ? 1 : Math.max(0, 1 - Math.max(0, distInside[qi]! - lipWidthAt(qx, qy)) / SHADOW_SOFT);
        }
        if (s <= 0) continue;
        const contact = Math.max(0, 1 - past / 4.5);
        const k = 1 - shadowDark * openAir(i) * Math.min(1, s * (s + 0.55 * contact * contact));
        const p = i * 4;
        data[p] = clamp(Math.round(data[p]! * k), 0, 255);
        data[p + 1] = clamp(Math.round(data[p + 1]! * k), 0, 255);
        data[p + 2] = clamp(Math.round(data[p + 2]! * k), 0, 255);
      }
    }

    // --- the torn paper's edge inside the hole: a thin lift of paper whose
    // underside breaks up into fibre ends, never a clean white outline ---
    const paperSet = new Uint8Array(n); // pixels that are paper → get ridge shading
    for (let i = 0; i < n; i++) {
      if (torn[i] === 0) continue;
      const di = distInside[i]!;
      if (di > BORDER_MAX + 2) continue; // only the edge ring is ever paper
      const x = i % cw;
      const y = (i - x) / cw;
      const bw = lipWidthAt(x, y);
      if (bw <= 0) continue; // torn cleanly here: no paper edge at all
      const tone = clamp((fbm((x + canvas.x0) * 0.5, (y + canvas.y0) * 0.5, nseed ^ 0x77, 2) - 0.5) * 2.4, -1, 1) * 8;
      if (di <= bw + 0.5) {
        putPx(data, cw, ch, x, y, clamp(Math.round(PAPER[0] + tone), 0, 255), clamp(Math.round(PAPER[1] + tone), 0, 255), clamp(Math.round(PAPER[2] + tone), 0, 255), 255);
        paperSet[i] = 1;
      } else if (di <= bw + 1.7 && hideMask[i] === 0 && info.mask[i] === 0) {
        // the last pixel is a dither of fibre ends instead of a hard line
        const cov = clamp((fbm((x + canvas.x0) * 1.3 + 3.3, (y + canvas.y0) * 1.3 - 5.1, nseed ^ 0x99, 2) - 0.15) * 2.2, 0, 1);
        const p = i * 4;
        for (let chn = 0; chn < 3; chn++) data[p + chn] = clamp(Math.round(data[p + chn]! + (PAPER[chn] + tone - data[p + chn]!) * cov), 0, 255);
        data[p + 3] = 255;
        paperSet[i] = 1;
      }
    }

    // --- the exposed paper core on the photo side: an uneven peel band, not a
    // flat white strip. The width follows the pull direction and the along-edge
    // noise, so it is wide where a flap lifted and zero where the print tore
    // cleanly; its photo-side edge wanders on its own, with notches and a
    // fibrous fringe, and a thinner greyer layer shows where the paper split ---
    const bandSet = new Uint8Array(n);
    const bwArr = new Float32Array(n); // outer edge of the peel: the lift ridge sits there
    const bw0 = BAND_MIN + (BAND_MAX - BAND_MIN) * tearRough;
    const reach = BAND_MAX + SPLIT_MAX + 16;
    for (let i = 0; i < n; i++) {
      const d = distOutside[i]!;
      if (d <= 0 || d > reach) continue; // inside the hole, or far from the edge
      const oi = origin[i]!;
      const ox = oi % cw;
      const oy = (oi - ox) / cw;
      // how much the layer peeled at this point of the outline
      const th = Math.atan2(oy + 0.5 - cyT, ox + 0.5 - cxT);
      const ab = abins(th);
      const peel = tabPeel[ab]!;
      if (peel <= 0.004) continue; // torn cleanly: the tear line is the photo edge
      const x = i % cw;
      const y = (i - x) / cw;
      // the peel's own outer edge: a slow wander plus notches and a fibrous fringe,
      // independent of where the tear itself runs
      const wander = tabWander[ab]!;
      const notch = tabNotch[ab]!;
      const fine = tabFine[ab]!;
      const bw = bw0 * peel;
      // a second, thinner, greyer layer lifted in some of the peeled stretches
      const split = bw0 * peel * 0.28 * tabSplit[ab]!;
      const edge = clamp(peel * 3, 0, 1);
      const cap = bw0 * 0.9 + 8 * tearRough; // a peel band, not a hairline plus a field
      const outer = Math.min(Math.max(bw + split + (wander + 1.6 * fine) * edge - notch * 0.7, 0), cap);
      bwArr[i] = outer;
      const cov = sideFade(x, y) * clamp(outer + 0.5 - d, 0, 1); // dithered peel edge, not a cut line
      if (cov <= 0.02) continue;
      // cream-to-light-grey streaks along the tear, a greyer second layer, and the
      // fresh core brighter right at the emulsion edge (more where the curl faces the light)
      const streak = tabStreak[ab]!;
      const zone = tabZone[ab]!;
      const grain = clamp((fbm(x * 0.9, y * 0.9, nseed ^ 0x88, 2) - 0.5) * 2.2, -1, 1);
      const gx = distOutside[Math.min(n - 1, i + 1)]! - distOutside[Math.max(0, i - 1)]!;
      const gy = distOutside[Math.min(n - 1, i + cw)]! - distOutside[Math.max(0, i - cw)]!;
      const face = clamp((gx + gy) / (Math.abs(gx) + Math.abs(gy) + 1), 0, 1);
      let tone = 8 * streak + 4 * zone + 3 * grain;
      if (d > bw + 0.4) tone -= 9; // the inner layer is older, greyer paper
      // the layer split: a dark broken hairline where the paper tore in two
      const dash = tabDash[ab]!;
      tone -= 14 * smoothstep(1 - Math.abs(d - bw) / 1.1) * dash;
      // the brightness is a 1–2 px lip right at the emulsion edge, so a narrow
      // peel band is not swallowed by its own highlight
      const ramp = Math.min(2, Math.max(1, outer * 0.3));
      tone += smoothstep((d - (outer - ramp)) / ramp) * (5 + 7 * face);
      const p = i * 4;
      for (let chn = 0; chn < 3; chn++) {
        const v = clamp(Math.round(PAPER[chn] + tone), 0, 255);
        data[p + chn] = clamp(Math.round(data[p + chn]! + cov * (v - data[p + chn]!)), 0, 255);
      }
      data[p + 3] = 255;
      if (cov > 0.5) bandSet[i] = 1;
    }

    // --- emulsion edge: its dark cross-section, a broken 1 px hairline where
    // the peel meets the photo, beside the lifted curl's highlight above ---
    for (let i = 0; i < n; i++) {
      const outer = bwArr[i]!;
      if (outer <= 0) continue;
      const d = distOutside[i]!;
      if (d <= outer + 0.4 || d > outer + 1.6) continue;
      const x = i % cw;
      const y = (i - x) / cw;
      const fade = sideFade(x, y);
      if (fade <= 0) continue;
      const oi = origin[i]!;
      const u = (oi % cw) + ((oi - (oi % cw)) / cw);
      const brk = fbm(u * 0.45, 2.2, nseed ^ 0xdead, 2);
      if (brk < 0.45) continue; // broken: the fibres hold the two layers together in places
      const k = 1 - 0.34 * fade * smoothstep((brk - 0.45) * 6);
      const p = i * 4;
      data[p] = clamp(Math.round(data[p]! * k), 0, 255);
      data[p + 1] = clamp(Math.round(data[p + 1]! * k), 0, 255);
      data[p + 2] = clamp(Math.round(data[p + 2]! * k), 0, 255);
    }

    // --- long paper fibres sticking out into the hole, each throwing a hairline
    // of shadow onto the surface. A clean rip keeps its edge; a violent one
    // peels long strands, so they start at tearRough 0.5 and grow with it ---
    const fibreMix = clamp((tearRough - 0.3) / 0.7, 0, 1);
    if (fibreMix > 0) {
      // every px of the tear edge grows hairs, band or no band
      const inner: number[] = [];
      for (let i = 0; i < n; i++) if (torn[i] !== 0 && distInside[i] === 1) inner.push(i);
      const nFib = Math.round((inner.length / 55) * 2.6 * fibreMix);
      const blend = (xf: number, yf: number, cov: number, onPhoto = false): void => {
        const xi = Math.floor(xf);
        const yi = Math.floor(yf);
        const fx = xf - xi;
        const fy = yf - yi;
        for (let ty = 0; ty <= 1; ty++) {
          for (let tx = 0; tx <= 1; tx++) {
            const w = (tx === 0 ? 1 - fx : fx) * (ty === 0 ? 1 - fy : fy) * cov;
            if (w <= 0.04) continue;
            const px = xi + tx;
            const py = yi + ty;
            if (px < 0 || py < 0 || px >= cw || py >= ch) continue;
            const ii = py * cw + px;
            if (onPhoto ? torn[ii] !== 0 : torn[ii] === 0) continue;
            if (hideMask[ii] !== 0) continue;
            const p = ii * 4;
            for (let chn = 0; chn < 3; chn++) data[p + chn] = clamp(Math.round(data[p + chn]! + (PAPER[chn] - data[p + chn]!) * w), 0, 255);
            data[p + 3] = 255;
          }
        }
      };
      const castThread = (xf: number, yf: number): void => {
        if (transparent) return;
        const xi = Math.round(xf);
        const yi = Math.round(yf);
        if (xi < 0 || yi < 0 || xi >= cw || yi >= ch) return;
        const ii = yi * cw + xi;
        if (torn[ii] === 0 || hideMask[ii] !== 0 || paperSet[ii] !== 0) return;
        const p = ii * 4;
        for (let chn = 0; chn < 3; chn++) data[p + chn] = clamp(Math.round(data[p + chn]! * 0.7), 0, 255);
      };
      for (let f = 0; f < nFib; f++) {
        const si = inner[prng.randrange(inner.length)]!;
        const sx = si % cw;
        const sy = (si - sx) / cw;
        // into the hole: the direction the edge distance grows
        const gx = distInside[Math.min(n - 1, si + 1)]! - distInside[Math.max(0, si - 1)]!;
        const gy = distInside[Math.min(n - 1, si + cw)]! - distInside[Math.max(0, si - cw)]!;
        const gl = Math.hypot(gx, gy) || 1;
        let ang = Math.atan2(gy / gl, gx / gl) + (prng.random() - 0.5) * 0.9;
        const len = 8 + prng.random() * (17 + 8 * tearRough) * (0.7 + 0.3 * fibreMix);
        const curl = (prng.random() * 2 - 1) * 0.035; // slightly curved, never a straight pin
        let x = sx + 0.5;
        let y = sy + 0.5;
        for (let t = 0; t < len; t += 0.5) {
          ang += curl + (prng.random() - 0.5) * 0.07;
          x += Math.cos(ang) * 0.5;
          y += Math.sin(ang) * 0.5;
          if (x < 0 || y < 0 || x >= cw || y >= ch) break;
          const ii = Math.floor(y) * cw + Math.floor(x);
          if (torn[ii] === 0) break; // reached the paper edge
          castThread(x + 1.1, y + 1.8);
          blend(x, y, 0.88);
        }
      }
      // short hairs lying out of the peel band's photo-side edge, onto the print
      const bandEdge: number[] = [];
      for (let i = 0; i < n; i++) if (bandSet[i] !== 0 && distOutside[i]! > bwArr[i]! - 1.6) bandEdge.push(i);
      const nShort = Math.round((bandEdge.length / 26) * (0.4 + 0.6 * fibreMix));
      for (let f = 0; f < nShort; f++) {
        const si = bandEdge[prng.randrange(bandEdge.length)]!;
        const sx = si % cw;
        const sy = (si - sx) / cw;
        // outward, onto the photo (the distance to the hole grows that way)
        const gx = distOutside[Math.min(n - 1, si + 1)]! - distOutside[Math.max(0, si - 1)]!;
        const gy = distOutside[Math.min(n - 1, si + cw)]! - distOutside[Math.max(0, si - cw)]!;
        const gl = Math.hypot(gx, gy) || 1;
        let ang = Math.atan2(gy / gl, gx / gl) + (prng.random() - 0.5) * 0.9;
        const len = 2 + prng.random() * 4;
        let x = sx + 0.5;
        let y = sy + 0.5;
        for (let t = 0; t < len; t += 0.5) {
          ang += (prng.random() - 0.5) * 0.1;
          x += Math.cos(ang) * 0.5;
          y += Math.sin(ang) * 0.5;
          if (x < 0 || y < 0 || x >= cw || y >= ch) break;
          const ii = Math.floor(y) * cw + Math.floor(x);
          if (torn[ii] !== 0) break; // must stay on the photo side
          blend(x, y, 0.62, true);
        }
      }
    }

    // --- height: torn-paper lip ridge + lifted emulsion edge past the band ---
    const height = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let h = 0;
      if (torn[i] !== 0) {
        const s = distInside[i]!;
        if (s <= RIDGE) h = (RIDGE - s + 1) / (RIDGE + 1); // the lip: paper cross-section lifted at the edge
      } else {
        const d = distOutside[i]!;
        // where the band is missing, the emulsion edge is the tear line itself
        const edge = Math.max(bwArr[i]!, 0.75);
        if (d > edge && d <= edge + LIFT) h = 0.6 * (1 - (d - edge) / LIFT); // subtle lift on the photo only
      }
      height[i] = h;
    }
    const shading = shade(height, cw, ch, 0.5);
    for (let i = 0; i < n; i++) {
      if (height[i] <= 0) continue;
      const lit = shading[i]!;
      if (Math.abs(lit - 1) < 1e-3) continue;
      const x = i % cw;
      const y = (i - x) / cw;
      const fade = sideFade(x, y);
      if (fade <= 0) continue;
      if (torn[i] !== 0 && paperSet[i] === 0) continue; // inside the hole only the painted lip is lifted
      const p = i * 4;
      if (data[p + 3] === 0) continue; // never turn an alpha-0 pixel's RGB
      for (let chn = 0; chn < 3; chn++) data[p + chn] = clamp(Math.round(data[p + chn]! * (1 + (lit - 1) * fade)), 0, 255);
    }

    // --- emulsion cracks branching from the edge into the photo ---
    const edge1: number[] = [];
    for (let i = 0; i < n; i++) if (distOutside[i] === 1) edge1.push(i);
    if (edge1.length > 0) {
      const perEdge = 1.2 + 3 * tearRough; // a few per 100 px of edge, many at rough 1
      const nCracks = Math.max(1, Math.round((edge1.length / 100) * perEdge));
      const crackSet = new Uint8Array(n);
      const paintHair = (xf: number, yf: number, m: number): void => {
        const xi = Math.floor(xf);
        const yi = Math.floor(yf);
        if (xi < 0 || yi < 0 || xi >= cw || yi >= ch) return;
        const ii = yi * cw + xi;
        if (torn[ii] !== 0 || bandSet[ii] !== 0 || hideMask[ii] !== 0 || crackSet[ii] !== 0) return;
        const fade = sideFade(xi, yi);
        if (fade <= 0) return;
        const p = ii * 4;
        for (let chn = 0; chn < 3; chn++) {
          // exposed paper in the crack, but the walls shade it: never a white line
          const v = PAPER[chn] * m * 0.5 + data[p + chn]! * 0.5;
          data[p + chn] = clamp(Math.round(data[p + chn]! + fade * (v - data[p + chn]!)), 0, 255);
        }
        data[p + 3] = 255;
        crackSet[ii] = 1;
      };
      // faint dark line beside a crack: the wall facing away from the top-left light
      const darkBeside = (xf: number, yf: number): void => {
        const xi = Math.floor(xf);
        const yi = Math.floor(yf);
        if (xi < 0 || yi < 0 || xi >= cw || yi >= ch) return;
        const ii = yi * cw + xi;
        if (torn[ii] !== 0 || bandSet[ii] !== 0 || crackSet[ii] !== 0 || hideMask[ii] !== 0) return;
        const fade = sideFade(xi, yi);
        if (fade <= 0) return;
        const p = ii * 4;
        if (data[p + 3] === 0) return;
        const k = 1 - CRACK_DARK * fade;
        data[p] = clamp(Math.round(data[p]! * k), 0, 255);
        data[p + 1] = clamp(Math.round(data[p + 1]! * k), 0, 255);
        data[p + 2] = clamp(Math.round(data[p + 2]! * k), 0, 255);
      };
      type Crack = { x: number; y: number; ang: number; left: number; wide: boolean; gen: number };
      const queue: Crack[] = [];
      for (let k = 0; k < nCracks; k++) {
        const si = edge1[prng.randrange(edge1.length)]!;
        const sx = si % cw;
        const sy = (si - sx) / cw;
        const oi = origin[si]!;
        const oox = oi % cw;
        const ooy = (oi - oox) / cw;
        queue.push({ x: sx + 0.5, y: sy + 0.5, ang: Math.atan2(sy - ooy, sx - oox), left: 5 + prng.random() * (12 + 18 * tearRough), wide: prng.random() < 0.3, gen: 0 });
      }
      while (queue.length > 0) {
        const cr = queue.shift()!;
        const steps = Math.ceil(cr.left);
        for (let st = 0; st < steps; st++) {
          cr.ang += (prng.random() - 0.5) * 0.45; // random walk
          cr.x += Math.cos(cr.ang);
          cr.y += Math.sin(cr.ang);
          const xi = Math.floor(cr.x);
          const yi = Math.floor(cr.y);
          if (xi < 0 || yi < 0 || xi >= cw || yi >= ch) break;
          const ii = yi * cw + xi;
          if (torn[ii] !== 0) break; // walked back into the hole: the crack ends
          if (bandSet[ii] !== 0 || hideMask[ii] !== 0) continue; // under the peel band: invisible, keep walking
          const fade = sideFade(xi, yi);
          if (fade <= 0) break;
          // exposed paper at the bottom of the crack: light, but darker than the peel band
          const m = 0.85 + 0.08 * fbm(cr.x * 0.7, cr.y * 0.7, nseed ^ 0xc1c1, 1);
          paintHair(cr.x, cr.y, m);
          const px = -Math.sin(cr.ang);
          const py = Math.cos(cr.ang);
          if (cr.wide) paintHair(cr.x + px * 0.75, cr.y + py * 0.75, m * 0.9);
          let dpx = px;
          let dpy = py;
          if (dpx + dpy < 0) {
            dpx = -dpx;
            dpy = -dpy;
          }
          darkBeside(cr.x + dpx * 1.7, cr.y + dpy * 1.7);
          if (cr.gen < 2 && st >= 2 && prng.random() < (0.07 + 0.2 * tearRough) * (cr.gen === 0 ? 1 : 0.5)) {
            // forking splay, and at high roughness a fork can fork again
            queue.push({ x: cr.x, y: cr.y, ang: cr.ang + (prng.random() < 0.5 ? 1 : -1) * (0.5 + prng.random() * 0.5), left: cr.left * (0.3 + 0.3 * prng.random()), wide: false, gen: cr.gen + 1 });
          }
        }
      }
    }
  }

  // --- final coverage: every hide pixel exactly backdropRgba(backdrop) ---
  for (let i = 0; i < n; i++) {
    if (hideMask[i] === 0) continue;
    const p = i * 4;
    data[p] = br;
    data[p + 1] = bg;
    data[p + 2] = bb;
    data[p + 3] = ba;
  }

  // Review Focus 3: any alpha-0 pixel keeps paper RGB, never a hint of what was there
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] !== 0) continue;
    data[p] = PAPER[0];
    data[p + 1] = PAPER[1];
    data[p + 2] = PAPER[2];
  }
}
