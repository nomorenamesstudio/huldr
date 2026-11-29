import { createImg, type Img } from '../img.ts';

/**
 * Box-average downscale by `scale` (spec §5.9): every scale×scale group
 * averages to one pixel, ceil dims. The canvas is on the B grid except where
 * it is clamped at the image's right/bottom edge, so the last group in each
 * row/column pads by edge replication — every group averages exactly scale²
 * samples. scale 1 is a plain copy.
 */
export function boxDownscale(img: Img, scale: number): Img {
  const cw = img.width;
  const ch = img.height;
  const sw = Math.ceil(cw / scale);
  const sh = Math.ceil(ch / scale);
  const out = createImg(sw, sh);
  const n = scale * scale;
  for (let sy = 0; sy < sh; sy++) {
    const fy0 = sy * scale;
    for (let sx = 0; sx < sw; sx++) {
      const fx0 = sx * scale;
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < scale; dy++) {
        const row = Math.min(fy0 + dy, ch - 1) * cw; // edge replication
        for (let dx = 0; dx < scale; dx++) {
          const p = (row + Math.min(fx0 + dx, cw - 1)) * 4;
          r += img.data[p];
          g += img.data[p + 1];
          b += img.data[p + 2];
        }
      }
      const q = (sy * sw + sx) * 4;
      out.data[q] = Math.round(r / n);
      out.data[q + 1] = Math.round(g / n);
      out.data[q + 2] = Math.round(b / n);
    }
  }
  return out;
}

/**
 * Nearest-neighbour upscale (hard edges, spec §5.9), cropped to w×h: the
 * small copy's edge pixels replicate past the canvas, and the crop takes it
 * back to the exact canvas size.
 */
export function nearestUpscale(img: Img, scale: number, w: number, h: number): Img {
  const out = createImg(w, h);
  for (let y = 0; y < h; y++) {
    const srow = Math.floor(y / scale) * img.width;
    const drow = y * w;
    for (let x = 0; x < w; x++) {
      const sp = (srow + Math.floor(x / scale)) * 4;
      const dp = (drow + x) * 4;
      out.data[dp] = img.data[sp];
      out.data[dp + 1] = img.data[sp + 1];
      out.data[dp + 2] = img.data[sp + 2];
      out.data[dp + 3] = img.data[sp + 3];
    }
  }
  return out;
}
