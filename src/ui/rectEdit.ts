export type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export type Box = { x: number; y: number; w: number; h: number };

// shortcut: boxes smaller than 2*handleR hit-test as all-corner; fine for 16px+ regions, revisit if moving tiny boxes ever feels wrong.
export function hitTest(b: Box, p: { x: number; y: number }, handleR: number): Handle | null {
  const x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
  if (p.x < x0 - handleR || p.y < y0 - handleR || p.x > x1 + handleR || p.y > y1 + handleR) return null;
  const nearL = p.x <= x0 + handleR, nearR = p.x >= x1 - handleR;
  const nearT = p.y <= y0 + handleR, nearB = p.y >= y1 - handleR;
  if (nearL && nearT) return 'nw';
  if (nearR && nearT) return 'ne';
  if (nearL && nearB) return 'sw';
  if (nearR && nearB) return 'se';
  if (nearT) return 'n';
  if (nearB) return 's';
  if (nearL) return 'w';
  if (nearR) return 'e';
  return 'move';
}

export function dragBox(b: Box, h: Handle, dx: number, dy: number, W: number, H: number): Box {
  if (h === 'move') { // must come first: 'move' contains the letters w/e/n/s
    const x = Math.min(Math.max(b.x + dx, 0), W - b.w);
    const y = Math.min(Math.max(b.y + dy, 0), H - b.h);
    return { x, y, w: b.w, h: b.h };
  }
  let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
  if (h.includes('w')) x0 += dx;
  if (h.includes('e')) x1 += dx;
  if (h.includes('n')) y0 += dy;
  if (h.includes('s')) y1 += dy;
  if (x0 > x1) [x0, x1] = [x1, x0]; // normalise flips
  if (y0 > y1) [y0, y1] = [y1, y0];
  x0 = Math.max(0, x0);
  y0 = Math.max(0, y0);
  x1 = Math.min(W, x1);
  y1 = Math.min(H, y1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function boxFromDrag(a: { x: number; y: number }, b: { x: number; y: number }, W: number, H: number): Box | null {
  const x0 = Math.max(0, Math.min(a.x, b.x));
  const x1 = Math.min(W, Math.max(a.x, b.x));
  const y0 = Math.max(0, Math.min(a.y, b.y));
  const y1 = Math.min(H, Math.max(a.y, b.y));
  const w = x1 - x0, h = y1 - y0;
  if (w < 1 || h < 1) return null; // zero-area and sub-pixel drags are ignored
  return { x: x0, y: y0, w, h };
}
