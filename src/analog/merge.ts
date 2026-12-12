import { MCU, type BrushRegion, type Region } from '../types.ts';
import { coreOf } from '../glitch/geometry.ts';
import { effectOf } from './apply.ts';
import { padOf } from './pad.ts';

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

/** How far a Tear/Scratch hole reaches past its box, as a share of the box's long side (median of measured renders). */
const GROW = 0.3;

/** The blocks that join two drawn boxes whose holes reach each other across a gap (null when they already touch or are too far). */
function bridge(a: Box, b: Box): Box | null {
  const reach = GROW * (Math.max(a.x1 - a.x0, a.y1 - a.y0) + Math.max(b.x1 - b.x0, b.y1 - b.y0));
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
 * Analog boxes with the same effect that touch/overlap, or (Tear/Scratch) sit close enough
 * for their holes to run into each other, become ONE brush region: the union of their
 * blocks, with any gap between two drawn boxes filled so the effect draws a single hole.
 * Lone boxes pass through untouched; different effects stay apart.
 * shortcut: a merged group takes the lowest id's seed, so its look changes if that box is deleted.
 */
export function mergeTouching(regions: Region[], W: number, H: number): Region[] {
  const cols = Math.ceil(W / MCU), rows = Math.ceil(H / MCU);
  const items = [...regions]
    .sort((a, b) => a.id - b.id)
    .map((r) => {
      const c = coreOf(r, W, H, MCU);
      const box: Box | null = r.kind === 'rect' && c ? { x0: c.core.x0 / MCU, y0: c.core.y0 / MCU, x1: Math.ceil(c.core.x1 / MCU), y1: Math.ceil(c.core.y1 / MCU) } : null;
      return { r, m: blocksOf(r, cols, rows, W, H), box };
    });
  const bridges: { i: number; box: Box }[] = [];
  const group = items.map((_, i) => i);
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!, b = items[j]!;
      if (!a.m || !b.m || effectOf(a.r) !== effectOf(b.r)) continue;
      if (effectOf(a.r) === 'mirror') continue; // Mirror keeps every box its own web (design: Several impacts)
      const gap = effectOf(a.r) !== 'burn' && a.box && b.box ? bridge(a.box, b.box) : null; // Burn's holes already blend, so only real contact merges it
      if (gap) bridges.push({ i, box: gap });
      const join = gap !== null || touches(a.m, b.m, cols, rows);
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
    // the merged shape's margin is its biggest member's, not 0.6 x the whole span: keeps the canvas (and the render time) near the sum of the parts
    const pad = Math.max(...members.map(({ r }) => { const c = coreOf(r, W, H, MCU); return c ? padOf(c, effectOf(r)) : 0; }));
    const merged: BrushRegion = { id: first.id, kind: 'brush', blocks, cols, rows, analog: effectOf(first), pad };
    if (first.seed !== undefined) merged.seed = first.seed;
    out.push(merged);
  }
  return out;
}

/**
 * A painted Burn region with several separate patches costs one photo-sized canvas pass per patch
 * (minutes on a phone). Split it into one region per 8-connected patch, each with its own small
 * canvas. A patch's seed comes from its first block, so painting elsewhere doesn't re-roll it.
 * shortcut: neighbouring patches' halos no longer share one burn, so close ones may overlap a little.
 */
export function splitBurnPatches(regions: Region[], baseSeed: (r: Region) => number, mixSeed: (seed: number, k: number) => number): Region[] {
  const out: Region[] = [];
  for (const r of regions) {
    if (r.kind !== 'brush' || effectOf(r) !== 'burn') {
      out.push(r);
      continue;
    }
    const { cols, rows, blocks } = r;
    const seen = new Uint8Array(cols * rows);
    const parts: BrushRegion[] = [];
    for (let s = 0; s < blocks.length; s++) {
      if (blocks[s] === 0 || seen[s] === 1) continue;
      const m = new Uint8Array(cols * rows);
      const stack = [s];
      seen[s] = 1;
      while (stack.length > 0) {
        const k = stack.pop()!;
        m[k] = 1;
        const i = k % cols, j = (k - i) / cols;
        for (let dj = Math.max(0, j - 1); dj <= Math.min(rows - 1, j + 1); dj++)
          for (let di = Math.max(0, i - 1); di <= Math.min(cols - 1, i + 1); di++) {
            const nk = dj * cols + di;
            if (blocks[nk] !== 0 && seen[nk] === 0) {
              seen[nk] = 1;
              stack.push(nk);
            }
          }
      }
      parts.push({ id: r.id, kind: 'brush', blocks: m, cols, rows, analog: 'burn', seed: mixSeed(baseSeed(r), s) });
    }
    if (parts.length <= 1) out.push(r);
    else out.push(...parts);
  }
  return out;
}
