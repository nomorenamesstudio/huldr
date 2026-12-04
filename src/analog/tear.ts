/**
 * Tear: a piece containing the hidden area has been torn off the print.
 *
 * `tearRough` is the whole story of the rip: 0 is a fairly clean tear (a few
 * long runs, a slight bow, a fine tooth, a narrow peel band) and 1 is a
 * violent one (up to 12 runs, deep bays, 11–15 px jaggedness at two scales,
 * a wide stepped peel band, forking cracks). Everything in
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
 * or show a straight canvas cut. Inside → `DARK` with
 * fine texture (the surface under the print), never flat; the texture and the
 * shadow fade out before the hide area, whose pixels must stay exactly the
 * backdrop — otherwise the box would show as a straight edge in the hole.
 *
 * Around the tear: on the photo side the emulsion has peeled off in an
 * uneven paper band — long runs of peel, a narrower second layer where the
 * print split, cream-to-grey tonal streaks along the tear, a brighter core
 * right at the emulsion edge, a dark broken hairline for the film's
 * cross-section and a highlight where the lifted emulsion curls towards the
 * light. Inside the hole edge is a thin paper lip (no loose hairs: the owner
 * didn't like them). Thin emulsion cracks branch
 * from the edge into the photo: 1–2 px random walks, 5–50 px, forking more
 * often as roughness rises, each an exposed-paper hairline with a faint dark
 * line beside it, a few per 100 px of edge. The torn-paper lip and the
 * lifted emulsion edge are shaded with `shade`; on White/Dark a contact
 * shadow falls inside the hole — darkest and widest right at the torn edge,
 * offset 3–6 px down-right like the fixed top-left light.
 * Everything drawn outside the hole fades to
 * exactly zero before a canvas side that is not an image side. Nothing reads
 * pre-erase pixels inside the core: `o` is already erased + softened, and
 * every value here is geometry, noise or the hole colour, so v0.1 detail
 * independence holds. Nothing writes outside `o`.
 *
 * Every hide pixel ends exactly at `DARK`: the outline is
 * floored outside the patch, patch pixels sit clear of the edge ring, and
 * hide pixels are re-applied last.
 */
import type { Img, Rect } from '../img.ts';
import { Rng } from '../rng.ts';
import type { AnalogSettings, Core } from '../types.ts';
import { DARK } from './dark.ts';
import { shade } from './height.ts';
import { fbm, valueNoise } from './noise.ts';
import { patchesOf } from './patches.ts';

/** Paper-white fibre colour (warm paper). */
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
export const NEAR_EDGE = 0.15;

