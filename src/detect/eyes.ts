import type { Box } from '../ui/rectEdit.ts';

export type Pt = { x: number; y: number }; // normalised 0..1
export type EyeGroups = { left: number[]; right: number[]; leftBrow: number[]; rightBrow: number[] }; // landmark indices

// bbox of the given landmark groups in pixels, padded 35% of its width per side and 80% of its
// height per side, clamped to the image, rounded outward (floor start, ceil end)
function groupBox(face: Pt[], groups: number[][], W: number, H: number): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const idxs of groups) {
    for (const i of idxs) {
      const px = face[i].x * W, py = face[i].y * H;
      if (px < x0) x0 = px;
      if (py < y0) y0 = py;
      if (px > x1) x1 = px;
      if (py > y1) y1 = py;
    }
  }
  const w = x1 - x0, h = y1 - y0;
  const x = Math.max(0, Math.floor(x0 - 0.35 * w));
  const y = Math.max(0, Math.floor(y0 - 0.8 * h));
  return {
    x,
    y,
    w: Math.min(W, Math.ceil(x1 + 0.35 * w)) - x,
    h: Math.min(H, Math.ceil(y1 + 0.8 * h)) - y,
  };
}

export function eyeBoxes(faces: Pt[][], g: EyeGroups, W: number, H: number, mode: 'band' | 'perEye', brows: boolean): Box[] {
  const out: Box[] = [];
  for (const face of faces) {
    if (mode === 'band') {
      out.push(groupBox(face, brows ? [g.left, g.right, g.leftBrow, g.rightBrow] : [g.left, g.right], W, H));
    } else {
      out.push(groupBox(face, brows ? [g.left, g.leftBrow] : [g.left], W, H));
      out.push(groupBox(face, brows ? [g.right, g.rightBrow] : [g.right], W, H));
    }
  }
  return out;
}
