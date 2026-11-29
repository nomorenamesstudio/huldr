import type { Settings } from '../types.ts';

export type ControlSpec = {
  key: keyof Settings | 'quality';
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
};

export const CONTROL_SPECS: ControlSpec[] = [
  { key: 'intensity', label: 'Intensity', min: 0.1, max: 1, step: 0.05, default: 0.7 },
  { key: 'bleed', label: 'Bleed', min: 0, max: 2, step: 0.1, default: 1.0 },
  { key: 'jag', label: 'Jag', min: 0, max: 5, step: 1, default: 2 },
  { key: 'quality', label: 'Export quality', min: 70, max: 100, step: 1, default: 92 },
];

/** Clamp to [min,max] and snap to the step grid anchored at min. NaN falls back to the default. */
export function clampSetting(spec: ControlSpec, v: number): number {
  if (Number.isNaN(v)) v = spec.default;
  const clamped = Math.min(spec.max, Math.max(spec.min, v));
  // Rounding to `step`'s decimal count also kills float dust (0.30000000000000004 → 0.3).
  const d = (String(spec.step).split('.')[1] ?? '').length;
  const snapped = spec.min + Math.round((clamped - spec.min) / spec.step) * spec.step;
  const rounded = Math.round(snapped * 10 ** d) / 10 ** d;
  return Math.min(spec.max, Math.max(spec.min, rounded));
}

/**
 * Sliders for CONTROL_SPECS, a Scramble checkbox and the Seed row (number + 🎲).
 * Mutates `s` in place and reports via onChange(final: false while dragging, true on release).
 * Quality is not part of Settings; it reports through onQuality instead.
 */
export function mountControls(
  host: HTMLElement,
  s: Settings,
  onChange: (s: Settings, final: boolean) => void,
  onQuality?: (q: number) => void,
): void {
  host.replaceChildren();

  for (const spec of CONTROL_SPECS) {
    const input = document.createElement('input');
    input.type = 'range';
    input.id = `ctl-${spec.key}`;
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step);
    input.value = String(
      spec.key === 'quality' ? spec.default : clampSetting(spec, s[spec.key] as number),
    );

    const label = document.createElement('label');
    label.htmlFor = input.id;
    label.textContent = spec.label;

    const val = document.createElement('output');
    val.htmlFor = input.id;
    val.className = 'ctl-val';
    val.textContent = input.value;

    const top = document.createElement('div');
    top.className = 'ctl-top';
    top.append(label, val);

    const row = document.createElement('div');
    row.className = 'ctl';
    row.append(top, input);
    host.append(row);

    const apply = (final: boolean) => {
      const v = clampSetting(spec, input.valueAsNumber);
      input.value = String(v);
      val.textContent = String(v);
      if (spec.key === 'quality') onQuality?.(v);
      else {
        // no spec lists 'scramble' (it is a checkbox), so every key left here is number-valued
        s[spec.key as Exclude<keyof Settings, 'scramble'>] = v;
        onChange(s, final);
      }
    };
    input.addEventListener('input', () => apply(false));
    input.addEventListener('change', () => apply(true));
  }

  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.id = 'ctl-scramble';
  cb.checked = s.scramble;
  const cbLabel = document.createElement('label');
  cbLabel.htmlFor = cb.id;
  cbLabel.textContent = 'Scramble';
  cb.addEventListener('change', () => {
    s.scramble = cb.checked;
    onChange(s, true);
  });
  const checkRow = document.createElement('div');
  checkRow.className = 'ctl ctl-check';
  checkRow.append(cb, cbLabel);
  host.append(checkRow);

  const num = document.createElement('input');
  num.type = 'number';
  num.id = 'ctl-seed';
  num.step = '1';
  num.value = String(s.seed);
  const seedLabel = document.createElement('label');
  seedLabel.htmlFor = num.id;
  seedLabel.textContent = 'Seed';
  const roll = document.createElement('button');
  roll.type = 'button';
  roll.id = 'ctl-seed-roll';
  roll.title = 'Random seed';
  roll.setAttribute('aria-label', 'Random seed');
  roll.textContent = '🎲';
  const setSeed = (v: number) => {
    s.seed = v;
    num.value = String(v);
    onChange(s, true);
  };
  roll.addEventListener('click', () => setSeed(Math.floor(Math.random() * 2 ** 31)));
  num.addEventListener('change', () => {
    const n = Math.trunc(num.valueAsNumber);
    if (Number.isFinite(n)) setSeed(n);
    else num.value = String(s.seed);
  });
  const seedRow = document.createElement('div');
  seedRow.className = 'ctl';
  const seedTop = document.createElement('div');
  seedTop.className = 'ctl-top';
  seedTop.append(seedLabel);
  const seedBody = document.createElement('div');
  seedBody.className = 'seed-row';
  seedBody.append(num, roll);
  seedRow.append(seedTop, seedBody);
  host.append(seedRow);
}