const TOOTH = 1.6; // fine irregular tooth along the edge, px, never long spikes
/** Douglas–Peucker tolerance on the outline, px: 6 at tearRough 0, +8 at 1. */
const DP_TOL_BASE = 6;
const DP_TOL_SPAN = 8;
/** how far one simplified run bows out, px, and how it grows with roughness. */
const BOW_BASE = 2;
const BOW_SPAN = 3;
/** medium raggedness on top of the runs, px. */
const JAG_BASE = 1.4;
const JAG_SPAN = 3;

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
  const sMask = new Uint8Array(cw * ch);
  for (const idx of info.pixels) sMask[idx] = 1;

  // --- 1. the painted area with its 16 px block steps rounded off, then grown
  // by a share of its own thickness: the level set of a distance field follows
  // whatever shape was painted, which a PCA rectangle cannot ---
  const seed = roundMask(sMask, cw, ch, 8);
  const imgL = canvas.x0 === 0, imgR = canvas.x1 === W, imgT = canvas.y0 === 0, imgB = canvas.y1 === H;
  const nearPx = NEAR_EDGE * Math.min(W, H);
  const gx0 = info.pleft; // patch bbox is already canvas-local, and an image border
  const gy0 = info.ptop; // sits at local 0 on that side
  const gx1 = info.pright;
  const gy1 = info.pbottom;
  // a patch near an image border is torn off that border: grow the seed toward it as a wedge. It starts
  // as wide as the painted shape is along the border-side 16 px and widens toward the border, so a
  // brush line tears off like a ripped corner, not like a box dropped onto the edge
  const WEDGE = 0.5; // each side widens by up to this share of the wedge length
  const BAND = 16;
  const FLARE = 40; // a patch that already touches the border flares out over this many px
  const near = { l: imgL && gx0 <= nearPx, r: imgR && cw - gx1 <= nearPx, t: imgT && gy0 <= nearPx, b: imgB && ch - gy1 <= nearPx };
  if (near.l || near.r || near.t || near.b) {
    // the painted shape's extent along each border, over the nearest 40% of its depth (at least BAND px): a round
    // blob is as wide there as it is across, so the wedge starts broad instead of as a narrow neck
    const bandX = Math.max(BAND, 0.4 * (gx1 - gx0)), bandY = Math.max(BAND, 0.4 * (gy1 - gy0));
    const ext = { l: [ch, 0], r: [ch, 0], t: [cw, 0], b: [cw, 0] } as Record<string, [number, number]>;
    for (const idx of info.pixels) {
      const x = idx % cw;
      const y = (idx - x) / cw;
      if (x < gx0 + bandX) { ext.l![0] = Math.min(ext.l![0], y); ext.l![1] = Math.max(ext.l![1], y); }
      if (x >= gx1 - bandX) { ext.r![0] = Math.min(ext.r![0], y); ext.r![1] = Math.max(ext.r![1], y); }
      if (y < gy0 + bandY) { ext.t![0] = Math.min(ext.t![0], x); ext.t![1] = Math.max(ext.t![1], x); }
      if (y >= gy1 - bandY) { ext.b![0] = Math.min(ext.b![0], x); ext.b![1] = Math.max(ext.b![1], x); }
    }
    const fill = (x: number, y: number): void => {
      if (x >= 0 && y >= 0 && x < cw && y < ch) seed[y * cw + x] = 1;
    };
    // wedge toward one border: `gap` px from the patch to the border (0 = touching, then it flares over FLARE px),
    // `t` = depth from the border, widest right at the border
    const wedge = (side: 'l' | 'r' | 't' | 'b', gap: number): void => {
      const len = gap > 0 ? gap : FLARE;
      const [lo, hi] = ext[side]!;
      const k = 'ltrb'.indexOf(side) * 5.3;
      for (let t = 0; t < len; t++) {
        // a torn corner, not a funnel: each side opens on its own noise, and only flares out near the border
        const f = Math.pow(1 - t / len, 1.35);
        const eLo = WEDGE * len * f * (0.45 + 1.0 * valueNoise(t / 16 + k, 3.1, nseed ^ 0x77a1));
        const eHi = WEDGE * len * f * (0.45 + 1.0 * valueNoise(t / 16 + k, 9.7, nseed ^ 0x3b55));
        for (let u = Math.floor(lo - eLo); u <= Math.ceil(hi + eHi); u++) {
          if (side === 't') fill(u, t);
          else if (side === 'b') fill(u, ch - 1 - t);
          else if (side === 'l') fill(t, u);
          else fill(cw - 1 - t, u);
        }
      }
    };
    if (near.t) wedge('t', gy0);
    if (near.b) wedge('b', ch - gy1);
    if (near.l) wedge('l', gx0);
    if (near.r) wedge('r', cw - gx1);
  }

  // thickness: twice the deepest inside distance — a stroke's width, a blob's widest span
  const outside = new Uint8Array(cw * ch);
  for (let i = 0; i < cw * ch; i++) if (sMask[i] === 0) outside[i] = 1;
  const din = bfsDist(outside, cw, ch).d;
  let half = 1;
  for (const idx of info.pixels) if (din[idx]! > half) half = din[idx]!;
  const thick = 2 * half;
  // 0.15–0.25 × thickness, but never thinner than the paper lip it must clear:
  // the lip is drawn inside the hole, and a lip wider than the margin would put
  // the paint's 16 px block edge back on the tear
  const off = Math.max(7, thick * (0.15 + 0.1 * tearRough));

  // the level set, and its distance outwards (the outline itself)
  const dout = bfsDist(seed, cw, ch).d;
  const lev = new Uint8Array(cw * ch);
  const toothAmp = TOOTH + 4.2 * tearRough;
  const jagAmp = JAG_BASE + JAG_SPAN * tearRough;
  for (let i = 0; i < cw * ch; i++) {
    const x = i % cw;
    const y = (i - x) / cw;
    // the level set itself is ragged: a distance threshold on its own would be a
    // smooth offset of the blocks, i.e. straight lines that sit on the 16 px grid
    const tooth = (valueNoise(x / 4.5, y / 4.5, nseed ^ 0x1f1f) - 0.5) * 2 * toothAmp;
    const jag = (valueNoise(x / 26 + 3.3, y / 26 - 1.7, nseed ^ 0x4d4d) - 0.5) * 2 * jagAmp;
    if (dout[i]! <= off + tooth + jag) lev[i] = 1;
  }

  // --- 2. its outline: simplify into long runs, then bow and ragged them ---
  const loops = maskContours(lev, cw, ch);
  const outer: [number, number][] = loops[0] ?? [];
  const m = new Uint8Array(cw * ch);
  if (outer.length >= 4) {
    // Douglas–Peucker: long runs with sudden direction changes, no block steps
    const simple = simplifyLoop(outer, DP_TOL_BASE + DP_TOL_SPAN * tearRough);
    // then resample every run with a slight bow, medium jaggedness and fine tooth
    const rng = new Rng(nseed ^ 0x51ed);
    const poly: [number, number][] = [];
    let arc = 0;
    for (let k = 0; k < simple.length; k++) {
      const a = simple[k]!;
      const b = simple[(k + 1) % simple.length]!;
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const len = Math.hypot(ex, ey);
      if (len < 0.5) continue;
      const nx = -ey / len;
      const ny = ex / len;
      const bow = (rng.random() * 2 - 1) * (BOW_BASE + BOW_SPAN * tearRough);
      const steps = Math.max(1, Math.round(len / 1.5));
      for (let st = 0; st < steps; st++) {
        const t = st / steps;
        const mid = Math.sin(Math.PI * t);
        const jag = (valueNoise(arc * 0.04, 5.5 + k, nseed ^ 0x4d4d) - 0.5) * 2 * (JAG_BASE + JAG_SPAN * tearRough) * mid;
        const tooth = (valueNoise(arc / 4.5, 1.7, nseed ^ 0x1f1f) - 0.5) * 2 * (TOOTH + 5 * tearRough);
        // outward only: a run may bulge past the level set, never cut into it
        const d = Math.max(0, bow * mid + jag + tooth);
        poly.push([a[0] + ex * t + nx * d, a[1] + ey * t + ny * d]);
        arc += len / steps;
      }
    }
    fillPolygon(poly, m, cw, ch);
  }
  // the level set is the floor: the simplified runs add torn-paper character
  // outwards, they never eat into the grown shape (a run cut back onto the paint
  // would put the 16 px block edge back on the tear)
  for (let i = 0; i < cw * ch; i++) if (lev[i] !== 0) m[i] = 1;

  // --- 3. every patch pixel is hole, and the outline keeps its canvas margin ---
  for (const idx of info.pixels) m[idx] = 1;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      if (m[i] === 0) continue;
      const trim = (!imgL && x < CANVAS_MARGIN) || (!imgR && x >= cw - CANVAS_MARGIN) || (!imgT && y < CANVAS_MARGIN) || (!imgB && y >= ch - CANVAS_MARGIN);
      if (trim) m[i] = 0;
    }
  }
  // two wedges (or a wedge and the corner) can leave a scrap of photo cut off between the tear and the
  // image border: tear that away too, as paper torn off a corner would. Photo that runs on past a canvas
  // side which is not an image border is the main photo and stays.
  const label = new Int32Array(cw * ch);
  const q = new Int32Array(cw * ch);
  const comps: { size: number; attached: boolean; start: number }[] = [];
  for (let s0 = 0; s0 < cw * ch; s0++) {
    if (m[s0] !== 0 || label[s0] !== 0) continue;
    const id = comps.length + 1;
    let qh = 0, qt = 0, attached = false;
    q[qt++] = s0;
    label[s0] = id;
    while (qh < qt) {
      const j = q[qh++]!;
      const x = j % cw, y = (j - x) / cw;
      if ((!imgL && x === 0) || (!imgR && x === cw - 1) || (!imgT && y === 0) || (!imgB && y === ch - 1)) attached = true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
        const ni = ny * cw + nx;
        if (m[ni] !== 0 || label[ni] !== 0) continue;
        label[ni] = id;
        q[qt++] = ni;
      }
    }
    comps.push({ size: qt, attached, start: s0 });
  }
  if (comps.length > 1) {
    let biggest = 0;
    for (let k = 1; k < comps.length; k++) if (comps[k]!.size > comps[biggest]!.size) biggest = k;
    const hasMain = comps.some((c0) => c0.attached);
    for (let k = 0; k < comps.length; k++) {
      const c0 = comps[k]!;
      if (c0.attached || (!hasMain && k === biggest) || c0.size > 0.5 * cw * ch) continue;
      for (let i = 0; i < cw * ch; i++) if (label[i] === k + 1) m[i] = 1;
    }
  }
  return m;
}

