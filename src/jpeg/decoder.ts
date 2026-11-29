import { createImg, type Img } from '../img.ts';
import { ZIGZAG } from './tables.ts';

// cos((2x+1)*u*pi/16), row u, column x — same basis as the encoder's float DCT.
const COS = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  for (let x = 0; x < 8; x++) {
    COS[u * 8 + x] = Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  }
}
// Orthonormal DCT scaling factors, identical to the encoder's.
const F = new Float64Array([0.3535533905932738, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);

/** Entropy-bit reader: un-stuffs FF00, stops (without consuming) at any real marker. */
class Bits {
  /** marker byte that stopped the reads, -1 if none */
  marker = -1;
  /** data ran out before a marker was seen */
  end = false;
  private buf = 0;
  private cnt = 0;
  private pos: number;
  private readonly data: Uint8Array;

  constructor(data: Uint8Array, pos: number) {
    this.data = data;
    this.pos = pos;
  }

  /** n bits (1..16); -1 once a marker or the end of data stops the read. */
  receive(n: number): number {
    while (this.cnt < n) {
      if (this.pos + 1 >= this.data.length) {
        this.end = true;
        return -1;
      }
      const b = this.data[this.pos];
      if (b === 0xff) {
        const m = this.data[this.pos + 1];
        if (m !== 0x00) {
          this.marker = m;
          this.end = true;
          return -1;
        }
        this.pos += 2; // stuffed FF00: the 0xff is data
      } else {
        this.pos++;
      }
      this.buf = (this.buf << 8) | b;
      this.cnt += 8;
    }
    this.cnt -= n;
    const v = (this.buf >>> this.cnt) & ((1 << n) - 1);
    this.buf &= (1 << this.cnt) - 1;
    return v;
  }

  /** Drop sub-byte bits before an expected marker. */
  align(): void {
    this.buf = 0;
    this.cnt = 0;
  }

  /** Marker at the current byte boundary (skipping FF fill bytes), or -1. Consumes it. */
  readMarker(): number {
    for (;;) {
      if (this.pos + 1 >= this.data.length || this.data[this.pos] !== 0xff) return -1;
      const m = this.data[this.pos + 1];
      if (m === 0x00) return -1; // still entropy data
      if (m === 0xff) {
        this.pos++; // fill byte
        continue;
      }
      this.pos += 2;
      return m;
    }
  }

  /** Scan ahead to the next FF D0..D7 and resume there; false on EOI or end of data. */
  findRst(): boolean {
    let p = this.pos;
    while (p + 1 < this.data.length) {
      if (this.data[p] === 0xff) {
        const m = this.data[p + 1];
        if (m >= 0xd0 && m <= 0xd7) {
          this.pos = p + 2;
          this.marker = -1;
          this.end = false;
          this.buf = 0;
          this.cnt = 0;
          return true;
        }
        if (m === 0xd9) return false;
        p += 2; // stuffed FF00 or a stray marker: keep scanning
        continue;
      }
      p++;
    }
    return false;
  }
}

type HuffDec = { mincode: Int32Array; maxcode: Int32Array; valPtr: Int32Array; values: Uint8Array };

/** Canonical Huffman decode tables per T.81 F.2.2.3. */
function buildHuffDec(counts: Uint8Array, values: Uint8Array): HuffDec {
  const mincode = new Int32Array(17);
  const maxcode = new Int32Array(17).fill(-1);
  const valPtr = new Int32Array(17);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    const n = counts[len - 1];
    valPtr[len] = k;
    mincode[len] = code;
    k += n;
    code += n;
    if (n > 0) maxcode[len] = code - 1;
    code <<= 1;
  }
  return { mincode, maxcode, valPtr, values };
}

type SofComp = { id: number; h: number; v: number; tq: number; td: number; ta: number };

/** One scan component with its block grid and decoded pixel plane. */
type Comp = {
  h: number;
  v: number;
  qt: Float64Array; // natural order
  dc: HuffDec;
  ac: HuffDec;
  pred: number; // DC predictor
  bw: number; // blocks wide incl. MCU padding
  bh: number;
  pw: number; // plane row stride
  coef: Int16Array; // bw*bh*64, natural order per block
  plane: Uint8Array;
};

