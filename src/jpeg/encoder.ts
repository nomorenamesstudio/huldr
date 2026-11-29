import type { Img } from '../img.ts';
import {
  AC_CHROMA,
  AC_LUMA,
  DC_CHROMA,
  DC_LUMA,
  QUANT_CHROMA,
  QUANT_LUMA,
  ZIGZAG,
  type HuffTable,
} from './tables.ts';

/** Growing byte buffer with JPEG bit accumulation, byte stuffing and markers. */
class Writer {
  private buf: Uint8Array;
  private len = 0;
  private acc = 0;
  private nbits = 0;

  constructor(capacity: number) {
    this.buf = new Uint8Array(capacity);
  }

  private ensure(n: number): void {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const bigger = new Uint8Array(cap);
    bigger.set(this.buf.subarray(0, this.len));
    this.buf = bigger;
  }

  /** Raw byte: header segments and markers (never bit-stuffed). */
  byte(b: number): void {
    this.ensure(1);
    this.buf[this.len++] = b;
  }

  u16(v: number): void {
    this.byte(v >> 8);
    this.byte(v & 0xff);
  }

  marker(m: number): void {
    this.byte(0xff);
    this.byte(m);
  }

  /** Entropy byte: every 0xff gets a stuffed 0x00 after it. */
  private stuffed(b: number): void {
    this.ensure(2);
    this.buf[this.len++] = b;
    if (b === 0xff) this.buf[this.len++] = 0;
  }

  bits(value: number, count: number): void {
    this.acc = (this.acc << count) | value;
    this.nbits += count;
    while (this.nbits >= 8) {
      this.nbits -= 8;
      this.stuffed((this.acc >>> this.nbits) & 0xff);
    }
    this.acc &= (1 << this.nbits) - 1;
  }

  /** Pad the current byte with 1-bits, as required before every marker. */
  padOnes(): void {
    if (this.nbits === 0) return;
    const fill = 8 - this.nbits;
    this.stuffed(((this.acc << fill) | ((1 << fill) - 1)) & 0xff);
    this.acc = 0;
    this.nbits = 0;
  }

  bytes(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

type Codes = { codes: Int32Array; sizes: Uint8Array };

/** Canonical Huffman code assignment per T.81 F.2.2.3. */
function buildCodes(t: HuffTable): Codes {
  const codes = new Int32Array(256);
  const sizes = new Uint8Array(256);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < t.counts[len - 1]; i++) {
      codes[t.values[k]] = code;
      sizes[t.values[k]] = len;
      code++;
      k++;
    }
    code <<= 1;
  }
  return { codes, sizes };
}

/** Number of bits needed for |v| (0 -> 0). */
function category(v: number): number {
  let n = 0;
  let a = v < 0 ? -v : v;
  while (a > 0) {
    n++;
    a >>= 1;
  }
  return n;
}

/** IJG quality scaling: floor((t*scale+50)/100) clamped to 1..255. */
function quantEntry(t: number, scale: number): number {
  return Math.min(255, Math.max(1, Math.floor((t * scale + 50) / 100)));
}

// cos((2x+1)*u*pi/16), row u, column x — for the separable float DCT.
const COS = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  for (let x = 0; x < 8; x++) {
    COS[u * 8 + x] = Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  }
}

// Per-call scratch, reused across blocks (no reentrancy: encodeJpeg owns it).
const block = new Float64Array(64);
const tmp = new Float64Array(64);
const zz = new Int16Array(64);

/** Transform one 8×8 block into zigzag-ordered quantized coefficients. */
function forwardBlock(
  plane: Float64Array,
  pw: number,
  ox: number,
  oy: number,
  qt: Float64Array,
): void {
  let i = 0;
  for (let y = 0; y < 8; y++) {
    const row = (oy + y) * pw + ox;
    for (let x = 0; x < 8; x++) block[i++] = plane[row + x] - 128; // level shift
  }
  // rows
  for (let y = 0; y < 8; y++) {
    const off = y * 8;
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let x = 0; x < 8; x++) sum += block[off + x] * COS[u * 8 + x];
      tmp[off + u] = sum * (u === 0 ? 0.3535533905932738 : 0.5);
    }
  }
  // columns
  for (let x = 0; x < 8; x++) {
    for (let v = 0; v < 8; v++) {
      let sum = 0;
      for (let y = 0; y < 8; y++) sum += tmp[y * 8 + x] * COS[v * 8 + y];
      block[v * 8 + x] = sum * (v === 0 ? 0.3535533905932738 : 0.5);
    }
  }
  for (let k = 0; k < 64; k++) zz[k] = Math.round(block[ZIGZAG[k]] / qt[k]);
}

