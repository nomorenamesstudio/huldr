import { describe, expect, it } from 'vitest';
import { renderAll } from '../src/glitch/pipeline.ts';
import { glassCanvas } from '../src/analog/mirror/glass.ts';
import { noisyImg } from './helpers.ts';
import { ANALOG_DEFAULTS, DEFAULTS, type RectRegion, type Settings } from '../src/types.ts';

const W = 640, H = 480;
const BOX: RectRegion = { id: 1, kind: 'rect', x: 250, y: 200, w: 140, h: 50, analog: 'mirror' };
const S = (a: Partial<typeof ANALOG_DEFAULTS>): Settings => ({ ...DEFAULTS, technique: 'analog', seed: 3, analog: { ...ANALOG_DEFAULTS, ...a } });
const src = noisyImg(W, H, 5);
const darkCount = (s: Settings): number => {
  const d = renderAll(src, [BOX], s).image.data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i]! < 45 && d[i + 1]! < 40 && d[i + 2]! < 36) n++;
  return n;
};

describe('mirror glass', () => {
  it('reach 0 stays local, reach 1 reaches the photo edges', () => {
    const imp = [{ x: 320, y: 225, rx: 99, ry: 35, strength: 99 }];
    const near = glassCanvas(imp, 0, 2000, 2000), far = glassCanvas([{ ...imp[0]!, x: 1000, y: 1000 }], 1, 2000, 2000);
    expect(near.x1 - near.x0).toBeLessThan(700);
    expect(far).toEqual({ x0: 0, y0: 0, x1: 2000, y1: 2000 });
  });

  it('sanitize keeps material to plastic or glass', async () => {
    const { sanitizeAnalog } = await import('../src/analog/apply.ts');
    expect(sanitizeAnalog({ mirrorMaterial: 0.7 }).mirrorMaterial).toBe(1);
    expect(sanitizeAnalog({ mirrorMaterial: 'glass' }).mirrorMaterial).toBe(0);
  });

  it('more Missing shows more dark backing', () => {
    expect(darkCount(S({ mirrorMissing: 1 }))).toBeGreaterThan(darkCount(S({ mirrorMissing: 0 })) * 1.5);
  });

  it('glass moves the photo more than plastic outside the crush (same Reach)', () => {
    const diff = (material: number): number => {
      // smooth stripes: a small shift barely registers, a big one does
      const st = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
      for (let i = 0; i < W * H; i++) { const v = 128 + 100 * Math.sin(((i % W) + Math.floor(i / W)) / 20); st.data.set([v, v, v, 255], i * 4); }
      const d = renderAll(st, [BOX], S({ mirrorReach: 1, mirrorMaterial: material })).image.data;
      let t = 0;
      for (let y = 0; y < 120; y++) for (let x = 0; x < 640; x++) t += Math.abs(d[(y * W + x) * 4]! - st.data[(y * W + x) * 4]!);
      return t;
    };
    expect(diff(1)).toBeGreaterThan(diff(0) * 3);
  });

  it('at Reach 1 cracks run to all four photo edges', () => {
    const flat = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(100) };
    const d = renderAll(flat, [BOX], S({ mirrorReach: 1, mirrorMaterial: 1 })).image.data;
    // a crack (bright core or its shadow) within 6 px of each border; cracks glint, so allow a gap
    const marked = (x: number, y: number): boolean => Math.abs(d[(y * W + x) * 4]! - 100) > 12;
    const band = (xs: number[], ys: number[]): boolean => xs.some((x) => ys.some((y) => marked(x, y)));
    const all = (n: number): number[] => Array.from({ length: n }, (_, i) => i), edge = (n: number): number[] => [0, 1, 2, 3, 4, 5].map((i) => n - 1 - i);
    expect([band(all(W), [0, 1, 2, 3, 4, 5]), band(all(W), edge(H)), band([0, 1, 2, 3, 4, 5], all(H)), band(edge(W), all(H))]).toEqual([true, true, true, true]);
  });

  it('near max Missing whole panes fall out, far from the box', () => {
    const flat = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(150) };
    const farDark = (missing: number): number => {
      const d = renderAll(flat, [BOX], S({ mirrorReach: 1, mirrorMaterial: 1, mirrorMissing: missing })).image.data;
      let n = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
        if (Math.hypot(x - 320, y - 225) > 160 && d[(y * W + x) * 4]! < 50) n++;
      return n;
    };
    // no crack drawn over fallen-out glass: a crack over the dark backing would land between
    // backing (~30) and the grey glass (~150); only the holes' anti-aliased rims may
    const d = renderAll(flat, [BOX], S({ mirrorReach: 1, mirrorMaterial: 1, mirrorMissing: 1 })).image.data;
    let between = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i]! >= 40 && d[i]! < 100) between++;
    expect(between).toBeLessThan(300);
    expect(farDark(0.4)).toBe(0);
    expect(farDark(1)).toBeGreaterThan(1000);
  });
});