/**
 * Baseline Huffman (SOF0) JPEG decoder, sampling factors <= 2,
 * nearest-neighbour chroma upsampling, alpha 255. Tolerant scan: on an invalid
 * Huffman code, an AC index past 63, or a marker hit before an interval's MCUs
 * are done, the rest of that restart interval decodes as DC = the component's
 * current predictor with AC = 0 (flat colour, as libjpeg does) and decoding
 * resumes at the next FF D0..D7 (any RST number); on early EOI or end of data
 * the remaining MCUs are zero. Throws only on unusable headers, never inside
 * the scan.
 */
export function decodeJpeg(bytes: Uint8Array): Img {
  // ---------- headers ----------
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('not a JPEG');
  const qtTabs: (Float64Array | undefined)[] = [];
  const dcTabs: (HuffDec | undefined)[] = [];
  const acTabs: (HuffDec | undefined)[] = [];
  let W = 0;
  let H = 0;
  let sofComps: SofComp[] = [];
  let interval = 0;
  let scanStart = -1;
  let i = 2;
  while (scanStart < 0) {
    if (i + 1 >= bytes.length || bytes[i] !== 0xff) throw new Error('no SOS marker');
    const m = bytes[i + 1];
    if (m === 0xd9) throw new Error('no SOS marker');
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) {
      i += 2; // standalone marker
      continue;
    }
    if (i + 4 > bytes.length) throw new Error('truncated header');
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    const end = i + 2 + len;
    if (end > bytes.length) throw new Error('truncated header');
    const p = i + 4; // payload start: marker + length field
    if (m === 0xdb) {
      for (let q = p; q < end; ) {
        if (bytes[q] >> 4 !== 0) throw new Error('16-bit quant table not supported');
        const t = new Float64Array(64);
        for (let k = 0; k < 64; k++) t[ZIGZAG[k]] = bytes[q + 1 + k];
        qtTabs[bytes[q] & 15] = t;
        q += 65;
      }
    } else if (m === 0xc4) {
      for (let q = p; q < end; ) {
        const counts = bytes.slice(q + 1, q + 17);
        let n = 0;
        for (let c = 0; c < 16; c++) n += counts[c];
        const tabs = bytes[q] >> 4 === 0 ? dcTabs : acTabs;
        tabs[bytes[q] & 15] = buildHuffDec(counts, bytes.slice(q + 17, q + 17 + n));
        q += 17 + n;
      }
    } else if (m === 0xc0) {
      if (bytes[p] !== 8) throw new Error('unsupported precision');
      H = (bytes[p + 1] << 8) | bytes[p + 2];
      W = (bytes[p + 3] << 8) | bytes[p + 4];
      if (W === 0 || H === 0) throw new Error('zero image size');
      const nf = bytes[p + 5];
      if (nf !== 1 && nf !== 3) throw new Error('unsupported component count');
      sofComps = [];
      for (let c = 0; c < nf; c++) {
        const hv = bytes[p + 7 + c * 3];
        const sc: SofComp = {
          id: bytes[p + 6 + c * 3],
          h: hv >> 4,
          v: hv & 15,
          tq: bytes[p + 8 + c * 3],
          td: 0,
          ta: 0,
        };
        if (sc.h < 1 || sc.h > 2 || sc.v < 1 || sc.v > 2) throw new Error('unsupported sampling factors');
        sofComps.push(sc);
      }
    } else if (m === 0xc2) {
      throw new Error('progressive JPEG not supported');
    } else if (m >= 0xc0 && m <= 0xcf && m !== 0xc8) {
      throw new Error(`unsupported SOF marker 0x${m.toString(16)}`);
    } else if (m === 0xdd) {
      interval = (bytes[p] << 8) | bytes[p + 1];
    } else if (m === 0xda) {
      const ns = bytes[p];
      for (let s = 0; s < ns; s++) {
        const comp = sofComps.find((c) => c.id === bytes[p + 1 + s * 2]);
        if (!comp) throw new Error('SOS references unknown component');
        comp.td = bytes[p + 2 + s * 2] >> 4;
        comp.ta = bytes[p + 2 + s * 2] & 15;
      }
      scanStart = end;
    }
    // APPn, COM and anything else: skipped by length
    i = end;
  }
  if (sofComps.length === 0) throw new Error('no SOF0 marker');
  for (const c of sofComps) {
    if (!qtTabs[c.tq]) throw new Error(`missing quant table ${c.tq}`);
    if (!dcTabs[c.td] || !acTabs[c.ta]) throw new Error(`missing Huffman table for component ${c.id}`);
  }

  // ---------- geometry (JFIF: component order Y, Cb, Cr) ----------
  const maxH = Math.max(...sofComps.map((c) => c.h));
  const maxV = Math.max(...sofComps.map((c) => c.v));
  const mcusX = Math.ceil(W / (maxH * 8));
  const mcusY = Math.ceil(H / (maxV * 8));
  const total = mcusX * mcusY;
  const comps: Comp[] = sofComps.map((c) => {
    const bw = mcusX * c.h;
    const bh = mcusY * c.v;
    return {
      h: c.h,
      v: c.v,
      qt: qtTabs[c.tq]!,
      dc: dcTabs[c.td]!,
      ac: acTabs[c.ta]!,
      pred: 0,
      bw,
      bh,
      pw: bw * 8,
      coef: new Int16Array(bw * bh * 64),
      plane: new Uint8Array(bw * 8 * bh * 8),
    };
  });

  // ---------- scan (tolerant) ----------
  const r = new Bits(bytes, scanStart);

  function huffDecode(t: HuffDec): number {
    let code = r.receive(1);
    if (code < 0) return -1;
    let len = 1;
    while (code > t.maxcode[len]) {
      const bit = r.receive(1);
      if (bit < 0) return -1;
      code = (code << 1) | bit;
      if (++len > 16) return -1; // invalid code
    }
    return t.values[t.valPtr[len] + code - t.mincode[len]];
  }

  function decodeBlock(c: Comp, off: number): boolean {
    const s = huffDecode(c.dc);
    if (s < 0) return false;
    if (s > 0) {
      const bits = r.receive(s);
      if (bits < 0) return false;
      c.pred += bits < (1 << (s - 1)) ? bits - ((1 << s) - 1) : bits;
    }
    c.coef[off] = c.pred;
    let k = 1;
    while (k < 64) {
      const rs = huffDecode(c.ac);
      if (rs < 0) return false;
      const run = rs >> 4;
      const size = rs & 15;
      if (size === 0) {
        if (run !== 15) break; // EOB (or a reserved code: treat as EOB)
        k += 16;
        if (k > 63) return false;
        continue;
      }
      k += run;
      if (k > 63) return false; // AC index past 63
      const bits = r.receive(size);
      if (bits < 0) return false;
      c.coef[off + ZIGZAG[k]] = bits < (1 << (size - 1)) ? bits - ((1 << size) - 1) : bits;
      k++;
    }
    return true;
  }

  function decodeMcu(mcu: number): boolean {
    const mx = mcu % mcusX;
    const my = (mcu / mcusX) | 0;
    for (const c of comps) {
      for (let by = 0; by < c.v; by++) {
        const row = ((my * c.v + by) * c.bw + mx * c.h) * 64;
        for (let bx = 0; bx < c.h; bx++) {
          if (!decodeBlock(c, row + bx * 64)) return false;
        }
      }
    }
    return true;
  }

  function zeroMcus(from: number, to: number): void {
    for (let m = from; m < to; m++) {
      const mx = m % mcusX;
      const my = (m / mcusX) | 0;
      for (const c of comps) {
        for (let by = 0; by < c.v; by++) {
          const row = ((my * c.v + by) * c.bw + mx * c.h) * 64;
          c.coef.fill(0, row, row + c.h * 64);
          // spec §5.8: zeroed blocks keep the component colour like libjpeg:
          // DC = the current predictor (the last decoded DC), AC = 0
          for (let bx = 0; bx < c.h; bx++) c.coef[row + bx * 64] = c.pred;
        }
      }
    }
  }

  let mcu = 0;
  let inInt = 0; // MCUs decoded since the last RST (or start)
  while (mcu < total) {
    const limit = interval > 0 ? Math.min(total, mcu + interval - inInt) : total;
    let fault = false;
    while (mcu < limit) {
      if (!decodeMcu(mcu)) {
        fault = true;
        break;
      }
      mcu++;
      inInt++;
    }
    if (fault) {
      // invalid code / AC index past 63 / marker mid-interval:
      // flat-fill the rest of the interval at the predictor DC, resync at the next RST
      zeroMcus(mcu, limit);
      mcu = limit;
      inInt = 0;
      for (const c of comps) c.pred = 0;
      if (!r.findRst()) break;
      continue;
    }
    if (mcu >= total) break;
    r.align();
    const m = r.readMarker();
    if (m >= 0xd0 && m <= 0xd7) {
      inInt = 0;
      for (const c of comps) c.pred = 0;
    } else if (m === 0xd9) {
      break; // early EOI: the rest is zeroed below
    } else {
      // stray or missing marker: keep the decoded MCUs, resync ahead
      inInt = 0;
      for (const c of comps) c.pred = 0;
      if (!r.findRst()) break;
    }
  }
  zeroMcus(mcu, total); // early EOI / end of data / no RST to resync at

  // ---------- dequant, inverse DCT, planes ----------
  const t = new Float64Array(64);
  for (const c of comps) {
    for (let by = 0; by < c.bh; by++) {
      for (let bx = 0; bx < c.bw; bx++) {
        const off = (by * c.bw + bx) * 64;
        for (let v = 0; v < 8; v++) {
          for (let x = 0; x < 8; x++) {
            let sum = 0;
            for (let u = 0; u < 8; u++) {
              sum += c.coef[off + v * 8 + u] * c.qt[v * 8 + u] * F[u] * COS[u * 8 + x];
            }
            t[v * 8 + x] = sum;
          }
        }
        const po = by * 8 * c.pw + bx * 8;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            let sum = 0;
            for (let v = 0; v < 8; v++) sum += t[v * 8 + x] * F[v] * COS[v * 8 + y];
            const px = Math.round(sum) + 128;
            c.plane[po + y * c.pw + x] = px < 0 ? 0 : px > 255 ? 255 : px;
          }
        }
      }
    }
  }

  // ---------- color conversion (nearest-neighbour upsampling) ----------
  const img = createImg(W, H);
  const out = img.data;
  if (comps.length === 3) {
    const yC = comps[0];
    const cbC = comps[1];
    const crC = comps[2];
    for (let y = 0; y < H; y++) {
      const yRow = ((y * yC.v) / maxV | 0) * yC.pw;
      const cbRow = ((y * cbC.v) / maxV | 0) * cbC.pw;
      const crRow = ((y * crC.v) / maxV | 0) * crC.pw;
      for (let x = 0; x < W; x++) {
        const luma = yC.plane[yRow + ((x * yC.h) / maxH | 0)];
        const cbv = cbC.plane[cbRow + ((x * cbC.h) / maxH | 0)];
        const crv = crC.plane[crRow + ((x * crC.h) / maxH | 0)];
        const p = (y * W + x) * 4;
        out[p] = luma + 1.402 * (crv - 128);
        out[p + 1] = luma - 0.344136 * (cbv - 128) - 0.714136 * (crv - 128);
        out[p + 2] = luma + 1.772 * (cbv - 128);
      }
    }
  } else {
    const yC = comps[0];
    for (let y = 0; y < H; y++) {
      const row = ((y * yC.v) / maxV | 0) * yC.pw;
      for (let x = 0; x < W; x++) {
        const v = yC.plane[row + ((x * yC.h) / maxH | 0)];
        const p = (y * W + x) * 4;
        out[p] = v;
        out[p + 1] = v;
        out[p + 2] = v;
      }
    }
  }
  return img;
}
