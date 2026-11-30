import { MCU, type Core, type Region } from '../types.ts';

/** Hide-pixel ground truth over the whole image (plan Task 1): 1 = a pixel of
 *  the drawn box (rect) or of a painted 16 px block (brush). The tests use
 *  this, never anything the engine reports. */
export function hidePixels(r: Region, W: number, H: number): Uint8Array {
  const mask = new Uint8Array(W * H);
  if (r.kind === 'rect') {
    const x0 = Math.max(0, Math.min(r.x, W));
    const y0 = Math.max(0, Math.min(r.y, H));
    const x1 = Math.max(0, Math.min(r.x + r.w, W));
    const y1 = Math.max(0, Math.min(r.y + r.h, H));
    for (let y = y0; y < y1; y++) mask.fill(1, y * W + x0, y * W + x1);
    return mask;
  }
  for (let row = 0; row < r.rows; row++) {
    for (let col = 0; col < r.cols; col++) {
      if (r.blocks[row * r.cols + col] === 0) continue;
      // a painted block clips at the image edge like every other 16 px grid step
      const x0 = Math.max(0, col * MCU);
      const x1 = Math.min(W, (col + 1) * MCU);
      for (let y = row * MCU; y < Math.min((row + 1) * MCU, H); y++) mask.fill(1, y * W + x0, y * W + x1);
    }
  }
  return mask;
}

/** One block mask per 8-connected component of painted/hide blocks (rect: a
 *  single patch of all core blocks), ordered by first block in row-major scan.
 *  Masks share the core's block grid, the same layout as Core.hide. */
export function patchesOf(c: Core): Uint8Array[] {
  const cols = Math.ceil((c.core.x1 - c.core.x0) / c.b);
  const rows = Math.ceil((c.core.y1 - c.core.y0) / c.b);
  if (c.hide === null) {
    const m = new Uint8Array(cols * rows);
    m.fill(1);
    return [m];
  }
  const seen = new Uint8Array(cols * rows);
  const patches: Uint8Array[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const idx = j * cols + i;
      if (seen[idx] === 1 || c.hide[idx] === 0) continue;
      // flood fill the 8-connected patch from its row-major-first block
      const patch = new Uint8Array(cols * rows);
      const stack: number[] = [idx];
      seen[idx] = 1;
      while (stack.length > 0) {
        const k = stack.pop()!;
        patch[k] = 1;
        const ki = k % cols;
        const kj = (k - ki) / cols;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const ni = ki + di;
            const nj = kj + dj;
            if (ni < 0 || ni >= cols || nj < 0 || nj >= rows) continue;
            const nk = nj * cols + ni;
            if (seen[nk] === 1 || c.hide[nk] === 0) continue;
            seen[nk] = 1;
            stack.push(nk);
          }
        }
      }
      patches.push(patch);
    }
  }
  return patches;
}
