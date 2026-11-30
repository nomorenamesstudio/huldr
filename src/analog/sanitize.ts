import { ANALOG_DEFAULTS, type AnalogEffect, type AnalogSettings, type Region } from '../types.ts';

/** Trust boundary: analog settings arrive over the worker protocol. Unknown
 *  backdrop -> 'dark' (the default), numbers clamped to [0,1], NaN/missing -> default. */
export function sanitizeAnalog(a: unknown): AnalogSettings {
  const o = a !== null && typeof a === 'object' ? (a as Record<string, unknown>) : {};
  const num = (key: keyof Omit<AnalogSettings, 'backdrop'>): number => {
    const v = o[key];
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : ANALOG_DEFAULTS[key] ?? 0.5;
  };
  return {
    backdrop: o.backdrop === 'white' || o.backdrop === 'transparent' ? o.backdrop : 'dark',
    burnSize: num('burnSize'),
    burnRim: num('burnRim'),
    tearRough: num('tearRough'),
    scratchViolence: num('scratchViolence'),
    scratchWidth: num('scratchWidth'),
    scratchSpread: num('scratchSpread'),
    tearPaper: num('tearPaper'),
  };
}

/** Trust boundary: a missing or unknown effect falls back to burn (design: State). */
export function effectOf(r: Region): AnalogEffect {
  return r.analog === 'tear' || r.analog === 'scratch' ? r.analog : 'burn';
}
