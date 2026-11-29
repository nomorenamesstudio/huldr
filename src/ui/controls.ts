import { autoScale, type Settings } from '../types.ts';
import { BRUSH_DEFAULT, BRUSH_MAX, BRUSH_MIN, type Tool } from './tools.ts';

/** Keys of Settings a slider may write: number-valued only ('scramble' is a checkbox, 'colour' a segmented control). */
export type NumericSettingKey = {
  [K in keyof Settings]-?: Settings[K] extends number ? K : never;
}[keyof Settings];

export type ControlSpec = {
  key: NumericSettingKey | 'quality';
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

/** Block-size mode → integer settings.scale; Auto resolves per loaded image (spec §5.9). */
export function resolveScale(mode: 'auto' | number, W: number, H: number, current: number): number {
  return mode === 'auto' ? (W > 0 ? autoScale(W, H) : current) : mode;
}

/** Mutually exclusive button group in the toolbar's visual language (aria-pressed). */
function segGroup(
  label: string,
  options: readonly { value: string; text: string }[],
  onPick: (value: string) => void,
): { el: HTMLDivElement; set(value: string): void } {
  const el = document.createElement('div');
  el.className = 'seg';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', label);
  const buttons = new Map<string, HTMLButtonElement>();
  for (const o of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = o.text;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => onPick(o.value));
    buttons.set(o.value, b);
    el.append(b);
  }
  return {
    el,
    set(value: string): void {
      for (const [v, b] of buttons) b.setAttribute('aria-pressed', String(v === value));
    },
  };
}

export type ControlsHandle = {
  /** New image loaded: re-resolve Auto block size in place (no render; a fresh image has no regions). */
  setImage(W: number, H: number): void;
};

/**
 * Sliders for CONTROL_SPECS, the Block size and Colour segmented controls, a
 * Scramble checkbox and the Seed row (number + 🎲). Mutates `s` in place and
 * reports via onChange(final: false while dragging a slider, true on release
 * or any segmented pick). Quality is not part of Settings; it reports through
 * onQuality instead.
 */
export function mountControls(
  host: HTMLElement,
  s: Settings,
  onChange: (s: Settings, final: boolean) => void,
  onQuality?: (q: number) => void,
): ControlsHandle {
  host.replaceChildren();

  /* Block size + Colour (spec §5.9/§5.10), both under Intensity/Bleed/Jag. */
  let imgW = 0;
  let imgH = 0;
  let blockMode: 'auto' | 1 | 2 | 3 | 4 = 'auto';
  const syncBlockVal = (): void => {
    blockVal.textContent =
      blockMode === 'auto' ? (imgW ? `Auto (${s.scale}×)` : 'Auto') : `${blockMode}×`;
  };

  const blockLabel = document.createElement('label');
  blockLabel.textContent = 'Block size';
  const blockVal = document.createElement('output');
  blockVal.className = 'ctl-val';
  blockVal.textContent = 'Auto';
  const blockTop = document.createElement('div');
  blockTop.className = 'ctl-top';
  blockTop.append(blockLabel, blockVal);
  const blockSeg = segGroup(
    'Block size',
    [
      { value: 'auto', text: 'Auto' },
      { value: '1', text: '1×' },
      { value: '2', text: '2×' },
      { value: '3', text: '3×' },
      { value: '4', text: '4×' },
    ],
    (v) => {
      blockMode = v === 'auto' ? 'auto' : (Number(v) as 1 | 2 | 3 | 4);
      s.scale = resolveScale(blockMode, imgW, imgH, s.scale);
      blockSeg.set(v);
      syncBlockVal();
      onChange(s, true); // a pick is discrete: render immediately
    },
  );
  blockSeg.set('auto');
  const blockRow = document.createElement('div');
  blockRow.className = 'ctl';
  blockRow.append(blockTop, blockSeg.el);

  const colourLabel = document.createElement('label');
  colourLabel.textContent = 'Colour';
  const colourTop = document.createElement('div');
  colourTop.className = 'ctl-top';
  colourTop.append(colourLabel);
  const colourSeg = segGroup(
    'Colour',
    [
      { value: 'auto', text: 'Auto' },
      { value: 'colour', text: 'Colour' },
      { value: 'mono', text: 'Mono' },
    ],
    (v) => {
      s.colour = v as Settings['colour']; // the values come from the list above
      colourSeg.set(v);
      onChange(s, true);
    },
  );
  colourSeg.set(s.colour);
  const colourRow = document.createElement('div');
  colourRow.className = 'ctl';
  colourRow.append(colourTop, colourSeg.el);

  for (const spec of CONTROL_SPECS) {
    const input = document.createElement('input');
    input.type = 'range';
    input.id = `ctl-${spec.key}`;
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step);
    input.value = String(
      spec.key === 'quality' ? spec.default : clampSetting(spec, s[spec.key]),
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
        // narrowed to the number-valued settings keys
        s[spec.key] = v;
        onChange(s, final);
      }
    };
    input.addEventListener('input', () => apply(false));
    input.addEventListener('change', () => apply(true));
    if (spec.key === 'jag') host.append(blockRow, colourRow); // both segmented controls sit under Jag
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

  return {
    setImage(W: number, H: number): void {
      imgW = W;
      imgH = H;
      if (blockMode === 'auto') s.scale = resolveScale('auto', W, H, s.scale);
      syncBlockVal();
    },
  };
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

export function mountAutoDetect(
  btnHost: HTMLElement,
  optsHost: HTMLElement,
  opts: { onDetect(): void },
): AutoDetectHandle {
  btnHost.replaceChildren();
  optsHost.replaceChildren();

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'detect-btn';
  btn.textContent = 'Auto-detect eyes';
  btn.disabled = true;
  btn.addEventListener('click', opts.onDetect);
  btnHost.append(btn);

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

  optsHost.append(modeLabel, mode, browsRow);

  // the collapsed mobile bar shows the short label; aria-label keeps the full state text
  const narrow = typeof matchMedia === 'function' ? matchMedia('(max-width: 719.5px)') : null;

  // 'unknown' until the first availability check: disabled, but the label
  // must not claim unavailability before detectAvailable() actually said so
  let checked = false;
  let available = false;
  let busy = false;
  const sync = (): void => {
    btn.disabled = busy || !available;
    btn.setAttribute('aria-busy', String(busy));
    const full = checked && !available ? 'Auto-detect unavailable' : 'Auto-detect eyes';
    if (narrow?.matches) {
      btn.textContent = 'Detect';
      btn.setAttribute('aria-label', full);
    } else {
      btn.textContent = full;
      btn.removeAttribute('aria-label');
    }
  };
  sync();
  narrow?.addEventListener('change', sync);

  return {
    setAvailable(ok: boolean): void {
      checked = true;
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
