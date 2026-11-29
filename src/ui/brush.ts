import { MCU } from '../types.ts';

// Sets every 16 px block whose square intersects the circle (image px); returns whether anything changed.
export function paintBlocks(blocks: Uint8Array, cols: number, rows: number, cx: number, cy: number, r: number, value: 0 | 1): boolean {
  // candidate range is one block too wide on the near side; the distance test below is exact
  const c0 = Math.max(0, Math.floor((cx - r) / MCU) - 1);
  const c1 = Math.min(cols - 1, Math.floor((cx + r) / MCU));
  const r0 = Math.max(0, Math.floor((cy - r) / MCU) - 1);
  const r1 = Math.min(rows - 1, Math.floor((cy + r) / MCU));
  let changed = false;
  for (let row = r0; row <= r1; row++) {
    const by0 = row * MCU, by1 = by0 + MCU;
    for (let col = c0; col <= c1; col++) {
      const bx0 = col * MCU;
      const px = Math.min(Math.max(cx, bx0), bx0 + MCU); // closest point in the block square
      const py = Math.min(Math.max(cy, by0), by1);
      if ((cx - px) ** 2 + (cy - py) ** 2 > r * r) continue;
      const i = row * cols + col;
      if (blocks[i] !== value) {
        blocks[i] = value;
        changed = true;
      }
    }
  }
  return changed;
}
