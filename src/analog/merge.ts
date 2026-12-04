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

type Box = { x0: number; y0: number; x1: number; y1: number }; // in 16 px blocks, x1/y1 exclusive

/** How far (as a share of the longer box side) a Tear/Scratch hole grows past its box, so boxes this close look joined. */
const REACH = 0.25;

/** The strip of blocks that joins two near-but-apart boxes (null when they are too far apart or already touch). */
function bridge(a: Box, b: Box): Box | null {
  const reach = Math.max(1, Math.round(REACH * Math.max(a.x1 - a.x0, a.y1 - a.y0, b.x1 - b.x0, b.y1 - b.y0)));
  const gx = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
  const gy = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
  if ((gx <= 0 && gy <= 0) || gx > reach || gy > reach) return null;
  return {
    x0: gx > 0 ? Math.min(a.x1, b.x1) : Math.max(a.x0, b.x0),
    x1: gx > 0 ? Math.max(a.x0, b.x0) : Math.min(a.x1, b.x1),
    y0: gy > 0 ? Math.min(a.y1, b.y1) : Math.max(a.y0, b.y0),
    y1: gy > 0 ? Math.max(a.y0, b.y0) : Math.min(a.y1, b.y1),
  };
}

/**
 * Analog boxes with the same effect that touch or overlap become ONE brush region
 * (the union of their blocks), so the effect draws a single merged hole instead of
 * two stacked ones. Drawn boxes of Tear/Scratch that sit close enough for their holes to
 * run into each other are joined too, with the gap between them filled. Lone boxes pass
 * through untouched. Different effects stay apart.
 * shortcut: a merged group takes the lowest id's seed, so its look changes if that box is deleted.
 */
export function mergeTouching(regions: Region[], W: number, H: number): Region[] {
  const cols = Math.ceil(W / MCU), rows = Math.ceil(H / MCU);
  const items = [...regions]
    .sort((a, b) => a.id - b.id)
    .map((r) => {
      const c = r.kind === 'rect' ? coreOf(r, W, H, MCU) : null;
      const box: Box | null = c && { x0: c.core.x0 / MCU, y0: c.core.y0 / MCU, x1: Math.ceil(c.core.x1 / MCU), y1: Math.ceil(c.core.y1 / MCU) };
      return { r, m: blocksOf(r, cols, rows, W, H), box };
    });
  const bridges: { i: number; box: Box }[] = [];
  const group = items.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!, b = items[j]!;
      if (!a.m || !b.m || effectOf(a.r) !== effectOf(b.r)) continue;
      const gap = effectOf(a.r) !== 'burn' && a.box && b.box ? bridge(a.box, b.box) : null; // Burn's holes already blend, so only real contact merges it
      if (gap) bridges.push({ i, box: gap });
      if ((gap || touches(a.m, b.m, cols, rows)) && root(i) !== root(j)) group[root(j)] = root(i);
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
    for (const { i: bi, box: g } of bridges)
      if (root(bi) === i) for (let y = g.y0; y < g.y1; y++) blocks.fill(1, y * cols + g.x0, y * cols + g.x1);
    const first = members[0]!.r;
    const merged: BrushRegion = { id: first.id, kind: 'brush', blocks, cols, rows, analog: effectOf(first) };
    if (first.seed !== undefined) merged.seed = first.seed;
    out.push(merged);
  }
  return out;
}
