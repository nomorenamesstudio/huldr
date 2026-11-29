import { describe, expect, it } from 'vitest';
import { clampSetting, SLIDERS, resolveScale, type SliderSpec } from '../src/ui/look.ts';
import { DEFAULTS } from '../src/types.ts';

const QUALITY_SPEC = { min: 70, max: 100, step: 1, default: 92 };
const byKey = (key: SliderSpec['key'] | 'quality'): Pick<SliderSpec, 'min' | 'max' | 'step' | 'default'> => {
  if (key === 'quality') return QUALITY_SPEC;
  const s = SLIDERS.find((c) => c.key === key);
  if (!s) throw new Error(`missing spec ${key}`);
  return s;
};

describe('SLIDERS', () => {
  it('has the three Look sliders with the brief ranges and plain labels', () => {
    expect(SLIDERS.map((s) => [s.key, s.label])).toEqual([['intensity', 'Glitch'], ['bleed', 'Spill'], ['jag', 'Ragged edge']]);
    expect(byKey('intensity')).toMatchObject({ min: 0.1, max: 1, step: 0.05, default: 0.7 });
    expect(byKey('bleed')).toMatchObject({ min: 0, max: 2, step: 0.1, default: 1.0 });
    expect(byKey('jag')).toMatchObject({ min: 0, max: 5, step: 1, default: 2 });
  });

  it('DEFAULTS values sit on each spec grid', () => {
    for (const key of ['intensity', 'bleed', 'jag'] as const) {
      expect(clampSetting(byKey(key), DEFAULTS[key])).toBe(DEFAULTS[key]);
    }
  });
});

describe('clampSetting', () => {
  it('clamps below min and above max', () => {
    expect(clampSetting(byKey('intensity'), -1)).toBe(0.1);
    expect(clampSetting(byKey('intensity'), 9)).toBe(1);
    expect(clampSetting(byKey('quality'), 10)).toBe(70);
    expect(clampSetting(byKey('quality'), 500)).toBe(100);
  });

  it('snaps to the step grid', () => {
    expect(clampSetting(byKey('intensity'), 0.53)).toBe(0.55);
    expect(clampSetting(byKey('intensity'), 0.56)).toBe(0.55);
    expect(clampSetting(byKey('bleed'), 0.26)).toBe(0.3);
    expect(clampSetting(byKey('bleed'), 0.24)).toBe(0.2);
  });

  it('jag never ends up non-integer', () => {
    const jag = byKey('jag');
    for (const v of [-100, -1.5, 0.5, 1.9, 2.5, 3.7, 99]) {
      expect(Number.isInteger(clampSetting(jag, v))).toBe(true);
    }
  });

  it('returns the default for NaN and clamps Infinity to max', () => {
    expect(clampSetting(byKey('jag'), NaN)).toBe(2);
    expect(clampSetting(byKey('jag'), Infinity)).toBe(5);
  });

  it('kills float dust from the step grid', () => {
    expect(clampSetting(byKey('bleed'), 0.30000000000000004)).toBe(0.3);
    expect(clampSetting(byKey('intensity'), 0.35000000000000003)).toBe(0.35);
  });
});

describe('resolveScale', () => {
  it('fixed modes pass straight through', () => {
    expect(resolveScale(1, 4032, 3024, 3)).toBe(1);
    expect(resolveScale(4, 0, 0, 2)).toBe(4);
  });

  it('Auto uses autoScale of the loaded image', () => {
    expect(resolveScale('auto', 4032, 3024, 1)).toBe(3);
    expect(resolveScale('auto', 400, 300, 2)).toBe(1);
  });

  it('Auto before any image keeps the current value', () => {
    expect(resolveScale('auto', 0, 0, 2)).toBe(2);
  });
});
