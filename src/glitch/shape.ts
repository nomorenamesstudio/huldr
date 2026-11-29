import type { Rect } from '../img.ts';
import type { Rng } from '../rng.ts';
import { type Core } from '../types.ts';

/** Block-level censor shape over the canvas grid: 1 = in the shape (spec §5.8). */
export type Shape = { cols: number; rows: number; blocks: Uint8Array };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** Chebyshev block distance from (i,j) to the nearest shape block, or radius+1 if none within radius. */
function distToShape(blocks: Uint8Array, cols: number, rows: number, i: number, j: number, radius: number): number {
  for (let d = 1; d <= radius; d++) {
    for (let dj = -d; dj <= d; dj++) {
      for (let di = -d; di <= d; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== d) continue; // ring at distance d only
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || ii >= cols || jj < 0 || jj >= rows) continue;
        if (blocks[jj * cols + ii] !== 0) return d;
      }
    }
  }
  return radius + 1;
}

/**
 * Ragged censor shape (spec §5.8, owner request): the core blocks (rect) or
 * hide blocks (brush), with left/right and top/bottom edges extended by
 * clamped random walks of up to `jag` blocks, plus sparse sparks out to
 * jag+1 blocks at distance-decaying probability. Depends only on the RNG,
 * never on pixel values. jag = 0 gives exactly the core blocks. Everything
 * clips to the canvas grid, whose origin is on the core's B grid (spec §5.9);
 * B = c.b is the block size in image px.
 */
export function shapeOf(c: Core, canvas: Rect, jag: number, rng: Rng): Shape {
  const { core, hide } = c;
  // c.b = block size in image px (spec §5.9); no local alias: B is the bottom walk extent below
  const cols = Math.ceil((canvas.x1 - canvas.x0) / c.b);
  const rows = Math.ceil((canvas.y1 - canvas.y0) / c.b);
  const blocks = new Uint8Array(cols * rows);
  // canvas and core origins are both on the B grid, so core blocks land on grid cells
  const cbx0 = (core.x0 - canvas.x0) / c.b;
  const cby0 = (core.y0 - canvas.y0) / c.b;
  const cbx1 = Math.ceil((core.x1 - canvas.x0) / c.b);
  const cby1 = Math.ceil((core.y1 - canvas.y0) / c.b);
  const coreCols = cbx1 - cbx0;
  const coreRows = cby1 - cby0;

  // 1. every core block (rect) or hide block (brush)
  for (let j = 0; j < coreRows; j++) {
    for (let i = 0; i < coreCols; i++) {
      if (hide !== null && hide[j * coreCols + i] === 0) continue;
      blocks[(cby0 + j) * cols + cbx0 + i] = 1;
    }
  }

  // outermost core block per core block row/column (canvas block indices)
  const rowL = new Int32Array(coreRows).fill(-1);
  const rowR = new Int32Array(coreRows).fill(-1);
  const colT = new Int32Array(coreCols).fill(-1);
  const colB = new Int32Array(coreCols).fill(-1);
  if (hide === null) {
    rowL.fill(cbx0);
    rowR.fill(cbx1 - 1);
    colT.fill(cby0);
    colB.fill(cby1 - 1);
  } else {
    for (let j = 0; j < coreRows; j++)
      for (let i = 0; i < coreCols; i++)
        if (hide[j * coreCols + i] !== 0) {
          if (rowL[j] < 0) rowL[j] = cbx0 + i;
          rowR[j] = cbx0 + i;
          if (colT[i] < 0) colT[i] = cby0 + j;
          colB[i] = cby0 + j;
        }
  }

  // 2. horizontal edges: random walks per core block row, drawn for every row (fixed draw count)
  let L = rng.randint(0, jag);
  let R = rng.randint(0, jag);
  for (let j = 0; j < coreRows; j++) {
    if (j > 0) {
      L = clamp(L + rng.randint(-1, 1), 0, jag);
      R = clamp(R + rng.randint(-1, 1), 0, jag);
    }
    if (rowL[j] < 0) continue; // empty brush row: the walk continues, nothing to extend
    const row = (cby0 + j) * cols;
    for (let i = Math.max(0, rowL[j] - L); i < rowL[j]; i++) blocks[row + i] = 1;
    for (let i = rowR[j] + 1; i <= Math.min(cols - 1, rowR[j] + R); i++) blocks[row + i] = 1;
  }

  // 3. vertical edges: the same per core block column
  let T = rng.randint(0, jag);
  let B = rng.randint(0, jag);
  for (let i = 0; i < coreCols; i++) {
    if (i > 0) {
      T = clamp(T + rng.randint(-1, 1), 0, jag);
      B = clamp(B + rng.randint(-1, 1), 0, jag);
    }
    if (colT[i] < 0) continue;
    const col = cbx0 + i;
    for (let j = Math.max(0, colT[i] - T); j < colT[i]; j++) blocks[j * cols + col] = 1;
    for (let j = colB[i] + 1; j <= Math.min(rows - 1, colB[i] + B); j++) blocks[j * cols + col] = 1;
  }

  // 4. sparks, skipped at jag 0 so the edge is exactly the core: sparse blocks
  //    out to jag+1 from the shape, probability decaying with distance
  if (jag > 0) {
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const idx = j * cols + i;
        if (blocks[idx] !== 0) continue;
        const d = distToShape(blocks, cols, rows, i, j, jag + 1);
        if (d > jag + 1) continue;
        if (rng.random() < 0.12 * (1 - (d - 1) / (jag + 1))) blocks[idx] = 1;
      }
    }
  }
  return { cols, rows, blocks };
}

/** Canvas-local bounding rect of the shape, clipped to the canvas. */
export function shapeRect(sh: Shape, cw: number, ch: number, B: number): Rect {
  let minX = -1;
  let minY = -1;
  let maxX = -1;
  let maxY = -1;
  for (let j = 0; j < sh.rows; j++) {
    for (let i = 0; i < sh.cols; i++) {
      if (sh.blocks[j * sh.cols + i] === 0) continue;
      if (minX < 0 || i < minX) minX = i;
      if (minY < 0 || j < minY) minY = j;
      if (i > maxX) maxX = i;
      if (j > maxY) maxY = j;
    }
  }
  if (maxX < 0) return { x0: 0, y0: 0, x1: 0, y1: 0 }; // unreachable: the core is never empty
  return { x0: minX * B, y0: minY * B, x1: Math.min((maxX + 1) * B, cw), y1: Math.min((maxY + 1) * B, ch) };
}

/** Full-res composite mask from the shape blocks: each B×B block becomes a pixel
 * square, clipped to the canvas. This is exactly the nearest-neighbour upscale of
 * the small-space 16 px mask (spec §5.9: each shape block is one 16 px block there),
 * so it is constant on scale×scale groups. */
export function shapeMask(sh: Shape, B: number, cw: number, ch: number): Uint8Array {
  const mask = new Uint8Array(cw * ch);
  for (let j = 0; j < sh.rows; j++) {
    for (let i = 0; i < sh.cols; i++) {
      if (sh.blocks[j * sh.cols + i] === 0) continue;
      const x0 = i * B;
      const x1 = Math.min(x0 + B, cw);
      const y0 = j * B;
      const y1 = Math.min(y0 + B, ch);
      for (let y = y0; y < y1; y++) mask.fill(1, y * cw + x0, y * cw + x1);
    }
  }
  return mask;
}
