import type { Rect } from '../img.ts';
import { MCU, type Core, type Region, type Settings } from '../types.ts';

const down16 = (v: number) => Math.floor(v / MCU) * MCU;
const up16 = (v: number) => Math.ceil(v / MCU) * MCU;

export function coreOf(r: Region, W: number, H: number): Core | null {
  if (r.kind === 'rect') {
    // spec §5.4: w/h are the box size after clamping to the image, before grid snapping
    const bx0 = Math.max(r.x, 0), bx1 = Math.min(r.x + r.w, W);
    const by0 = Math.max(r.y, 0), by1 = Math.min(r.y + r.h, H);
    if (bx1 - bx0 <= 0 || by1 - by0 <= 0) return null;
    return {
      core: { x0: down16(bx0), y0: down16(by0), x1: Math.min(W, up16(bx1)), y1: Math.min(H, up16(by1)) },
      hide: null,
      w: bx1 - bx0,
      h: by1 - by0,
    };
  }
  // brush: the core is the bbox of the hidden blocks (clipped to the image at the last block)
  let minC = -1, minR = -1, maxC = -1, maxR = -1;
  for (let row = 0; row < r.rows; row++) {
    for (let col = 0; col < r.cols; col++) {
      if (r.blocks[row * r.cols + col] !== 0) {
        if (minC < 0) {
          minC = col;
          minR = row;
        }
        maxC = col;
        maxR = row;
      }
    }
  }
  if (minC < 0) return null;
  const cols = maxC - minC + 1, rows = maxR - minR + 1;
  const hide = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) hide[row * cols + col] = r.blocks[(minR + row) * r.cols + minC + col];
  }
  return {
    core: { x0: minC * MCU, y0: minR * MCU, x1: Math.min(W, (maxC + 1) * MCU), y1: Math.min(H, (maxR + 1) * MCU) },
    hide,
    w: cols * MCU,
    h: rows * MCU,
  };
}

export function canvasOf(c: Core, s: Settings, W: number, H: number): Rect {
  const bw = up16(Math.trunc(c.w * 1.2 * s.bleed) + MCU * s.jag);
  const bh = up16(Math.trunc(c.h * 0.8 * s.bleed));
  return {
    x0: Math.max(0, c.core.x0 - bw),
    y0: Math.max(0, c.core.y0 - bh),
    x1: Math.min(W, c.core.x1 + bw),
    y1: Math.min(H, c.core.y1 + bh),
  };
}

export function inHide(c: Core, x: number, y: number): boolean {
  const { core, hide } = c;
  if (x < core.x0 || x >= core.x1 || y < core.y0 || y >= core.y1) return false;
  if (hide === null) return true;
  const cols = Math.ceil((core.x1 - core.x0) / MCU);
  return hide[Math.floor((y - core.y0) / MCU) * cols + Math.floor((x - core.x0) / MCU)] === 1;
}