/** Box blur of a binary mask and a half threshold: rounds 16 px block corners
 *  and fills their notches (a 90° step averages to a quarter). */
function roundMask(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Float32Array(w * h);
  const out = new Uint8Array(w * h);
  const span = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + clamp(x, 0, w - 1)]!;
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc;
      acc += src[y * w + clamp(x + r + 1, 0, w - 1)]! - src[y * w + clamp(x - r, 0, w - 1)]!;
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, h - 1) * w + x]!;
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / (span * span) >= 0.5 ? 1 : 0;
      acc += tmp[clamp(y + r + 1, 0, h - 1) * w + x]! - tmp[clamp(y - r, 0, h - 1) * w + x]!;
    }
  }
  return out;
}

/** Boundary of the mask's largest region, in order (Moore-neighbour tracing).
 *  The result is the pixel chain of the outline; the simplifier turns it into
 *  long runs, so block steps and pixel staircases disappear. */
function maskContours(m: Uint8Array, w: number, h: number): [number, number][][] {
  const at = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x] !== 0;
  // largest 4-connected region, so a stray speck cannot become the hole
  const seen = new Uint8Array(w * h);
  let start = -1;
  let bestN = 0;
  const q = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (m[i] === 0 || seen[i]) continue;
    let qh = 0;
    let qt = 0;
    q[qt++] = i;
    seen[i] = 1;
    while (qh < qt) {
      const j = q[qh++]!;
      const x = j % w;
      const y = (j - x) / w;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (m[ni] === 0 || seen[ni]) continue;
        seen[ni] = 1;
        q[qt++] = ni;
      }
    }
    if (qt > bestN) {
      bestN = qt;
      start = i;
    }
  }
  if (start < 0) return [];
  // start on the topmost-leftmost pixel of that region, so the walk begins on the outline
  let sx = start % w;
  let sy = (start - sx) / w;
  for (let y = 0; y < sy; y++)
    for (let x = 0; x < w; x++)
      if (m[y * w + x] === 1 && seen[y * w + x] === 1) {
        sx = x;
        sy = y;
        y = h;
        break;
      }
  const dirs: [number, number][] = [[-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1]];
  const dirOf = (dx: number, dy: number): number => {
    for (let d = 0; d < 8; d++) if (dirs[d]![0] === dx && dirs[d]![1] === dy) return d;
    return 0;
  };
  const chain: [number, number][] = [];
  let bx = sx;
  let by = sy;
  let cx = sx - 1; // the pixel we came from: west of the start
  let cy = sy;
  for (let guard = 8 * w * h; guard > 0; guard--) {
    chain.push([bx + 0.5, by + 0.5]);
    const d0 = dirOf(cx - bx, cy - by);
    let found = -1;
    for (let k = 1; k <= 8; k++) {
      const d = (d0 + k) % 8;
      if (at(bx + dirs[d]![0], by + dirs[d]![1])) {
        found = d;
        break;
      }
    }
    if (found < 0) break;
    const db = (found + 7) % 8;
    cx = bx + dirs[db]![0];
    cy = by + dirs[db]![1];
    bx += dirs[found]![0];
    by += dirs[found]![1];
    if (bx === sx && by === sy) break;
  }
  return chain.length >= 4 ? [chain] : [];
}

