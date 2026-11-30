/**
 * Auto Scratch-out (design §Scratch-out): someone angrily scratched the hidden
 * area out with a key or coin. Per 8-connected patch (`patchesOf`) the stroke
 * directions follow the painted shape: its principal axis + elongation come
 * from second-moment PCA of the patch pixels. Elongated patches (axis ratio ≥
 * ~2.5) are scratched ~80% along that axis, each stroke with its own random
 * ±10–25° tilt, back-and-forth like a key dragged along the shape, the rest
 * crossing at random angles; round/square patches (ratio ≤ ~1.5) keep the
 * frantic 2–3 crossing dominant directions; in between the two blend
 * smoothly. Wavy painted bands keep their local direction: the patch is
 * sliced into a few segments along its long axis and each stroke uses its own
 * segment's axis.
 *
 * `scratchSpread` (0..1, default 0.35) is how far gouges may reach past the
 * painted/boxed area (owner fix: eye bands covered the whole face). At 0 a
 * stroke stays within ~10% of the patch's short side outside it — small,
 * tight scratches; at 1 the old wild overshoot (~40% of stroke length). Both
 * stroke length and overshoot scale with the patch's own extent in the
 * stroke's direction, so a thin band gets short cross scratches and
 * along-length strokes that hug the band, never face-sized ones. Every
 * stroke is trimmed to the patch bbox grown by that overshoot, so nothing
 * paints far past what was hidden.
 *
 * Strokes are slightly curved, width `2 + 8·scratchWidth` px varying along
 * each stroke (thicker in the middle, thinner where it speeds up) and between
 * strokes, tapered splayed ends (width → ~1 px over the last 10–20%),
 * occasional forks and skips, no two neighbours ending on the same line — a
 * frayed, frantic silhouette. Every stroke keeps its own groove edges (dirt
 * line + burr shading, luma 160–185) drawn OVER whatever is already gouged, so
 * crossing strokes build visible cross-hatch texture instead of merging into
 * flat white. V-groove + burr shaded with `shade`; gouge paper `(242,238,228)`
 * mixed with grey dirt, never below luma 160. Emulsion chips near strokes
 * (more where they cross). Letting the softened erase show in thin slivers
 * between gouges: stops at coverage ≥ 0.85 + 0.1·scratchViolence (cap 1.0)
 * or 40 passes, then guarantees the 0.85 floor with straight hatch passes at
 * the smallest width. Strokes may run past the core into canvas padding, but
 * never reach a canvas side that is not an image border: every stroke (and
 * hatch) is planned to end tapered and scattered inside a margin there, so
 * no stroke is ever cut by the canvas rectangle (owner fix: the clip read as
 * a visible box). On image-border sides strokes run off the photo.
 * Gouges always show paper; alpha 255.
 * Canvas-edge rule: anything added outside the damage fades smoothly to
 * exactly zero before the canvas border; the outermost 2 px ring outside the
 * core is never touched.
 *
 * Never reads `o` pixels before painting: gouges are built from noise + RNG
 * only (the shape comes from the hide mask, not the image), so v0.1
 * detail-independence holds trivially (nothing inside is read).
 */
import type { Img, Rect } from '../img.ts';
import type { Rng } from '../rng.ts';
import { ANALOG_DEFAULTS, type AnalogSettings, type Core } from '../types.ts';
import { shade } from './height.ts';
import { fbm } from './noise.ts';
import { patchesOf } from './patches.ts';
import { rasterStroke, smooth, type StrokePt } from './stroke.ts';

