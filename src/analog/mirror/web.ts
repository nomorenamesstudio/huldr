import type { Rect } from '../../img.ts';
import type { Rng } from '../../rng.ts';
import { valueNoise } from '../noise.ts';
import type { Impact } from './impacts.ts';

/** One shard: `d` = normalised distance 0..1 from the owner impact to the
 *  shard centre (0 inside the dense zone). */
export type Shard = { id: number; owner: number; d: number };

const TAU = Math.PI * 2;
/** Radius bands for the wobbling radial angles: the angles depend on the radius
 *  only through smooth noise, so they are precomputed per band. */
const BANDS = 32;

/** Reach 0 is about one box-size past the box (3x the impact strength);
 *  Reach 1 is the distance from the impact to the farthest photo corner,
 *  eased in between so the local half of the slider gets more travel. */
export function reachRadius(imp: Impact, reach: number, W: number, H: number): number {
  const near = 3 * imp.strength;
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

/** Distance used for ownership and `d`: the elliptical measure of the dense
 *  zone (rx/ry half-axes, so a rect box's corners are at strength), easing to
 *  plain round distance by 2x strength. */
function webDist(imp: Impact, x: number, y: number): number {
  const s = imp.strength;
  const dx = x - imp.x;
  const dy = y - imp.y;
  const ex = dx / Math.max(1e-6, imp.rx);
  const ey = dy / Math.max(1e-6, imp.ry);
  const ell = Math.sqrt(ex * ex + ey * ey) * s;
  if (ell <= s) return ell;
  const round = Math.sqrt(dx * dx + dy * dy);
  const t = Math.min(1, (ell - s) / s);
  return ell + (round - ell) * t;
}

/** One impact's web: sorted radial angles per radius band, per-radial ring
 *  vertices and skips, and the packed-cell -> shard lookup. */
type Web = {
  imp: Impact;
  s: number;
  R: number;
  bands: Float32Array[];
  ringR: Float32Array; // [inner * n], vertex radius of radial `i` on boundary `j`
  ringSkip: Uint8Array; // [inner * n], 1 = this wedge's boundary j is skipped
  cell: Int32Array; // packed (sub, ring, sector) -> shard id, -1 unused
};

/** Rasterize the crack web over `canvas`: one shard label per pixel, -1 beyond
 *  every impact's reach. Shard id = owner x (sub-sector, merged ring, sector)
 *  packed into one compact per-impact index.
 *  Per pixel: the owner is the impact with the smallest stretched distance; the
 *  sector comes from that impact's sorted, wobbling radial angles; rings are
 *  geometric chords between jittered radial vertices with randomly merged outer
 *  segments; inside the dense zone sectors split 3x and 4 extra rings appear. */
export function buildLabels(
  impacts: Impact[],
  canvas: Rect,
  reach: number,
  shatter: number,
  W: number,
  H: number,
  rng: Rng,
): { labels: Int32Array; shards: Shard[] } {
  const cw = Math.max(0, canvas.x1 - canvas.x0);
  const ch = Math.max(0, canvas.y1 - canvas.y0);
  const labels = new Int32Array(cw * ch);
  labels.fill(-1);
  const shards: Shard[] = [];
  if (impacts.length === 0 || cw === 0 || ch === 0) return { labels, shards };

  const k = Math.max(0, Math.min(1, shatter));
  const n = 8 + Math.round(6 * k); // radials per impact, 8..14
  const rings = 4 + Math.round(6 * k);
  const inner = rings - 1; // ring boundaries inside the reach radius

  const webs: Web[] = impacts.map((imp) => {
    const s = Math.max(1e-6, imp.strength);
    const R = Math.max(s * 1.001, reachRadius(imp, reach, W, H));
    const seed = rng.randrange(0x7fffffff);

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
    let minGap = Infinity;
    for (let i = 0; i < n; i++) minGap = Math.min(minGap, (i === n - 1 ? base[0]! + TAU : base[i + 1]!) - base[i]!);
    // wobble stays under half the narrowest gap: radials never cross
    const wob = 0.4 * minGap;

    const bands: Float32Array[] = [];
    for (let b = 0; b < BANDS; b++) {
      const rr = ((b + 0.5) / BANDS) * R;
      const amp = wob * Math.min(1, rr / (0.5 * s));
      const ang = new Float32Array(n);
      for (let i = 0; i < n; i++) ang[i] = base[i]! + amp * 2 * (valueNoise(rr * (4 / R), i + 0.5, seed) - 0.5);
      ang.sort();
      bands.push(ang);
    }

    // geometric ring radii from the dense-zone edge, jittered per vertex and
    // skipped (merged) more often further out
    const ringR = new Float32Array(inner * n);
    const ringSkip = new Uint8Array(inner * n);
    for (let j = 0; j < inner; j++) {
      const rb = s * Math.pow(R / s, (j + 1) / rings);
      const skipP = 0.6 * ((j + 1) / rings);
      for (let i = 0; i < n; i++) {
        ringR[j * n + i] = rb * (1 + 0.15 * (2 * rng.random() - 1));
        ringSkip[j * n + i] = rng.random() < skipP ? 1 : 0;
      }
    }
    return { imp, s, R, bands, ringR, ringSkip, cell: new Int32Array(4 * rings * n).fill(-1) };
  });

  const sumX: number[] = [];
  const sumY: number[] = [];
  const cnt: number[] = [];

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
        const rel = webDist(wi.imp, x, y) / wi.s;
        if (rel < best) {
          best = rel;
          owner = i;
        }
      }
      const w = webs[owner]!;
      const rho = best * w.s;
      if (rho > w.R) continue;

      // sector: binary search the band's sorted radial angles at this radius
      const band = Math.min(BANDS - 1, Math.max(0, Math.floor((rho / w.R) * BANDS)));
      const ang = w.bands[band]!;
      const th = Math.atan2(y - w.imp.y, x - w.imp.x);
      const theta = th < 0 ? th + TAU : th;
      let lo = 0;
      let hi = n - 1;
      let sec = n - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (ang[mid]! <= theta) {
          sec = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      const a0 = ang[sec]!;
      const a1 = sec === n - 1 ? ang[0]! + TAU : ang[sec + 1]!;
      let frac = (theta - a0) / (a1 - a0);
      if (frac < 0) frac += 1;
      if (!(frac >= 0 && frac < 1)) frac = 0;

      // dense zone: 3 sub-sectors and 4 extra rings; outside: merged chord rings
      let sub = 0;
      let ring = 0;
      if (rho <= w.s) {
        sub = 1 + Math.min(2, Math.floor(frac * 3));
        ring = Math.max(0, Math.min(3, Math.floor((rho / w.s) * 4)));
      } else {
        for (let j = 0; j < inner; j++) {
          const i0 = j * n + sec;
          if (w.ringSkip[i0] === 1) continue;
          const i1 = j * n + (sec === n - 1 ? 0 : sec + 1);
          const rb = w.ringR[i0]! + (w.ringR[i1]! - w.ringR[i0]!) * frac;
          if (rho > rb) ring++;
        }
      }

      const packed = (sub * rings + ring) * n + sec;
      let id = w.cell[packed]!;
      if (id < 0) {
        id = shards.length;
        w.cell[packed] = id;
        shards.push({ id, owner, d: 0 });
        sumX.push(x);
        sumY.push(y);
        cnt.push(1);
      } else {
        sumX[id]! += x;
        sumY[id]! += y;
        cnt[id]! += 1;
      }
      labels[row + px] = id;
    }
  }

  // each shard's d from its centre, so the renderer can fade displacement out
  for (const sh of shards) {
    const w = webs[sh.owner]!;
    const rho = webDist(w.imp, sumX[sh.id]! / cnt[sh.id]!, sumY[sh.id]! / cnt[sh.id]!);
    sh.d = rho <= w.s ? 0 : Math.min(1, (rho - w.s) / (w.R - w.s));
  }
  return { labels, shards };
}
