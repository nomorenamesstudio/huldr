import { describe, expect, it } from 'vitest';
import { assignEffects } from '../src/ui/effects.ts';
import type { BrushRegion, Region, RectRegion } from '../src/types.ts';

const rect = (id: number, analog?: Region['analog']): RectRegion => ({ id, kind: 'rect', x: 0, y: 0, w: 32, h: 32, analog });
const brush = (id: number, analog?: Region['analog']): BrushRegion => ({ id, kind: 'brush', blocks: new Uint8Array(4), cols: 2, rows: 2, analog });

describe('assignEffects', () => {
  it('fills only missing effects; never overwrites an existing pick', () => {
    const regs: Region[] = [rect(1), rect(2, 'tear'), brush(3, 'scratch'), brush(4)];
    assignEffects(regs, 'burn');
    expect(regs.map((r) => r.analog)).toEqual(['burn', 'tear', 'scratch', 'burn']);
  });

  it('switching glitch -> analog -> glitch -> analog keeps every pick', () => {
    const regs: Region[] = [rect(1), rect(2), brush(3)];
    // first switch to Analog: everything still missing gets the default
    assignEffects(regs, 'burn');
    expect(regs.map((r) => r.analog)).toEqual(['burn', 'burn', 'burn']);
    // user picks per box (works in Analog); switching back to Glitch changes nothing
    regs[0]!.analog = 'tear';
    regs[1]!.analog = 'scratch';
    // second switch to Analog with a different current default: picks are kept
    assignEffects(regs, 'scratch');
    expect(regs.map((r) => r.analog)).toEqual(['tear', 'scratch', 'burn']);
  });

  it('a new box made in Glitch mode gets an effect on the first switch', () => {
    const regs: Region[] = [rect(1, 'scratch'), rect(2)]; // rect(2) has no analog yet
    assignEffects(regs, 'tear');
    expect(regs[0]!.analog).toBe('scratch');
    expect(regs[1]!.analog).toBe('tear');
  });
});
