import type { Rect } from '../../img.ts';
import { hashSeed, Rng } from '../../rng.ts';
import type { Impact } from './impacts.ts';

/** One shard: `d` = normalised distance 0..1 from the owner impact to the
 *  shard's farthest pixel (0 inside the dense zone); `seed` drives its transform. */
export type Shard = { id: number; owner: number; d: number; seed: number };

const TAU = Math.PI * 2;
const INV_TAU = 1 / TAU;
const HALF_PI = Math.PI / 2;
/** Radius bands mapping a pixel to the two angular knots it sits between. */
const KNOT_BANDS = 256;

/** Reach 0 is about one box-size past the box (1.8x the impact strength);
 *  Reach 1 is the distance from the impact to the farthest photo corner,
 *  eased in between so the local half of the slider gets more travel. */
export function reachRadius(imp: Impact, reach: number, W: number, H: number): number {
  const near = 1.8 * imp.strength;
  const far = Math.max(
    Math.hypot(imp.x, imp.y),
    Math.hypot(W - imp.x, imp.y),
    Math.hypot(imp.x, H - imp.y),
    Math.hypot(W - imp.x, H - imp.y),
  );
  return near + (far - near) * Math.pow(reach, 1.5);
}

/** Union of each impact's +-R box, clamped to the image (half-open rect). */
export function mirrorCanvas(impacts: Impact[], reach: number, W: number, H: number): Rect {
  let ax0 = Infinity;
  let ay0 = Infinity;
  let ax1 = -Infinity;
  let ay1 = -Infinity;
  for (const imp of impacts) {
    const R = reachRadius(imp, reach, W, H);
    ax0 = Math.min(ax0, imp.x - R);
    ay0 = Math.min(ay0, imp.y - R);
    ax1 = Math.max(ax1, imp.x + R);
    ay1 = Math.max(ay1, imp.y + R);
  }
  if (impacts.length === 0) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  const x0 = Math.max(0, Math.min(W, Math.floor(ax0)));
  const y0 = Math.max(0, Math.min(H, Math.floor(ay0)));
  return {
    x0,
    y0,
    x1: Math.max(x0, Math.min(W, Math.ceil(ax1))),
    y1: Math.max(y0, Math.min(H, Math.ceil(ay1))),
  };
}

// atan2 through a small table of atan: Math.atan2 costs several times more in
// the per-pixel loop, and the sector lookup only needs ~1e-3 rad accuracy.
const ATAN_N = 2048;
const ATAN_LUT = new Float64Array(ATAN_N + 1);
for (let i = 0; i <= ATAN_N; i++) ATAN_LUT[i] = Math.atan(i / ATAN_N);

function fastAtan2(y: number, x: number): number {
  const ax = x < 0 ? -x : x;
  const ay = y < 0 ? -y : y;
  let v: number;
  if (ax >= ay) {
    const t = ax === 0 ? 0 : (ay / ax) * ATAN_N;
    const k = t >= ATAN_N ? ATAN_N - 1 : t | 0;
    v = ATAN_LUT[k]! + (ATAN_LUT[k + 1]! - ATAN_LUT[k]!) * (t - k);
  } else {
    const t = (ax / ay) * ATAN_N;
    const k = t >= ATAN_N ? ATAN_N - 1 : t | 0;
    v = HALF_PI - (ATAN_LUT[k]! + (ATAN_LUT[k + 1]! - ATAN_LUT[k]!) * (t - k));
  }
  if (x < 0) v = Math.PI - v;
  return y < 0 ? -v : v;
}

/** One impact's web: angular knots of the radial polylines, per-radial end
 *  radii, dense/outer ring boundaries as jittered chords (with skip prefixes),
 *  dense cell splits and the packed-cell -> shard lookup. */