/** Printed paper under the emulsion; gouges reveal it. */
const PAPER = [242, 238, 228] as const;
/** Grey dirt in the groove. */
const DIRT = [118, 116, 112] as const;
const DIRT_MAX = 0.3; // dirt mixed at most 30%; luma floor still holds
const FIBRE = 4; // faint fibre ±
const LUMA_FLOOR = 160;
const EDGE_LO = 160; // per-stroke dirt line + burr shading edges...
const EDGE_HI = 185; // ...kept between luma 160 and 185 (visible vs paper ~238, still ≥160 coverage)
const SHADE_STRENGTH = 0.35;
const W_SMALL = 2; // smallest stroke width; fallback hatch spacing
const EDGE_RING = 2; // outermost 2 px canvas ring outside the core is never touched
const FADE_PX = 4; // padding additions fade smoothly to zero over this many px before the canvas border
const CLIP_BAND = 10; // unpainted band inside every canvas side that is not an image border
// extra centre-line stay-in beyond the band: curve + noise drift past the trim line (~5 px),
// chip scatter (~4), rounding (~1); see the inset comment in scratch() for the width term
const CLIP_SLACK = 10;
const MAX_PASSES = 40;
const BASE_FLOOR = 0.85;
const NOISE_AMP = 1.4; // jagged noise-displaced edges
const CURVE_AMP = 1.5; // slight curvature
const OVERSHOOT = 0.4; // at Spread 1 each stroke overshoots by a random 0..40% of stroke length on either end
const TIGHT_FRAC = 0.1; // at Spread 0 strokes stay within ~10% of the patch's short side outside it
const RATIO_ROUND = 1.5; // axis-length ratio at/below which the patch is scratched in all directions
const RATIO_LONG = 2.5; // ...and at/above which ~80% of strokes run along the shape
const ALONG_SHARE = 0.8; // share of strokes along the axis for an elongated patch
const TILT_LO = 10; // along-shape strokes tilt ±10–25°, like a key dragged with a wobbly hand
const TILT_HI = 25;
const DEG = Math.PI / 180;
const TAPER_FRAC = 0.15; // tapered splayed ends: width → ~1 px over the last ~15%
const FORK_PROB = 0.1; // occasional fork...
const SKIP_PROB = 0.06; // ...and occasional skip (unscratched stroke)
const CHIP_PER = 60; // one chip per ~60 stroke pixels...
const CHIP_CROSS = 8; // ...plus extras per crossing

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
const clamp255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);
const clampRange = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const luma = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

/** Test hook: emitted stroke angles (mod π) of the most recent scratch() call. */
let hookAngles: number[] = [];
export function lastStrokeAngles(): number[] {
  return hookAngles;
}

/** Per-patch hide mask in canvas-local coords + its bounding box + pixel
 *  coords. Rect: one patch of every core pixel; brush: one per 8-connected
 *  painted-block patch (`patchesOf`, row-major-first), because each patch is
 *  hatched on its own bbox — the union frame between far-apart patches stays
 *  photo. */
function patchMasksOf(c: Core, canvas: Rect, cw: number, ch: number): { mask: Uint8Array; count: number; bbox: Rect; xs: Int32Array; ys: Int32Array }[] {
  const kx0 = c.core.x0 - canvas.x0;
  const ky0 = c.core.y0 - canvas.y0;
  const kw = c.core.x1 - c.core.x0;
  const kh = c.core.y1 - c.core.y0;
  const B = c.b;
  const cols = Math.ceil(kw / B);
  const out: { mask: Uint8Array; count: number; bbox: Rect; xs: Int32Array; ys: Int32Array }[] = [];
  for (const blocks of patchesOf(c)) {
    const mask = new Uint8Array(cw * ch);
    for (let j = 0; j * B < kh; j++) {
      for (let i = 0; i * B < kw; i++) {
        if (blocks[j * cols + i] === 0) continue;
        fill(mask, cw, ch, kx0 + i * B, ky0 + j * B, kx0 + (i + 1) * B, ky0 + (j + 1) * B);
      }
    }
    let count = 0;
    let minX = cw, minY = ch, maxX = -1, maxY = -1;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        if (mask[y * cw + x] === 0) continue;
        count++;
        xs.push(x);
        ys.push(y);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (count === 0) continue; // a patch the canvas cannot reach
    out.push({ mask, count, bbox: { x0: minX, y0: minY, x1: maxX + 1, y1: maxY + 1 }, xs: Int32Array.from(xs), ys: Int32Array.from(ys) });
  }
  return out;
}

function fill(mask: Uint8Array, cw: number, ch: number, x0: number, y0: number, x1: number, y1: number): void {
  const ax0 = Math.max(0, Math.floor(x0));
  const ay0 = Math.max(0, Math.floor(y0));
  const ax1 = Math.min(cw, Math.ceil(x1));
  const ay1 = Math.min(ch, Math.ceil(y1));
  for (let y = ay0; y < ay1; y++) mask.fill(1, y * cw + ax0, y * cw + ax1);
}

/** Gouged share of hide pixels. */
function coverage(stroke: Uint8Array, hide: Uint8Array, hideCount: number): number {
  if (hideCount === 0) return 1;
  let n = 0;
  for (let i = 0; i < hide.length; i++) if (stroke[i] === 1 && hide[i] === 1) n++;
  return n / hideCount;
}

/** Allowed centre-line rect in canvas-local coords: ±Infinity on canvas sides
 *  that are image borders (strokes run off the photo there). */
type Lim = { lox: number; hix: number; loy: number; hiy: number };

