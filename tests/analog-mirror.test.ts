import { describe, expect, it } from 'vitest';
import { cloneImg } from '../src/img.ts';
import { cellSize } from '../src/glitch/erase.ts';
import { coreOf } from '../src/glitch/geometry.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { effectOf, sanitizeAnalog } from '../src/analog/apply.ts';
import { mergeTouching } from '../src/analog/merge.ts';
import { noisyImg, perturbCells } from './helpers.ts';
import { DEFAULTS, MCU, type Core, type RectRegion, type Settings } from '../src/types.ts';

const W = 320;
const H = 240;

const RECT: RectRegion = { id: 1, kind: 'rect', x: 60, y: 40, w: 100, h: 60 };

/** The erase's cell size for an analog core (fixed B = 16), as computed in erase.ts. */
function analogCell(c: Core): number {
  return cellSize(c.hide === null ? c.core : { x0: 0, y0: 0, x1: c.w, y1: c.h }, MCU);
}

describe('mirror plumbing', () => {
  it('sanitizeAnalog clamps mirror keys', () => {
    expect(sanitizeAnalog({ mirrorReach: 2, mirrorMissing: -1, mirrorShatter: NaN })).toMatchObject({
      mirrorReach: 1,
      mirrorMissing: 0,
      mirrorShatter: 0.5,
    });
  });

  it('effectOf keeps mirror', () => {
    expect(effectOf({ ...RECT, analog: 'mirror' })).toBe('mirror');
  });

  it('overlapping mirror boxes are not merged', () => {
    const a: RectRegion = { id: 1, kind: 'rect', x: 32, y: 32, w: 96, h: 96, analog: 'mirror' };
    const b: RectRegion = { id: 2, kind: 'rect', x: 96, y: 64, w: 96, h: 96, analog: 'mirror' };
    expect(mergeTouching([a, b], W, H)).toHaveLength(2);
  });

  it('burn + mirror boxes together: deterministic and detail-independent for both regions', () => {
    const burn: RectRegion = { id: 1, kind: 'rect', x: 16, y: 16, w: 64, h: 48, analog: 'burn' };
    const mirror: RectRegion = { id: 2, kind: 'rect', x: 200, y: 160, w: 80, h: 56, analog: 'mirror' };
    const s: Settings = { ...DEFAULTS, technique: 'analog', seed: 5 };
    const src = noisyImg(W, H, 7);

    const ref = renderAll(src, [burn, mirror], s);
    expect(renderAll(src, [burn, mirror], s).image.data, 'deterministic').toEqual(ref.image.data);

    for (const region of [burn, mirror]) {
      const core = coreOf(region, W, H, MCU)!;
      const perturbed = cloneImg(src);
      perturbCells(perturbed, core, analogCell(core));
      expect(renderAll(perturbed, [burn, mirror], s).image.data, `detail independence: ${region.analog}`).toEqual(
        ref.image.data,
      );
    }
  });
});
