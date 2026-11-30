/**
 * Tear: a piece containing the hidden area has been torn off the print.
 *
 * One torn area per 8-connected patch (`patchesOf(c)`, top-left first, same
 * rng). The outline is a radius per angle around the patch (`tornMask`): the
 * ellipse through the patch corners, smooth outward bulges scaled by
 * `tearRough`, a fine tooth, never inside the patch; near an image edge it
 * sweeps out past that border, so the piece is torn off the edge. Pixels are
 * tested against it directly, so the outline can never self-overlap or show a
 * straight canvas cut. Inside → `backdropRgba(a.backdrop)`.
 *
 * Edge: a paper-white fibrous border 2–6 px (noise-modulated width, stray
 * fibres crossing into the gap), the emulsion edge lifted as a ridge shaded
 * with `shade`, and a soft drop shadow onto the backdrop (skipped on
 * Transparent). Nothing reads pre-erase pixels inside the core: `o` is
 * already erased + softened, and every value here is geometry, noise or the
 * backdrop, so v0.1 detail independence holds. Nothing writes outside `o`.
 *
 * Every hide pixel ends exactly at `backdropRgba(a.backdrop)`: the polygon is
 * pushed outward, patch pixels sit clear of the edge ring, and hide pixels
 * are re-applied last.
 */
import type { Img, Rect } from '../img.ts';
import type { Rng } from '../rng.ts';
import type { AnalogSettings, Core } from '../types.ts';
import { backdropRgba } from './backdrop.ts';
import { shade } from './height.ts';
import { fbm, valueNoise } from './noise.ts';
import { patchesOf } from './patches.ts';

/** Paper-white fibre colour (warm paper, same as White backdrop). */
const PAPER: readonly [number, number, number] = [242, 238, 228];
/** canvas inset so the torn area never touches a canvas border that isn't an image border (strip + shadow). */
const CANVAS_MARGIN = 12;
const BORDER_MIN = 2;
const BORDER_MAX = 6;
const SHADOW_REACH = 7;
const RIDGE = 3; // px each side of the boundary that gets lifted shading
const FIBRE_REACH = 3; // stray fibres crossing into the gap
/** patch bbox within this share of the image short side of an edge → edge-to-edge. */
const NEAR_EDGE = 0.15;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

type PatchInfo = {
  mask: Uint8Array; // canvas-local patch pixels
  pixels: number[]; // canvas-local pixel indices
  pleft: number;
  ptop: number;
  pright: number; // exclusive
  pbottom: number; // exclusive
  ix0: number; // image-space bbox, for near-edge detection
  iy0: number;
  ix1: number;
  iy1: number;
  far: number; // max distance of any patch pixel from the patch centre
};

/** Block patch (core-grid mask) → canvas-local pixel mask + bboxes. */
function patchInfo(mask: Uint8Array, cols: number, rows: number, c: Core, canvas: Rect, cw: number, ch: number): PatchInfo | null {
  const B = c.b;
  const pm = new Uint8Array(cw * ch);
  let pleft = Infinity,
    ptop = Infinity,
    pright = -1,
    pbottom = -1;
  let ix0 = Infinity,
    iy0 = Infinity,
    ix1 = -1,
    iy1 = -1;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      if (mask[j * cols + i] === 0) continue;
      const bx0 = c.core.x0 + i * B;
      const by0 = c.core.y0 + j * B;
      const bx1 = Math.min(bx0 + B, c.core.x1);
      const by1 = Math.min(by0 + B, c.core.y1);
      if (bx1 <= bx0 || by1 <= by0) continue;
      ix0 = Math.min(ix0, bx0);
      iy0 = Math.min(iy0, by0);
      ix1 = Math.max(ix1, bx1);
      iy1 = Math.max(iy1, by1);
      const cx0 = Math.max(0, bx0 - canvas.x0);
      const cy0 = Math.max(0, by0 - canvas.y0);
      const cx1 = Math.min(cw, bx1 - canvas.x0);
      const cy1 = Math.min(ch, by1 - canvas.y0);
      for (let y = cy0; y < cy1; y++) for (let x = cx0; x < cx1; x++) pm[y * cw + x] = 1;
    }
  }
  if (ix1 < 0) return null;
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
  const pcx = (pleft + pright) / 2;
  const pcy = (ptop + pbottom) / 2;
  let far = 0;
  for (const idx of pixels) {
    const x = idx % cw;
    const y = (idx - x) / cw;
    const d = Math.hypot(x + 0.5 - pcx, y + 0.5 - pcy);
    if (d > far) far = d;
  }
  return { mask: pm, pixels, pleft, ptop, pright, pbottom, ix0, iy0, ix1, iy1, far };
}

