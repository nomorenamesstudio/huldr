import { describe, expect, it } from 'vitest';
import { ANALOG_EFFECTS, ANALOG_SLIDERS, ASCII_SEGS, ASCII_SLIDERS, clampSetting, DIGITAL_EFFECTS, DITHER_SEGS, DITHER_SLIDERS, MELT_SLIDERS, resetLook, SLIDERS, type AnalogSliderSpec, type SliderSpec } from '../src/ui/look.ts';
import { ANALOG_DEFAULTS, ASCII_DEFAULTS, DEFAULTS, DITHER_DEFAULTS, MELT_DEFAULTS, type Settings } from '../src/types.ts';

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
  it('has the sliders with plain labels and 0..1 ranges', () => {
    expect(ANALOG_SLIDERS.map((s) => [s.key, s.label, s.group])).toEqual([
      ['burnSize', 'Spread', 'burn'],
      ['burnRim', 'Rim', 'burn'],
      ['tearRough', 'Roughness', 'tear'],
      ['tearPaper', 'Paper', 'tear'],
      ['scratchSpread', 'Spread', 'scratch'],
      ['scratchViolence', 'Violence', 'scratch'],
      ['scratchWidth', 'Stroke width', 'scratch'],
      ['mirrorReach', 'Reach', 'mirror'],
      ['mirrorMissing', 'Missing', 'mirror'],
      ['mirrorShatter', 'Shatter', 'mirror'],
    ]);
    for (const s of ANALOG_SLIDERS as AnalogSliderSpec[]) {
      expect(s).toMatchObject({ min: 0, max: 1, step: 0.05 });
      expect(ANALOG_DEFAULTS[s.key]).toBe(s.default); // Scratch Spread ships at 0.35, Mirror at 0.2 / 0.15 / 0.5, the rest at 0.5
    }
  });

  it('ANALOG_DEFAULTS values sit on each grid', () => {
    for (const spec of ANALOG_SLIDERS) {
      expect(clampSetting(spec, ANALOG_DEFAULTS[spec.key] ?? spec.default)).toBe(ANALOG_DEFAULTS[spec.key]);
    }
  });
});

describe('Mirror in Look', () => {
  it('the Effect segment has four options, Mirror last', () => {
    expect(ANALOG_EFFECTS.map(([v, text]) => [v, text])).toEqual([
      ['burn', 'Burn'],
      ['tear', 'Tear'],
      ['scratch', 'Scratch'],
      ['mirror', 'Mirror'],
    ]);
  });

  it('selecting Mirror shows exactly Reach, Missing and Shatter, in that order', () => {
    expect(ANALOG_SLIDERS.filter((s) => s.group === 'mirror').map((s) => s.label)).toEqual(['Reach', 'Missing', 'Shatter']);
  });

  it('mirror sliders default to 0.2, 0.15 and 0.5', () => {
    expect(ANALOG_SLIDERS.filter((s) => s.group === 'mirror').map((s) => s.default)).toEqual([0.2, 0.15, 0.5]);
    expect([ANALOG_DEFAULTS.mirrorReach, ANALOG_DEFAULTS.mirrorMissing, ANALOG_DEFAULTS.mirrorShatter]).toEqual([0.2, 0.15, 0.5]);
  });

  it('clampSetting snaps a mirror spec to 0.05', () => {
    const reach = ANALOG_SLIDERS.find((s) => s.key === 'mirrorReach')!;
    expect(clampSetting(reach, 0.23)).toBe(0.25);
    expect(clampSetting(reach, 0.22)).toBe(0.2);
    expect(clampSetting(reach, -1)).toBe(0);
    expect(clampSetting(reach, 2)).toBe(1);
    expect(clampSetting(reach, NaN)).toBe(0.2);
  });
});

describe('Digital in Look', () => {
  it('the Digital Effect segment is Glitch, Melt, Dither then ASCII', () => {
    expect(DIGITAL_EFFECTS.map(([v, text]) => [v, text])).toEqual([
      ['glitch', 'Glitch'],
      ['melt', 'Melt'],
      ['dither', 'Dither'],
      ['ascii', 'ASCII'],
    ]);
  });

  it('Melt has Reach, Drip, Wobble, Taper and Sort sliders at 0..1 step 0.05', () => {
    expect(MELT_SLIDERS.map((s) => [s.key, s.label])).toEqual([
      ['reach', 'Reach'],
      ['drip', 'Drip'],
      ['wobble', 'Wobble'],
      ['taper', 'Taper'],
      ['sort', 'Sort'],
    ]);
    expect(MELT_SLIDERS.map((s) => s.default)).toEqual([0.35, 0.5, 0.3, 0, 0]);
    for (const s of MELT_SLIDERS) expect(s).toMatchObject({ min: 0, max: 1, step: 0.05 });
  });

  it('MELT_DEFAULTS values sit on each grid', () => {
    for (const spec of MELT_SLIDERS) {
      expect(clampSetting(spec, MELT_DEFAULTS[spec.key])).toBe(MELT_DEFAULTS[spec.key]);
    }
  });
});

