/**
 * Tear: a piece containing the hidden area has been torn off the print.
 *
 * One torn area per 8-connected patch (`patchesOf(c)`, top-left first, same
 * rng order: one noise seed per patch). The outline (`tornMask`) is ripped
 * paper, not a cloud: 5–9 vertices at seeded angles around the patch (radius
 * = the corner ellipse × 1.0–1.4, spread scaled by `tearRough`), joined by
 * long straight-ish runs (the exact radius along each chord, plus a slight
 * seeded bow), with medium multi-octave jaggedness and a fine tooth on top.
 * It is floored by the smooth containment envelope, so coverage stays exact
 * and the outline never echoes the box; near an image edge it sweeps out
 * past that border, so the piece is torn off the edge. Pixels are tested
 * against it directly, so the outline can never self-overlap or show a
 * straight canvas cut. Inside → `backdropRgba(a.backdrop)`.
 *
 * Around the tear: on the photo side the emulsion has peeled off in an
 * uneven white paper band (width 0–20 px in long runs along the edge, a
 * ragged fibrous boundary towards the photo, fibre streaks along the edge
 * direction), plus the thin paper lip inside the hole edge with stray fibres
 * crossing into the gap. Thin emulsion cracks branch from the edge into the
 * photo: 1–2 px random walks, 5–40 px, occasionally forking, each an
 * exposed-paper hairline with a faint dark line beside it, a few per 100 px
 * of edge, denser at `tearRough` 1. The torn-paper lip and the lifted
 * emulsion edge are shaded with `shade`; on White/Dark a soft shadow falls
 * inside the hole, offset 3–6 px down-right like the fixed top-left light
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
const BORDER_MIN = 2; // paper lip inside the hole edge: width bounds, px
const BORDER_MAX = 6;
const SHADOW_SOFT = 13; // the hole shadow fades over this, past its 3–6 px offset
const RIDGE = 3; // px inside the hole edge: the torn-paper lip ridge
const LIFT = 5.5; // px past the band edge: the lifted emulsion edge
const FIBRE_REACH = 3; // stray fibres crossing into the gap
const BAND_MAX = 20; // widest the peel band gets, px
const FRINGE = 2.3; // ragged fibrous fringe past the band edge, px
const CRACK_DARK = 0.22; // faint dark seam beside a crack: the wall away from the light
/** patch bbox within this share of the image short side of an edge → edge-to-edge. */
const NEAR_EDGE = 0.15;

