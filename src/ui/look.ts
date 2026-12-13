import { ANALOG_DEFAULTS, ASCII_DEFAULTS, blockScale, DEFAULTS, DITHER_DEFAULTS, MELT_DEFAULTS, type AnalogEffect, type AnalogSettings, type BlockSize, type DigitalEffect, type MeltSettings, type Settings } from '../types.ts';
import { ICON } from './icons.ts';
import { dragBodyToClose, dragToClose } from './sheetdrag.ts';

/** Keys of Settings a slider may write: number-valued only. */
export type NumericSettingKey = {
  [K in keyof Settings]-?: Settings[K] extends number ? K : never;
}[keyof Settings];

export type SliderSpec = { key: NumericSettingKey; label: string; min: number; max: number; step: number; default: number };

export const SLIDERS: SliderSpec[] = [
  { key: 'intensity', label: 'Glitch', min: 0.1, max: 1, step: 0.05, default: 0.7 },
  { key: 'bleed', label: 'Spill', min: 0, max: 2, step: 0.1, default: 1.0 },
  { key: 'jag', label: 'Ragged edge', min: 0, max: 5, step: 1, default: 2 },
];

export type AnalogSliderSpec = { key: keyof AnalogSettings; label: string; group: AnalogEffect; min: number; max: number; step: number; default: number };

/** The analog Effect segment's options, in display order. */
export const ANALOG_EFFECTS: readonly (readonly [AnalogEffect, string, string?])[] = [
  ['burn', 'Burn', ICON.flame],
  ['tear', 'Tear', ICON.tear],
  ['scratch', 'Scratch', ICON.scratch],
  ['mirror', 'Mirror', ICON.mirror],
];

/** Analog sliders: one value per effect shared by all boxes, 0..1 step 0.05, default 0.5 except Scratch Spread (0.35) and Mirror (0.2 / 0.15 / 0.5). */
export const ANALOG_SLIDERS: AnalogSliderSpec[] = [
  { key: 'burnSize', label: 'Spread', group: 'burn', min: 0, max: 1, step: 0.05, default: 0.5 },
  { key: 'burnRim', label: 'Rim', group: 'burn', min: 0, max: 1, step: 0.05, default: 0.5 },
  { key: 'tearRough', label: 'Roughness', group: 'tear', min: 0, max: 1, step: 0.05, default: 0.5 },
  { key: 'tearPaper', label: 'Paper', group: 'tear', min: 0, max: 1, step: 0.05, default: 0.5 },
  { key: 'scratchSpread', label: 'Spread', group: 'scratch', min: 0, max: 1, step: 0.05, default: 0.35 },
  { key: 'scratchViolence', label: 'Violence', group: 'scratch', min: 0, max: 1, step: 0.05, default: 0.5 },
  { key: 'scratchWidth', label: 'Stroke width', group: 'scratch', min: 0, max: 1, step: 0.05, default: 0.5 },
  { key: 'mirrorReach', label: 'Reach', group: 'mirror', min: 0, max: 1, step: 0.05, default: 0.2 },
  { key: 'mirrorMissing', label: 'Missing', group: 'mirror', min: 0, max: 1, step: 0.05, default: 0.15 },
  { key: 'mirrorShatter', label: 'Shatter', group: 'mirror', min: 0, max: 1, step: 0.05, default: 0.5 },
];

/** Melt sliders: one value per photo, 0..1 step 0.05. */
export const MELT_SLIDERS: { key: keyof MeltSettings; label: string; min: 0; max: 1; step: 0.05; default: number }[] = [
  { key: 'reach', label: 'Reach', min: 0, max: 1, step: 0.05, default: 0.35 },
  { key: 'drip', label: 'Drip', min: 0, max: 1, step: 0.05, default: 0.5 },
  { key: 'wobble', label: 'Wobble', min: 0, max: 1, step: 0.05, default: 0.3 },
  { key: 'taper', label: 'Taper', min: 0, max: 1, step: 0.05, default: 0 },
  { key: 'sort', label: 'Sort', min: 0, max: 1, step: 0.05, default: 0 },
];

/** The Digital Effect segment's options, in display order. */
export const DIGITAL_EFFECTS: readonly (readonly [DigitalEffect, string])[] = [
  ['glitch', 'Glitch'],
  ['melt', 'Melt'],
  ['dither', 'Dither'],
  ['ascii', 'ASCII'],
];

