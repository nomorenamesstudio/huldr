import type { Rect } from '../img.ts';
import { Rng } from '../rng.ts';
import { valueNoise } from '../analog/noise.ts';
import type { Core } from '../types.ts';
import { inHide } from './geometry.ts';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Shape 1 noise offset, as a share of the reach: the outline radius wobbles by this. */
const ORGANIC = 0.45;

/** Two-pass 8-neighbour chamfer with unit/square-root steps: a close Euclidean approximation. */
function euclid(hidden: Uint8Array, rw: number, rh: number): Float32Array {
  const dist = new Float32Array(rw * rh).fill(1e9);
  for (let i = 0; i < dist.length; i++) if (hidden[i] !== 0) dist[i] = 0;
  const D = Math.SQRT2;
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      if (x > 0 && dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
      if (y > 0) {
        const u = i - rw;
        if (dist[u] + 1 < d) d = dist[u] + 1;
        if (x > 0 && dist[u - 1] + D < d) d = dist[u - 1] + D;
        if (x + 1 < rw && dist[u + 1] + D < d) d = dist[u + 1] + D;
      }
      dist[i] = d;
    }
  }
  for (let y = rh - 1; y >= 0; y--) {
    for (let x = rw - 1; x >= 0; x--) {
      const i = y * rw + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      if (x + 1 < rw && dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
      if (y + 1 < rh) {
        const b = i + rw;
        if (dist[b] + 1 < d) d = dist[b] + 1;
        if (x + 1 < rw && dist[b + 1] + D < d) d = dist[b + 1] + D;
        if (x > 0 && dist[b - 1] + D < d) d = dist[b - 1] + D;
      }
      dist[i] = d;
    }
  }
  return dist;
}

/**
 * Shared overflow halo for Dither and ASCII (design 2026-12-13 "How it works"):
 * a per-pixel strength field over the core expanded by `overflow × max(c.w, c.h)`.
 * Every hidden-block pixel is 1. Past them the strength falls with the distance
 * to the nearest hidden pixel, so it reaches 0 at the overflow distance.
 *
 * `shape` picks the distance metric (design "Owner request: Shape"): 0 is the
 * original Chebyshev falloff (square, byte-identical), 0.5 Euclidean (rounded),
 * 1 warps the Euclidean distance with low-frequency value noise scaled to the
 * box, so the outline grows irregular lobes; values between blend. It only
 * shapes the overflow — the box itself is always fully covered.
 *
 * `ragged` mixes in seeded speckle: that share of pixels is snapped in or out
 * at the falloff probability instead of keeping a faded value.
 *
 * Depends only on the core and the seed, never on pixel values, so a render's
 * halo is detail independent. The rect is clipped to the image.
 */
export function haloOf(c: Core, W: number, H: number, overflow: number, ragged: number, seed: number, shape = 0): { strength: Float32Array; rect: Rect } {
  const reach = Math.round(Math.max(c.w, c.h) * clamp01(overflow));
  const rect: Rect = {
    x0: Math.max(0, c.core.x0 - reach),
    y0: Math.max(0, c.core.y0 - reach),
    x1: Math.min(W, c.core.x1 + reach),
    y1: Math.min(H, c.core.y1 + reach),
  };
  const rw = rect.x1 - rect.x0;
  const rh = rect.y1 - rect.y0;
  if (rw <= 0 || rh <= 0) return { strength: new Float32Array(0), rect };
  const sh = clamp01(shape);

  // 1. hidden = 0, two-pass chamfer with 8-neighbour unit steps = Chebyshev distance
  const INF = 0xffff;
  const hidden = new Uint8Array(rw * rh);
  const dist = new Uint16Array(rw * rh).fill(INF);
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++)
      if (inHide(c, rect.x0 + x, rect.y0 + y)) {
        dist[y * rw + x] = 0;
        hidden[y * rw + x] = 1;
      }
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      if (x > 0 && dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
      if (y > 0) {
        const u = i - rw;
        if (dist[u] + 1 < d) d = dist[u] + 1;
        if (x > 0 && dist[u - 1] + 1 < d) d = dist[u - 1] + 1;
        if (x + 1 < rw && dist[u + 1] + 1 < d) d = dist[u + 1] + 1;
      }
      dist[i] = d;
    }
  }
  for (let y = rh - 1; y >= 0; y--) {
    for (let x = rw - 1; x >= 0; x--) {
      const i = y * rw + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      if (x + 1 < rw && dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
      if (y + 1 < rh) {
        const b = i + rw;
        if (dist[b] + 1 < d) d = dist[b] + 1;
        if (x + 1 < rw && dist[b + 1] + 1 < d) d = dist[b + 1] + 1;
        if (x > 0 && dist[b - 1] + 1 < d) d = dist[b - 1] + 1;
      }
      dist[i] = d;
    }
  }
  const euc = sh > 0 ? euclid(hidden, rw, rh) : null;
  // one noise lobe per box: the wavelength is the box's long side
  const freq = 1 / Math.max(1, Math.max(c.w, c.h) * 0.8);
  const noiseSeed = seed ^ 0x5f356495;

  // 2. strength: hidden stays 1 (so Dither always paints the box); the overflow
  //    fades, and the ragged share becomes in/out speckle
  const strength = new Float32Array(rw * rh);
  const rng = new Rng(seed ^ 0xa5b35705);
  const rag = clamp01(ragged);
  let i = 0;
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++, i++) {
      if (dist[i] === 0) {
        strength[i] = 1;
        continue;
      }
      if (reach <= 0) continue; // overflow 0: exactly the hidden blocks
      let d: number = dist[i];
      if (sh > 0) {
        const dc = dist[i];
        const de = euc![i];
        if (sh <= 0.5) {
          d = dc + (de - dc) * (sh * 2);
        } else {
          // bias the warp outward so the blob hugs the box with lobes, not a
          // uniform 50% chance of touching the rect edge
          const amp = (sh - 0.5) * 2 * ORGANIC * reach;
          d = de + amp * (valueNoise((rect.x0 + x) * freq, (rect.y0 + y) * freq, noiseSeed) - 0.3) * 2;
        }
      }
      const fade = sh === 0 ? 1 - d / reach : clamp01(1 - d / reach);
      const n = rng.random();
      strength[i] = rag > 0 && n < rag ? (rng.random() < fade ? 1 : 0) : fade;
    }
  }
  return { strength, rect };
}
