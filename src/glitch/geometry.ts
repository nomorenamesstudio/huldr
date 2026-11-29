import type { Rect } from '../img.ts';
import { MCU, type Core, type Region, type Settings } from '../types.ts';

const downB = (v: number, B: number) => Math.floor(v / B) * B;
const upB = (v: number, B: number) => Math.ceil(v / B) * B;

/** B is the block size in image px = MCU * scale (spec §5.9); brush grids stay 16 px in the UI. */
export function coreOf(r: Region, W: number, H: number, B: number): Core | null {
  if (r.kind === 'rect') {
    // spec §5.4: w/h are the box size after clamping to the image, before grid snapping
    const bx0 = Math.max(r.x, 0), bx1 = Math.min(r.x + r.w, W);
    const by0 = Math.max(r.y, 0), by1 = Math.min(r.y + r.h, H);
    if (bx1 - bx0 <= 0 || by1 - by0 <= 0) return null;
    return {
      core: { x0: downB(bx0, B), y0: downB(by0, B), x1: Math.min(W, upB(bx1, B)), y1: Math.min(H, upB(by1, B)) },
      hide: null,
      w: bx1 - bx0,
      h: by1 - by0,
      b: B,
    };
  }
  // brush: the bbox of the hidden 16 px blocks, snapped OUTWARD to the B grid; a B
  // block is hidden if any 16 px block inside it is (spec §5.9). w/h stay the 16 px
  // bbox size (spec §5.4: pre-snap), so bleed sizing ignores the snap.
  let minC = -1, minR = -1, maxC = -1, maxR = -1;
  for (let row = 0; row < r.rows; row++) {
    for (let col = 0; col < r.cols; col++) {
      if (r.blocks[row * r.cols + col] !== 0) {
        // a true min/max: scan order alone gives the top row's left edge and the
        // last row's right edge, which leaves painted blocks outside the core
        if (minC < 0 || col < minC) minC = col;
        if (minR < 0) minR = row;
        if (col > maxC) maxC = col;
        maxR = row;
      }
    }
  }
  if (minC < 0) return null;
  const c0 = Math.floor((minC * MCU) / B), c1 = Math.ceil(((maxC + 1) * MCU) / B);
  const r0 = Math.floor((minR * MCU) / B), r1 = Math.ceil(((maxR + 1) * MCU) / B);
  const bCols = c1 - c0, bRows = r1 - r0;
  const hide = new Uint8Array(bCols * bRows);
  const per = B / MCU; // 16 px blocks per B block, per axis
  for (let j = 0; j < bRows; j++) {
    for (let i = 0; i < bCols; i++) {
      for (let lj = 0; lj < per; lj++) {
        for (let li = 0; li < per; li++) {
          const c = (c0 + i) * per + li;
          const row = (r0 + j) * per + lj;
          // outside the bbox nothing is ever set; the guard also keeps c/row in bounds
          if (c >= minC && c <= maxC && row >= minR && row <= maxR && r.blocks[row * r.cols + c] !== 0) {
            hide[j * bCols + i] = 1;
          }
        }
      }
    }
  }
  return {
    core: { x0: c0 * B, y0: r0 * B, x1: Math.min(W, c1 * B), y1: Math.min(H, r1 * B) },
    hide,
    w: (maxC - minC + 1) * MCU,
    h: (maxR - minR + 1) * MCU,
    b: B,
  };
}

export function canvasOf(c: Core, s: Settings, W: number, H: number): Rect {
  const B = c.b;
  // spec §5.9 fix: jag+1 blocks of margin on both axes, so the ragged shape's walks
  // and sparks fit even at bleed 0 (the vertical term had no jag part before)
  const bw = upB(Math.trunc(c.w * 1.2 * s.bleed), B) + B * (s.jag + 1);
  const bh = upB(Math.trunc(c.h * 0.8 * s.bleed), B) + B * (s.jag + 1);
  return {
    x0: Math.max(0, c.core.x0 - bw),
    y0: Math.max(0, c.core.y0 - bh),
    x1: Math.min(W, c.core.x1 + bw),
    y1: Math.min(H, c.core.y1 + bh),
  };
}

export function inHide(c: Core, x: number, y: number): boolean {
  const { core, hide, b } = c;
  if (x < core.x0 || x >= core.x1 || y < core.y0 || y >= core.y1) return false;
  if (hide === null) return true;
  const cols = Math.ceil((core.x1 - core.x0) / b);
  return hide[Math.floor((y - core.y0) / b) * cols + Math.floor((x - core.x0) / b)] === 1;
}