/** Enter/exit parameters of the line p0 + t·(dx,dy) against `lim`; t0 > t1
 *  means the line never touches the rect. */
function spineSpan(p0x: number, p0y: number, dx: number, dy: number, lim: Lim): { t0: number; t1: number } {
  let t0 = -Infinity;
  let t1 = Infinity;
  if (dx > 1e-9) {
    t0 = Math.max(t0, (lim.lox - p0x) / dx);
    t1 = Math.min(t1, (lim.hix - p0x) / dx);
  } else if (dx < -1e-9) {
    t0 = Math.max(t0, (lim.hix - p0x) / dx);
    t1 = Math.min(t1, (lim.lox - p0x) / dx);
  } else if (p0x < lim.lox || p0x > lim.hix) {
    return { t0: Infinity, t1: -Infinity };
  }
  if (dy > 1e-9) {
    t0 = Math.max(t0, (lim.loy - p0y) / dy);
    t1 = Math.min(t1, (lim.hiy - p0y) / dy);
  } else if (dy < -1e-9) {
    t0 = Math.max(t0, (lim.hiy - p0y) / dy);
    t1 = Math.min(t1, (lim.loy - p0y) / dy);
  } else if (p0y < lim.loy || p0y > lim.hiy) {
    return { t0: Infinity, t1: -Infinity };
  }
  return { t0, t1 };
}

/** Pick 2–3 dominant directions per patch; consecutive ones differ by 25–70°. */
function pickDirections(rng: Rng): number[] {
  const num = 2 + rng.randrange(2); // 2 or 3
  const dirs: number[] = [];
  let base = rng.random() * Math.PI; // dominant angle space is π-periodic
  for (let i = 0; i < num; i++) {
    dirs.push(base);
    // next direction differs from this one by 25..70°
    base += (25 + rng.random() * 45) * (Math.PI / 180) * (rng.random() < 0.5 ? 1 : -1);
  }
  return dirs;
}

/** Second-moments PCA of pixels (xs[k], ys[k]) for k = ind? ind[i] : i,
 *  i in [from,to): principal angle (mod π) + axis-length ratio. */
function pcaOf(xs: Int32Array, ys: Int32Array, from: number, to: number, ind?: Int32Array): { ang: number; ratio: number } {
  const n = to - from;
  if (n < 1) return { ang: 0, ratio: 1 };
  let sx = 0;
  let sy = 0;
  for (let i = from; i < to; i++) {
    const k = ind === undefined ? i : ind[i]!;
    sx += xs[k]!;
    sy += ys[k]!;
  }
  const cx = sx / n;
  const cy = sy / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = from; i < to; i++) {
    const k = ind === undefined ? i : ind[i]!;
    const dx = xs[k]! - cx;
    const dy = ys[k]! - cy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const t = (sxx + syy) / 2;
  const d = Math.sqrt(Math.max(0, ((sxx - syy) / 2) ** 2 + sxy * sxy));
  const ratio = Math.sqrt(Math.max(t + d, 1) / Math.max(t - d, 1));
  return { ang, ratio };
}

/** Per-patch shape: principal axis + elongation, extents along/across it, and
 *  a few slices along the long axis with their own local direction so a wavy
 *  painted band keeps its local tangent (a straight band's slices just return
 *  the global axis). segOf[i] is the slice of pixel i. */
type PatchShape = { theta: number; ratio: number; longE: number; shortE: number; segAng: Float64Array; segOf: Int32Array };

function shapeOfPatch(xs: Int32Array, ys: Int32Array, count: number): PatchShape {
  const { ang: theta, ratio } = pcaOf(xs, ys, 0, count);
  const ct = Math.cos(theta);
  const st = Math.sin(theta);
  let tMin = Infinity;
  let tMax = -Infinity;
  let uMin = Infinity;
  let uMax = -Infinity;
  for (let i = 0; i < count; i++) {
    const t = xs[i]! * ct + ys[i]! * st;
    const u = -xs[i]! * st + ys[i]! * ct;
    if (t < tMin) tMin = t;
    if (t > tMax) tMax = t;
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
  }
  const longE = Math.max(1, tMax - tMin);
  const shortE = Math.max(1, uMax - uMin);
  // slices only matter once the patch is elongated enough to scratch along
  const K = ratio <= RATIO_ROUND ? 1 : clampRange(Math.round(longE / Math.max(4 * shortE, 120)), 1, 6);
  const segOf = new Int32Array(count);
  const segAng = new Float64Array(K).fill(theta);
  if (K === 1) return { theta, ratio, longE, shortE, segAng, segOf };
  const binW = longE / K;
  const bins: number[][] = Array.from({ length: K }, () => []);
  for (let i = 0; i < count; i++) {
    const b = clampRange(Math.floor((xs[i]! * ct + ys[i]! * st - tMin) / binW), 0, K - 1);
    segOf[i] = b;
    bins[b]!.push(i);
  }
  for (let b = 0; b < K; b++) {
    // too few pixels (or too square a slice) to trust a local axis: keep theta
    if (bins[b]!.length < 16) continue;
    const seg = pcaOf(xs, ys, 0, bins[b]!.length, Int32Array.from(bins[b]!));
    if (seg.ratio >= 1.2) segAng[b] = seg.ang;
  }
  return { theta, ratio, longE, shortE, segAng, segOf };
}

