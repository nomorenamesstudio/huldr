import { MCU, type BrushRegion, type Region } from '../types.ts';
import { coreOf } from '../glitch/geometry.ts';
import { effectOf } from './apply.ts';

/** The region's footprint on the 16 px block grid (a rect covers its snapped core blocks). */
function blocksOf(r: Region, cols: number, rows: number, W: number, H: number): Uint8Array | null {
  if (r.kind === 'brush') return r.cols === cols && r.rows === rows ? r.blocks : null;
  const c = coreOf(r, W, H, MCU);
  if (c === null) return null;
  const m = new Uint8Array(cols * rows);
  for (let j = c.core.y0 / MCU; j < Math.ceil(c.core.y1 / MCU); j++) m.fill(1, j * cols + c.core.x0 / MCU, Math.min(cols, Math.ceil(c.core.x1 / MCU)) + j * cols);
  return m;
}

/** Do two block masks overlap or sit edge-to-edge/corner-to-corner (8-connected, like patchesOf)? */
function touches(a: Uint8Array, b: Uint8Array, cols: number, rows: number): boolean {
  for (let k = 0; k < a.length; k++) {
    if (a[k] === 0) continue;
    const i = k % cols, j = (k - i) / cols;
    for (let dj = Math.max(0, j - 1); dj <= Math.min(rows - 1, j + 1); dj++)
      for (let di = Math.max(0, i - 1); di <= Math.min(cols - 1, i + 1); di++) if (b[dj * cols + di] !== 0) return true;
  }
  return false;
}

/**
 * Analog boxes with the same effect that touch or overlap become ONE brush region
 * (the union of their blocks), so the effect draws a single merged hole instead of
 * two stacked ones. Lone boxes pass through untouched. Different effects stay apart.
 * shortcut: a merged group takes the lowest id's seed, so its look changes if that box is deleted.
 */
export function mergeTouching(regions: Region[], W: number, H: number): Region[] {
  const cols = Math.ceil(W / MCU), rows = Math.ceil(H / MCU);
  const items = [...regions]
    .sort((a, b) => a.id - b.id)
    .map((r) => ({ r, m: blocksOf(r, cols, rows, W, H) }));
  const group = items.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!, b = items[j]!;
      if (a.m && b.m && effectOf(a.r) === effectOf(b.r) && root(i) !== root(j) && touches(a.m, b.m, cols, rows)) group[root(j)] = root(i);
    }
  const out: Region[] = [];
  for (let i = 0; i < items.length; i++) {
    const members = items.filter((_, j) => root(j) === i);
    if (root(i) !== i) continue;
    if (members.length === 1) {
      out.push(members[0]!.r);
      continue;
    }
    const blocks = new Uint8Array(cols * rows);
    for (const { m } of members) for (let k = 0; k < blocks.length; k++) if (m![k] !== 0) blocks[k] = 1;
    const first = members[0]!.r;
    const merged: BrushRegion = { id: first.id, kind: 'brush', blocks, cols, rows, analog: effectOf(first) };
    if (first.seed !== undefined) merged.seed = first.seed;
    out.push(merged);
  }
  return out;
}
