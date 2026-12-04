import type { Rect } from '../img.ts';
import { MCU, type BrushRegion, type Region } from '../types.ts';
import { coreOf } from '../glitch/geometry.ts';
import { canvasOfAnalog, effectOf } from './apply.ts';

/** Where a region's effect really paints when drawn alone: the changed pixels inside `rect`. */
export type Extent = { rect: Rect; mask: Uint8Array };
type Box = { x0: number; y0: number; x1: number; y1: number }; // in 16 px blocks, x1/y1 exclusive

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

/** Do two drawn effects run into each other (painted pixels within 2 px)? */
function meet(a: Extent, b: Extent): boolean {
  const R = 2;
  const x0 = Math.max(a.rect.x0, b.rect.x0), x1 = Math.min(a.rect.x1, b.rect.x1);
  const y0 = Math.max(a.rect.y0, b.rect.y0), y1 = Math.min(a.rect.y1, b.rect.y1);
  const aw = a.rect.x1 - a.rect.x0, bw = b.rect.x1 - b.rect.x0;
  const inA = (x: number, y: number): boolean => x >= a.rect.x0 && x < a.rect.x1 && y >= a.rect.y0 && y < a.rect.y1 && a.mask[(y - a.rect.y0) * aw + x - a.rect.x0] !== 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      if (b.mask[(y - b.rect.y0) * bw + x - b.rect.x0] === 0) continue;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (inA(x + dx, y + dy)) return true;
    }
  return false;
}

/** The blocks that join two drawn boxes whose effects meet across a gap (null when they already touch). */
function bridge(a: Box, b: Box): Box | null {
  const gx = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
  const gy = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
  if (gx <= 0 && gy <= 0) return null;
  return {
    x0: gx > 0 ? Math.min(a.x1, b.x1) : Math.max(a.x0, b.x0),
    x1: gx > 0 ? Math.max(a.x0, b.x0) : Math.min(a.x1, b.x1),
    y0: gy > 0 ? Math.min(a.y1, b.y1) : Math.max(a.y0, b.y0),
    y1: gy > 0 ? Math.max(a.y0, b.y0) : Math.min(a.y1, b.y1),
  };
}

/**
 * Analog boxes with the same effect whose boxes touch/overlap, or whose drawn effects
 * really run into each other (`extent` renders one region alone and reports what it
 * painted), become ONE brush region: the union of their blocks, with any gap between
 * two drawn boxes filled so the effect draws a single hole. Lone boxes pass through
 * untouched; different effects stay apart.
 * shortcut: a merged group takes the lowest id's seed, so its look changes if that box is deleted.
 */
export function mergeTouching(regions: Region[], W: number, H: number, extent?: (r: Region) => Extent | null): Region[] {
  const cols = Math.ceil(W / MCU), rows = Math.ceil(H / MCU);
  const items = [...regions]
    .sort((a, b) => a.id - b.id)
    .map((r) => {
      const c = coreOf(r, W, H, MCU);
      const box: Box | null = r.kind === 'rect' && c ? { x0: c.core.x0 / MCU, y0: c.core.y0 / MCU, x1: Math.ceil(c.core.x1 / MCU), y1: Math.ceil(c.core.y1 / MCU) } : null;
      const canvas = c && canvasOfAnalog(c, W, H, effectOf(r));
      return { r, m: blocksOf(r, cols, rows, W, H), box, canvas, ext: undefined as Extent | null | undefined };
    });
  const extentOf = (it: (typeof items)[number]): Extent | null => (it.ext === undefined ? (it.ext = extent ? extent(it.r) : null) : it.ext);
  const bridges: { i: number; box: Box }[] = [];
  const group = items.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!, b = items[j]!;
      if (!a.m || !b.m || effectOf(a.r) !== effectOf(b.r)) continue;
      let join = touches(a.m, b.m, cols, rows);
      if (!join && extent && a.canvas && b.canvas && a.canvas.x0 < b.canvas.x1 && b.canvas.x0 < a.canvas.x1 && a.canvas.y0 < b.canvas.y1 && b.canvas.y0 < a.canvas.y1) {
        const ea = extentOf(a), eb = extentOf(b);
        if (ea && eb && meet(ea, eb)) {
          join = true;
          const g = a.box && b.box ? bridge(a.box, b.box) : null; // painted strokes can't be bridged, only unioned
          if (g) bridges.push({ i, box: g });
        }
      }
      if (join && root(i) !== root(j)) group[root(j)] = root(i);
    }
  const out: Region[] = [];
  for (let i = 0; i < items.length; i++) {
    if (root(i) !== i) continue;
    const members = items.filter((_, j) => root(j) === i);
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
