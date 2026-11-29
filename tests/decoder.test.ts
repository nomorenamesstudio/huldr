import { describe, expect, it } from 'vitest';
import { createImg } from '../src/img.ts';
import { decodeJpeg } from '../src/jpeg/decoder.ts';
import { encodeJpeg } from '../src/jpeg/encoder.ts';
import { joinScan, splitScan } from '../src/glitch/corrupt.ts';
import { Rng } from '../src/rng.ts';
import { psnr, scanRange, smoothImg } from './helpers.ts';

const IMG = smoothImg(100, 70);

describe('decodeJpeg', () => {
  it('round trip 256×192 smooth at q90 has PSNR ≥ 35 dB', () => {
    const img = smoothImg(256, 192);
    for (const restartInterval of [1, 0]) {
      const dec = decodeJpeg(encodeJpeg(img, { quality: 90, restartInterval }));
      expect(dec.width).toBe(256);
      expect(dec.height).toBe(192);
      expect(psnr(img, dec)).toBeGreaterThanOrEqual(35);
    }
  });

  it('odd size 100×70 decodes to 100×70', () => {
    const dec = decodeJpeg(encodeJpeg(IMG, { quality: 90, restartInterval: 1 }));
    expect(dec.width).toBe(100);
    expect(dec.height).toBe(70);
  });

  it('throws on SOF2 header', () => {
    const j = encodeJpeg(IMG, { quality: 90, restartInterval: 1 });
    const i = j.findIndex((b, k) => b === 0xc0 && j[k - 1] === 0xff);
    expect(i).toBeGreaterThan(0);
    j[i] = 0xc2;
    expect(() => decodeJpeg(j)).toThrowError('progressive JPEG not supported');
  });

  it('scan bit flips never throw', () => {
    const j = encodeJpeg(IMG, { quality: 90, restartInterval: 1 });
    const { start, end } = scanRange(j);
    for (let seed = 0; seed < 200; seed++) {
      const rng = new Rng(seed);
      const b = new Uint8Array(j);
      for (let n = 0; n < 50; n++) {
        const p = start + rng.randrange(end - start);
        if (b[p] === 0xff || b[p - 1] === 0xff) continue; // skip FF bytes and bytes after FF
        const v = b[p] ^ (1 << rng.randrange(8));
        if (v !== 0xff) b[p] = v; // discard flips that create FF
      }
      const dec = decodeJpeg(b);
      expect(dec.width, `seed ${seed}`).toBe(100);
      expect(dec.height, `seed ${seed}`).toBe(70);
    }
  });

  it('truncated scan never throws', () => {
    const j = encodeJpeg(IMG, { quality: 90, restartInterval: 1 });
    const { start, end } = scanRange(j);
    const cut = start + Math.floor((end - start) * 0.7);
    const b = new Uint8Array(cut + 2);
    b.set(j.subarray(0, cut));
    b[cut] = 0xff;
    b[cut + 1] = 0xd9;
    const dec = decodeJpeg(b);
    expect(dec.width).toBe(100);
    expect(dec.height).toBe(70);
  });

  it('a fault after the first block of an MCU leaves the later blocks at the predictor DC, not 0', () => {
    // 16px checkerboard of solid dark/bright squares: every block is DC+EOB, so
    // MCU segments are tiny and cutting one mid-segment faults a later block
    const W = 256;
    const H = 192;
    const img = createImg(W, H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const v = ((x >> 4) + (y >> 4)) % 2 === 0 ? 20 : 230;
        const p = (y * W + x) * 4;
        img.data[p] = v;
        img.data[p + 1] = v;
        img.data[p + 2] = v;
      }
    const j = encodeJpeg(img, { quality: 90, restartInterval: 1 });
    const clean = decodeJpeg(j);

    // a bright MCU in the middle; cut its segment after the first block
    const mx = 5;
    const my = 6; // (5+6) % 2 === 1 → bright
    const m = mx + my * (W / 16);
    const scan = splitScan(j);
    const seg = scan.segments[m]!;
    expect(seg.length).toBeGreaterThan(2);
    scan.segments[m] = seg.slice(0, seg.length >> 1);
    const dec = decodeJpeg(joinScan(scan));
    expect(dec.width).toBe(W);
    expect(dec.height).toBe(H);

    // only the faulted MCU differs from the clean decode
    const fx0 = mx * 16;
    const fy0 = my * 16;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (x >= fx0 && x < fx0 + 16 && y >= fy0 && y < fy0 + 16) continue;
        const p = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) expect(dec.data[p + c], `${x},${y},${c}`).toBe(clean.data[p + c]);
      }

    // the faulted MCU is flat at the predictor DC: bright like its first block,
    // not mid-grey (which is what DC = 0 would give)
    const first = (fy0 * W + fx0) * 4;
    for (let y = fy0; y < fy0 + 16; y++)
      for (let x = fx0; x < fx0 + 16; x++) {
        const p = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) {
          expect(dec.data[p + c], `${x},${y},${c}`).toBe(dec.data[first + c]);
          expect(Math.abs(dec.data[p + c] - 230)).toBeLessThanOrEqual(10);
        }
      }
  });
});