const BINS = 1440; // angular resolution of the outline (0.25° per bin)
const TOOTH = 1.5; // fine irregular tooth along the edge, px, never long spikes
/** medium edge jaggedness, px: multi-octave, scaled by `tearRough`. */
const JAG_BASE = 1.5;
const JAG_SPAN = 5.5;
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
 * The outline is a ripped-paper polygon: 5–9 vertices at seeded angles
 * (radius = max(ellipse through the patch bbox corners, containment
 * envelope) × 1.0–1.4 seeded), joined by long runs whose radius is computed
 * exactly along each chord (a straight line in image space, bowed a few px),
 * plus medium multi-octave jaggedness and a fine tooth. Then:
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

  // --- vertices: 5–9 seeded angles, radii from the corner ellipse × 1.0–1.4 ---
  const prng = new Rng(nseed);
  // bigger torn areas get more vertices, so no single run is hundreds of px long
  const perim = 2 * Math.PI * Math.sqrt((a * a + b * b) / 2);
  const nv = clamp(5 + Math.round(perim / 280), 5, 9);
  const step = (2 * Math.PI) / nv;
  const spread = 0.25 + 0.75 * tearRough; // vertex spread and jaggedness grow with rough
  const vTh: number[] = [];
  const vR: number[] = [];
  const vBow: number[] = [];
  const vBin: number[] = [];
  for (let k = 0; k < nv; k++) {
    const th = (k + (prng.random() * 2 - 1) * 0.32) * step;
    const co = Math.cos(th);
    const si = Math.sin(th);
    const bn = binOf(co, si);
    const ell = 1 / (Math.sqrt((co / a) ** 2 + (si / b) ** 2) || 1e-9);
    vTh.push(th);
    vR.push(Math.max(ell, env[bn]!) * (1 + VERTEX_SPAN * spread * prng.random()));
    vBow.push((prng.random() * 2 - 1) * 6); // each run bows a few px, never a spike
    vBin.push(bn);
  }
  // per-bin chord lookup: bins from vertex k to vertex k+1 sit on chord k
  const chordOf = new Int32Array(BINS);
  for (let k = 0; k < nv; k++) {
    const b0 = vBin[k]!;
    const b1 = vBin[(k + 1) % nv]!;
    const span = (b1 - b0 + BINS) % BINS;
    for (let j = 0; j < span; j++) chordOf[(b0 + j) % BINS] = k;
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
    // exact radius along the chord: ray from the centre vs the vertex segment
    const k = chordOf[bn]!;
    const kn = (k + 1) % nv;
    const p0x = Math.cos(vTh[k]!) * vR[k]!;
    const p0y = Math.sin(vTh[k]!) * vR[k]!;
    const p1x = Math.cos(vTh[kn]!) * vR[kn]!;
    const p1y = Math.sin(vTh[kn]!) * vR[kn]!;
    const ex = p1x - p0x;
    const ey = p1y - p0y;
    const denom = co * ey - si * ex;
    let rr: number;
    if (Math.abs(denom) < 1e-9) rr = Math.max(vR[k]!, vR[kn]!);
    else {
      const t = clamp((p0x * si - p0y * co) / denom, 0, 1); // position along the chord
      rr = (p0x * ey - p0y * ex) / denom + vBow[k]! * Math.sin(Math.PI * t);
    }
    // medium jaggedness sampled by arc length: real px features at any photo size
    const arc = ((bn + 0.5) / BINS) * 2 * Math.PI * env[bn]!;
    jag[bn] = (fbm(arc * 0.055, 4.7, nseed ^ 0x4d4d, 3) - 0.5) * 2 * ampJag;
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
    const w = smoothstep(cutW[bn]! * 2); // full sweep where the edge is clearly near
    const target = Math.min(toImg[bn]! + EDGE_OVERSHOOT, lim[bn]! - 1);
    if (w > 0 && target > r[bn]!) r[bn] = r[bn]! + (target - r[bn]!) * w;
    // jaggedness on top of everything, floored by the envelope, capped by the canvas fit
    r[bn] = Math.max(env[bn]!, Math.min(r[bn]! + jag[bn]!, lim[bn]!));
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
      // fine tooth, by arc position so its size is the same at every radius
      const arc = (Math.atan2(dy, dx) + Math.PI) * rr;
      const tooth = (valueNoise(arc * 0.35, 5.5, nseed ^ 0x1f1f) - 0.5) * 2 * TOOTH;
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

    // --- fill backdrop ---
    for (let i = 0; i < n; i++) {
      if (torn[i] === 0) continue;
      const p = i * 4;
      data[p] = br;
      data[p + 1] = bg;
      data[p + 2] = bb;
      data[p + 3] = ba;
    }

    // --- boundary distances; origins give an along-edge coordinate ---
    const insideSeed = new Uint8Array(n);
    const outsideSeed = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (torn[i] !== 0) insideSeed[i] = 1;
      else outsideSeed[i] = 1;
    }
    const distInside = bfsDist(outsideSeed, cw, ch).d; // inside px → distance to outside
    const { d: distOutside, o: origin } = bfsDist(insideSeed, cw, ch);

    const borderWidthAt = (x: number, y: number): number => BORDER_MIN + (BORDER_MAX - BORDER_MIN) * fbm(x * 0.15 + 41.7, y * 0.15 - 13.2, nseed ^ 0x2b, 2);
    // fibres clump: bare sections and fibre-rich sections, not an even scatter
    const fibreCluster = (x: number, y: number): number => fbm(x * 0.05, y * 0.05, nseed ^ 0xaa, 2);

    // --- soft shadow inside the hole, offset 3–6 px down-right like the top-left light ---
    if (!transparent) {
      const shadowDark = a.backdrop === 'dark' ? 0.5 : 0.38; // the dark surface needs more to read as depth
      const kOff = 3 + prng.randrange(4);
      for (let i = 0; i < n; i++) {
        if (torn[i] === 0) continue; // shadow lands on backdrop inside
        if (hideMask[i] !== 0 || info.mask[i] !== 0) continue; // hide pixels stay pure
        const x = i % cw;
        const y = (i - x) / cw;
        const qx = x - kOff;
        const qy = y - kOff;
        let s: number;
        if (qx < 0 || qy < 0 || qx >= cw || qy >= ch) {
          // off the canvas: the photo continues on non-image sides, ends on image sides
          s = (qx < 0 && !imgL) || (qy < 0 && !imgT) || (qx >= cw && !imgR) || (qy >= ch && !imgB) ? 1 : 0;
        } else {
          const qi = qy * cw + qx;
          s = torn[qi] === 0 ? 1 : Math.max(0, 1 - distInside[qi]! / SHADOW_SOFT);
        }
        if (s <= 0) continue;
        const k = 1 - shadowDark * s * s;
        const p = i * 4;
        data[p] = clamp(Math.round(data[p]! * k), 0, 255);
        data[p + 1] = clamp(Math.round(data[p + 1]! * k), 0, 255);
        data[p + 2] = clamp(Math.round(data[p + 2]! * k), 0, 255);
      }
    }

    // --- paper-white lip inside the hole edge + stray fibres into the gap (paper, opaque) ---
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
        // stray fibres draping into the gap, varied length; never on a hide pixel
        const f2 = fbm((x + canvas.x0) * 0.9 + 3.3, (y + canvas.y0) * 0.9 - 5.1, nseed ^ 0x99, 2);
        if (f2 > 0.62 && di <= bw + 0.5 + FIBRE_REACH * (f2 - 0.62) * 5 && fibreCluster(x, y) > 0.4) {
          putPx(data, cw, ch, x, y, PAPER[0], PAPER[1], PAPER[2], 255);
          paperSet[i] = 1;
        }
      }
    }

    // --- white peel band on the photo side + fibrous fringe at its outer edge ---
    const bandSet = new Uint8Array(n);
    const bwArr = new Float32Array(n); // band width per pixel: the lift ridge sits at its outer edge
    for (let i = 0; i < n; i++) {
      const d = distOutside[i]!;
      if (d <= 0 || d > BAND_MAX + LIFT + 1) continue; // inside the hole, or far from the edge
      const x = i % cw;
      const y = (i - x) / cw;
      // width in long runs: present on some runs, missing on others, uneven within a run
      const run = fbm(x * 0.02, y * 0.02, nseed ^ 0x3a3a, 2);
      const gate = clamp((run - 0.32) * 3.0, 0, 1);
      const mid = fbm(x * 0.09, y * 0.09, nseed ^ 0x4b4b, 2);
      const oi = origin[i]!;
      const ox = oi % cw;
      const oy = (oi - ox) / cw;
      const u = ox + oy; // ~arc length along the edge
      const fine = fbm(u * 0.3, d * 0.3, nseed ^ 0x5c5c, 2); // ragged, streaky along the edge
      const bw = BAND_MAX * gate * (0.5 + 0.5 * mid) + (fine - 0.5) * 3.5;
      bwArr[i] = bw;
      const fade = sideFade(x, y);
      if (fade <= 0) continue;
      const fib = fbm(u * 0.12, d * 0.7, nseed ^ 0x77, 2); // fibre streaks along the edge direction
      // the band core, then wisps of varied length where the streak noise is high and fibres clump
      const wisp = FRINGE * Math.max(0, fib - 0.45) * 3 * smoothstep((fibreCluster(x, y) - 0.35) * 3);
      if (d > bw + 0.5 && d > bw + wisp) continue;
      const grain = fbm(x * 0.8, y * 0.8, nseed ^ 0x88, 2); // fine paper grain
      const dk = Math.max(0, fib - 0.5) * 2; // a few % darker streaks
      const m = d <= bw + 0.5 ? 1 - 0.03 * dk : 1 - 0.05 * dk; // the fringe is a touch darker
      const p = i * 4;
      for (let chn = 0; chn < 3; chn++) {
        const v = PAPER[chn] * m + (grain - 0.5) * 6;
        data[p + chn] = clamp(Math.round(data[p + chn]! + fade * (v - data[p + chn]!)), 0, 255);
      }
      data[p + 3] = 255;
      bandSet[i] = 1;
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
      const perEdge = 1.5 + 2.5 * tearRough; // a few per 100 px of edge, denser at rough 1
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
          // mostly exposed paper, a trace of the photo showing through the hairline
          const v = PAPER[chn] * m * 0.85 + data[p + chn]! * 0.15;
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
        queue.push({ x: sx + 0.5, y: sy + 0.5, ang: Math.atan2(sy - ooy, sx - oox), left: 5 + prng.random() * 35, wide: prng.random() < 0.3, gen: 0 });
      }
      while (queue.length > 0) {
        const cr = queue.shift()!;
        const steps = Math.ceil(cr.left);
        for (let st = 0; st < steps; st++) {
          cr.ang += (prng.random() - 0.5) * 0.55; // random walk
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
          if (cr.wide) paintHair(cr.x + px * 0.75, cr.y + py * 0.75, m * 0.97);
          let dpx = px;
          let dpy = py;
          if (dpx + dpy < 0) {
            dpx = -dpx;
            dpy = -dpy;
          }
          darkBeside(cr.x + dpx * 1.7, cr.y + dpy * 1.7);
          if (cr.gen === 0 && st >= 2 && prng.random() < 0.12) {
            // occasional fork splaying off
            queue.push({ x: cr.x, y: cr.y, ang: cr.ang + (prng.random() < 0.5 ? 1 : -1) * (0.5 + prng.random() * 0.5), left: cr.left * (0.3 + 0.3 * prng.random()), wide: false, gen: 1 });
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
