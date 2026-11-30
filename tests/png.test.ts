import { describe, expect, it } from 'vitest';
import { createImg, type Img } from '../src/img.ts';
import { encodePng } from '../src/png/encoder.ts';

/** 37×23 with varied RGB and alpha (plenty below 255). */
function variedImg(w: number, h: number): Img {
  const img = createImg(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      img.data[p] = (x * 7 + 13) & 255;
      img.data[p + 1] = (y * 11 + 5) & 255;
      img.data[p + 2] = (x * y + 29) & 255;
      img.data[p + 3] = (x * 13 + y * 17 + 3) & 255;
    }
  return img;
}

// an independent crc32, so the encoder's checksums are pinned by the test itself
const table = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : c >>> 1;
  table[n] = c;
}
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function parseChunks(png: Uint8Array): { type: string; data: Uint8Array }[] {
  expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks: { type: string; data: Uint8Array }[] = [];
  let off = 8;
  while (off < png.length) {
    const len = ((png[off] << 24) | (png[off + 1] << 16) | (png[off + 2] << 8) | png[off + 3]) >>> 0;
    const type = String.fromCharCode(...png.subarray(off + 4, off + 8));
    const crc = ((png[off + 8 + len] << 24) | (png[off + 9 + len] << 16) | (png[off + 10 + len] << 8) | png[off + 11 + len]) >>> 0;
    expect(crc).toBe(crc32(png.subarray(off + 4, off + 8 + len)));
    chunks.push({ type, data: png.subarray(off + 8, off + 8 + len) });
    off += 12 + len;
  }
  expect(off).toBe(png.length);
  return chunks;
}

describe('encodePng', () => {
  it('png: chunk list is exactly IHDR, IDAT, IEND', async () => {
    const chunks = parseChunks(await encodePng(variedImg(37, 23)));
    expect(chunks.map((c) => c.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
  });

  it('png: inflating IDAT (DecompressionStream(\'deflate\')) and un-filtering gives the input pixels', async () => {
    const img = variedImg(37, 23);
    const chunks = parseChunks(await encodePng(img));
    const idat = chunks.filter((c) => c.type === 'IDAT').map((c) => c.data);
    const z = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
    let o = 0;
    for (const d of idat) {
      z.set(d, o);
      o += d.length;
    }
    const raw = new Uint8Array(
      await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(),
    );
    const stride = 37 * 4;
    expect(raw.length).toBe(23 * (stride + 1));
    const pixels = new Uint8Array(23 * stride);
    for (let y = 0; y < 23; y++) {
      expect(raw[y * (stride + 1)]).toBe(0); // filter type 0 per row, so "un-filtering" is a strip
      pixels.set(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride);
    }
    expect([...pixels]).toEqual([...img.data]);
  });

  it('png: IHDR has width, height, bit depth 8, colour type 6', async () => {
    const chunks = parseChunks(await encodePng(variedImg(37, 23)));
    const ihdr = chunks[0].data;
    expect(ihdr.length).toBe(13);
    const dv = new DataView(ihdr.buffer, ihdr.byteOffset, ihdr.byteLength);
    expect(dv.getUint32(0)).toBe(37);
    expect(dv.getUint32(4)).toBe(23);
    expect(ihdr[8]).toBe(8);
    expect(ihdr[9]).toBe(6);
    expect(ihdr[10]).toBe(0);
    expect(ihdr[11]).toBe(0);
    expect(ihdr[12]).toBe(0);
  });
});
