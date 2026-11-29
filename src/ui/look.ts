import { autoScale, DEFAULTS, type Settings } from '../types.ts';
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

/** Clamp to [min,max] and snap to the step grid anchored at min. NaN falls back to the default. */
export function clampSetting(spec: Pick<SliderSpec, 'min' | 'max' | 'step' | 'default'>, v: number): number {
  if (Number.isNaN(v)) v = spec.default;
  const clamped = Math.min(spec.max, Math.max(spec.min, v));
  const d = (String(spec.step).split('.')[1] ?? '').length; // also kills float dust
  const snapped = spec.min + Math.round((clamped - spec.min) / spec.step) * spec.step;
  const rounded = Math.round(snapped * 10 ** d) / 10 ** d;
  return Math.min(spec.max, Math.max(spec.min, rounded));
}

/** Block-size mode → integer settings.scale; Auto resolves per loaded image (spec §5.9). */
export function resolveScale(mode: 'auto' | number, W: number, H: number, current: number): number {
  return mode === 'auto' ? (W > 0 ? autoScale(W, H) : current) : mode;
}

export function spillLabel(bleed: number): string {
  if (bleed <= 0) return 'Off';
  if (bleed <= 0.5) return 'Low';
  if (bleed <= 1) return 'Medium';
  if (bleed <= 1.5) return 'High';
  return 'Max';
}

export function blockLabel(scale: number): string {
  return ['S', 'M', 'L', 'XL'][Math.max(1, Math.min(4, scale)) - 1];
}

function valueText(key: NumericSettingKey, v: number): string {
  if (key === 'intensity') return `${Math.round(v * 100)}%`;
  if (key === 'bleed') return spillLabel(v);
  return String(v);
}

export type Look = { setImage(W: number, H: number): void; reset(): void; open(): void; close(): void; toggle(): void; isOpen(): boolean; el: HTMLElement };

/**
 * The Look controls: a bottom sheet on phones, a floating panel on computers
 * (same element; CSS decides). Writes into `s` and reports every change.
 */
export function mountLook(
  host: HTMLElement,
  s: Settings,
  opts: { onChange(final: boolean): void; onShuffleAll(): void; onOpenChange(open: boolean): void },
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

  const syncers: (() => void)[] = []; // re-read every control from `s` after a reset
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
  }

  function seg<T extends string>(label: string, items: readonly [T, string][], pick: (v: T) => void): { r: HTMLDivElement; set(v: T): void } {
    const r = row(`<div class="lab"><span>${label}</span><span class="val"></span></div><div class="seg" role="group" aria-label="${label}"></div>`);
    const g = r.querySelector('.seg')!;
    const btns = items.map(([v, text]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.dataset.v = v;
      b.addEventListener('click', () => pick(v));
      g.append(b);
      return b;
    });
    return { r, set: (v) => btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v))) };
  }

  let W = 0;
  let H = 0;
  let blockMode: 'auto' | number = 'auto';
  const block = seg('Block size', [['auto', 'Auto'], ['1', 'S'], ['2', 'M'], ['3', 'L'], ['4', 'XL']] as const, (v) => {
    blockMode = v === 'auto' ? 'auto' : Number(v);
    syncBlock();
    opts.onChange(true);
  });
  const blockVal = block.r.querySelector('.val')!;
  function syncBlock(): void {
    s.scale = resolveScale(blockMode, W, H, s.scale);
    block.set(blockMode === 'auto' ? 'auto' : (String(blockMode) as '1'));
    blockVal.textContent = blockMode === 'auto' && W > 0 ? `Auto picked ${blockLabel(s.scale)}` : '';
  }
  syncBlock();

  const colour = seg('Colour', [['auto', 'Auto'], ['colour', 'Colour'], ['mono', 'Mono']] as const, (v) => {
    s.colour = v;
    colour.set(v);
    opts.onChange(true);
  });
  colour.set(s.colour);
  syncers.push(() => colour.set(s.colour));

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
      Object.assign(s, { ...DEFAULTS, seed: Math.floor(Math.random() * 2 ** 31) });
      blockMode = 'auto';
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
