import { describe, expect, it } from 'vitest';
import { ANALOG_SLIDERS, clampSetting, resetLook, SLIDERS, type AnalogSliderSpec, type SliderSpec } from '../src/ui/look.ts';
import { ANALOG_DEFAULTS, DEFAULTS, type Settings } from '../src/types.ts';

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



describe('ANALOG_SLIDERS', () => {
  it('has the six sliders with plain labels and 0..1 ranges', () => {
    expect(ANALOG_SLIDERS.map((s) => [s.key, s.label, s.group])).toEqual([
      ['burnSize', 'Spread', 'burn'],
      ['burnRim', 'Rim', 'burn'],
      ['tearRough', 'Roughness', 'tear'],
      ['tearPaper', 'Paper', 'tear'],
      ['scratchSpread', 'Spread', 'scratch'],
      ['scratchViolence', 'Violence', 'scratch'],
      ['scratchWidth', 'Stroke width', 'scratch'],
    ]);
    for (const s of ANALOG_SLIDERS as AnalogSliderSpec[]) {
      expect(s).toMatchObject({ min: 0, max: 1, step: 0.05 });
      expect(ANALOG_DEFAULTS[s.key]).toBe(s.default); // Scratch Spread ships at 0.35, the rest at 0.5
    }
  });

  it('ANALOG_DEFAULTS values sit on each grid', () => {
    for (const spec of ANALOG_SLIDERS) {
      expect(clampSetting(spec, ANALOG_DEFAULTS[spec.key] ?? spec.default)).toBe(ANALOG_DEFAULTS[spec.key]);
    }
    expect(ANALOG_DEFAULTS.backdrop).toBe('dark');
  });
});

describe('resetLook', () => {
  it("restores technique 'glitch' and a fresh copy of ANALOG_DEFAULTS (not shared)", () => {
    const s: Settings = { ...DEFAULTS, technique: 'analog', analog: { ...ANALOG_DEFAULTS, backdrop: 'dark', burnSize: 1, scratchWidth: 0 } };
    resetLook(s);
    expect(s.technique).toBe('glitch');
    expect(s.analog).toEqual(ANALOG_DEFAULTS);
    expect(s.analog).not.toBe(ANALOG_DEFAULTS);
    // mutating the restored copy never pollutes ANALOG_DEFAULTS or a later reset
    s.analog!.burnSize = 0;
    s.analog!.backdrop = 'transparent';
    expect(ANALOG_DEFAULTS.burnSize).toBe(0.5);
    resetLook(s);
    expect(s.analog).toEqual(ANALOG_DEFAULTS);
  });
});
