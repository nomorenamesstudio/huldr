import { describe, expect, it } from 'vitest';
import { encodeJpeg } from '../src/jpeg/encoder.ts';
import { smoothImg } from './helpers.ts';

const IMG = smoothImg(100, 70);

type Seg = { marker: number; start: number; payload: number };

/** Walk the marker segments from SOI up to and including SOS. */
function segments(j: Uint8Array): Seg[] {
  const segs: Seg[] = [{ marker: 0xd8, start: 0, payload: 2 }];
  let i = 2;
  for (;;) {
    if (j[i] !== 0xff) throw new Error(`expected marker at ${i}`);
    const m = j[i + 1];
    segs.push({ marker: m, start: i, payload: i + 2 });
    if (m === 0xda) return segs;
    i += 2 + ((j[i + 2] << 8) | j[i + 3]);
  }
}

function scanStart(j: Uint8Array, sos: Seg): number {
  const len = (j[sos.payload] << 8) | j[sos.payload + 1];
  return sos.start + 2 + len;
}

/** RST numbers (0..7) found in the entropy-coded scan data. */
function rstSeq(j: Uint8Array, from: number): number[] {
  const seq: number[] = [];
  for (let i = from; i < j.length - 1; i++) {
    if (j[i] === 0xff && j[i + 1] >= 0xd0 && j[i + 1] <= 0xd7) seq.push(j[i + 1] - 0xd0);
  }
  return seq;
}

describe('encodeJpeg', () => {
  it('starts FFD8, ends FFD9', () => {
    const j = encodeJpeg(IMG, { quality: 90, restartInterval: 1 });
    expect(j[0]).toBe(0xff);
    expect(j[1]).toBe(0xd8);
    expect(j[j.length - 2]).toBe(0xff);
    expect(j[j.length - 1]).toBe(0xd9);
  });

  it('has only APP0 JFIF: no FFE1..FFEF bytes before SOS', () => {
    const j = encodeJpeg(IMG, { quality: 90, restartInterval: 1 });
    const segs = segments(j);
    // SOI, APP0, DQT x2, SOF0, DHT x4, DRI, SOS
    expect(segs.map((s) => s.marker)).toEqual([
      0xd8, 0xe0, 0xdb, 0xdb, 0xc0, 0xc4, 0xc4, 0xc4, 0xc4, 0xdd, 0xda,
    ]);
    const start = scanStart(j, segs[segs.length - 1]);
    for (let i = 0; i < start; i++) {
      if (j[i] === 0xff) expect(j[i + 1] < 0xe1 || j[i + 1] > 0xef).toBe(true);
    }
    // the single APP0 is a 16-byte JFIF with no thumbnail
    const app0 = segs[1];
    expect((j[app0.payload] << 8) | j[app0.payload + 1]).toBe(16);
    expect(Array.from(j.slice(app0.payload + 2, app0.payload + 7))).toEqual([
      0x4a, 0x46, 0x49, 0x46, 0x00,
    ]);
  });

  it('writes DRI FF DD 00 04 00 01 when restartInterval=1', () => {
    const j = encodeJpeg(IMG, { quality: 90, restartInterval: 1 });
    const dri = segments(j).find((s) => s.marker === 0xdd);
    expect(dri).toBeDefined();
    const i = dri!.start;
    expect(Array.from(j.slice(i, i + 6))).toEqual([0xff, 0xdd, 0x00, 0x04, 0x00, 0x01]);
  });

  it('emits 34 RST markers for 7×5 MCUs, cycling D0..D7 in order', () => {
    const j = encodeJpeg(IMG, { quality: 90, restartInterval: 1 });
    const segs = segments(j);
    const seq = rstSeq(j, scanStart(j, segs[segs.length - 1]));
    expect(seq).toHaveLength(34);
    for (let k = 0; k < seq.length; k++) expect(seq[k]).toBe(k % 8);
  });

  it('no DRI and no RST when restartInterval is 0', () => {
    const j = encodeJpeg(IMG, { quality: 90, restartInterval: 0 });
    const segs = segments(j);
    expect(segs.map((s) => s.marker)).toEqual([
      0xd8, 0xe0, 0xdb, 0xdb, 0xc0, 0xc4, 0xc4, 0xc4, 0xc4, 0xda,
    ]);
    const start = scanStart(j, segs[segs.length - 1]);
    expect(rstSeq(j, start)).toEqual([]);
    // every FF in the scan is byte-stuffed, so no stray marker can appear
    for (let i = start; i < j.length - 2; i++) {
      if (j[i] === 0xff) expect(j[i + 1]).toBe(0x00);
    }
  });

  it('SOF0 says 100×70, 3 components, Y sampling 0x22, Cb/Cr 0x11', () => {
    const j = encodeJpeg(IMG, { quality: 90, restartInterval: 1 });
    const sof = segments(j).find((s) => s.marker === 0xc0)!;
    const p = sof.payload;
    expect((j[p] << 8) | j[p + 1]).toBe(17);
    expect(j[p + 2]).toBe(8); // precision
    expect((j[p + 3] << 8) | j[p + 4]).toBe(70); // height
    expect((j[p + 5] << 8) | j[p + 6]).toBe(100); // width
    expect(j[p + 7]).toBe(3); // components
    expect([j[p + 8], j[p + 9], j[p + 10]]).toEqual([1, 0x22, 0]);
    expect([j[p + 11], j[p + 12], j[p + 13]]).toEqual([2, 0x11, 1]);
    expect([j[p + 14], j[p + 15], j[p + 16]]).toEqual([3, 0x11, 1]);
  });
});

