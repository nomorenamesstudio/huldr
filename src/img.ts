export type Img = { width: number; height: number; data: Uint8ClampedArray };
export type Rect = { x0: number; y0: number; x1: number; y1: number }; // half-open

export function createImg(w: number, h: number): Img {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255; // alpha 255
  return { width: w, height: h, data };
}

export function cloneImg(img: Img): Img {
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
}

export function cropImg(img: Img, r: Rect): Img {
  // clamped to image bounds; half-open
  const x0 = Math.max(0, Math.min(r.x0, img.width));
  const y0 = Math.max(0, Math.min(r.y0, img.height));
  const x1 = Math.max(x0, Math.min(r.x1, img.width));
  const y1 = Math.max(y0, Math.min(r.y1, img.height));
  const w = x1 - x0;
  const h = y1 - y0;
  const out = createImg(w, h);
  for (let y = 0; y < h; y++) {
    const src = ((y0 + y) * img.width + x0) * 4;
    out.data.set(img.data.subarray(src, src + w * 4), y * w * 4);
  }
  return out;
}

export function pasteImg(dst: Img, src: Img, x: number, y: number): void {
  // clipped to dst bounds
  for (let sy = 0; sy < src.height; sy++) {
    const dy = y + sy;
    if (dy < 0 || dy >= dst.height) continue;
    let sx0 = 0;
    let sx1 = src.width;
    let dx = x;
    if (dx < 0) {
      sx0 = -dx;
      dx = 0;
    }
    if (dx + (sx1 - sx0) > dst.width) sx1 = sx0 + (dst.width - dx);
    if (sx0 >= sx1) continue;
    const srcStart = (sy * src.width + sx0) * 4;
    const dstStart = (dy * dst.width + dx) * 4;
    dst.data.set(src.data.subarray(srcStart, srcStart + (sx1 - sx0) * 4), dstStart);
  }
}
