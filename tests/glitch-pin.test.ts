import { describe, expect, it } from 'vitest';
import { renderAll } from '../src/glitch/pipeline.ts';
import { DEFAULTS, MCU, type BrushRegion, type RectRegion, type Region, type Settings } from '../src/types.ts';
import { noisyImg } from './helpers.ts';

// Plan Task 1 Step 1: pin the glitch output on the untouched code. The literal
// hashes below were recorded before any analog work started; the whole 0.2
// effort must never move them.

const W = 320;
const H = 240;

const RECT: RectRegion = { id: 1, kind: 'rect', x: 40, y: 30, w: 120, h: 80 };

// a 4×3-block solid patch with its top-left block at (12, 8)
const BRUSH: BrushRegion = (() => {
  const cols = W / MCU; // 20
  const rows = H / MCU; // 15
  const blocks = new Uint8Array(cols * rows);
  for (let j = 8; j <= 10; j++) for (let i = 12; i <= 15; i++) blocks[j * cols + i] = 1;
  return { id: 2, kind: 'brush', blocks, cols, rows };
})();

/** FNV-1a 32-bit over the RGBA bytes, as a hex literal. */
function fnv1a(data: Uint8ClampedArray): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) {
    h ^= data[i];
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const REGIONS: Region[] = [RECT, BRUSH];

// seeds {1,2} × scale {1,2} × bleed {0,1}, everything else DEFAULTS
const PIN: { seed: number; scale: number; bleed: number }[] = [];
for (const seed of [1, 2]) for (const scale of [1, 2]) for (const bleed of [0, 1]) PIN.push({ seed, scale, bleed });

const pinSettings = (p: { seed: number; scale: number; bleed: number }): Settings => ({
  ...DEFAULTS,
  seed: p.seed,
  scale: p.scale,
  bleed: p.bleed,
});

// recorded 2026-11-30 on the pre-analog code (seed → scale → bleed order, as in PIN)
const PINNED = [
  '75276754', '40ed6643', '9f758eb9', 'b541fd23',
  '21386e29', '0ce78319', '65da0f07', '115dcbc4',
];

describe('glitch pin', () => {
  it('glitch output hash pin (recorded before the analog work; must never move)', () => {
    const hashes = PIN.map((p) => fnv1a(renderAll(noisyImg(W, H, 21), REGIONS, pinSettings(p)).image.data));
    expect(hashes).toEqual(PINNED);
  });

  it('technique missing = glitch: DEFAULTS minus technique equals the pinned glitch render', () => {
    const s = pinSettings(PIN[0]!);
    delete s.technique; // optional: a Settings literal without technique is a glitch render
    expect(fnv1a(renderAll(noisyImg(W, H, 21), REGIONS, s).image.data)).toBe(PINNED[0]);
  });
});