import { createHash } from 'node:crypto';
import { noisyImg as noisyGolden, smoothImg as smoothGolden } from './helpers.ts';

describe('streaming encoder (regression: iOS reloaded the page on Save)', () => {
  // hashes of the original whole-image encoder: the strip encoder must be byte-identical
  const GOLDEN: [string, () => ReturnType<typeof smoothGolden>, number, number, string][] = [
    ['smooth100x70', () => smoothGolden(100, 70), 90, 1, 'ca62894140af79c9ca66f44a0faa04db73f5c865af2df742ec1ea19823a3129d'],
    ['smooth100x70', () => smoothGolden(100, 70), 92, 0, '3fcc1a8ed74ef9e6d5cd6c5dfa2e5c4ff361bb920e70cab3994faf70cfac2e15'],
    ['noisy333x251', () => noisyGolden(333, 251, 7), 90, 1, 'aa55c5c73794f23bfe12bfc1effa828ac067cb7b7278103a7b79a00d71b4d437'],
    ['noisy333x251', () => noisyGolden(333, 251, 7), 80, 0, '45b391b89cdc54922c23a09b5c34f3405c2a3e006758808ce5fa995e6f7d6e94'],
    ['smooth1x1', () => smoothGolden(1, 1), 98, 0, '8873fc03d8e945063e5604a324884d31e9f39d3944b2406271368787c3bb5f34'],
    ['noisy17x33', () => noisyGolden(17, 33, 3), 70, 1, 'f26807ecd09944029bff4343427d52110c941cb2dc0d0d7c1a65fd2828c8f0c3'],
  ];
  for (const [name, make, q, ri, hash] of GOLDEN) {
    it(`${name} q${q} rst${ri} is byte-identical to the reference`, () => {
      expect(createHash('sha256').update(encodeJpeg(make(), { quality: q, restartInterval: ri })).digest('hex')).toBe(hash);
    });
  }

  it('never allocates a full-image float plane', () => {
    const Real = globalThis.Float64Array;
    let biggest = 0;
    globalThis.Float64Array = new Proxy(Real, {
      construct(target, args) {
        if (typeof args[0] === 'number') biggest = Math.max(biggest, args[0]);
        return Reflect.construct(target, args);
      },
    });
    try {
      encodeJpeg(smoothGolden(1000, 800), { quality: 90 });
    } finally {
      globalThis.Float64Array = Real;
    }
    expect(biggest).toBeLessThan(1000 * 16 * 2); // one 16-row strip, not 1000×800
  });
});
