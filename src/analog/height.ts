/**
 * Height-field shading with the fixed print light: top-left, direction
 * (-1, -1, 1) normalised. One light for every analog effect, so burn rims,
 * tear edges and gouges shade alike (0.2 has no light dial by design).
 */

const SPEC_N = 24;
const SPEC_AMP = 0.35;

/** Per-pixel light multiplier around 1.0; flat height and strength 0 give exactly 1. */
export function shade(height: Float32Array, w: number, h: number, strength: number): Float32Array {
  const out = new Float32Array(w * h);
  if (w === 0 || h === 0) return out;
  const s = 1 / Math.sqrt(3);
  const lx = -s,
    ly = -s,
    lz = s;
  // Blinn-Phong half-vector, viewer straight on
  const hl = Math.hypot(lx, ly, lz + 1);
  const hx = lx / hl,
    hy = ly / hl,
    hz = (lz + 1) / hl;
  // A flat surface divides out to exactly 1: its diffuse and specular terms are these same bits.
  const flat = lz + SPEC_AMP * hz ** SPEC_N;
  for (let y = 0; y < h; y++) {
    const yn = Math.max(0, y - 1),
      yp = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const xn = Math.max(0, x - 1),
        xp = Math.min(w - 1, x + 1);
      // central differences, one-sided at the borders
      const dx = (height[y * w + xp] - height[y * w + xn]) / (xp - xn || 1); // 1-px-wide maps have no neighbour
      const dy = (height[yp * w + x] - height[yn * w + x]) / (yp - yn || 1);
      const nl = Math.hypot(dx, dy, 1); // normal = (-dx, -dy, 1) / nl
      const ndl = Math.max(0, (-dx * lx - dy * ly + lz) / nl);
      const ndh = Math.max(0, (-dx * hx - dy * hy + hz) / nl);
      const k = (ndl + SPEC_AMP * ndh ** SPEC_N) / flat;
      out[y * w + x] = 1 + strength * (k - 1);
    }
  }
  return out;
}
