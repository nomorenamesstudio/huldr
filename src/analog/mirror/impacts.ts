import type { Core } from '../../types.ts';
import type { Rng } from '../../rng.ts';
import { patchesOf } from '../patches.ts';

/** An impact point in image px; `rx, ry` are the dense-zone half-axes, `strength` its larger half-axis. */
export type Impact = { x: number; y: number; rx: number; ry: number; strength: number };

/** One impact per rect box; one per 8-connected brush patch when compact, or a row of
 *  small spaced impacts when the patch is strip-like. Seeded and deterministic. */
export function impactsOf(c: Core, rng: Rng): Impact[] {
  if (c.hide === null) return [rectImpact(c, rng)];
  const out: Impact[] = [];
  for (const patch of patchesOf(c)) patchImpacts(c, patch, rng, out);
  return out;
}

function rectImpact(c: Core, rng: Rng): Impact {
  const { x0, y0, x1, y1 } = c.core;
  // centre ±3% of the box, then size the ellipse through the farthest corners so
  // the jittered dense zone still covers the whole box
  const x = (x0 + x1) / 2 + (rng.random() * 2 - 1) * 0.03 * (x1 - x0);
  const y = (y0 + y1) / 2 + (rng.random() * 2 - 1) * 0.03 * (y1 - y0);
  const rx = Math.max(x - x0, x1 - x) * Math.SQRT2;
  const ry = Math.max(y - y0, y1 - y) * Math.SQRT2;
  return { x, y, rx, ry, strength: Math.max(rx, ry) };
}

function patchImpacts(c: Core, patch: Uint8Array, rng: Rng, out: Impact[]): void {
  const b = c.b;
  const cols = Math.ceil((c.core.x1 - c.core.x0) / b);
  const xs: number[] = [];
  const ys: number[] = [];
  let minI = Infinity, minJ = Infinity, maxI = -1, maxJ = -1;
  for (let k = 0; k < patch.length; k++) {
    if (patch[k] === 0) continue;
    const i = k % cols, j = (k - i) / cols;
    if (i < minI) minI = i;
    if (i > maxI) maxI = i;
    if (j < minJ) minJ = j;
    if (j > maxJ) maxJ = j;
    xs.push(c.core.x0 + (i + 0.5) * b);
    ys.push(c.core.y0 + (j + 0.5) * b);
  }
  const n = xs.length;
  const boundsW = (maxI - minI + 1) * b;
  const boundsH = (maxJ - minJ + 1) * b;
  const longSide = Math.max(boundsW, boundsH);
  const thickness = Math.max(1, (n * b * b) / longSide);

  if (longSide < 3 * thickness) {
    // compact patch: one impact on the hidden block nearest the block centroid
    let cx = 0, cy = 0;
    for (let k = 0; k < n; k++) {
      cx += xs[k]!;
      cy += ys[k]!;
    }
    cx /= n;
    cy /= n;
    let best = 0, bestD = Infinity;
    for (let k = 0; k < n; k++) {
      const d = (xs[k]! - cx) ** 2 + (ys[k]! - cy) ** 2;
      if (d < bestD) {
        best = k;
        bestD = d;
      }
    }
    const r = Math.hypot(boundsW, boundsH) / 2;
    out.push({ x: xs[best]!, y: ys[best]!, rx: r, ry: r, strength: r });
    return;
  }

  // strip-like: greedy farthest-point picks, at least 2·thickness apart, seeded start
  const used = new Uint8Array(n);
  const minD = new Float64Array(n).fill(Infinity);
  let last = rng.randrange(n);
  used[last] = 1;
  out.push({ x: xs[last]!, y: ys[last]!, rx: thickness, ry: thickness, strength: thickness });
  for (;;) {
    let best = -1, bestD = -1;
    for (let k = 0; k < n; k++) {
      if (used[k] === 1) continue;
      const d = Math.hypot(xs[k]! - xs[last]!, ys[k]! - ys[last]!);
      if (d < minD[k]!) minD[k] = d;
      if (minD[k]! > bestD) {
        bestD = minD[k]!;
        best = k;
      }
    }
    if (best < 0 || bestD < 2 * thickness) break;
    used[best] = 1;
    last = best;
    out.push({ x: xs[best]!, y: ys[best]!, rx: thickness, ry: thickness, strength: thickness });
  }
}
