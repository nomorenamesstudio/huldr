import { createImg, type Img } from '../src/img.ts';

type Cursor = { i: number };

/** One header integer: skips whitespace and # comments, then reads digits. */
function headerInt(bytes: Uint8Array, at: Cursor): number {
  for (;;) {
    while (
      at.i < bytes.length &&
      (bytes[at.i] === 0x20 || bytes[at.i] === 0x09 || bytes[at.i] === 0x0a || bytes[at.i] === 0x0d)
    ) {
      at.i++;
    }
    if (at.i < bytes.length && bytes[at.i] === 0x23) {
      while (at.i < bytes.length && bytes[at.i] !== 0x0a) at.i++;
      continue;
    }
    break;
  }
  let v = 0;
  let digits = 0;
  while (at.i < bytes.length && bytes[at.i] >= 0x30 && bytes[at.i] <= 0x39) {
    v = v * 10 + (bytes[at.i] - 0x30);
    at.i++;
    digits++;
  }
  if (digits === 0) throw new Error('bad PPM header');
  return v;
}

/** Read a binary P6 PPM into an RGBA Img (alpha 255). */
export function readPpm(bytes: Uint8Array): Img {
  if (bytes.length < 2 || bytes[0] !== 0x50 || bytes[1] !== 0x36) throw new Error('not a binary P6 PPM');
  const at: Cursor = { i: 2 };
  const w = headerInt(bytes, at);
  const h = headerInt(bytes, at);
  const maxval = headerInt(bytes, at);
  if (w <= 0 || h <= 0) throw new Error('bad PPM size');
  if (maxval <= 0 || maxval > 255) throw new Error(`unsupported PPM maxval ${maxval}`);
  at.i++; // the single whitespace byte after maxval
  if (at.i + w * h * 3 > bytes.length) throw new Error('truncated PPM pixel data');
  const img = createImg(w, h);
  const scale = maxval === 255 ? 1 : 255 / maxval;
  for (let p = 0; p < w * h; p++) {
    for (let c = 0; c < 3; c++) {
      const v = bytes[at.i + p * 3 + c];
      img.data[p * 4 + c] = scale === 1 ? v : Math.round(v * scale);
    }
  }
  return img;
}

/** Write an Img as a binary P6 PPM (maxval 255). */
export function writePpm(img: Img): Uint8Array {
  const header = new TextEncoder().encode(`P6\n${img.width} ${img.height}\n255\n`);
  const out = new Uint8Array(header.length + img.width * img.height * 3);
  out.set(header);
  for (let p = 0; p < img.width * img.height; p++) {
    out[header.length + p * 3] = img.data[p * 4];
    out[header.length + p * 3 + 1] = img.data[p * 4 + 1];
    out[header.length + p * 3 + 2] = img.data[p * 4 + 2];
  }
  return out;
}