/** Douglas–Peucker on a closed polygon, split at the point farthest from the
 *  first: long runs with sudden direction changes instead of block steps. */
function simplifyLoop(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length <= 4) return pts.slice();
  const first = pts[0]!;
  let far = 0;
  let farD = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i]![0] - first[0], pts[i]![1] - first[1]);
    if (d > farD) {
      farD = d;
      far = i;
    }
  }
  const dp = (seg: [number, number][]): [number, number][] => {
    if (seg.length < 3) return seg.slice();
    const a = seg[0]!;
    const b = seg[seg.length - 1]!;
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const len = Math.hypot(ex, ey) || 1;
    let idx = -1;
    let maxD = tol;
    for (let i = 1; i < seg.length - 1; i++) {
      const p = seg[i]!;
      const d = Math.abs((p[0] - a[0]) * ey - (p[1] - a[1]) * ex) / len;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx < 0) return [a, b];
    const left = dp(seg.slice(0, idx + 1));
    const right = dp(seg.slice(idx));
    return left.slice(0, -1).concat(right);
  };
  const head = dp(pts.slice(0, far + 1));
  const tail = dp(pts.slice(far).concat([first]));
  return head.slice(0, -1).concat(tail.slice(0, -1));
}

/** Scanline fill (even-odd) of a closed polygon into a mask, pixel centres. */
function fillPolygon(poly: [number, number][], m: Uint8Array, w: number, h: number): void {
  const n = poly.length;
  if (n < 3) return;
  for (let y = 0; y < h; y++) {
    const sy = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % n]!;
      if ((a[1] <= sy && b[1] > sy) || (b[1] <= sy && a[1] > sy)) xs.push(a[0] + ((sy - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(xs[k]! - 0.5));
      const x1 = Math.min(w - 1, Math.floor(xs[k + 1]! - 0.5));
      for (let x = x0; x <= x1; x++) m[y * w + x] = 1;
    }
  }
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

/**
 * Separate patches that are torn toward the same image edge, with their wedges running into each other,
 * become one patch, so the paper between them is torn away completely instead of leaving a photo sliver.
 */
function unionNearEdge(patches: Uint8Array[], cols: number, rows: number, c: Core, W: number, H: number): Uint8Array[] {
  if (patches.length < 2) return patches;
  const nearPx = NEAR_EDGE * Math.min(W, H);
  const boxes = patches.map((m) => {
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let k = 0; k < m.length; k++) {
      if (m[k] === 0) continue;
      const i = k % cols, j = (k - i) / cols;
      x0 = Math.min(x0, c.core.x0 + i * c.b); x1 = Math.max(x1, c.core.x0 + (i + 1) * c.b);
      y0 = Math.min(y0, c.core.y0 + j * c.b); y1 = Math.max(y1, c.core.y0 + (j + 1) * c.b);
    }
    return { x0, y0, x1: Math.min(x1, W), y1: Math.min(y1, H) };
  });
  // per side: the patch's distance to that image border, and its span along it (widened by how far its wedge opens)
  const sideOf = (b: (typeof boxes)[number], side: 'l' | 'r' | 't' | 'b'): { lo: number; hi: number } | null => {
    const gap = side === 'l' ? b.x0 : side === 'r' ? W - b.x1 : side === 't' ? b.y0 : H - b.y1;
    if (gap > nearPx) return null;
    const e = 0.6 * Math.max(gap, 24);
    return side === 'l' || side === 'r' ? { lo: b.y0 - e, hi: b.y1 + e } : { lo: b.x0 - e, hi: b.x1 + e };
  };
  const group = patches.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  for (let i = 0; i < patches.length; i++)
    for (let j = i + 1; j < patches.length; j++)
      for (const side of ['l', 'r', 't', 'b'] as const) {
        const a = sideOf(boxes[i]!, side), b = sideOf(boxes[j]!, side);
        if (a && b && a.lo <= b.hi && b.lo <= a.hi && root(i) !== root(j)) group[root(j)] = root(i);
      }
  const out: Uint8Array[] = [];
  for (let i = 0; i < patches.length; i++) {
    if (root(i) !== i) continue;
    const merged = patches[i]!.slice();
    for (let j = 0; j < patches.length; j++) if (j !== i && root(j) === i) for (let k = 0; k < merged.length; k++) if (patches[j]![k] !== 0) merged[k] = 1;
    out.push(merged);
  }
  return out;
}

