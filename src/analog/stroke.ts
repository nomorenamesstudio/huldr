/**
 * Variable-width stroke engine for scratch-out: Catmull-Rom smoothing plus a
 * gouge/burr height raster, shared with the 0.3 manual scratch tool.
 */

export type StrokePt = { x: number; y: number; w: number };

/** Catmull-Rom through the points, resampled every `step` px; width rides the same spline. */
export function smooth(points: StrokePt[], step: number): StrokePt[] {
  const n = points.length;
  if (n === 0) return [];
  if (n === 1) return [{ ...points[0] }];
  if (step <= 0) return points.map((p) => ({ ...p }));
  const out: StrokePt[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? points[i + 1];
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const m = Math.max(1, Math.round(len / step));
    for (let j = 0; j < m; j++) {
      // j=0 evaluates to p1 exactly, so the input points pass through verbatim; t=1 is never
      // evaluated (the next segment's j=0, or the tail push below, emits that point).
      const t = j / m,
        t2 = t * t,
        t3 = t2 * t;
      const cr = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: cr(p0.x, p1.x, p2.x, p3.x), y: cr(p0.y, p1.y, p2.y, p3.y), w: cr(p0.w, p1.w, p2.w, p3.w) });
    }
  }
  out.push({ ...points[n - 1] });
  return out;
}

const GROOVE = 1; // V-groove depth in height units
const BURR_W = 1.5; // burr width just outside the gouge, ~1–2 px
const BURR_AMP = 0.35;

/** Rasterise one polyline: `mask` = 1 inside the gouge, a V-groove + burr profile into `height`.
 *  Returns the painted bbox so callers can update only those pixels, not the whole canvas. */
export function rasterStroke(pts: StrokePt[], w: number, h: number, mask: Uint8Array, height: Float32Array): { x0: number; y0: number; x1: number; y1: number } | null {
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1] ?? pts[i]; // a lone point gouges a disc
    const reach = Math.max(a.w, b.w) / 2 + BURR_W + 1;
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - reach));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x) + reach));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - reach));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y) + reach));
    if (x1 >= x0 && y1 >= y0) {
      bx0 = Math.min(bx0, x0);
      by0 = Math.min(by0, y0);
      bx1 = Math.max(bx1, x1);
      by1 = Math.max(by1, y1);
    }
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        let t = len2 > 0 ? ((px - a.x) * dx + (py - a.y) * dy) / len2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = px - (a.x + t * dx), ey = py - (a.y + t * dy);
        const dist = Math.sqrt(ex * ex + ey * ey);
        const half = (a.w + t * (b.w - a.w)) / 2;
        const idx = y * w + x;
        if (dist <= half) {
          mask[idx] = 1;
          const d = half > 0 ? 1 - dist / half : 1; // 1 on the centre line, 0 at the edge
          height[idx] = Math.min(height[idx], -GROOVE * d); // deepest cut wins where strokes overlap
        } else if (dist <= half + BURR_W && height[idx] >= 0) {
          // raised burr just outside both edges; never fills a gouge back in
          height[idx] = Math.max(height[idx], BURR_AMP * (1 - (dist - half) / BURR_W));
        }
      }
    }
  }
  return bx1 >= bx0 && by1 >= by0 ? { x0: bx0, y0: by0, x1: bx1 + 1, y1: by1 + 1 } : null;
}