/** Dither sliders: one value per photo, 0..1 step 0.05. */
export const DITHER_SLIDERS: { key: 'size' | 'overflow' | 'shape' | 'ragged'; label: string; min: 0; max: 1; step: 0.05; default: number }[] = [
  { key: 'size', label: 'Size', min: 0, max: 1, step: 0.05, default: DITHER_DEFAULTS.size },
  { key: 'overflow', label: 'Overflow', min: 0, max: 1, step: 0.05, default: DITHER_DEFAULTS.overflow },
  { key: 'shape', label: 'Shape', min: 0, max: 1, step: 0.05, default: DITHER_DEFAULTS.shape },
  { key: 'ragged', label: 'Ragged', min: 0, max: 1, step: 0.05, default: DITHER_DEFAULTS.ragged },
];

/** ASCII sliders: one value per photo, 0..1 step 0.05. */
export const ASCII_SLIDERS: { key: 'size' | 'overflow' | 'shape' | 'ragged'; label: string; min: 0; max: 1; step: 0.05; default: number }[] = [
  { key: 'size', label: 'Size', min: 0, max: 1, step: 0.05, default: ASCII_DEFAULTS.size },
  { key: 'overflow', label: 'Overflow', min: 0, max: 1, step: 0.05, default: ASCII_DEFAULTS.overflow },
  { key: 'shape', label: 'Shape', min: 0, max: 1, step: 0.05, default: ASCII_DEFAULTS.shape },
  { key: 'ragged', label: 'Ragged', min: 0, max: 1, step: 0.05, default: ASCII_DEFAULTS.ragged },
];

/** One discrete row: the settings key it writes, its label and the options in display order. */
type SegRow<K extends string> = { key: K; label: string; items: readonly (readonly [string, string])[] };

export const DITHER_SEGS: readonly SegRow<'palette' | 'pattern'>[] = [
  { key: 'palette', label: 'Palette', items: [['bw', 'B&W'], ['4', '4 colours'], ['8', '8 colours']] },
  { key: 'pattern', label: 'Pattern', items: [['grid', 'Grid'], ['diffuse', 'Diffuse']] },
];

export const ASCII_SEGS: readonly SegRow<'ink' | 'ground' | 'chars'>[] = [
  { key: 'ink', label: 'Ink', items: [['light', 'Light'], ['colour', 'Colour']] },
  { key: 'ground', label: 'Ground', items: [['black', 'Black'], ['photo', 'Photo']] },
  { key: 'chars', label: 'Characters', items: [['symbols', 'Symbols'], ['numbers', 'Numbers'], ['binary', 'Binary'], ['kana', 'Kana']] },
];

/** Restore every per-photo Look setting to defaults; a fresh ANALOG copy is never shared. */
export function resetLook(s: Settings): void {
  Object.assign(s, { ...DEFAULTS, analog: { ...ANALOG_DEFAULTS }, melt: { ...MELT_DEFAULTS }, dither: { ...DITHER_DEFAULTS }, ascii: { ...ASCII_DEFAULTS }, seed: Math.floor(Math.random() * 2 ** 31) });
}

/** Clamp to [min,max] and snap to the step grid anchored at min. NaN falls back to the default. */
export function clampSetting(spec: Pick<SliderSpec, 'min' | 'max' | 'step' | 'default'>, v: number): number {
  if (Number.isNaN(v)) v = spec.default;
  const clamped = Math.min(spec.max, Math.max(spec.min, v));
  const d = (String(spec.step).split('.')[1] ?? '').length; // also kills float dust
  const snapped = spec.min + Math.round((clamped - spec.min) / spec.step) * spec.step;
  const rounded = Math.round(snapped * 10 ** d) / 10 ** d;
  return Math.min(spec.max, Math.max(spec.min, rounded));
}

export function spillLabel(bleed: number): string {
  if (bleed <= 0) return 'Off';
  if (bleed <= 0.5) return 'Low';
  if (bleed <= 1) return 'Medium';
  if (bleed <= 1.5) return 'High';
  return 'Max';
}

function valueText(key: NumericSettingKey, v: number): string {
  if (key === 'intensity') return `${Math.round(v * 100)}%`;
  if (key === 'bleed') return spillLabel(v);
  return String(v);
}