/** Angle difference of two directions (π-periodic), in [0, π/2]. */
function dirDist(a: number, b: number): number {
  let d = Math.abs(a - b) % Math.PI;
  if (d > Math.PI / 2) d = Math.PI - d;
  return d;
}

/** One individual stroke: slightly curved, random length, random overshoot on
 *  either end, noise-displaced, slight splay, occasional fork. Width set
 *  separately. Overshoot past `box` (the patch bbox grown by the spread
 *  allowance) or `lim` is trimmed to a random share of `over` inside it, so
 *  the end keeps its normal taper and the ends stay scattered instead of
 *  sharing the trim line. */
function makeStroke(rng: Rng, cx: number, cy: number, ang: number, len: number, over: number, baseWidth: number, noiseSeed: number, box: Lim, lim: Lim): StrokePt[] | null {
  const dx = Math.cos(ang), dy = Math.sin(ang);
  let s0 = -len / 2 - rng.random() * over;
  let s1 = len / 2 + rng.random() * over;
  for (const r of [box, lim]) {
    const clip = spineSpan(cx, cy, dx, dy, r);
    if (s0 < clip.t0) s0 = clip.t0 + rng.random() * over;
    if (s1 > clip.t1) s1 = clip.t1 - rng.random() * over;
  }
  if (s1 - s0 < Math.max(4, baseWidth)) return null; // misses the allowed rect, or a speck
  const steps = Math.max(2, Math.ceil((s1 - s0) / 2));
  const phase = rng.random() * Math.PI * 2;
  const curveFreq = 0.05 + rng.random() * 0.08;
  const curveAmp = CURVE_AMP * (0.4 + rng.random());
  const pts: StrokePt[] = [];
  for (let s = 0; s <= steps; s++) {
    const f = s / steps;
    const along = s0 + f * (s1 - s0);
    const perp = curveAmp * Math.sin(along * curveFreq + phase); // slight curvature
    pts.push({ x: cx + dx * along + -dy * perp, y: cy + dy * along + dx * perp, w: 0 });
  }
  let smoothed = smooth(pts, 1);
  smoothed = addNoise(smoothed, noiseSeed);
  applyWidths(smoothed, baseWidth * (0.7 + 0.6 * rng.random()), rng); // width between strokes too
  return smoothed;
}

/** Small fBm displacement on both axes: jagged edges. */
function addNoise(pts: StrokePt[], seed: number): StrokePt[] {
  return pts.map((p, i) => ({
    x: p.x + NOISE_AMP * (fbm(p.x * 0.09 + i * 0.11, p.y * 0.09, seed, 2) - 0.5) * 2,
    y: p.y + NOISE_AMP * (fbm(p.x * 0.09, p.y * 0.09 + i * 0.11, seed + 101, 2) - 0.5) * 2,
    w: p.w,
  }));
}

/** Width `2 + 8·scratchWidth` with speed variation (faster = thinner on long
 *  segments), jitter, thicker in the middle, tapered splayed ends → ~1 px over
 *  the last ~TAPER_FRAC. */
function applyWidths(pts: StrokePt[], base: number, rng: Rng): void {
  const n = pts.length;
  if (n === 0) return;
  const seg = new Float32Array(n);
  let total = 0;
  for (let i = 0; i < n - 1; i++) {
    seg[i] = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    total += seg[i];
  }
  seg[n - 1] = n > 1 ? seg[n - 2] : 0;
  const ref = total / Math.max(1, n - 1) || 1;
  for (let i = 0; i < n; i++) {
    const speed = (seg[Math.max(0, i - 1)] + seg[Math.min(n - 1, i)]) / 2 || ref;
    // speed variation (thinner where it speeds up / long segments), jitter
    let w = base * clampRange(ref / Math.max(speed, 0.5), 0.5, 1.5) * (0.8 + 0.4 * rng.random());
    // thicker in the middle of the stroke
    const t = n > 1 ? i / (n - 1) : 0.5;
    w *= 0.75 + 0.5 * Math.sin(Math.PI * t); // ~0.75 at ends, ~1.25 mid
    // tapered splayed ends: width → ~1 px over the last ~TAPER_FRAC of the stroke
    const edge = Math.min(t, 1 - t);
    if (edge < TAPER_FRAC) w = 1 + (w - 1) * (edge / TAPER_FRAC);
    pts[i].w = Math.max(1, w);
  }
}

