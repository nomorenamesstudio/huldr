import { describe, expect, it } from 'vitest';
import { Rng } from '../src/rng.ts';
import { encodeJpeg } from '../src/jpeg/encoder.ts';
import { decodeJpeg } from '../src/jpeg/decoder.ts';
import { corrupt, flipBits, joinScan, splitScan } from '../src/glitch/corrupt.ts';
import { smoothImg } from './helpers.ts';

const JPEG = encodeJpeg(smoothImg(100, 70), { quality: 90, restartInterval: 1 });

function eq(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

describe('splitScan / joinScan', () => {
  it('split of 100×70 RST encode: 35 segments, 34 markers, markers[i] = [0xFF, 0xD0 + i%8]', () => {
    const s = splitScan(JPEG);
    expect(s.segments).toHaveLength(35);
    expect(s.markers).toHaveLength(34);
    for (let i = 0; i < s.markers.length; i++) {
      expect(Array.from(s.markers[i])).toEqual([0xff, 0xd0 + (i % 8)]);
    }
  });

  it('joinScan(splitScan(x)) equals x byte for byte', () => {
    expect(eq(joinScan(splitScan(JPEG)), JPEG)).toBe(true);
  });

  it('stuffed FF 00 inside a segment does not split it', () => {
    // header with SOS length 2, then the payload from the plan
    const bytes = Uint8Array.from([
      0xff, 0xda, 0x00, 0x02, 0x01, 0xff, 0x00, 0x02, 0xff, 0xd0, 0x03, 0xff, 0xd9,
    ]);
    const s = splitScan(bytes);
    expect(s.segments).toHaveLength(2);
    expect(Array.from(s.segments[0])).toEqual([0x01, 0xff, 0x00, 0x02]);
    expect(Array.from(s.segments[1])).toEqual([0x03]);
  });
});

describe('flipBits', () => {
  it('10k flips on random bytes never create a new FF, never change index 0, the last index, or a byte after FF', () => {
    const rng = new Rng(42);
    const seg = new Uint8Array(512);
    for (let i = 0; i < seg.length; i++) seg[i] = rng.randrange(256);
    for (let i = 0; i < seg.length; i += 16) seg[i] = 0xff; // plant FFs so after-FF positions exist
    const before = Uint8Array.from(seg);
    flipBits(seg, rng, 10_000);
    let changed = 0;
    for (let i = 0; i < seg.length; i++) {
      if (seg[i] !== before[i]) {
        changed++;
        expect(i).not.toBe(0); // never index 0
        expect(i).not.toBe(seg.length - 1); // never the last index
        expect(before[i - 1]).not.toBe(0xff); // never a byte after FF
      }
      if (seg[i] === 0xff) expect(before[i]).toBe(0xff); // no new FF
    }
    expect(changed).toBeGreaterThan(0); // not vacuous
  });
});

describe('corrupt', () => {
  it('is deterministic per seed, differs from input, keeps header and marker list identical', () => {
    const a = corrupt(JPEG, new Rng(7), 0.7);
    const b = corrupt(JPEG, new Rng(7), 0.7);
    expect(eq(a, b)).toBe(true);
    expect(eq(a, JPEG)).toBe(false);
    const inS = splitScan(JPEG);
    const outS = splitScan(a);
    expect(eq(outS.header, inS.header)).toBe(true);
    expect(outS.markers).toHaveLength(inS.markers.length);
    for (let i = 0; i < outS.markers.length; i++) {
      expect(eq(outS.markers[i], inS.markers[i])).toBe(true);
    }
  });

  it('1000 seeds of corrupt+decode at intensity 1 never throw and keep 100×70', () => {
    for (let seed = 0; seed < 1000; seed++) {
      const img = decodeJpeg(corrupt(JPEG, new Rng(seed), 1));
      expect(img.width).toBe(100);
      expect(img.height).toBe(70);
    }
  });
});
