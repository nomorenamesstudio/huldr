import { cropImg, pasteImg, type Img, type Rect } from '../../img.ts';
import { Rng } from '../../rng.ts';
import type { AnalogSettings } from '../../types.ts';
import { DARK } from '../dark.ts';
import { valueNoise } from '../noise.ts';
import type { Impact } from './impacts.ts';

/**
 * Mirror v2 (owner references, 2026-12-12): bright thin cracks over a photo whose
 * panes shift, a crushed centre of radial splinters over the erased box, glass dust.
 * Reach runs plastic -> glass: longer cracks, bigger pane shifts, steadier cracks.
 * Everything here reads only the post-erase image, so the analog detail-independence
 * argument holds.
 */

type P = { x: number; y: number };
/** a ring crack across one wedge, A (on its left radial) - m - B (on its right); aA, am: angles of A, m */
type Chord = {
  A: P; m: P; B: P; aA: number; am: number;
  span: number; // mod(am - aA): pixels at angles within it test the A-m half, the rest m-B
  s1: number; s2: number; // which side of each half's line the impact is on (precomputed, same formula)
};
type Stroke = { pts: P[]; w0: number; w1: number; a: number };
type Facet = { u: number; t: number; ox: number; oy: number; b: number; frost: number; gone: boolean };
type Web = {
  cx: number; cy: number; rx: number; ry: number; S: number; R: number; seed: number;
  radials: P[][]; ang: Float32Array[]; lens: number[];
  chords: Chord[][];
  facets: Facet[]; margin: number;
  // per bin, every facet of its 3 x 7 neighbour bins (the search window) in one flat run:
  // candidates candStart[b] .. candStart[b+1] are facet candIdx[j] at (candU[j], candT[j])
  candStart: Int32Array; candIdx: Int32Array; candU: Float64Array; candT: Float64Array;
  lim: Float32Array; // crush outline by angle (LIM_N steps)
  limMax: number; maxLen: number; // largest crush outline and crack length: past both, nothing changes
  pane: Float64Array; // per pane: ox, oy, cos, sin, brightness, 1/zoom, fallen out (NaN = not yet made)
  last: number; // wedge found for the previous pixel (row scans hit it almost always)
};
export type MirrorImpact = Impact & { seed: number };

const TAU = Math.PI * 2;
const U0 = Math.log(0.03), U1 = Math.log(1.3), ANG_W = 3.2; // facet space: log radius x angle (splinter aspect)
const TB = 64, UB = 16; // facet bins
const LIM_N = 2048, LIM_K = LIM_N / TAU;

/**
 * atan2 to within 1e-8 rad (Cephes atanf: octant fold, tan(pi/8) reduction, short polynomial),
 * about twice as fast as Math.atan2 in the per-pixel loop; 1e-8 rad is 0.00004 px at 4000 px
 */
function atan2f(y: number, x: number): number {
  const ax = x < 0 ? -x : x, ay = y < 0 ? -y : y;
  if (ax === 0 && ay === 0) return 0;
  let t = ay > ax ? ax / ay : ay / ax, base = 0;
  if (t > 0.414213562373095) { t = (t - 1) / (t + 1); base = Math.PI / 4; }
  const z = t * t;
  let a = base + ((((8.05374449538e-2 * z - 1.38776856032e-1) * z + 1.99777106478e-1) * z - 3.33329491539e-1) * z * t + t);
  if (ay > ax) a = Math.PI / 2 - a;
  if (x < 0) a = Math.PI - a;
  return y < 0 ? -a : a;
}