/** Occasional fork: a short branch splaying off the end. It may not leave the
 *  allowed rects either; a fork that does not fit is dropped. */
function forkOf(pts: StrokePt[], rng: Rng, baseWidth: number, noiseSeed: number, box: Lim, lim: Lim): StrokePt[] | null {
  if (pts.length < 3) return null;
  const fromEnd = rng.random() < 0.5;
  const root = fromEnd ? pts[pts.length - 1] : pts[0];
  const prev = fromEnd ? pts[pts.length - 2] : pts[1];
  let dx = root.x - prev.x, dy = root.y - prev.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len; dy /= len;
  const ang = Math.atan2(dy, dx) + (rng.random() < 0.5 ? 1 : -1) * (0.4 + rng.random() * 0.6);
  const fx = Math.cos(ang), fy = Math.sin(ang);
  let L = baseWidth * (1.5 + rng.random() * 2);
  L = Math.min(L, spineSpan(root.x, root.y, fx, fy, lim).t1, spineSpan(root.x, root.y, fx, fy, box).t1);
  if (L < baseWidth) return null;
  const forkPts: StrokePt[] = [
    { x: root.x, y: root.y, w: root.w },
    { x: root.x + fx * L * 0.5, y: root.y + fy * L * 0.5, w: Math.max(1, root.w * 0.5) },
    { x: root.x + fx * L, y: root.y + fy * L, w: 1 },
  ];
  return smooth(forkPts, 1);
}

/** One frantic pass: scatter individual readable strokes across the patch,
 * each anchored at a random hide pixel, its direction, length and overshoot
 * following the patch's shape and the Spread setting, random ends, occasional
 * skip/fork. */
function addPass(
  rng: Rng,
  stroke: Uint8Array,
  edge: Uint8Array,
  cross: Uint8Array,
  height: Float32Array,
  p: { xs: Int32Array; ys: Int32Array; count: number; bbox: Rect },
  shape: PatchShape,
  cw: number,
  ch: number,
  baseWidth: number,
  violence: number,
  spread: number,
  passAng: number,
  tmp: Uint8Array,
  lim: Lim,
): void {
  const { xs, ys, count, bbox } = p;
  const halfDiag = Math.hypot(shape.longE, shape.shortE) / 2;
  const span = Math.max(baseWidth * 2, halfDiag * 0.7);
  const nStrokes = Math.max(2, Math.round((count * 0.5) / (span * baseWidth * 1.3)) + Math.round(2 * violence));
  // 0 round patch → 1 elongated patch (blend zone in between)
  const k = clamp01((shape.ratio - RATIO_ROUND) / (RATIO_LONG - RATIO_ROUND));
  const noiseSeed0 = rng.randrange(1 << 28);

  for (let s = 0; s < nStrokes; s++) {
    if (rng.random() < SKIP_PROB) continue; // occasional skip
    // anchor at a random hide pixel: strokes target the painted patch itself
    const r = rng.randrange(count);
    const cx = xs[r]! + 0.5;
    const cy = ys[r]! + 0.5;
    let ang: number;
    if (rng.random() < ALONG_SHARE * k) {
      // along the shape: the local slice direction, random ±10–25° tilt each
      ang = shape.segAng[shape.segOf[r]!]! + (rng.random() < 0.5 ? 1 : -1) * (TILT_LO + rng.random() * (TILT_HI - TILT_LO)) * DEG;
    } else if (rng.random() < k) {
      ang = rng.random() * Math.PI; // the rest cross at random angles
    } else {
      ang = passAng + (rng.random() * 2 - 1) * 0.08; // today's dominant directions (round patches)
    }
    // stroke length follows the patch's own extent in the stroke's direction;
    // the wide 0.25..1.0 range scatters ends along the shape like real
    // back-and-forth scratching instead of every stroke spanning it full length
    const extent = shape.longE * Math.cos(dirDist(ang, shape.theta)) + shape.shortE * Math.sin(dirDist(ang, shape.theta));
    const len = extent * (0.25 + 0.75 * rng.random());
    // Spread: reach past the patch, from ~10% of its short side (tight) to the
    // old wild overshoot; scaled to the patch, never to the whole photo
    const over = (1 - spread) * TIGHT_FRAC * shape.shortE + spread * (OVERSHOOT * len + 0.25 * halfDiag);
    const box: Lim = {
      lox: bbox.x0 - over,
      hix: bbox.x1 + over,
      loy: bbox.y0 - over,
      hiy: bbox.y1 + over,
    };
    const strokePts = makeStroke(rng, cx, cy, ang, len, over, baseWidth, noiseSeed0 + s * 131, box, lim);
    if (strokePts === null) continue;
    hookAngles.push(((ang % Math.PI) + Math.PI) % Math.PI);
    emit(strokePts, stroke, edge, cross, height, cw, ch, tmp);
    if (rng.random() < FORK_PROB) {
      const fork = forkOf(strokePts, rng, baseWidth, noiseSeed0 + s * 131 + 7, box, lim);
      if (fork !== null) emit(fork, stroke, edge, cross, height, cw, ch, tmp);
    }
  }
}

