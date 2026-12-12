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

  it('more Missing shows more dark backing', () => {
    expect(darkCount(S({ mirrorMissing: 1 }))).toBeGreaterThan(darkCount(S({ mirrorMissing: 0 })) * 1.5);
  });

  it('glass moves the photo more than plastic outside the crush', () => {
    const diff = (reach: number): number => {
      const d = renderAll(src, [BOX], S({ mirrorReach: reach })).image.data;
      let t = 0;
      for (let y = 0; y < 120; y++) for (let x = 0; x < 640; x++) t += Math.abs(d[(y * W + x) * 4]! - src.data[(y * W + x) * 4]!);
      return t;
    };
    expect(diff(1)).toBeGreaterThan(diff(0) * 3);
  });
});
