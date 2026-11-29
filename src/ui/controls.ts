import type { Settings } from '../types.ts';
import { BRUSH_DEFAULT, BRUSH_MAX, BRUSH_MIN, type Tool } from './tools.ts';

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

/* ---- toolbar: Rect / Brush + brush size + eraser (shown when Brush is active) ---- */

export type ToolbarHandle = { setTool(t: Tool): void };

export function mountToolbar(
  host: HTMLElement,
  opts: {
    tool: Tool;
    onTool(t: Tool): void;
    onBrushSize(px: number): void;
    onEraser(on: boolean): void;
  },
): ToolbarHandle {
  host.replaceChildren();

  const group = document.createElement('div');
  group.className = 'toolbar';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Tools');

  const rectBtn = document.createElement('button');
  rectBtn.type = 'button';
  rectBtn.id = 'tool-rect';
  rectBtn.textContent = 'Rect';

  const brushBtn = document.createElement('button');
  brushBtn.type = 'button';
  brushBtn.id = 'tool-brush';
  brushBtn.textContent = 'Brush';

  group.append(rectBtn, brushBtn);

  const sizeInput = document.createElement('input');
  sizeInput.type = 'range';
  sizeInput.id = 'brush-size';
  sizeInput.min = String(BRUSH_MIN);
  sizeInput.max = String(BRUSH_MAX);
  sizeInput.step = '1';
  sizeInput.value = String(BRUSH_DEFAULT);
  const sizeLabel = document.createElement('label');
  sizeLabel.htmlFor = sizeInput.id;
  sizeLabel.textContent = 'Brush size';
  const sizeVal = document.createElement('output');
  sizeVal.htmlFor = sizeInput.id;
  sizeVal.className = 'ctl-val';
  sizeVal.textContent = sizeInput.value;
  const sizeTop = document.createElement('div');
  sizeTop.className = 'ctl-top';
  sizeTop.append(sizeLabel, sizeVal);
  const sizeRow = document.createElement('div');
  sizeRow.className = 'ctl';
  sizeRow.append(sizeTop, sizeInput);
  sizeInput.addEventListener('input', () => {
    sizeVal.textContent = sizeInput.value;
    opts.onBrushSize(sizeInput.valueAsNumber);
  });

  const eraser = document.createElement('input');
  eraser.type = 'checkbox';
  eraser.id = 'brush-eraser';
  const eraserLabel = document.createElement('label');
  eraserLabel.htmlFor = eraser.id;
  eraserLabel.textContent = 'Eraser';
  const eraserRow = document.createElement('div');
  eraserRow.className = 'ctl ctl-check';
  eraserRow.append(eraser, eraserLabel);
  eraser.addEventListener('change', () => opts.onEraser(eraser.checked));

  const brushOnly = document.createElement('div');
  brushOnly.className = 'brush-only';
  brushOnly.append(sizeRow, eraserRow);

  host.append(group, brushOnly);

  let tool = opts.tool;
  const sync = (): void => {
    rectBtn.setAttribute('aria-pressed', String(tool === 'rect'));
    brushBtn.setAttribute('aria-pressed', String(tool === 'brush'));
    brushOnly.hidden = tool !== 'brush';
  };
  rectBtn.addEventListener('click', () => {
    tool = 'rect';
    sync();
    opts.onTool('rect');
  });
  brushBtn.addEventListener('click', () => {
    tool = 'brush';
    sync();
    opts.onTool('brush');
  });
  sync();

  return {
    setTool(t: Tool): void {
      tool = t;
      sync();
    },
  };
}

/* ---- region panel (shown when a region is selected) ---- */

export function mountRegionPanel(host: HTMLElement, opts: { onDelete(): void; onReroll(): void }): void {
  host.replaceChildren();
  const del = document.createElement('button');
  del.type = 'button';
  del.id = 'region-delete';
  del.textContent = 'Delete';
  del.addEventListener('click', opts.onDelete);
  const reroll = document.createElement('button');
  reroll.type = 'button';
  reroll.id = 'region-reroll';
  reroll.textContent = '🎲 Re-roll this region';
  reroll.addEventListener('click', opts.onReroll);
  host.append(del, reroll);
}

/* ---- auto-detect eyes ---- */

export type DetectMode = 'band' | 'perEye';

export type AutoDetectHandle = {
  setAvailable(ok: boolean): void;
  setBusy(busy: boolean): void;
  mode(): DetectMode;
  brows(): boolean;
};

export function mountAutoDetect(host: HTMLElement, opts: { onDetect(): void }): AutoDetectHandle {
  host.replaceChildren();
  host.className = 'autodetect';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'detect-btn';
  btn.textContent = 'Auto-detect eyes';
  btn.disabled = true;
  btn.addEventListener('click', opts.onDetect);

  const modeLabel = document.createElement('label');
  modeLabel.htmlFor = 'detect-mode';
  modeLabel.textContent = 'Mode';
  const mode = document.createElement('select');
  mode.id = 'detect-mode';
  for (const [value, label] of [['band', 'Band'], ['perEye', 'Per eye']] as const) {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    mode.append(o);
  }

  const brows = document.createElement('input');
  brows.type = 'checkbox';
  brows.id = 'detect-brows';
  const browsLabel = document.createElement('label');
  browsLabel.htmlFor = brows.id;
  browsLabel.textContent = 'Include brows';
  const browsRow = document.createElement('div');
  browsRow.className = 'ctl ctl-check';
  browsRow.append(brows, browsLabel);

  host.append(btn, modeLabel, mode, browsRow);

  let available = false;
  let busy = false;
  const sync = (): void => {
    btn.disabled = !available || busy;
    btn.setAttribute('aria-busy', String(busy));
    btn.textContent = available ? 'Auto-detect eyes' : 'Auto-detect unavailable';
  };
  sync();

  return {
    setAvailable(ok: boolean): void {
      available = ok;
      sync();
    },
    setBusy(b: boolean): void {
      busy = b;
      sync();
    },
    mode: () => (mode.value === 'perEye' ? 'perEye' : 'band'),
    brows: () => brows.checked,
  };
}