/** Rasterise one stroke; accumulate interior + per-stroke dirt edge (drawn on
 *  top) + V-groove/burr height + crossings. Per-stroke mask `tmp`. */
function emit(pts: StrokePt[], stroke: Uint8Array, edge: Uint8Array, cross: Uint8Array, height: Float32Array, cw: number, ch: number, tmp: Uint8Array): void {
  if (pts.length === 0) return;
  tmp.fill(0);
  const bounds: { x0: number; y0: number; x1: number; y1: number } | null = rasterStroke(pts, cw, ch, tmp, height);
  if (bounds === null) return;
  for (let y = bounds.y0; y < bounds.y1; y++) {
    for (let x: number = bounds.x0; x < bounds.x1; x++) {
      const i = y * cw + x;
      if (tmp[i] === 0) continue;
      if (stroke[i] === 1) cross[i] = 1; // pixel already painted: strokes cross here
      stroke[i] = 1;
    }
  }
  // per-stroke groove edge: boundary pixels of this stroke → dirt line on top
  for (let y = bounds.y0; y < bounds.y1; y++) {
    for (let x: number = bounds.x0; x < bounds.x1; x++) {
      const i = y * cw + x;
      if (tmp[i] === 0) continue;
      const l = x > 0 && tmp[i - 1] === 1;
      const r = x < cw - 1 && tmp[i + 1] === 1;
      const u = y > 0 && tmp[i - cw] === 1;
      const d = y < ch - 1 && tmp[i + cw] === 1;
      if (!l || !r || !u || !d) edge[i] = 1;
    }
  }
}

/** Straight hatch line at the smallest width, no noise/skips. */
function addHatch(stroke: Uint8Array, height: Float32Array, cw: number, ch: number, x0: number, y0: number, x1: number, y1: number, width: number): void {
  rasterStroke([{ x: x0, y: y0, w: width }, { x: x1, y: y1, w: width }], cw, ch, stroke, height);
}

/** Emulsion chips near strokes (more where strokes cross): small paper specks. */
function scatterChips(rng: Rng, stroke: Uint8Array, cross: Uint8Array, chip: Uint8Array, cw: number, ch: number): void {
  const sources: number[] = [];
  let strokeCount = 0;
  let crossCount = 0;
  for (let i = 0; i < stroke.length; i++) {
    if (stroke[i] === 1) {
      strokeCount++;
      sources.push(i);
    }
    if (cross[i] === 1) crossCount++;
  }
  if (strokeCount === 0) return;
  const crosses: number[] = [];
  for (let i = 0; i < cross.length; i++) if (cross[i] === 1) crosses.push(i);
  const attempts = Math.floor(strokeCount / CHIP_PER) + Math.floor(crossCount / CHIP_CROSS) + 1;
  for (let n = 0; n < attempts; n++) {
    let src: number;
    if (crosses.length > 0 && rng.random() < 0.4) {
      src = crosses[rng.randrange(crosses.length)]!; // bias toward crossings
    } else {
      src = sources[rng.randrange(sources.length)]!;
    }
    const sx = src % cw;
    const sy = (src - sx) / cw;
    const ang = rng.random() * Math.PI * 2;
    const dist = 1 + rng.random() * 2; // just near the stroke, not on it
    const cx = Math.round(sx + Math.cos(ang) * dist);
    const cy = Math.round(sy + Math.sin(ang) * dist);
    const r = rng.random() < 0.4 ? 1 : 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || x >= cw || y < 0 || y >= ch) continue;
        chip[y * cw + x] = 1;
      }
    }
  }
}