type Web = {
  imp: Impact;
  s: number;
  R: number;
  invR: number;
  crush: number;
  invRx: number;
  invRy: number;
  n: number;
  shift: number;
  kn: number;
  knotR: Float32Array; // kn knot radii, ascending
  knotA: Float32Array; // kn * n radial angles, relative to shift
  knotInv: Float32Array; // 1 / (knotR[q + 1] - knotR[q])
  knotBand: Uint8Array; // radius band -> bracketing knot
  endR: Float32Array; // n radial end radii
  denseN: number;
  denseR: Float32Array; // denseN * n vertex radii
  densePref: Uint8Array; // (denseN + 1) * n non-skipped prefix per sector
  splitN: Uint8Array; // denseN * n extra splits (1..3)
  splitAt: Float32Array; // denseN * n * 3 sorted split fractions
  outerN: number;
  outerR: Float32Array;
  outerPref: Uint8Array;
  cell: Int32Array; // packed cell -> shard id, -1 unused
  cellBase: number; // dense cells come first
  powder: Map<number, number>;
};

/** Rasterize the crack web over `canvas`: one shard label per pixel, -1 beyond
 *  every impact's reach. Shard id = owner x (sector, merged ring, split) packed
 *  into one compact per-impact index.
 *  Per pixel: the owner is the impact with the smallest stretched distance; the
 *  sector comes from that impact's radial polylines, whose angles are
 *  interpolated continuously in radius between the seeded ring vertices; rings
 *  are jagged chords between neighbouring radials with randomly merged segments.
 *  Inside the dense zone cells split 1-3 times and ring segments skip ~30%; the
 *  crush core is powder, one shard per 4x4 px block. Past a radial's end radius
 *  the two cells it separated merge into one shard. */
