/** Seeded value noise, fBm, domain warp and Worley. Pure functions of
 *  (x, y, seed) — hash-based, no Rng state — so effects can sample anywhere. */

/** 32-bit integer avalanche mix of two lattice coordinates and a seed. */
function hash2(i: number, j: number, seed: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(j ^ 0xc2b2ae35, 0x27d4eb2f) ^ Math.imul(seed | 0, 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

/** Hash value as [0,1). */
const unit = (i: number, j: number, seed: number): number => hash2(i, j, seed) / 4294967296;

/** Smooth-interpolated value noise on the unit lattice; result in [0,1). */
export function valueNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const v00 = unit(xi, yi, seed);
  const v10 = unit(xi + 1, yi, seed);
  const v01 = unit(xi, yi + 1, seed);
  const v11 = unit(xi + 1, yi + 1, seed);
  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;
  return a + (b - a) * sy;
}

/** Fractal Brownian motion over valueNoise, normalised to [0,1). */
export function fbm(x: number, y: number, seed: number, octaves: number): number {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(fx, fy, seed + o * 101);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

/** Domain warp: displace (x, y) by two independent fBm fields. */
export function warp(x: number, y: number, seed: number, amount: number): [number, number] {
  return [
    x + amount * (fbm(x, y, seed, 3) - 0.5) * 2,
    y + amount * (fbm(x + 71.3, y - 29.7, seed ^ 0x5f356495, 3) - 0.5) * 2,
  ];
}

/** Worley: distance to the nearest feature point, in cell units. One feature
 *  point per unit cell, hash-placed. 5x5 search: the true nearest is always
 *  within 2 cells (the own-cell distance is at most sqrt(2) < 2). */
export function worley(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let best = Infinity;
  for (let j = yi - 2; j <= yi + 2; j++) {
    for (let i = xi - 2; i <= xi + 2; i++) {
      const dx = x - (i + unit(i, j, seed));
      const dy = y - (j + unit(i, j, seed ^ 0x68bc21eb));
      const d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
  }
  return Math.sqrt(best);
}