const hash = (a: number, b: number): number => {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
// angles here are within a few turns of 0, so a couple of adds beat float %
const mod = (v: number): number => {
  while (v < 0) v += TAU;
  while (v >= TAU) v -= TAU;
  return v;
};

/** is (x, y) at angle th on the far side of chord c from the impact (hot: one call per chord per pane pixel) */
function pastChord(c: Chord, x: number, y: number, th: number): boolean {
  if (mod(th - c.aA) < c.span) {
    const p = c.A, q = c.m;
    return ((q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x)) * c.s1 < 0;
  }
  const p = c.m, q = c.B;
  return ((q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x)) * c.s2 < 0;
}

/** jagged, roughly radial polyline from p along angle th */
function crackLine(rng: Rng, p: P, th: number, len: number, step: number, wobble: number): P[] {
  const pts = [p];
  let x = p.x, y = p.y, a = th, done = 0;
  while (done < len) {
    const st = step * (0.6 + 0.8 * rng.random());
    a += (rng.random() * 2 - 1) * wobble;
    a += (th - a) * 0.35;
    x += Math.cos(a) * st;
    y += Math.sin(a) * st;
    done += st;
    pts.push({ x, y });
  }
  return pts;
}
/** distance from (x, y) along angle t to the photo border */
function toEdge(x: number, y: number, t: number, W: number, H: number): number {
  const c = Math.cos(t), s = Math.sin(t);
  const tx = c > 1e-9 ? (W - x) / c : c < -1e-9 ? -x / c : Infinity;
  const ty = s > 1e-9 ? (H - y) / s : s < -1e-9 ? -y / s : Infinity;
  return Math.max(0, Math.min(tx, ty));
}
const at = (pts: P[], f: number): P => pts[Math.min(pts.length - 1, Math.round(f * (pts.length - 1)))]!;

/** the crack web's reach radius: Reach 0 ~ just past the crush, Reach 1 = farthest photo corner */
export function reachOf(imp: Impact, reach: number, W: number, H: number): number {
  const S = imp.strength;
  const far = Math.max(Math.hypot(imp.x, imp.y), Math.hypot(W - imp.x, imp.y), Math.hypot(imp.x, H - imp.y), Math.hypot(W - imp.x, H - imp.y));
  return Math.max(1.6 * S, 1.6 * S + (far - 1.6 * S) * Math.pow(reach, 1.3));
}

/** the rect a set of impacts can touch: cracks, dust and shifted panes, clamped to the photo */
export function glassCanvas(impacts: Impact[], reach: number, W: number, H: number): Rect {
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (const imp of impacts) {
    const e = Math.max(1.35 * reachOf(imp, reach, W, H), 2.6 * imp.strength);
    x0 = Math.min(x0, imp.x - e); y0 = Math.min(y0, imp.y - e);
    x1 = Math.max(x1, imp.x + e); y1 = Math.max(y1, imp.y + e);
  }
  if (impacts.length === 0) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  return { x0: Math.max(0, Math.floor(x0)), y0: Math.max(0, Math.floor(y0)), x1: Math.min(W, Math.ceil(x1)), y1: Math.min(H, Math.ceil(y1)) };
}

function buildWeb(imp: MirrorImpact, a: Required<Pick<AnalogSettings, 'mirrorReach' | 'mirrorShatter' | 'mirrorMissing' | 'mirrorMaterial'>>, W: number, H: number, strokes: Stroke[], px: number): Web {
  const rng = new Rng(imp.seed);
  // g: glass (1) has harder cracks than plastic (0); Reach only sets how far they run
  const g = a.mirrorMaterial, k = a.mirrorShatter;
  // the rect impact's ellipse passes through the box corners; the crush sits a bit inside that
  const rx = Math.max(6, imp.rx * 0.9), ry = Math.max(6, imp.ry * 0.95);
  const S = Math.max(rx, ry), cx = imp.x, cy = imp.y;
  const R = reachOf({ ...imp, strength: S }, a.mirrorReach, W, H);

  // main radials: long, jagged, never near-parallel; some branch
  const nMain = 9 + Math.round(8 * k) + rng.randrange(3);
  const radials: P[][] = [];
  let ang0 = rng.random() * TAU;
  for (let i = 0; i < nMain; i++) {
    ang0 += (TAU / nMain) * (0.7 + 0.6 * rng.random());
    let len = R * (0.45 + 0.6 * rng.random());
    // at high Reach radials run off the photo edge (all of them at Reach 1); the extra 30% keeps
    // the panes at the edge moving, since a pane's shift fades out over its crack's last 20%
    if (rng.random() < Math.pow(a.mirrorReach, 3)) len = Math.max(len, 1.3 * toEdge(cx, cy, ang0, W, H));
    const pts = crackLine(rng, { x: cx + Math.cos(ang0) * 2, y: cy + Math.sin(ang0) * 2 }, ang0, len, S * 0.18, 0.22);
    radials.push(pts);
    strokes.push({ pts, w0: (1.2 + 0.7 * g) * px, w1: (0.35 + 0.35 * g) * px, a: 0.85 });
    if (rng.random() < 0.45) {
      const from = at(pts, 0.3 + 0.4 * rng.random());
      const dir = ang0 + (rng.random() < 0.5 ? -1 : 1) * (0.25 + 0.35 * rng.random());
      strokes.push({ pts: crackLine(rng, from, dir, len * (0.2 + 0.3 * rng.random()), S * 0.15, 0.25), w0: (1.0 + 0.5 * g) * px, w1: (0.35 + 0.25 * g) * px, a: 0.75 });
    }
  }
  radials.sort((p, q) => Math.atan2(p[2]!.y - cy, p[2]!.x - cx) - Math.atan2(q[2]!.y - cy, q[2]!.x - cx));

  // sparse chord rings, mostly near the centre; a pane's ring test uses the same bent chord
  const chords: Chord[][] = radials.map(() => []);
  const rings = 2 + Math.round(4 * k) + rng.randrange(2);
  for (let j = 0; j < rings; j++) {
    const f = 0.12 + 0.55 * Math.pow((j + 1) / rings, 1.6);
    for (let i = 0; i < radials.length; i++) {
      if (rng.random() < 0.35 + 0.1 * j) continue;
      const A = at(radials[i]!, f * (0.85 + 0.3 * rng.random()));
      const B = at(radials[(i + 1) % radials.length]!, f * (0.85 + 0.3 * rng.random()));
      const L = Math.hypot(B.x - A.x, B.y - A.y);
      const m = { x: (A.x + B.x) / 2 + (rng.random() - 0.5) * 0.15 * L, y: (A.y + B.y) / 2 + (rng.random() - 0.5) * 0.15 * L };
      strokes.push({ pts: [A, m, B], w0: (1.0 + 0.5 * g) * px, w1: (0.8 + 0.4 * g) * px, a: 0.7 });
      const aA = Math.atan2(A.y - cy, A.x - cx), am = Math.atan2(m.y - cy, m.x - cx);
      const side = (p: P, q: P): number => (q.x - p.x) * (cy - p.y) - (q.y - p.y) * (cx - p.x);
      chords[i]!.push({ A, m, B, aA, am, span: mod(am - aA), s1: side(A, m), s2: side(m, B) });
    }
  }
  // fine radials in the crush
  for (let i = 0; i < 40; i++) {
    const t = rng.random() * TAU;
    const reachE = 1 / Math.hypot(Math.cos(t) / rx, Math.sin(t) / ry);
    const len = reachE * (0.35 + 0.75 * rng.random());
    strokes.push({ pts: crackLine(rng, { x: cx, y: cy }, t, len, Math.max(4, len / 6), 0.3), w0: 1.1 * px, w1: 0.35 * px, a: 0.6 });
  }

  // exact crossing angle of each radial with every integer radius (a pane follows its drawn crack)
  const ang: Float32Array[] = [], lens: number[] = [];
  for (const pts of radials) {
    const rs = pts.map((p) => Math.hypot(p.x - cx, p.y - cy));
    const len = Math.floor(rs[rs.length - 1]!);
    const tab = new Float32Array(len + 1);
    let j = 0;
    for (let r = 0; r <= len; r++) {
      if (r <= rs[0]!) { tab[r] = Math.atan2(pts[0]!.y - cy, pts[0]!.x - cx); continue; }
      while (j < rs.length - 2 && !((rs[j]! - r) * (rs[j + 1]! - r) <= 0)) j++;
      const p = pts[j]!, q = pts[j + 1]!;
      const ax = p.x - cx, ay = p.y - cy, dx = q.x - p.x, dy = q.y - p.y;
      const A2 = dx * dx + dy * dy || 1, B2 = 2 * (ax * dx + ay * dy), C2 = ax * ax + ay * ay - r * r;
      const disc = Math.sqrt(Math.max(0, B2 * B2 - 4 * A2 * C2));
      let t = (-B2 + disc) / (2 * A2);
      if (t < 0 || t > 1) t = (-B2 - disc) / (2 * A2);
      t = Math.min(1, Math.max(0, t));
      tab[r] = Math.atan2(ay + dy * t, ax + dx * t);
    }
    ang.push(tab);
    lens.push(len);
  }

  // crush facets: Voronoi in (log r, angle) of the crush ellipse = radial splinters
  const facets: Facet[] = [];
  const nF = Math.max(60, Math.min(900, Math.round(((Math.PI * rx * ry) / 260) * (0.6 + 0.8 * k))));
  for (let i = 0; i < nF; i++) {
    const u = U0 + (U1 - U0) * Math.pow(rng.random(), 0.8), q = Math.exp(u);
    facets.push({
      u, t: rng.random() * TAU,
      ox: (rng.random() - 0.5) * rx * 0.8, oy: (rng.random() - 0.5) * ry * 0.8,
      b: 0.85 + 0.3 * rng.random(), frost: (0.1 + 0.45 * rng.random()) * (1 - 0.5 * Math.min(1, q)),
      gone: q > 0.15 && rng.random() < 0.3 * a.mirrorMissing,
    });
  }
  const bins: number[][] = Array.from({ length: TB * UB }, () => []);
  facets.forEach((f, i) => bins[Math.min(UB - 1, Math.floor(((f.u - U0) / (U1 - U0)) * UB)) * TB + (Math.floor((f.t / TAU) * TB) % TB)]!.push(i));
  const candStart = new Int32Array(TB * UB + 1), cand: number[] = [];
  for (let ub = 0; ub < UB; ub++)
    for (let tb = 0; tb < TB; tb++) {
      candStart[ub * TB + tb] = cand.length;
      for (let du = -1; du <= 1; du++) {
        const uu = ub + du;
        if (uu < 0 || uu >= UB) continue;
        for (let dt = -3; dt <= 3; dt++) for (const i of bins[uu * TB + ((tb + dt + TB) % TB)]!) cand.push(i);
      }
    }
  candStart[TB * UB] = cand.length;
  const candIdx = Int32Array.from(cand), candU = Float64Array.from(cand, (i) => facets[i]!.u), candT = Float64Array.from(cand, (i) => facets[i]!.t);
  // uneven crush outline (slow lobes plus splinter spikes), tabulated by angle
  const lim = new Float32Array(LIM_N + 1);
  for (let i = 0; i <= LIM_N; i++) {
    const th = (i / LIM_N) * TAU - Math.PI;
    const extra = 0.45 * valueNoise(th * 1.6 + 20, 2, imp.seed) + 0.5 * Math.max(0, valueNoise(th * 7 + 40, 3, imp.seed) - 0.55) * 2.2;
    // lobes reach out mostly along the box's long axis, so a wide eye box keeps a wide crush
    const along = rx >= ry ? Math.abs(Math.cos(th)) : Math.abs(Math.sin(th));
    lim[i] = 1.0 + extra * (0.3 + 0.7 * along);
  }
  return { cx, cy, rx, ry, S, R, seed: imp.seed, radials, ang, lens, chords, facets, candStart, candIdx, candU, candT, margin: 0.12 * Math.min(rx / 1.25, ry / 1.35), lim, limMax: Math.max(...lim), maxLen: Math.max(...lens), last: 0, pane: new Float64Array(radials.length * 32 * 7).fill(NaN) };
}

/**
 * max-coverage AA polyline into a 0..255 coverage map over the canvas. Unless `hard` is 1, a
 * real crack's irregularity rides along its length (in px, so it is scale-free): the line
 * wanders sub-pixel off its path, thins and thickens, and its brightness breaks into glints
 * and near-gaps, so it doesn't read as a drawn vector line.
 */
function strokeInto(map: Uint8Array, cw: number, ch: number, ox: number, oy: number, s: Stroke, hard: number, wScale: number, aScale: number, dx: number, dy: number, px = 1): void {
  const n = s.pts.length, soft = 1 - hard, sd = s.w0 * 13;
  // the along-length irregularity, tabulated every half unit of arc length (noise per pixel is slow)
  let total = 0;
  for (let i = 0; i < n - 1; i++) total += Math.hypot(s.pts[i + 1]!.x - s.pts[i]!.x, s.pts[i + 1]!.y - s.pts[i]!.y);
  const nT = soft > 0 ? Math.ceil((2 * total) / px) + 2 : 0;
  const wan = new Float32Array(nT), wid = new Float32Array(nT), gli = new Float32Array(nT);
  for (let j = 0; j < nT; j++) {
    const sAt = j / 2;
    wan[j] = (valueNoise(sAt / 1.8, sd, 11) - 0.5) * 0.9 * px * soft; // sub-pixel wander
    wid[j] = 0.55 + 0.9 * valueNoise(sAt / 7, sd, 12); // thins and thickens
    // glints and near-gaps: a slow swell times a fast flicker, contrast pushed apart
    const g1 = valueNoise(sAt / 40, sd, 5), g2 = valueNoise(sAt / 4, sd, 13);
    gli[j] = Math.min(1.3, Math.pow(g1 * (0.45 + 0.75 * g2), 1.7) * 2.4);
  }
  let run = 0; // arc length so far (px)
  for (let i = 0; i < n - 1; i++) {
    const p = s.pts[i]!, q = s.pts[i + 1]!;
    const ax = p.x + dx - ox, ay = p.y + dy - oy, bx = q.x + dx - ox, by = q.y + dy - oy;
    const wa = (s.w0 + (s.w1 - s.w0) * (i / (n - 1))) * wScale, wb = (s.w0 + (s.w1 - s.w0) * ((i + 1) / (n - 1))) * wScale;
    const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1, L = Math.sqrt(L2);
    const r = Math.max(wa, wb) * 0.8 + 1 + px;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r)), x1 = Math.min(cw - 1, Math.ceil(Math.max(ax, bx) + r));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r)), y1 = Math.min(ch - 1, Math.ceil(Math.max(ay, by) + r));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        let t = ((x - ax) * vx + (y - ay) * vy) / L2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const sAt = (run + t * L) / px;
        let cross = (vx * (y - ay) - vy * (x - ax)) / L, along = 0;
        if (Math.abs(cross) > r) continue; // clearly off the line: skip the noise lookups
        let wMul = 1, glint = 1;
        if (soft > 0) {
          const j = Math.min(nT - 1, Math.round(sAt * 2));
          cross -= wan[j]!;
          wMul = wid[j]!;
          glint = gli[j]!;
        }
        if (t <= 0 || t >= 1) along = t <= 0 ? -((x - ax) * vx + (y - ay) * vy) / L : ((x - bx) * vx + (y - by) * vy) / L;
        const dist = Math.sqrt(cross * cross + along * along);
        const hw = ((wa + (wb - wa) * t) / 2) * wMul;
        const cov = Math.min(1, Math.max(0, hw + 0.5 - dist));
        if (cov <= 0) continue;
        const v = Math.round(Math.min(255, 255 * cov * s.a * aScale * (hard + soft * glint)));
        const kk = y * cw + x;
        if (v > map[kk]!) map[kk] = v;
      }
    run += L;
  }
}