/** Entropy-code one block; returns the new DC predictor. */
function encodeBlock(
  w: Writer,
  huffDc: Codes,
  huffAc: Codes,
  plane: Float64Array,
  pw: number,
  ox: number,
  oy: number,
  qt: Float64Array,
  lastDc: number,
): number {
  forwardBlock(plane, pw, ox, oy, qt);

  // DC
  const dc = zz[0];
  const diff = dc - lastDc;
  const s = category(diff);
  w.bits(huffDc.codes[s], huffDc.sizes[s]);
  if (s > 0) w.bits(diff < 0 ? diff + (1 << s) - 1 : diff, s);

  // AC
  let end = 63;
  while (end > 0 && zz[end] === 0) end--;
  let run = 0;
  for (let k = 1; k <= end; k++) {
    const v = zz[k];
    if (v === 0) {
      run++;
      continue;
    }
    while (run > 15) {
      w.bits(huffAc.codes[0xf0], huffAc.sizes[0xf0]); // ZRL
      run -= 16;
    }
    const sz = category(v);
    const key = (run << 4) | sz;
    w.bits(huffAc.codes[key], huffAc.sizes[key]);
    w.bits(v < 0 ? v + (1 << sz) - 1 : v, sz);
    run = 0;
  }
  if (end < 63) w.bits(huffAc.codes[0], huffAc.sizes[0]); // EOB
  return dc;
}

function writeDqt(w: Writer, id: number, q: Float64Array): void {
  w.marker(0xdb);
  w.u16(67);
  w.byte(id);
  for (let k = 0; k < 64; k++) w.byte(q[k]); // already in zigzag order
}

function writeDht(w: Writer, tcTh: number, t: HuffTable): void {
  w.marker(0xc4);
  w.u16(2 + 1 + 16 + t.values.length);
  w.byte(tcTh);
  for (let i = 0; i < 16; i++) w.byte(t.counts[i]);
  for (const v of t.values) w.byte(v);
}

/**
 * Baseline JPEG encoder, 4:2:0, float DCT, standard Annex K tables.
 * restartInterval > 0 writes DRI and an RST marker after every interval
 * MCUs except after the last one.
 */