const BINS = 1440; // angular resolution of the outline (0.25° per bin)
const TOOTH = 1.5; // fine irregular tooth along the edge, px, never long spikes
/** big-wobble amplitude share: smooth bulges, radius varies ±15% at tearRough 0 → ±35% at 1. */
const WOBBLE_BASE = 0.15;
const WOBBLE_SPAN = 0.2;
/** angular blend (bins) where a near-edge tear sweeps out to the image border. */
const CUT_BLEND = 100; // 25°
/** containment envelope half-width, bins (15°). */
const ENVELOPE = 60;
/** how far past the image border a near-edge tear reaches, so the edge itself is torn off. */
const EDGE_OVERSHOOT = 24;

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
 * r(θ) = ellipse through the patch bbox corners (semi-axes ·√2) + smooth
 * low-frequency wobble + fine tooth, then:
 * - containment: never below the farthest patch pixel at that angle + 2 px
 *   (exact per bin, max-filtered so linear interpolation can't dip below);
 * - near an image edge, the outline sweeps out past that border over a soft
 *   angular blend, so the piece is torn off the edge (bounded by the curve and
 *   the image border only);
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
  const amp = WOBBLE_BASE + WOBBLE_SPAN * tearRough;
  const r = new Float32Array(BINS);
  const cut = new Float32Array(BINS);
  const toImg = new Float32Array(BINS);
  const lim = new Float32Array(BINS);
  for (let bn = 0; bn < BINS; bn++) {
    const th = ((bn + 0.5) / BINS) * 2 * Math.PI;
    const co = Math.cos(th), si = Math.sin(th);
    const ell = 1 / (Math.sqrt((co / a) ** 2 + (si / b) ** 2) || 1e-9);
    // smooth bulges, outward only: low-frequency noise sampled on a circle, so the seam is invisible
    const wob = Math.max(0, Math.min(1, (fbm(co * 1.3 + 7.1, si * 1.3 - 2.9, nseed, 3) - 0.5) * 1.4 + 0.5));
    r[bn] = Math.max(ell, env[bn]!) * (1 + amp * wob);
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
    const w = smoothstep(cutW[bn]! * 2); // full sweep where the edge is clearly near
    const target = Math.min(toImg[bn]! + EDGE_OVERSHOOT, lim[bn]! - 1);
    if (w > 0 && target > r[bn]!) r[bn] = r[bn]! + (target - r[bn]!) * w;
    r[bn] = Math.max(contain[bn]!, Math.min(r[bn]!, lim[bn]!));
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
      // fine tooth, by arc position so its size is the same at every radius
      const arc = (Math.atan2(dy, dx) + Math.PI) * rr;
      const tooth = (valueNoise(arc * 0.35, 5.5, nseed ^ 0x1f1f) - 0.5) * 2 * TOOTH;
      if (Math.hypot(dx, dy) <= Math.max(cc, rr + tooth)) m[y * cw + x] = 1;
    }
  }
  return m;
}