/** Chebyshev distance (px) to the nearest hidden pixel, capped */
function distToHidden(hidden: Uint8Array, cw: number, ch: number, cap: number): Uint16Array {
  const d = new Uint16Array(cw * ch).fill(cap);
  // only the hidden pixels' bounding box grown by `cap` can be nearer than cap: sweep just that
  let bx0 = cw, by0 = ch, bx1 = -1, by1 = -1;
  for (let y = 0; y < ch; y++) for (let x = 0, k = y * cw; x < cw; x++, k++) if (hidden[k]) {
    d[k] = 0;
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  if (bx1 < 0) return d;
  const x0 = Math.max(0, bx0 - cap), x1 = Math.min(cw - 1, bx1 + cap), y0 = Math.max(0, by0 - cap), y1 = Math.min(ch - 1, by1 + cap);
  const pass = (k: number, j: number): void => { if (d[j]! + 1 < d[k]!) d[k] = d[j]! + 1; };
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const k = y * cw + x;
    if (x > x0) pass(k, k - 1);
    if (y > y0) { pass(k, k - cw); if (x > x0) pass(k, k - cw - 1); if (x < x1) pass(k, k - cw + 1); }
  }
  for (let y = y1; y >= y0; y--) for (let x = x1; x >= x0; x--) {
    const k = y * cw + x;
    if (x < x1) pass(k, k + 1);
    if (y < y1) { pass(k, k + cw); if (x < x1) pass(k, k + cw + 1); if (x > x0) pass(k, k + cw - 1); }
  }
  return d;
}