export function tear(o: Img, canvas: Rect, c: Core, a: AnalogSettings, rng: Rng, image: { W: number; H: number }): void {
  const cw = canvas.x1 - canvas.x0;
  const ch = canvas.y1 - canvas.y0;
  if (cw <= 0 || ch <= 0) return;
  const [br, bg, bb, ba] = DARK;
  const tearRough = a.tearRough;
  // how much white paper shows (owner): 0 = the old look (clean stretches bare), 1 = a wide band and a 2-3 px lip all round
  const paper = a.tearPaper ?? 0.5;
  const W = image.W;
  const H = image.H;
  const B = c.b;
  const cols = Math.ceil((c.core.x1 - c.core.x0) / B);
  const rows = Math.ceil((c.core.y1 - c.core.y0) / B);
  const patches = unionNearEdge(patchesOf(c), cols, rows, c, W, H);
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
    // the paper lip inside the hole is thick where the layer peeled back, and a thin
    // uneven 1-2 px of white where the print tore cleanly: some white everywhere (owner)
    const lipWidthAt = (x: number, y: number): number => {
      const p = peelAt(Math.atan2(y + 0.5 - cyT, x + 0.5 - cxT));
      if (p <= 0.06) return paper <= 0.05 ? 0 : (1 + 2 * paper) * (0.7 + 0.6 * fbm(x * 0.3 + 5.1, y * 0.3 - 9.4, nseed ^ 0x2e, 2));
      // a peeled edge frays at two scales, only where paper is exposed
      const fray =
        (fbm(x * 0.55 + 41.7, y * 0.55 - 13.2, nseed ^ 0x2c, 1) - 0.5) * 2 * 4.6 * tearRough * p +
        (fbm(x * 0.09 - 17.3, y * 0.09 + 7.7, nseed ^ 0x2d, 2) - 0.5) * 2 * 2.2 * tearRough * p;
      return Math.min(4.5, Math.max(paper <= 0.05 ? 0.6 : (1 + 2 * paper) * 0.7, 0.6 + (BORDER_MAX - 1.2) * p + fray));
    };

    // --- fill backdrop: the surface the print sits on, finely textured, never flat ---
    for (let i = 0; i < n; i++) {
      if (torn[i] === 0) continue;
      const p = i * 4;
      const x = i % cw;
      const y = (i - x) / cw;
      // ±3–5 levels of grain and a slow mottle: a surface, not a colour fill
      const t = ((valueNoise(x * 0.9, y * 0.9, nseed ^ 0x6d) - 0.5) * 7 + (fbm(x * 0.05, y * 0.05, nseed ^ 0x6e, 2) - 0.5) * 5) * openAir(i);
      data[p] = clamp(Math.round(br + t), 0, 255);
      data[p + 1] = clamp(Math.round(bg + t), 0, 255);
      data[p + 2] = clamp(Math.round(bb + t), 0, 255);
      data[p + 3] = ba;
    }

    // --- contact shadow inside the hole, offset 3–6 px down-right like the
    // top-left light: the print sits on the surface, so it is darkest and
    // widest right along the torn edge ---
    {
      const shadowDark = 0.6; // the dark surface needs more to read as depth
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
    const bw0 = (BAND_MIN + (BAND_MAX - BAND_MIN) * tearRough) * (0.4 + 1.2 * paper);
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

  // --- final coverage: every hide pixel exactly DARK ---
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