describe('Dither in Look', () => {
  it('has Size, Overflow, Shape and Ragged sliders at 0..1 step 0.05', () => {
    expect(DITHER_SLIDERS.map((s) => [s.key, s.label])).toEqual([
      ['size', 'Size'],
      ['overflow', 'Overflow'],
      ['shape', 'Shape'],
      ['ragged', 'Ragged'],
    ]);
    expect(DITHER_SLIDERS.map((s) => s.default)).toEqual([DITHER_DEFAULTS.size, DITHER_DEFAULTS.overflow, DITHER_DEFAULTS.shape, DITHER_DEFAULTS.ragged]);
    for (const spec of DITHER_SLIDERS) expect(spec).toMatchObject({ min: 0, max: 1, step: 0.05 });
  });

  it('DITHER_DEFAULTS values sit on each grid', () => {
    for (const spec of DITHER_SLIDERS) {
      expect(clampSetting(spec, DITHER_DEFAULTS[spec.key])).toBe(DITHER_DEFAULTS[spec.key]);
    }
  });

  it('has Palette and Pattern segments with the design options', () => {
    expect(DITHER_SEGS.map((g) => [g.key, g.label])).toEqual([
      ['palette', 'Palette'],
      ['pattern', 'Pattern'],
    ]);
    expect(DITHER_SEGS[0].items).toEqual([
      ['bw', 'B&W'],
      ['4', '4 colours'],
      ['8', '8 colours'],
    ]);
    expect(DITHER_SEGS[1].items).toEqual([
      ['grid', 'Grid'],
      ['diffuse', 'Diffuse'],
    ]);
  });
});

describe('ASCII in Look', () => {
  it('has Size, Overflow, Shape and Ragged sliders at 0..1 step 0.05', () => {
    expect(ASCII_SLIDERS.map((s) => [s.key, s.label])).toEqual([
      ['size', 'Size'],
      ['overflow', 'Overflow'],
      ['shape', 'Shape'],
      ['ragged', 'Ragged'],
    ]);
    expect(ASCII_SLIDERS.map((s) => s.default)).toEqual([ASCII_DEFAULTS.size, ASCII_DEFAULTS.overflow, ASCII_DEFAULTS.shape, ASCII_DEFAULTS.ragged]);
    for (const spec of ASCII_SLIDERS) expect(spec).toMatchObject({ min: 0, max: 1, step: 0.05 });
  });

  it('ASCII_DEFAULTS values sit on each grid', () => {
    for (const spec of ASCII_SLIDERS) {
      expect(clampSetting(spec, ASCII_DEFAULTS[spec.key])).toBe(ASCII_DEFAULTS[spec.key]);
    }
  });

  it('has Ink, Ground and Characters segments with the design options', () => {
    expect(ASCII_SEGS.map((g) => [g.key, g.label])).toEqual([
      ['ink', 'Ink'],
      ['ground', 'Ground'],
      ['chars', 'Characters'],
    ]);
    expect(ASCII_SEGS[0].items).toEqual([
      ['light', 'Light'],
      ['colour', 'Colour'],
    ]);
    expect(ASCII_SEGS[1].items).toEqual([
      ['black', 'Black'],
      ['photo', 'Photo'],
    ]);
    expect(ASCII_SEGS[2].items).toEqual([
      ['symbols', 'Symbols'],
      ['numbers', 'Numbers'],
      ['binary', 'Binary'],
      ['kana', 'Kana'],
    ]);
  });
});

describe('resetLook', () => {
  it("restores technique 'glitch' and a fresh copy of ANALOG_DEFAULTS (not shared)", () => {
    const s: Settings = { ...DEFAULTS, technique: 'analog', analog: { ...ANALOG_DEFAULTS, burnSize: 1, scratchWidth: 0 } };
    resetLook(s);
    expect(s.technique).toBe('glitch');
    expect(s.analog).toEqual(ANALOG_DEFAULTS);
    expect(s.analog).not.toBe(ANALOG_DEFAULTS);
    // mutating the restored copy never pollutes ANALOG_DEFAULTS or a later reset
    s.analog!.burnSize = 0;
    s.analog!.tearPaper = 1;
    expect(ANALOG_DEFAULTS.burnSize).toBe(0.5);
    resetLook(s);
    expect(s.analog).toEqual(ANALOG_DEFAULTS);
  });

  it("restores digital 'glitch' and a fresh copy of MELT_DEFAULTS (not shared)", () => {
    const s: Settings = { ...DEFAULTS, digital: 'melt', melt: { reach: 1, drip: 0, wobble: 1, taper: 1, sort: 1 } };
    resetLook(s);
    expect(s.digital).toBe('glitch');
    expect(s.melt).toEqual(MELT_DEFAULTS);
    expect(s.melt).not.toBe(MELT_DEFAULTS);
    s.melt!.reach = 0;
    expect(MELT_DEFAULTS.reach).toBe(0.35);
  });

  it('gives fresh copies of DITHER_DEFAULTS and ASCII_DEFAULTS (not shared)', () => {
    const s: Settings = {
      ...DEFAULTS,
      digital: 'dither',
      dither: { ...DITHER_DEFAULTS, palette: '8', size: 1 },
      ascii: { ...ASCII_DEFAULTS, chars: 'kana', ink: 'colour' },
    };
    resetLook(s);
    expect(s.dither).toEqual(DITHER_DEFAULTS);
    expect(s.dither).not.toBe(DITHER_DEFAULTS);
    expect(s.ascii).toEqual(ASCII_DEFAULTS);
    expect(s.ascii).not.toBe(ASCII_DEFAULTS);
    // mutating the restored copies never pollutes the shared defaults
    s.dither!.palette = '8';
    s.ascii!.chars = 'binary';
    expect(DITHER_DEFAULTS.palette).toBe('bw');
    expect(ASCII_DEFAULTS.chars).toBe('symbols');
    resetLook(s);
    expect(s.dither).toEqual(DITHER_DEFAULTS);
    expect(s.ascii).toEqual(ASCII_DEFAULTS);
  });
});