export function scratch(o: Img, canvas: Rect, c: Core, a: AnalogSettings, rng: Rng, image: { W: number; H: number }): void {
  const cw = canvas.x1 - canvas.x0;
  const ch = canvas.y1 - canvas.y0;
  if (cw <= 0 || ch <= 0) return;

  const violence = clamp01(a.scratchViolence);
  const spread = clamp01(a.scratchSpread ?? ANALOG_DEFAULTS.scratchSpread!);
  const baseWidth = 2 + 8 * clamp01(a.scratchWidth);
  const target = Math.min(1, BASE_FLOOR + 0.1 * violence);
  hookAngles = [];

  // strokes never reach a canvas side that is not an image border (owner fix:
  // strokes cut there showed a box); at an image border they run off the photo
  const pad = Math.min(c.core.x0 - canvas.x0 || Infinity, canvas.x1 - c.core.x1 || Infinity, c.core.y0 - canvas.y0 || Infinity, canvas.y1 - c.core.y1 || Infinity);
  // centre-lines stay the band + slack + the widest half stroke
  // (1.2·baseWidth ≥ 1.125·baseWidth) inside such a side — capped at the pad
  // so every hide pixel stays reachable and coverage cannot break.
  const ins = Math.min(CLIP_BAND + CLIP_SLACK + 1.2 * baseWidth, pad);
  const lim: Lim = {
    lox: canvas.x0 === 0 ? -Infinity : ins,
    hix: canvas.x1 === image.W ? Infinity : cw - ins,
    loy: canvas.y0 === 0 ? -Infinity : ins,
    hiy: canvas.y1 === image.H ? Infinity : ch - ins,
  };

  const patches = patchMasksOf(c, canvas, cw, ch);
  if (patches.length === 0) return;

  const n = cw * ch;
  const stroke = new Uint8Array(n);
  const edge = new Uint8Array(n); // per-stroke groove edges, drawn on top
  const cross = new Uint8Array(n);
  const chip = new Uint8Array(n);
  const height = new Float32Array(n);
  const tmp = new Uint8Array(n); // reused per-stroke raster scratch

  // each 8-connected patch gets its own shape, directions and overshoot, so
  // far-apart patches never hatch the frame between them (owner fix)
  for (const p of patches) {
    const dirs = pickDirections(rng); // 2–3 crossing dominant directions per patch
    const shape = shapeOfPatch(p.xs, p.ys, p.count);

    // frantic passes until coverage target or 40 passes; each pass picks one
    // dominant direction for the round strokes, the rest follow the shape
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const passAng = dirs[rng.randrange(dirs.length)]!;
      addPass(rng, stroke, edge, cross, height, p, shape, cw, ch, baseWidth, violence, spread, passAng, tmp, lim);
      if (coverage(stroke, p.mask, p.count) >= target) break;
    }

    // guarantee the 0.85 floor: straight hatch passes at the smallest width;
    // their reach past the bbox follows Spread too (tight at 0)
    if (coverage(stroke, p.mask, p.count) < BASE_FLOOR) {
      const { x0, y0, x1, y1 } = p.bbox;
      const ov = 3 + 9 * spread;
      const hx0 = Math.max(x0 - ov, lim.lox);
      const hx1 = Math.min(x1 + ov, lim.hix);
      const hy0 = Math.max(y0 - ov, lim.loy);
      const hy1 = Math.min(y1 + ov, lim.hiy);
      for (let y = hy0; y <= hy1 && coverage(stroke, p.mask, p.count) < BASE_FLOOR; y += W_SMALL) {
        addHatch(stroke, height, cw, ch, hx0, y, hx1, y, W_SMALL);
      }
      for (let x = hx0; x <= hx1 && coverage(stroke, p.mask, p.count) < BASE_FLOOR; x += W_SMALL) {
        addHatch(stroke, height, cw, ch, x, hy0, x, hy1, W_SMALL);
      }
    }
  }

  scatterChips(rng, stroke, cross, chip, cw, ch);

  // paint. Per-stroke edges drawn OVER whatever is already gouged; V-groove +
  // burr shaded with `shade`; paper + grey dirt + faint fibre never below luma
  // 160; alpha 255; gouges always show paper. Canvas-edge rule:
  // anything added OUTSIDE the damage fades smoothly to exactly zero before
  // the canvas border; the outermost 2 px ring outside the core is untouched.
  const sh = shade(height, cw, ch, SHADE_STRENGTH);
  const data = o.data;
  const orig = data.slice();
  const kx0 = c.core.x0 - canvas.x0;
  const ky0 = c.core.y0 - canvas.y0;
  const kx1 = c.core.x1 - canvas.x0;
  const ky1 = c.core.y1 - canvas.y0;

  // one scan; per-stroke edges always sit on top of interiors (cross-hatch)
  paintAll(data, orig, stroke, edge, chip, sh, cw, ch, kx0, ky0, kx1, ky1);
}