export function buildLabels(
  impacts: Impact[],
  canvas: Rect,
  reach: number,
  shatter: number,
  W: number,
  H: number,
  seeds: number[],
): { labels: Int32Array; shards: Shard[] } {
  const cw = Math.max(0, canvas.x1 - canvas.x0);
  const ch = Math.max(0, canvas.y1 - canvas.y0);
  const labels = new Int32Array(cw * ch);
  labels.fill(-1);
  const shards: Shard[] = [];
  if (impacts.length === 0 || cw === 0 || ch === 0) return { labels, shards };

  const k = Math.max(0, Math.min(1, shatter));
  const n = 8 + Math.round(6 * k); // radials per impact, 8..14
  const denseN = 6 + Math.round(4 * k); // dense-zone ring boundaries, 6..10
  const outerN = 3 + Math.round(6 * k); // outer ring boundaries, 3..9

  const webs: Web[] = impacts.map((imp, wi) => {
    const rng = new Rng(seeds[wi] ?? 0);
    const s = Math.max(1e-6, imp.strength);
    const R = Math.max(s * 1.001, reachRadius(imp, reach, W, H));
    const crush = 0.06 * s;

    // even spacing with +-35% seeded jitter, folded into [0, 2pi) and sorted
    const gaps: number[] = [];
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const g = 1 + 0.35 * (2 * rng.random() - 1);
      gaps.push(g);
      sum += g;
    }
    let acc = rng.random() * TAU;
    const base: number[] = [];
    for (let i = 0; i < n; i++) {
      base.push(acc % TAU);
      acc += (gaps[i]! / sum) * TAU;
    }
    base.sort((a, b) => a - b);
    const shift = base[0]!;
    // local gap per radial; jitter stays under half of it, so radials never cross
    const gapRight = new Float64Array(n);
    for (let i = 0; i < n; i++) gapRight[i] = (i === n - 1 ? base[0]! + TAU : base[i + 1]!) - base[i]!;
    const ampGap = new Float64Array(n);
    for (let i = 0; i < n; i++) ampGap[i] = Math.min(i === 0 ? gapRight[n - 1]! : gapRight[i - 1]!, gapRight[i]!);

    const denseBase = new Float64Array(denseN);
    for (let j = 0; j < denseN; j++) denseBase[j] = crush * Math.pow(s / crush, (j + 1) / denseN);
    const outerBase = new Float64Array(outerN);
    for (let j = 0; j < outerN; j++) outerBase[j] = s * Math.pow(R / s, (j + 1) / outerN);

    // angular knots: one per ring base radius, jitter growing from 0 at the
    // crush core to full by the dense-zone edge, then staying full outside
    const knotR = new Float32Array(1 + denseN + outerN);
    knotR[0] = crush;
    for (let j = 0; j < denseN; j++) knotR[1 + j] = denseBase[j]!;
    for (let j = 0; j < outerN; j++) knotR[1 + denseN + j] = outerBase[j]!;
    const kn = knotR.length;
    const knotA = new Float32Array(kn * n);
    for (let q = 0; q < kn; q++) {
      const r = knotR[q]!;
      const amp = r <= crush ? 0 : r >= s ? 1 : (r - crush) / (s - crush);
      for (let i = 0; i < n; i++) {
        const jitter = 0.3 * ampGap[i]! * amp * (2 * rng.random() - 1);
        knotA[q * n + i] = base[i]! + jitter - shift;
      }
    }
    const knotInv = new Float32Array(kn - 1);
    for (let q = 0; q < kn - 1; q++) knotInv[q] = 1 / (knotR[q + 1]! - knotR[q]!);
    // radius band -> bracketing knot, so the pixel loop skips a binary search
    const knotBand = new Uint8Array(KNOT_BANDS);
    for (let b = 0, q = 0; b < KNOT_BANDS; b++) {
      const r = ((b + 0.5) / KNOT_BANDS) * R;
      while (q < kn - 2 && knotR[q + 1]! <= r) q++;
      knotBand[b] = q;
    }

    // not every radial reaches R: past its end the neighbouring cells merge
    const endR = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const e = Math.max(s * 1.02, R * (0.55 + 0.45 * rng.random()));
      endR[i] = e < R ? e : R;
    }

    // dense-zone chords: geometric radii, every vertex jittered +-25%, ~30% of
    // the segments skipped, and 1-3 extra radial splits per cell
    const denseR = new Float32Array(denseN * n);
    const denseSkip = new Uint8Array(denseN * n);
    const splitN = new Uint8Array(denseN * n);
    const splitAt = new Float32Array(denseN * n * 3);
    for (let j = 0; j < denseN; j++) {
      const rb = denseBase[j]!;
      for (let i = 0; i < n; i++) {
        const q = j * n + i;
        denseR[q] = rb * (1 + 0.25 * (2 * rng.random() - 1));
        denseSkip[q] = rng.random() < 0.3 ? 1 : 0;
        const sn = rng.randint(1, 3);
        splitN[q] = sn;
        const fr: number[] = [];
        for (let m = 0; m < sn; m++) fr.push(rng.random());
        fr.sort((a, b) => a - b);
        for (let m = 0; m < 3; m++) splitAt[q * 3 + m] = m < sn ? fr[m]! : 0;
      }
    }
    const densePref = new Uint8Array((denseN + 1) * n);
    for (let j = 0; j < denseN; j++) {
      for (let i = 0; i < n; i++) {
        densePref[(j + 1) * n + i] = densePref[j * n + i]! + (denseSkip[j * n + i] === 1 ? 0 : 1);
      }
    }

    // outer chords: geometric radii from s to R, jittered +-20%, skipped more
    // often further out so outer cells merge into big shards
    const outerR = new Float32Array(outerN * n);
    const outerSkip = new Uint8Array(outerN * n);
    for (let j = 0; j < outerN; j++) {
      const rb = outerBase[j]!;
      const skipP = 0.6 * ((j + 1) / outerN);
      for (let i = 0; i < n; i++) {
        const q = j * n + i;
        outerR[q] = rb * (1 + 0.2 * (2 * rng.random() - 1));
        outerSkip[q] = rng.random() < skipP ? 1 : 0;
      }
    }
    const outerPref = new Uint8Array((outerN + 1) * n);
    for (let j = 0; j < outerN; j++) {
      for (let i = 0; i < n; i++) {
        outerPref[(j + 1) * n + i] = outerPref[j * n + i]! + (outerSkip[j * n + i] === 1 ? 0 : 1);
      }
    }

    const cellBase = denseN * n * 4;
    const cell = new Int32Array(cellBase + outerN * n).fill(-1);
    return {
      imp,
      s,
      R,
      invR: 1 / R,
      crush,
      invRx: 1 / Math.max(1e-6, imp.rx),
      invRy: 1 / Math.max(1e-6, imp.ry),
      n,
      shift,
      kn,
      knotR,
      knotA,
      knotInv,
      knotBand,
      endR,
      denseN,
      denseR,
      densePref,
      splitN,
      splitAt,
      outerN,
      outerR,
      outerPref,
      cell,
      cellBase,
      powder: new Map(),
    };
  });

  const rhoMax: number[] = [];

  for (let py = 0; py < ch; py++) {
    const y = canvas.y0 + py;
    if (y < 0 || y >= H) continue;
    const row = py * cw;
    for (let px = 0; px < cw; px++) {
      const x = canvas.x0 + px;
      if (x < 0 || x >= W) continue;

      // owner: the impact whose stretched distance is smallest
      let owner = 0;
      let best = Infinity;
      for (let i = 0; i < webs.length; i++) {
        const wi = webs[i]!;
        const dx = x - wi.imp.x;
        const dy = y - wi.imp.y;
        const ex = dx * wi.invRx;
        const ey = dy * wi.invRy;
        const ellSq = ex * ex + ey * ey;
        let wd: number;
        if (ellSq >= 4) {
          wd = Math.sqrt(dx * dx + dy * dy);
        } else {
          const ell = Math.sqrt(ellSq) * wi.s;
          if (ell <= wi.s) wd = ell;
          else {
            const rd = Math.sqrt(dx * dx + dy * dy);
            wd = ell + (rd - ell) * ((ell - wi.s) / wi.s);
          }
        }
        if (wd < best) {
          best = wd;
          owner = i;
        }
      }
      const w = webs[owner]!;
      const rho = best;
      if (rho > w.R) continue;
      const bdx = x - w.imp.x;
      const bdy = y - w.imp.y;
      const seed = seeds[owner] ?? 0;
      const wnn = w.n;

      // crush core: powder, one shard per 4x4 px block
      if (rho <= w.crush) {
        const pkey = (x >> 2) * 8192 + (y >> 2);
        let id = w.powder.get(pkey);
        if (id === undefined) {
          id = shards.length;
          w.powder.set(pkey, id);
          shards.push({ id, owner, d: 0, seed: hashSeed(seed, pkey) });
          rhoMax.push(rho);
        }
        labels[row + px] = id;
        continue;
      }

      // angular knots bracketing rho (band table avoids a binary search)
      let bi = (rho * w.invR * KNOT_BANDS) | 0;
      if (bi >= KNOT_BANDS) bi = KNOT_BANDS - 1;
      const kq = w.knotBand[bi]!;
      const kr = w.knotR;
      let t = (rho - kr[kq]!) * w.knotInv[kq]!;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const a0k = kq * wnn;
      const a1k = (kq + 1) * wnn;

      // sector: radial angles interpolated continuously in radius (no bands)
      const th0 = fastAtan2(bdy, bdx) - w.shift;
      const ka = w.knotA;
      const a0 = ka[a0k]! + (ka[a1k]! - ka[a0k]!) * t;
      let rel = th0 - a0;
      if (rel < 0) rel += TAU;
      else if (rel >= TAU) rel -= TAU;
      const th = a0 + rel;
      // spacing is near even (max seeded drift ~1.6 gaps), so the estimate is
      // within two radials; two correction steps find the bracket
      let sec = ((rel * wnn * INV_TAU) | 0);
      if (sec >= wnn) sec = wnn - 1;
      let aSec = ka[a0k + sec]! + (ka[a1k + sec]! - ka[a0k + sec]!) * t;
      if (aSec > th && sec > 0) {
        sec--;
        aSec = ka[a0k + sec]! + (ka[a1k + sec]! - ka[a0k + sec]!) * t;
        if (aSec > th && sec > 0) {
          sec--;
          aSec = ka[a0k + sec]! + (ka[a1k + sec]! - ka[a0k + sec]!) * t;
        }
      }
      let aNext = sec === wnn - 1 ? a0 + TAU : ka[a0k + sec + 1]! + (ka[a1k + sec + 1]! - ka[a0k + sec + 1]!) * t;
      if (aNext <= th && sec < wnn - 1) {
        sec++;
        aSec = aNext;
        aNext = sec === wnn - 1 ? a0 + TAU : ka[a0k + sec + 1]! + (ka[a1k + sec + 1]! - ka[a0k + sec + 1]!) * t;
        if (aNext <= th && sec < wnn - 1) {
          sec++;
          aSec = aNext;
          aNext = sec === wnn - 1 ? a0 + TAU : ka[a0k + sec + 1]! + (ka[a1k + sec + 1]! - ka[a0k + sec + 1]!) * t;
        }
      }
      if (aSec > th || aNext <= th) {
        // rare seeded drift beyond two gaps: exact binary search
        const aLast = ka[a0k + wnn - 1]! + (ka[a1k + wnn - 1]! - ka[a0k + wnn - 1]!) * t;
        if (th >= aLast) {
          sec = wnn - 1;
        } else {
          let lo = 0;
          let hi = wnn - 2;
          sec = 0;
          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const am = ka[a0k + mid]! + (ka[a1k + mid]! - ka[a0k + mid]!) * t;
            if (am <= th) {
              sec = mid;
              lo = mid + 1;
            } else hi = mid - 1;
          }
        }
        aSec = ka[a0k + sec]! + (ka[a1k + sec]! - ka[a0k + sec]!) * t;
        aNext = sec === wnn - 1 ? a0 + TAU : ka[a0k + sec + 1]! + (ka[a1k + sec + 1]! - ka[a0k + sec + 1]!) * t;
      }
      let frac = (th - aSec) / (aNext - aSec);
      if (!(frac >= 0)) frac = 0;
      else if (frac >= 1) frac = 0.999999;

      // past a radial's end radius the cells it separated merge (canonical sector)
      let cs = sec;
      for (let g = 0; g < wnn && rho > w.endR[cs]!; g++) cs = cs === 0 ? wnn - 1 : cs - 1;

      const i0 = sec;
      const i1 = sec === wnn - 1 ? 0 : sec + 1;
      let key: number;
      if (rho <= w.s) {
        // dense zone: rings of chords, 1-3 extra radial splits per cell
        const dn = w.denseN;
        let lo = 0;
        let hi = dn - 1;
        let p = dn;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const v0 = w.denseR[mid * wnn + i0]!;
          const v1 = w.denseR[mid * wnn + i1]!;
          const rb = v0 + (v1 - v0) * frac;
          if (rb <= rho) lo = mid + 1;
          else {
            p = mid;
            hi = mid - 1;
          }
        }
        let ring = w.densePref[p * wnn + sec]!;
        if (ring >= dn) ring = dn - 1;
        let sub = 0;
        if (cs === sec) {
          const q = ring * wnn + sec;
          const sn = w.splitN[q]!;
          for (let m = 0; m < sn; m++) if (w.splitAt[q * 3 + m]! < frac) sub++;
        }
        key = ((ring * wnn + cs) * 4 + sub) | 0;
      } else {
        // outer rings: merged chords, radials end raggedly
        const on = w.outerN;
        let lo = 0;
        let hi = on - 1;
        let p = on;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          const v0 = w.outerR[mid * wnn + i0]!;
          const v1 = w.outerR[mid * wnn + i1]!;
          const rb = v0 + (v1 - v0) * frac;
          if (rb <= rho) lo = mid + 1;
          else {
            p = mid;
            hi = mid - 1;
          }
        }
        let ring = w.outerPref[p * wnn + sec]!;
        if (ring >= on) ring = on - 1;
        key = w.cellBase + ring * wnn + cs;
      }

      let id = w.cell[key]!;
      if (id < 0) {
        id = shards.length;
        w.cell[key] = id;
        shards.push({ id, owner, d: 0, seed: hashSeed(seed, key) });
        rhoMax.push(rho);
      } else if (rho > rhoMax[id]!) {
        // farthest pixel: a shard reaching the edge fades out like one out there
        rhoMax[id] = rho;
      }
      labels[row + px] = id;
    }
  }

  // fade displacement with each shard's farthest pixel, fully out by R
  for (const sh of shards) {
    const w = webs[sh.owner]!;
    const rho = rhoMax[sh.id]!;
    sh.d = rho <= w.s ? 0 : Math.min(1, (rho - w.s) / (w.R - w.s));
  }
  return { labels, shards };
}