export function encodeJpeg(img: Img, opts: { quality: number; restartInterval?: number }): Uint8Array {
  const q = Math.min(100, Math.max(1, Math.round(opts.quality)));
  const scale = q < 50 ? Math.floor(5000 / q) : 200 - 2 * q;
  const interval = opts.restartInterval ?? 0;

  // IJG-scaled quant tables, kept in zigzag order (the DQT payload order)
  const qL = new Float64Array(64);
  const qC = new Float64Array(64);
  for (let k = 0; k < 64; k++) {
    qL[k] = quantEntry(QUANT_LUMA[ZIGZAG[k]], scale);
    qC[k] = quantEntry(QUANT_CHROMA[ZIGZAG[k]], scale);
  }

  // Work in strips of one MCU row (16 px): a whole-image float plane is ~340 MB on a
  // 12 MP photo, enough for iOS to kill the page. Same maths per pixel, so the
  // output is byte-identical to encoding the whole image at once.
  const cw = Math.ceil(img.width / 16) * 16;
  const ch = Math.ceil(img.height / 16) * 16;
  const cw2 = cw >> 1;
  const srcW = img.width;
  const srcH = img.height;
  const data = img.data;
  const yStrip = new Float64Array(cw * 16);
  const cbPix = new Float64Array(cw * 16);
  const crPix = new Float64Array(cw * 16);
  const cbStrip = new Float64Array(cw2 * 8);
  const crStrip = new Float64Array(cw2 * 8);

  /** Fill the strips for MCU row `my`: edge pixels replicated, RGB -> YCbCr (JFIF), 4:2:0 by 2x2 average. */
  function fillStrip(my: number): void {
    for (let ly = 0; ly < 16; ly++) {
      const py = my * 16 + ly;
      const sy = py < srcH ? py : srcH - 1;
      const srcRow = sy * srcW;
      const row = ly * cw;
      for (let px = 0; px < cw; px++) {
        const sx = px < srcW ? px : srcW - 1;
        const o = (srcRow + sx) * 4;
        const r = data[o];
        const g = data[o + 1];
        const b = data[o + 2];
        yStrip[row + px] = 0.299 * r + 0.587 * g + 0.114 * b;
        cbPix[row + px] = -0.168736 * r - 0.331264 * g + 0.5 * b + 128;
        crPix[row + px] = 0.5 * r - 0.418688 * g - 0.081312 * b + 128;
      }
    }
    for (let cy = 0; cy < 8; cy++) {
      const base = cy * 2 * cw;
      for (let cx = 0; cx < cw2; cx++) {
        const i0 = base + cx * 2;
        const i1 = i0 + 1;
        const i2 = i0 + cw;
        const i3 = i2 + 1;
        cbStrip[cy * cw2 + cx] = (cbPix[i0] + cbPix[i1] + cbPix[i2] + cbPix[i3]) * 0.25;
        crStrip[cy * cw2 + cx] = (crPix[i0] + crPix[i1] + crPix[i2] + crPix[i3]) * 0.25;
      }
    }
  }

  const dcY = buildCodes(DC_LUMA);
  const acY = buildCodes(AC_LUMA);
  const dcC = buildCodes(DC_CHROMA);
  const acC = buildCodes(AC_CHROMA);

  const w = new Writer(1 << 16);

  // SOI
  w.marker(0xd8);
  // APP0: 16-byte JFIF, no thumbnail
  w.marker(0xe0);
  w.u16(16);
  w.byte(0x4a);
  w.byte(0x46);
  w.byte(0x49);
  w.byte(0x46);
  w.byte(0x00);
  w.byte(0x01);
  w.byte(0x01); // version 1.1
  w.byte(0x00); // units: none
  w.u16(1);
  w.u16(1); // aspect 1:1
  w.byte(0x00);
  w.byte(0x00); // no thumbnail
  // DQT x2
  writeDqt(w, 0, qL);
  writeDqt(w, 1, qC);
  // SOF0: baseline, 4:2:0
  w.marker(0xc0);
  w.u16(17);
  w.byte(8);
  w.u16(img.height);
  w.u16(img.width);
  w.byte(3);
  w.byte(1);
  w.byte(0x22);
  w.byte(0);
  w.byte(2);
  w.byte(0x11);
  w.byte(1);
  w.byte(3);
  w.byte(0x11);
  w.byte(1);
  // DHT x4
  writeDht(w, 0x00, DC_LUMA);
  writeDht(w, 0x10, AC_LUMA);
  writeDht(w, 0x01, DC_CHROMA);
  writeDht(w, 0x11, AC_CHROMA);
  // DRI
  if (interval > 0) {
    w.marker(0xdd);
    w.u16(4);
    w.u16(interval);
  }
  // SOS
  w.marker(0xda);
  w.u16(12);
  w.byte(3);
  w.byte(1);
  w.byte(0x00);
  w.byte(2);
  w.byte(0x11);
  w.byte(3);
  w.byte(0x11);
  w.byte(0); // Ss
  w.byte(63); // Se
  w.byte(0); // Ah/Al

  // Scan: 4 Y blocks + Cb + Cr per 16x16 MCU
  const mcusX = cw >> 4;
  const mcusY = ch >> 4;
  const totalMcus = mcusX * mcusY;
  let lastY = 0;
  let lastCb = 0;
  let lastCr = 0;
  let done = 0;
  let rst = 0;
  for (let my = 0; my < mcusY; my++) {
    fillStrip(my);
    for (let mx = 0; mx < mcusX; mx++) {
      const ox = mx << 4;
      lastY = encodeBlock(w, dcY, acY, yStrip, cw, ox, 0, qL, lastY);
      lastY = encodeBlock(w, dcY, acY, yStrip, cw, ox + 8, 0, qL, lastY);
      lastY = encodeBlock(w, dcY, acY, yStrip, cw, ox, 8, qL, lastY);
      lastY = encodeBlock(w, dcY, acY, yStrip, cw, ox + 8, 8, qL, lastY);
      lastCb = encodeBlock(w, dcC, acC, cbStrip, cw2, ox >> 1, 0, qC, lastCb);
      lastCr = encodeBlock(w, dcC, acC, crStrip, cw2, ox >> 1, 0, qC, lastCr);
      done++;
      if (interval > 0 && done % interval === 0 && done < totalMcus) {
        w.padOnes();
        w.marker(0xd0 + (rst % 8));
        rst++;
        lastY = 0;
        lastCb = 0;
        lastCr = 0;
      }
    }
  }
  w.padOnes();
  w.marker(0xd9); // EOI
  return w.bytes();
}
