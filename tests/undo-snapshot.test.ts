import { describe, expect, it } from 'vitest';
import { snapshot, type EditState } from '../src/ui/history.ts';
import { ANALOG_DEFAULTS, DEFAULTS, type BrushRegion, type RectRegion, type Settings } from '../src/types.ts';

const freshSettings = (): Settings => ({ ...DEFAULTS, analog: { ...ANALOG_DEFAULTS }, seed: 7 });

describe('snapshot', () => {
  it('deep-copies regions: later edits leave the snapshot alone', () => {
    const rect: RectRegion = { id: 1, kind: 'rect', x: 10, y: 20, w: 30, h: 40 };
    const brush: BrushRegion = { id: 2, kind: 'brush', blocks: new Uint8Array([0, 1, 0]), cols: 3, rows: 1 };
    const state: EditState = { regions: [rect, brush], settings: freshSettings(), nextId: 3, selected: 1 };
    const snap = snapshot(state, 'burn');

    rect.x = 999;
    brush.blocks[1] = 0;
    state.regions.push({ id: 9, kind: 'rect', x: 0, y: 0, w: 5, h: 5 });
    state.selected = null;

    expect(snap.regions).toHaveLength(2);
    expect(snap.regions[0]).toEqual({ id: 1, kind: 'rect', x: 10, y: 20, w: 30, h: 40 });
    expect((snap.regions[1] as BrushRegion).blocks).toEqual(new Uint8Array([0, 1, 0]));
    expect(snap.selected).toBe(1);
  });

  it('deep-copies settings and its analog object: slider writes leave the snapshot alone', () => {
    const state: EditState = { regions: [], settings: freshSettings(), nextId: 1, selected: null };
    const snap = snapshot(state, 'tear');
    state.settings.intensity = 0.2;
    state.settings.analog!.burnSize = 0.9;

    expect(snap.settings).not.toBe(state.settings);
    expect(snap.settings.intensity).toBe(DEFAULTS.intensity);
    expect(snap.settings.analog).not.toBe(state.settings.analog);
    expect(snap.settings.analog!.burnSize).toBe(ANALOG_DEFAULTS.burnSize);
    expect(snap.defaultEffect).toBe('tear');
  });
});