/** Chamfer distance from each pixel to `seed`, 4-connected. */
function bfsDist(seed: Uint8Array, w: number, h: number): Float32Array {
  const n = w * h;
  const d = new Float32Array(n);
  d.fill(1e9);
  const q = new Int32Array(n);
  let qh = 0;
  let qt = 0;
  for (let i = 0; i < n; i++)
    if (seed[i] !== 0) {
      d[i] = 0;
      q[qt++] = i;
    }
  while (qh < qt) {
    const i = q[qh++]!;
    const nd = d[i]! + 1;
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0 && nd < d[i - 1]!) {
      d[i - 1] = nd;
      q[qt++] = i - 1;
    }
    if (x < w - 1 && nd < d[i + 1]!) {
      d[i + 1] = nd;
      q[qt++] = i + 1;
    }
    if (y > 0 && nd < d[i - w]!) {
      d[i - w] = nd;
      q[qt++] = i - w;
    }
    if (y < h - 1 && nd < d[i + w]!) {
      d[i + w] = nd;
      q[qt++] = i + w;
    }
  }
  return d;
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
  // global hide-pixel mask in canvas coords, for final coverage re-apply
  const hideMask = new Uint8Array(n);

  for (const patchMask of patches) {
    // shared rng order: patches top-left first; one noise seed per patch
    const nseed = rng.randrange(1 << 30);
    const info = patchInfo(patchMask, cols, rows, c, canvas, cw, ch);
    if (info === null) continue;
    for (const idx of info.pixels) hideMask[idx] = 1;

    const torn = tornMask(info, tearRough, nseed, cw, ch, canvas, W, H);
    for (const idx of info.pixels) torn[idx] = 1; // belt & braces

    // --- fill backdrop ---
    for (let i = 0; i < n; i++) {
      if (torn[i] === 0) continue;
      const p = i * 4;
      data[p] = br;
      data[p + 1] = bg;
      data[p + 2] = bb;
      data[p + 3] = ba;
    }

    // --- boundary distance + shading ---
    const insideSeed = new Uint8Array(n);
    const outsideSeed = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (torn[i] !== 0) insideSeed[i] = 1;
      else outsideSeed[i] = 1;
    }
    const distInside = bfsDist(outsideSeed, cw, ch); // inside px → distance to outside
    const distOutside = bfsDist(insideSeed, cw, ch); // outside px → distance to inside

    const signedDist = (i: number): number => (torn[i] !== 0 ? distInside[i]! : -distOutside[i]!);

    const borderWidthAt = (x: number, y: number): number => BORDER_MIN + (BORDER_MAX - BORDER_MIN) * fbm(x * 0.15 + 41.7, y * 0.15 - 13.2, nseed ^ 0x2b, 2);

    // height map for the lifted emulsion ridge, shaded with `shade`
    const height = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = signedDist(i);
      if (Math.abs(s) <= RIDGE) height[i] = (RIDGE - Math.abs(s) + 1) / (RIDGE + 1);
    }
    const shading = shade(height, cw, ch, 0.55);

    // --- soft drop shadow onto the backdrop inside, just past the border (not on Transparent, not hide) ---
    if (!transparent) {
      for (let i = 0; i < n; i++) {
        if (torn[i] === 0) continue; // shadow lands on backdrop inside
        if (hideMask[i] !== 0 || info.mask[i] !== 0) continue; // hide pixels stay pure
        const di = distInside[i]!;
        const x = i % cw;
        const y = (i - x) / cw;
        const bw = borderWidthAt(x, y);
        if (di <= bw + 0.5 || di > bw + 0.5 + SHADOW_REACH) continue;
        const t = 1 - (di - bw - 0.5) / SHADOW_REACH;
        const k = 1 - 0.45 * t * t;
        const p = i * 4;
        data[p] = clamp(Math.round(data[p]! * k), 0, 255);
        data[p + 1] = clamp(Math.round(data[p + 1]! * k), 0, 255);
        data[p + 2] = clamp(Math.round(data[p + 2]! * k), 0, 255);
      }
    }

    // --- paper-white fibrous border inside + stray fibres crossing into the gap (paper, opaque) ---
    const paperSet = new Uint8Array(n); // pixels that are paper → get ridge shading
    for (let i = 0; i < n; i++) {
      if (torn[i] === 0) continue;
      const x = i % cw;
      const y = (i - x) / cw;
      const di = distInside[i]!;
      const bw = borderWidthAt(x, y);
      const fibre = (fbm((x + canvas.x0) * 0.6, (y + canvas.y0) * 0.6, nseed ^ 0x77, 2) - 0.5) * 14;
      if (di <= bw + 0.5) {
        putPx(data, cw, ch, x, y, clamp(Math.round(PAPER[0] + fibre), 0, 255), clamp(Math.round(PAPER[1] + fibre), 0, 255), clamp(Math.round(PAPER[2] + fibre), 0, 255), 255);
        paperSet[i] = 1;
      } else if (di <= bw + 1.5 && hideMask[i] === 0 && info.mask[i] === 0 && fibre > 2) {
        // soft, feathered outer side of the paper strip: sparse paper pixels fading into the gap
        putPx(data, cw, ch, x, y, PAPER[0], PAPER[1], PAPER[2], 255);
        paperSet[i] = 1;
      } else if (di <= bw + FIBRE_REACH + 0.5 && hideMask[i] === 0 && info.mask[i] === 0) {
        // stray fibre crossing into the gap, sparse, paper-white; never on a hide pixel
        if (fbm((x + canvas.x0) * 0.9 + 3.3, (y + canvas.y0) * 0.9 - 5.1, nseed ^ 0x99, 2) > 0.72) {
          putPx(data, cw, ch, x, y, PAPER[0], PAPER[1], PAPER[2], 255);
          paperSet[i] = 1;
        }
      }
    }

    // --- lifted emulsion ridge shaded with `shade`, on paper only (not transparent backdrop) ---
    for (let i = 0; i < n; i++) {
      if (Math.abs(signedDist(i)) > RIDGE) continue;
      const lit = shading[i]!;
      if (Math.abs(lit - 1) < 1e-3) continue;
      const qx = i % cw;
      const qy = (i - qx) / cw;
      const paperOutside = torn[i] === 0; // slight shaded lift on the photo side
      if (!paperSet[i] && !paperOutside) continue;
      if (qx === 0 || qy === 0 || qx === cw - 1 || qy === ch - 1) continue; // not on the canvas border; nothing added outside fades before it
      const p = i * 4;
      if (data[p + 3] === 0) continue; // never turn an alpha-0 pixel's RGB
      data[p] = clamp(Math.round(data[p]! * lit), 0, 255);
      data[p + 1] = clamp(Math.round(data[p + 1]! * lit), 0, 255);
      data[p + 2] = clamp(Math.round(data[p + 2]! * lit), 0, 255);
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
