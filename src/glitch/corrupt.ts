import type { Rng } from '../rng.ts';

export type Scan = {
  header: Uint8Array;
  segments: Uint8Array[];
  markers: Uint8Array[];
  trailer: Uint8Array;
};

/** Port of glitchcensor.py split_scan. Copies every piece, so mutating segments never touches the input. */
export function splitScan(jpeg: Uint8Array): Scan {
  let sos = -1;
  for (let i = 0; i < jpeg.length - 1; i++) {
    if (jpeg[i] === 0xff && jpeg[i + 1] === 0xda) {
      sos = i;
      break;
    }
  }
  if (sos < 0) throw new Error('no SOS marker');
  const seglen = (jpeg[sos + 2] << 8) | jpeg[sos + 3];
  const start = sos + 2 + seglen;
  const header = jpeg.slice(0, start);
  const segments: Uint8Array[] = [];
  const markers: Uint8Array[] = [];
  let cur = start;
  let i = start;
  while (i < jpeg.length - 1) {
    if (jpeg[i] === 0xff) {
      const nxt = jpeg[i + 1];
      if (nxt >= 0xd0 && nxt <= 0xd7) {
        segments.push(jpeg.slice(cur, i));
        markers.push(jpeg.slice(i, i + 2));
        i += 2;
        cur = i;
        continue;
      }
      if (nxt === 0xd9) {
        segments.push(jpeg.slice(cur, i));
        return { header, segments, markers, trailer: jpeg.slice(i) };
      }
      i += 2; // stuffed FF 00 or fill bytes
      continue;
    }
    i++;
  }
  throw new Error('no EOI marker');
}

/** header + seg0 + marker0 + … + trailer. */
export function joinScan(s: Scan): Uint8Array {
  let len = s.header.length + s.trailer.length;
  for (const seg of s.segments) len += seg.length;
  for (const m of s.markers) len += m.length;
  const out = new Uint8Array(len);
  let at = 0;
  out.set(s.header, at);
  at += s.header.length;
  for (let i = 0; i < s.segments.length; i++) {
    out.set(s.segments[i], at);
    at += s.segments[i].length;
    if (i < s.markers.length) {
      out.set(s.markers[i], at);
      at += s.markers[i].length;
    }
  }
  out.set(s.trailer, at);
  return out;
}

/** Port of glitchcensor.py flip_bits: in place, never touches index 0, the last
 * index, an 0xFF byte or the byte right after one, and never creates 0xFF. */
export function flipBits(seg: Uint8Array, rng: Rng, n: number): void {
  if (seg.length < 3) return;
  for (let k = 0; k < n; k++) {
    const p = 1 + rng.randrange(seg.length - 2); // [1, len-2]
    if (seg[p] === 0xff || seg[p - 1] === 0xff) continue;
    const v = seg[p] ^ (1 << rng.randrange(8));
    if (v !== 0xff) seg[p] = v;
  }
}

/** Port of glitchcensor.py corrupt: swap, smear, bit-rot the scan segments. */
export function corrupt(jpeg: Uint8Array, rng: Rng, intensity: number): Uint8Array {
  const s = splitScan(jpeg);
  const n = s.segments.length;
  for (let k = 0; k < Math.floor(n * 0.15 * intensity) + 1; k++) {
    // swap segments around
    const a = rng.randrange(n);
    const b = rng.randrange(n);
    const t = s.segments[a];
    s.segments[a] = s.segments[b];
    s.segments[b] = t;
  }
  for (let k = 0; k < Math.floor(n * 0.05 * intensity) + 1; k++) {
    // smear: repeat one segment, by value
    const a = rng.randrange(n);
    const m = rng.randint(2, 8);
    for (let d = 1; d < m; d++) {
      if (a + d < n) s.segments[a + d] = s.segments[a].slice();
    }
  }
  for (const seg of s.segments) {
    // bit rot
    if (rng.random() < 0.6 * intensity) flipBits(seg, rng, rng.randint(1, 4));
  }
  return joinScan(s);
}
