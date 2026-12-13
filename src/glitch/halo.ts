import type { Rect } from '../img.ts';
import { Rng } from '../rng.ts';
import type { Core } from '../types.ts';
import { inHide } from './geometry.ts';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Shared overflow halo for Dither and ASCII (design 2026-12-13 "How it works"):
 * a per-pixel strength field over the core expanded by `overflow × max(c.w, c.h)`.
 * Every hidden-block pixel is 1. Past them the strength falls with the Chebyshev
 * distance to the nearest hidden pixel, so it reaches 0 exactly at the overflow
 * distance. `ragged` mixes in seeded speckle: that share of pixels is snapped in
 * or out at the falloff probability instead of keeping a faded value.
 *
 * Depends only on the core and the seed, never on pixel values, so a render's
 * halo is detail independent. The rect is clipped to the image.
 */
export function haloOf(c: Core, W: number, H: number, overflow: number, ragged: number, seed: number): { strength: Float32Array; rect: Rect } {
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

  // 1. hidden = 0, two-pass chamfer with 8-neighbour unit steps = Chebyshev distance
  const INF = 0xffff;
  const dist = new Uint16Array(rw * rh).fill(INF);
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) if (inHide(c, rect.x0 + x, rect.y0 + y)) dist[y * rw + x] = 0;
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

  // 2. strength: hidden stays 1 (so Dither always paints the box); the overflow
  //    fades, and the ragged share becomes in/out speckle
  const strength = new Float32Array(rw * rh);
  const rng = new Rng(seed ^ 0xa5b35705);
  const rag = clamp01(ragged);
  for (let i = 0; i < strength.length; i++) {
    const d = dist[i];
    if (d === 0) {
      strength[i] = 1;
      continue;
    }
    if (reach <= 0) continue; // overflow 0: exactly the hidden blocks
    const fade = 1 - d / reach;
    const n = rng.random();
    strength[i] = rag > 0 && n < rag ? (rng.random() < fade ? 1 : 0) : fade;
  }
  return { strength, rect };
}