export type Look = { setImage(W: number, H: number): void; reset(): void; open(): void; close(): void; toggle(): void; isOpen(): boolean; sync(effect: AnalogEffect): void; el: HTMLElement };

/**
 * The Look controls: a bottom sheet on phones, a floating panel on computers
 * (same element; CSS decides). Writes into `s` and reports every change.
 */
export function mountLook(
  host: HTMLElement,
  s: Settings,
  opts: { onChange(final: boolean): void; onShuffleAll(): void; onOpenChange(open: boolean): void; onTechnique?(t: 'glitch' | 'analog'): void; onEffect?(e: AnalogEffect): void; onDigital?(e: DigitalEffect): void },
): Look {
  const scrim = document.createElement('div');
  scrim.className = 'scrim look-scrim';
  scrim.hidden = true;
  const el = document.createElement('section');
  el.className = 'sheet look';
  el.setAttribute('aria-labelledby', 'look-title');
  el.innerHTML = `
    <div class="drag-zone">
      <div class="grab" aria-hidden="true"></div>
      <div class="sheet-head"><h2 id="look-title">Look</h2><button type="button" class="icon-btn close" aria-label="Close Look">${ICON.close}</button></div>
    </div>
    <div class="rows"></div>`;
  host.append(scrim, el);
  const rows = el.querySelector('.rows')!;
  rows.addEventListener('scroll', () => rows.classList.toggle('scrolled', rows.scrollTop > 2), { passive: true });

  const row = (html: string): HTMLDivElement => {
    const r = document.createElement('div');
    r.className = 'row';
    r.innerHTML = html;
    rows.append(r);
    return r;
  };

  // optional so existing Settings literals still type-check; missing = glitch / ANALOG_DEFAULTS
  s.technique ??= 'glitch';
  s.digital ??= 'glitch';
  s.analog = { ...(s.analog ?? ANALOG_DEFAULTS) }; // own copy: slider writes never touch the shared default
  s.melt = { ...(s.melt ?? MELT_DEFAULTS) };
  s.dither = { ...(s.dither ?? DITHER_DEFAULTS) };
  s.ascii = { ...(s.ascii ?? ASCII_DEFAULTS) };

  const syncers: (() => void)[] = []; // re-read every control from `s` after a reset
  const glitchRows: HTMLElement[] = []; // Glitch effect only
  const meltRows: HTMLElement[] = []; // Melt effect only
  const ditherRows: HTMLElement[] = []; // Dither effect only
  const asciiRows: HTMLElement[] = []; // ASCII effect only
  const digitalFxRows: HTMLElement[] = []; // the Digital Effect row
  // shown under Analog; fx = the effects a row belongs to (null: every effect)
  const analogRows: { el: HTMLElement; fx: AnalogEffect[] | null }[] = [];
  let effect: AnalogEffect = 'burn'; // one effect for the whole photo (owner, 2026-11-30)

  function seg<T extends string>(label: string, items: readonly (readonly [T, string, string?])[], pick: (v: T) => void): { r: HTMLDivElement; set(v: T): void } {
    const r = row(`<div class="lab"><span>${label}</span><span class="val"></span></div><div class="seg" role="group" aria-label="${label}"></div>`);
    const g = r.querySelector('.seg')!;
    const btns = items.map(([v, text, icon]) => {
      const b = document.createElement('button');
      b.type = 'button';
      if (icon) b.innerHTML = `${icon}<span>${text}</span>`;
      else b.textContent = text;
      b.dataset.v = v;
      b.addEventListener('click', () => pick(v));
      g.append(b);
      return b;
    });
    return { r, set: (v) => btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v))) };
  }

  // Technique comes first: Digital is exactly today's panel, Analog swaps the rows
  function setModes(): void {
    const analog = s.technique === 'analog';
    const digital = s.digital ?? 'glitch';
    for (const r of glitchRows) r.hidden = analog || digital !== 'glitch';
    for (const r of digitalFxRows) r.hidden = analog;
    for (const r of meltRows) r.hidden = analog || digital !== 'melt';
    for (const r of ditherRows) r.hidden = analog || digital !== 'dither';
    for (const r of asciiRows) r.hidden = analog || digital !== 'ascii';
    for (const r of analogRows) r.el.hidden = !analog || (r.fx !== null && !r.fx.includes(effect));
  }
  const technique = seg('Technique', [['glitch', 'Digital', ICON.glitch], ['analog', 'Analog', ICON.analog]] as const, (v) => {
    s.technique = v;
    technique.set(v);
    setModes();
    opts.onTechnique?.(v);
    opts.onChange(true);
  });
  technique.set(s.technique ?? 'glitch');
  syncers.push(() => {
    technique.set(s.technique ?? 'glitch');
    setModes();
  });

  // Digital: the effect for every box, then only that effect's rows
  const digitalSeg = seg('Effect', DIGITAL_EFFECTS, (v) => {
    s.digital = v;
    digitalSeg.set(v);
    setModes();
    opts.onDigital?.(v);
    opts.onChange(true);
  });
  digitalSeg.set(s.digital ?? 'glitch');
  syncers.push(() => {
    digitalSeg.set(s.digital ?? 'glitch');
    setModes();
  });
  digitalFxRows.push(digitalSeg.r);

  // Analog: the effect for every box, then only that effect's settings
  const fxSeg = seg('Effect', ANALOG_EFFECTS, (v) => {
    effect = v;
    fxSeg.set(v);
    setModes();
    opts.onEffect?.(v);
  });
  fxSeg.set(effect);
  syncers.push(() => fxSeg.set(effect));
  analogRows.push({ el: fxSeg.r, fx: null });

  for (const spec of SLIDERS) {
    const id = `look-${spec.key}`;
    const hint = spec.key === 'bleed' ? '<p class="hint">How far streaks run out of the box.</p>' : '';
    const r = row(`<div class="lab"><label for="${id}">${spec.label}</label><span class="val"></span></div>
      <input type="range" id="${id}" min="${spec.min}" max="${spec.max}" step="${spec.step}">${hint}`);
    const input = r.querySelector('input')!;
    const val = r.querySelector('.val')!;
    input.value = String(s[spec.key]);
    val.textContent = valueText(spec.key, s[spec.key]);
    syncers.push(() => {
      input.value = String(s[spec.key]);
      val.textContent = valueText(spec.key, s[spec.key]);
    });
    const write = (final: boolean): void => {
      s[spec.key] = clampSetting(spec, Number(input.value));
      val.textContent = valueText(spec.key, s[spec.key]);
      opts.onChange(final);
    };
    input.addEventListener('input', () => write(false));
    input.addEventListener('change', () => write(true));
    glitchRows.push(r);
  }

  for (const spec of MELT_SLIDERS) {
    const id = `look-melt-${spec.key}`;
    const r = row(`<div class="lab"><label for="${id}">${spec.label}</label><span class="val"></span></div>
      <input type="range" id="${id}" min="${spec.min}" max="${spec.max}" step="${spec.step}">`);
    const input = r.querySelector('input')!;
    const val = r.querySelector('.val')!;
    const read = (): number => s.melt?.[spec.key] ?? spec.default;
    input.value = String(read());
    val.textContent = String(read());
    syncers.push(() => {
      input.value = String(read());
      val.textContent = String(read());
    });
    const write = (final: boolean): void => {
      (s.melt ??= { ...MELT_DEFAULTS })[spec.key] = clampSetting(spec, Number(input.value));
      val.textContent = String(read());
      opts.onChange(final);
    };
    input.addEventListener('input', () => write(false));
    input.addEventListener('change', () => write(true));
    meltRows.push(r);
  }

  for (const spec of DITHER_SLIDERS) {
    const id = `look-dither-${spec.key}`;
    const r = row(`<div class="lab"><label for="${id}">${spec.label}</label><span class="val"></span></div>
      <input type="range" id="${id}" min="${spec.min}" max="${spec.max}" step="${spec.step}">`);
    const input = r.querySelector('input')!;
    const val = r.querySelector('.val')!;
    const read = (): number => (s.dither ?? DITHER_DEFAULTS)[spec.key];
    input.value = String(read());
    val.textContent = String(read());
    syncers.push(() => {
      input.value = String(read());
      val.textContent = String(read());
    });
    const write = (final: boolean): void => {
      (s.dither ??= { ...DITHER_DEFAULTS })[spec.key] = clampSetting(spec, Number(input.value));
      val.textContent = String(read());
      opts.onChange(final);
    };
    input.addEventListener('input', () => write(false));
    input.addEventListener('change', () => write(true));
    ditherRows.push(r);
  }

  for (const spec of DITHER_SEGS) {
    const sg = seg(spec.label, spec.items, (v) => {
      Object.assign(s.dither ??= { ...DITHER_DEFAULTS }, { [spec.key]: v });
      sg.set(v);
      opts.onChange(true);
    });
    const read = (): string => (s.dither ?? DITHER_DEFAULTS)[spec.key];
    sg.set(read());
    syncers.push(() => sg.set(read()));
    ditherRows.push(sg.r);
  }

  for (const spec of ASCII_SLIDERS) {
    const id = `look-ascii-${spec.key}`;
    const r = row(`<div class="lab"><label for="${id}">${spec.label}</label><span class="val"></span></div>
      <input type="range" id="${id}" min="${spec.min}" max="${spec.max}" step="${spec.step}">`);
    const input = r.querySelector('input')!;
    const val = r.querySelector('.val')!;
    const read = (): number => (s.ascii ?? ASCII_DEFAULTS)[spec.key];
    input.value = String(read());
    val.textContent = String(read());
    syncers.push(() => {
      input.value = String(read());
      val.textContent = String(read());
    });
    const write = (final: boolean): void => {
      (s.ascii ??= { ...ASCII_DEFAULTS })[spec.key] = clampSetting(spec, Number(input.value));
      val.textContent = String(read());
      opts.onChange(final);
    };
    input.addEventListener('input', () => write(false));
    input.addEventListener('change', () => write(true));
    asciiRows.push(r);
  }

  for (const spec of ASCII_SEGS) {
    const sg = seg(spec.label, spec.items, (v) => {
      Object.assign(s.ascii ??= { ...ASCII_DEFAULTS }, { [spec.key]: v });
      sg.set(v);
      opts.onChange(true);
    });
    const read = (): string => (s.ascii ?? ASCII_DEFAULTS)[spec.key];
    sg.set(read());
    syncers.push(() => sg.set(read()));
    asciiRows.push(sg.r);
  }

  let W = 0;
  let H = 0;
  // S..XL are shares of the photo's long side (types.ts), so each size looks alike on any photo
  let blockSize: BlockSize = 'm';
  const block = seg('Block size', [['s', 'S'], ['m', 'M'], ['l', 'L'], ['xl', 'XL']] as const, (v) => {
    blockSize = v;
    syncBlock();
    opts.onChange(true);
  });
  function syncBlock(): void {
    if (W > 0) s.scale = blockScale(W, H, blockSize);
    block.set(blockSize);
  }
  /** Nearest size for a restored scale; an undo round-trips exactly because the seg only ever writes these four. */
  function sizeFromScale(sc: number): BlockSize {
    let best: BlockSize = 'm';
    let d = Infinity;
    for (const sz of ['s', 'm', 'l', 'xl'] as BlockSize[]) {
      const dd = Math.abs(blockScale(W, H, sz) - sc);
      if (dd < d) {
        d = dd;
        best = sz;
      }
    }
    return best;
  }
  syncBlock();
  glitchRows.push(block.r); // Melt always works in 16 px blocks, so Block size is a Glitch-only row

  const colour = seg('Colour', [['auto', 'Auto'], ['colour', 'Colour'], ['mono', 'Mono']] as const, (v) => {
    s.colour = v;
    colour.set(v);
    opts.onChange(true);
  });
  colour.set(s.colour);
  syncers.push(() => colour.set(s.colour));
  glitchRows.push(colour.r);

  const sw = row(`<div class="sw"><div><div class="lab"><span id="look-scr-l">Shuffle pixels</span></div><p class="hint">Extra scramble on top of the erase.</p></div>
    <button type="button" class="toggle" role="switch" aria-labelledby="look-scr-l"></button></div>`);
  const toggle = sw.querySelector<HTMLButtonElement>('.toggle')!;
  toggle.setAttribute('aria-checked', String(s.scramble));
  syncers.push(() => toggle.setAttribute('aria-checked', String(s.scramble)));
  toggle.addEventListener('click', () => {
    s.scramble = !s.scramble;
    toggle.setAttribute('aria-checked', String(s.scramble));
    opts.onChange(true);
  });
  glitchRows.push(sw);

  /* ---------- Analog rows (hidden under Glitch) ---------- */
  // s.analog is re-read everywhere: reset() swaps in a fresh copy
  // no Backdrop row: holes are always Dark (owner, 2026-11-30; 0.2 drops the engine option entirely)

  // Mirror material: glass panes shift a lot and crack hard, plastic barely moves
  const material = seg('Material', [['plastic', 'Plastic'], ['glass', 'Glass']] as const, (v) => {
    (s.analog ??= { ...ANALOG_DEFAULTS }).mirrorMaterial = v === 'glass' ? 1 : 0;
    material.set(v);
    opts.onChange(true);
  });
  const readMaterial = (): 'plastic' | 'glass' => (s.analog?.mirrorMaterial === 1 ? 'glass' : 'plastic');
  material.set(readMaterial());
  syncers.push(() => material.set(readMaterial()));
  analogRows.push({ el: material.r, fx: ['mirror'] });

  for (const spec of ANALOG_SLIDERS) {
    const id = `look-analog-${spec.key}`;
    const r = row(`<div class="lab"><label for="${id}">${spec.label}</label><span class="val"></span></div>
      <input type="range" id="${id}" min="${spec.min}" max="${spec.max}" step="${spec.step}">`);
    const input = r.querySelector('input')!;
    const val = r.querySelector('.val')!;
    const read = (): number => s.analog?.[spec.key] ?? spec.default;
    input.value = String(read());
    val.textContent = String(read());
    syncers.push(() => {
      input.value = String(read());
      val.textContent = String(read());
    });
    const write = (final: boolean): void => {
      (s.analog ??= { ...ANALOG_DEFAULTS })[spec.key] = clampSetting(spec, Number(input.value));
      val.textContent = String(read());
      opts.onChange(final);
    };
    input.addEventListener('input', () => write(false));
    input.addEventListener('change', () => write(true));
    analogRows.push({ el: r, fx: [spec.group] });
  }

  setModes();

  // the seed itself stays internal: people want "a different glitch", not a number
  const vr = row(`<div class="sw"><div class="lab"><span>Variation</span></div>
    <button type="button" class="btn ghost">${ICON.dice}<span>Re-roll</span></button></div>`);
  vr.querySelector('.btn')!.addEventListener('click', () => {
    s.seed = Math.floor(Math.random() * 2 ** 31);
    opts.onShuffleAll();
  });

  let isOpen = false;
  const setOpen = (on: boolean): void => {
    isOpen = on;
    el.classList.toggle('open', on);
    scrim.hidden = !on;
    // a modal sheet on phones (scrim behind it), a side panel next to the photo on computers
    const modal = matchMedia('(max-width: 899.5px)').matches;
    el.setAttribute('role', modal ? 'dialog' : 'region');
    if (modal) el.setAttribute('aria-modal', 'true');
    else el.removeAttribute('aria-modal');
    if (on && modal) el.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
    opts.onOpenChange(on);
  };
  el.querySelector('.close')!.addEventListener('click', () => setOpen(false));
  scrim.addEventListener('click', () => setOpen(false));
  // phone sheet: drag the header down to close
  const phone = (): boolean => matchMedia('(max-width: 899.5px)').matches;
  dragToClose(el, el.querySelector<HTMLElement>('.drag-zone')!, () => setOpen(false), phone);
  dragBodyToClose(el, rows as HTMLElement, () => setOpen(false), phone);
  window.addEventListener('keydown', (e) => {
    if (isOpen && e.key === 'Escape' && matchMedia('(max-width: 899.5px)').matches) setOpen(false);
  });

  return {
    el,
    reset() {
      // each photo starts from the defaults (the owner found carried-over settings confusing)
      resetLook(s); // fresh ANALOG_DEFAULTS copy, technique 'glitch', never a shared object
      blockSize = 'm';
      effect = 'burn';
      syncBlock();
      for (const f of syncers) f();
    },
    sync(e) {
      // undo/redo put `s` back; every control follows, the block size from s.scale
      effect = e;
      blockSize = sizeFromScale(s.scale);
      syncBlock();
      for (const f of syncers) f();
    },
    setImage(w, h) {
      W = w;
      H = h;
      syncBlock();
    },
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!isOpen),
    isOpen: () => isOpen,
  };
}
