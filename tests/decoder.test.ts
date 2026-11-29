import { describe, expect, it } from 'vitest';
import { decodeJpeg } from '../src/jpeg/decoder.ts';
import { encodeJpeg } from '../src/jpeg/encoder.ts';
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
});