/**
 * Shatter the canvas of `out` (already erased under every hidden pixel) around
 * `impacts`. `hidden` is the photo-sized hide mask: the crush always fully covers it.
 */
export function shatter(out: Img, canvas: Rect, impacts: MirrorImpact[], hidden: Uint8Array, s: AnalogSettings): void {
  const W = out.width, H = out.height;
  const cw = canvas.x1 - canvas.x0, ch = canvas.y1 - canvas.y0;
  if (impacts.length === 0 || cw <= 0 || ch <= 0) return;
  const a = { mirrorReach: s.mirrorReach ?? 0.2, mirrorShatter: s.mirrorShatter ?? 0.5, mirrorMissing: s.mirrorMissing ?? 0.15, mirrorMaterial: s.mirrorMaterial === 1 ? 1 : 0 };
  const g = a.mirrorMaterial; // glass: big pane shifts and harder cracks; plastic: barely moves
  const px = Math.max(1, Math.min(W, H) / 900); // line width unit
  const strokes: Stroke[] = [];
  const webs = impacts.map((imp) => buildWeb(imp, a, W, H, strokes, px));

  const src = cropImg(out, canvas);
  const o = cropImg(out, canvas);
  const hid = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) hid.set(hidden.subarray((canvas.y0 + y) * W + canvas.x0, (canvas.y0 + y) * W + canvas.x1), y * cw);
  const maxMargin = Math.ceil(Math.max(...webs.map((w) => w.margin))) + 1;
  const dist = distToHidden(hid, cw, ch, maxMargin + 1);
  const gone = new Uint8Array(cw * ch); // fallen-out glass: no cracks or dust drawn over it

  const shiftMax = (1.5 + 34 * Math.pow(g, 1.4)) * px, rotMax = 0.003 + 0.035 * g * g;
  // depth: a pane tilted toward or away from the viewer shows the photo zoomed in or out
  // whole panes start falling out past Missing 0.5
  const paneGone = 0.5 * Math.pow(Math.max(0, (a.mirrorMissing - 0.5) / 0.5), 1.3);
  const zMax = 0.06 * Math.pow(a.mirrorReach, 1.2) * (0.3 + 0.7 * g);
  const refl = (v: number, n: number): number => { v = Math.round(v); if (v < 0) v = -v; if (v >= n) v = 2 * n - 2 - v; return v < 0 ? 0 : v >= n ? n - 1 : v; };

  for (let py = 0; py < ch; py++) {
    const y = canvas.y0 + py;
    for (let pxi = 0; pxi < cw; pxi++) {
      const x = canvas.x0 + pxi;
      const k = py * cw + pxi;
      // owner: the impact this pixel is nearest to, relative to its size
      let w = webs[0]!, bestO = Infinity;
      for (const wi of webs) {
        const ddx = x - wi.cx, ddy = y - wi.cy;
        const v = (ddx * ddx + ddy * ddy) / (wi.S * wi.S);
        if (v < bestO) { bestO = v; w = wi; }
      }
      const vx = x - w.cx, vy = y - w.cy;
      const ex = vx / w.rx, ey = vy / w.ry;
      const d = Math.sqrt(ex * ex + ey * ey);
      const rr = Math.sqrt(vx * vx + vy * vy);
      const nearHide = dist[k]! <= w.margin;
      // outside the crush and past every crack's end: the photo stays as it is (most of the
      // canvas at low Reach, which is sized for the dust)
      if (!nearHide && d >= w.limMax && Math.floor(rr) > w.maxLen) continue;
      const th = atan2f(vy, vx);

      // crush zone: uneven outline (slow lobes plus splinter spikes), always over the hidden pixels
      const lim = w.lim[((th + Math.PI) * LIM_K + 0.5) | 0]!;
      if (d < lim || nearHide) {
        const inHide = Math.max(0, 1 - dist[k]! / Math.max(1, w.margin));
        const fade = Math.max(inHide, Math.min(1, Math.max(0, (lim - d) / 0.3)));
        // nearest two facets in (log r, angle) space, from the neighbouring bins
        const u = Math.log(Math.max(0.03, d)), t = th < 0 ? th + TAU : th;
        const ub = Math.min(UB - 1, Math.max(0, Math.floor(((u - U0) / (U1 - U0)) * UB))), tb = Math.floor((t / TAU) * TB) % TB;
        const wt = Math.min(1, Math.exp(u) * 2.5);
        let b1 = -1, b2 = -1, d1 = Infinity, d2 = Infinity;
        const { candIdx, candU, candT } = w, cb = ub * TB + tb;
        for (let j = w.candStart[cb]!, je = w.candStart[cb + 1]!; j < je; j++) {
          let da = Math.abs(t - candT[j]!);
          if (da > Math.PI) da = TAU - da;
          const dd = (u - candU[j]!) ** 2 + (da * ANG_W) ** 2 * wt;
          if (dd < d1) { d2 = d1; b2 = b1; d1 = dd; b1 = candIdx[j]!; } else if (dd < d2) { d2 = dd; b2 = candIdx[j]!; }
        }
        if (b1 >= 0) {
          const F = w.facets[b1]!;
          const q = k * 4;
          if (F.gone && fade > 0.5) {
            // a splinter fell out: the dark backing shows
            const n = 0.96 + 0.08 * valueNoise(x / 40, y / 40, w.seed);
            for (let c = 0; c < 3; c++) o.data[q + c] = DARK[c]! * n;
            gone[k] = 1;
            continue;
          }
          const fx = refl(x + F.ox * fade - canvas.x0, cw), fy = refl(y + F.oy * fade - canvas.y0, ch);
          const sq = (fy * cw + fx) * 4;
          const edge = b2 < 0 ? 0 : Math.max(0, 1 - (Math.sqrt(d2) - Math.sqrt(d1)) / 0.035);
          const f2 = Math.min(1, (F.frost + edge * 0.4) * fade);
          for (let c = 0; c < 3; c++) {
            const v = src.data[sq + c]! * F.b;
            o.data[q + c] = v + (240 - v) * f2;
          }
          continue;
        }
      }

      // panes: the wedge between two cracks at this radius, split by the chords crossing it
      const r = Math.floor(rr);
      const nR = w.ang.length;
      let L = -1, Rt = -1;
      {
        // fast path: still inside the previous pixel's wedge
        const l = w.last, rt = l + 1 === nR ? 0 : l + 1;
        if (r <= w.lens[l]! && r <= w.lens[rt]!) {
          const al = w.ang[l]![r]!;
          if (mod(th - al) < mod(w.ang[rt]![r]! - al)) { L = l; Rt = rt; }
        }
      }
      if (L < 0) {
        let bl = Infinity, br = Infinity;
        for (let i = 0; i < nR; i++) {
          if (r > w.lens[i]!) continue;
          const ai = w.ang[i]![r]!;
          const dl = mod(th - ai), dr = mod(ai - th);
          if (dl < bl) { bl = dl; L = i; }
          if (dr < br) { br = dr; Rt = i; }
        }
        if (L < 0) continue;
        w.last = L;
      }
      // a wedge merged past a crack's end stays put, so no seam appears where a crack stops
      if (Rt !== (L + 1) % nR) continue;
      const ef = Math.min(1, (w.lens[L]! - rr) / (0.2 * w.lens[L]!), (w.lens[Rt]! - rr) / (0.2 * w.lens[Rt]!));
      const zone = Math.min(1, Math.max(0, (d - 0.9) / 0.5));
      const fall = Math.max(0, ef) * zone * (1 - 0.5 * Math.min(1, rr / w.R));
      if (fall <= 0) continue;
      let ring = 0;
      // a pixel is past a chord when it sits on the far side (from the impact) of the chord half
      // under its angle; the half's line runs on to the radials, so the pane border follows
      // the drawn chord right up to the jagged cracks (a straight ray from the impact would not)
      for (const c of w.chords[L]!) if (pastChord(c, x, y, th)) ring++;
      const cell = L * 32 + ring;
      // per-pane offset, twist and brightness, computed once per pane
      const ci = cell * 7;
      if (Number.isNaN(w.pane[ci]!)) {
        const phi = (hash(cell, w.seed + 2) - 0.5) * 2 * rotMax;
        w.pane[ci] = (hash(cell, w.seed) - 0.5) * 2 * shiftMax;
        w.pane[ci + 1] = (hash(cell, w.seed + 1) - 0.5) * 2 * shiftMax;
        w.pane[ci + 2] = Math.cos(phi);
        w.pane[ci + 3] = Math.sin(phi);
        w.pane[ci + 4] = hash(cell, w.seed + 3) - 0.5;
        w.pane[ci + 5] = 1 / (1 + (hash(cell, w.seed + 4) - 0.5) * 2 * zMax);
        // near max Missing whole panes fall out too, inner ones first; only panes closed on all
        // sides by drawn cracks (an outer chord, both radials running past it), so a hole never
        // ends in unbroken glass
        const radii = w.chords[L]!.map((c) => Math.hypot(c.m.x - w.cx, c.m.y - w.cy)).sort((p, q) => p - q);
        const outer = radii[ring];
        const closed = outer !== undefined && outer * 1.15 < Math.min(w.lens[L]!, w.lens[Rt]!);
        w.pane[ci + 6] = closed && hash(cell, w.seed + 5) < paneGone * Math.pow(0.8, ring) ? 1 : 0;
      }
      if (w.pane[ci + 6] === 1) {
        const n = 0.96 + 0.08 * valueNoise(x / 40, y / 40, w.seed);
        for (let c = 0; c < 3; c++) o.data[k * 4 + c] = DARK[c]! * n;
        gone[k] = 1;
        continue;
      }
      const ox = w.pane[ci]!, oy = w.pane[ci + 1]!, z = w.pane[ci + 5]!;
      const cs = w.pane[ci + 2]! * z, sn = w.pane[ci + 3]! * z;
      const sx = refl(x + (ox + vx * cs - vy * sn - vx) * fall - canvas.x0, cw);
      const sy = refl(y + (oy + vx * sn + vy * cs - vy) * fall - canvas.y0, ch);
      const bri = 1 + w.pane[ci + 4]! * (0.08 + 0.14 * g) * fall;
      const q = k * 4, sq = (sy * cw + sx) * 4;
      for (let c = 0; c < 3; c++) o.data[q + c] = src.data[sq + c]! * bri;
    }
  }

  // cracks: a tight soft shadow and a bright core (no wide sheen: it read as a halo) that lightens what is under it
  const shadow = new Uint8Array(cw * ch), core = new Uint8Array(cw * ch);
  const hard = 0.08 + 0.12 * g; // little steady brightness: cracks mostly glint
  const drng = new Rng(webs[0]!.seed ^ 0x5bd1e995);
  for (const st of strokes) {
    strokeInto(shadow, cw, ch, canvas.x0, canvas.y0, st, hard, 1.3, 0.12 + 0.16 * g, 0.8 * px, 0.6 * px, px);
    strokeInto(core, cw, ch, canvas.x0, canvas.y0, st, hard, 0.8, 1, 0, 0, px);
  }
  // glass dust around each impact
  for (const w of webs) {
    const n = Math.round(Math.min(2500, (900 * (w.S / 200)) * (0.5 + a.mirrorShatter)));
    for (let i = 0; i < n; i++) {
      const t = drng.random() * TAU, q = Math.pow(drng.random(), 2.2) * w.S * 2.2;
      const x = w.cx + Math.cos(t) * q * (w.rx / w.S), y = w.cy + Math.sin(t) * q * (w.ry / w.S);
      const rad = drng.random() < 0.1 ? 1.5 * px : 0.7 * px;
      strokeInto(core, cw, ch, canvas.x0, canvas.y0, { pts: [{ x, y }, { x: x + 0.01, y }], w0: rad * 2, w1: rad * 2, a: 0.6 + 0.4 * drng.random() }, 1, 1, 1, 0, 0);
    }
  }
  for (let k = 0; k < cw * ch; k++) {
    const sh = shadow[k]! / 255, co = core[k]! / 255;
    if ((sh === 0 && co === 0) || gone[k]) continue;
    const q = k * 4;
    for (let c = 0; c < 3; c++) {
      let v = o.data[q + c]! * (1 - sh);
      v = v + (255 - v) * co * 0.7;
      o.data[q + c] = v;
    }
  }
  // dark hole at each impact, size from Missing
  for (const w of webs) {
    const hr = Math.min(w.rx, w.ry) * (0.06 + 0.16 * a.mirrorMissing);
    for (let y = Math.floor(w.cy - hr * 1.5); y <= w.cy + hr * 1.5; y++)
      for (let x = Math.floor(w.cx - hr * 1.5); x <= w.cx + hr * 1.5; x++) {
        if (x < canvas.x0 || y < canvas.y0 || x >= canvas.x1 || y >= canvas.y1) continue;
        const edge = hr * (0.7 + 0.6 * valueNoise(Math.atan2(y - w.cy, x - w.cx) * 2 + 9, 1, w.seed));
        const dd = Math.hypot(x - w.cx, y - w.cy);
        if (dd >= edge) continue;
        const q = ((y - canvas.y0) * cw + (x - canvas.x0)) * 4, t = Math.min(1, (edge - dd) / 2);
        for (let c = 0; c < 3; c++) o.data[q + c] = o.data[q + c]! * (1 - t) + 16 * t;
      }
  }
  pasteImg(out, o, canvas.x0, canvas.y0);
}