function paintAll(
  data: Uint8ClampedArray,
  orig: Uint8ClampedArray,
  stroke: Uint8Array,
  edge: Uint8Array,
  chip: Uint8Array,
  sh: Float32Array,
  cw: number,
  ch: number,
  kx0: number,
  ky0: number,
  kx1: number,
  ky1: number,
): void {
  const edges: number[] = [];
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      if (!stroke[i] && !chip[i]) continue;
      const insideCore = x >= kx0 && x < kx1 && y >= ky0 && y < ky1;
      // strokes cross unpainted blocks like any overshoot: skipping them left
      // stair-stepped windows of photo inside painted shapes (owner, phone test)
      const borderDist = Math.min(x, y, cw - 1 - x, ch - 1 - y);
      let fade = 1;
      if (!insideCore) {
        if (borderDist < EDGE_RING) continue; // never touch the outermost 2 px ring outside the core
        fade = Math.min(1, borderDist / FADE_PX); // smoothly to exactly zero before the canvas border
      }
      paintPixel(data, orig, sh, i, x, y, cw, ch, fade, 0); // interior; edges re-drawn on top
      if (edge[i] === 1) edges.push(i, fade);
    }
  }
  // per-stroke groove edges (dirt line + burr shading, luma 160–185) on top
  for (let e = 0; e < edges.length; e += 2) paintPixel(data, orig, sh, edges[e]!, edges[e]! % cw, Math.floor(edges[e]! / cw), cw, ch, edges[e + 1]!, 1);
}

function paintPixel(data: Uint8ClampedArray, orig: Uint8ClampedArray, sh: Float32Array, i: number, x: number, y: number, cw: number, ch: number, fade: number, onEdge: number): void {
  const dirt = DIRT_MAX * fbm(x * 0.5, y * 0.5, 7717, 2); // grey dirt
  const fibre = (fbm(x * 1.3 + 13.1, y * 1.3 - 7.7, 9109, 1) - 0.5) * 2 * FIBRE; // faint fibre
  const shadeK = sh[i];
  let r = (PAPER[0] * (1 - dirt) + DIRT[0] * dirt + fibre) * shadeK;
  let g = (PAPER[1] * (1 - dirt) + DIRT[1] * dirt + fibre) * shadeK;
  let b = (PAPER[2] * (1 - dirt) + DIRT[2] * dirt + fibre) * shadeK;
  const L = luma(r, g, b);
  // lift to LUMA_FLOOR + 1: per-channel rounding can otherwise shave up to 0.5
  // off the luma, leaving a "160" pixel at 159.5 — below the coverage floor
  if (L < LUMA_FLOOR + 1) {
    const add = LUMA_FLOOR + 1 - L; // paper + dirt, never below luma 160 after rounding
    r += add;
    g += add;
    b += add;
  }
  let pr = clamp255(Math.round(r));
  let pg = clamp255(Math.round(g));
  let pb = clamp255(Math.round(b));
  if (onEdge === 1) {
    // per-stroke dirt line + burr shading between luma EDGE_LO..EDGE_HI, on top
    // (+1: rounding must not dip a floor-clamped edge below EDGE_LO either)
    const e = clampRange(luma(pr, pg, pb), EDGE_LO + 1, EDGE_HI);
    const sc = e / Math.max(1e-3, luma(pr, pg, pb));
    pr = clamp255(Math.round(pr * sc));
    pg = clamp255(Math.round(pg * sc));
    pb = clamp255(Math.round(pb * sc));
  }
  const p = i * 4;
  // blend painted vs original by `fade`; inside the core fade = 1; edges on top
  data[p] = clamp255(Math.round(orig[p] + fade * (pr - orig[p])));
  data[p + 1] = clamp255(Math.round(orig[p + 1] + fade * (pg - orig[p + 1])));
  data[p + 2] = clamp255(Math.round(orig[p + 2] + fade * (pb - orig[p + 2])));
  data[p + 3] = 255;
}
