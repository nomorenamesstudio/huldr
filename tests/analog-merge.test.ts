import { describe, expect, it } from 'vitest';
import { mergeTouching } from '../src/analog/merge.ts';
import { hidePixels } from '../src/analog/patches.ts';
import type { RectRegion } from '../src/types.ts';

const W = 320, H = 320;
const rect = (id: number, x: number, y: number, w: number, h: number, analog: RectRegion['analog'] = 'tear'): RectRegion => ({ id, kind: 'rect', x, y, w, h, analog });

describe('mergeTouching', () => {
  it('merges overlapping same-effect boxes into one region covering both', () => {
    const a = rect(1, 32, 32, 96, 96), b = rect(2, 96, 64, 96, 96);
    const out = mergeTouching([a, b], W, H);
    expect(out).toHaveLength(1);
    const m = hidePixels(out[0]!, W, H), ha = hidePixels(a, W, H), hb = hidePixels(b, W, H);
    for (let i = 0; i < m.length; i++) expect(m[i]).toBe(ha[i]! | hb[i]!);
  });
  it('merges boxes that only touch edge to edge or corner to corner', () => {
    expect(mergeTouching([rect(1, 0, 0, 32, 32), rect(2, 32, 0, 32, 32)], W, H)).toHaveLength(1);
    expect(mergeTouching([rect(1, 0, 0, 32, 32), rect(2, 32, 32, 32, 32)], W, H)).toHaveLength(1);
  });
  it('merges a chain (a-b, b-c) into one', () => {
    expect(mergeTouching([rect(1, 0, 0, 32, 32), rect(3, 64, 0, 32, 32), rect(2, 32, 0, 32, 32)], W, H)).toHaveLength(1);
  });
  it('keeps apart boxes and different effects separate, lone boxes untouched', () => {
    const a = rect(1, 0, 0, 32, 32), far = rect(2, 200, 200, 32, 32);
    const out = mergeTouching([a, far], W, H);
    expect(out).toEqual([a, far]);
    expect(mergeTouching([rect(1, 0, 0, 64, 64, 'burn'), rect(2, 32, 32, 64, 64, 'tear')], W, H)).toHaveLength(2);
  });
  it('joins Tear/Scratch boxes whose holes would run into each other, filling the gap', () => {
    const a = rect(1, 0, 0, 64, 64), b = rect(2, 80, 0, 64, 64); // one block (16 px) apart
    const out = mergeTouching([a, b], W, H);
    expect(out).toHaveLength(1);
    const m = hidePixels(out[0]!, W, H);
    expect(m[32 * W + 72]).toBe(1); // inside the gap
    expect(mergeTouching([a, rect(2, 200, 0, 64, 64)], W, H)).toHaveLength(2); // far apart
    expect(mergeTouching([{ ...a, analog: 'burn' }, { ...b, analog: 'burn' }], W, H)).toHaveLength(2); // Burn blends by itself
  });
});
