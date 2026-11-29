import { ICON } from './icons.ts';

export type DockTool = 'box' | 'paint' | 'erase' | 'eyes';
export type EyesOptions = { mode: 'band' | 'perEye'; brows: boolean };

export const BRUSH_MIN = 8;
export const BRUSH_MAX = 400;
export const BRUSH_DEFAULT = 48;

/** Which options drawer a tool brings with it (null = none, so no empty strip). */
export function drawerFor(t: DockTool): 'size' | 'eyes' | null {
  return t === 'paint' || t === 'erase' ? 'size' : t === 'eyes' ? 'eyes' : null;
}

export type Dock = {
  setTool(t: DockTool): void;
  setEyesBusy(b: boolean): void;
  setEyesAvailable(ok: boolean | null): void;
  eyesOptions(): EyesOptions;
  button(name: DockTool | 'look'): HTMLElement;
  el: HTMLElement;
};

const TOOLS: [DockTool | 'look', string][] = [
  ['box', 'Box'],
  ['paint', 'Paint'],
  ['erase', 'Erase'],
  ['eyes', 'Find eyes'],
  ['look', 'Look'],
];

/** The tool row plus its options drawer, which only exists while the active tool has options. */
export function mountDock(
  host: HTMLElement,
  opts: {
    onTool(t: DockTool): void;
    onLook(): void;
    onBrushSize(px: number): void;
    onEyesOptions(o: EyesOptions): void;
    onResize(): void;
  },
): Dock {
  const el = document.createElement('div');
  el.className = 'dock';
  el.innerHTML = `
    <div class="drawer" aria-hidden="true"><div class="drawer-in">
      <div class="d-size"><div class="lab"><label for="brush-size"></label><b class="val"></b></div>
        <input type="range" id="brush-size" min="${BRUSH_MIN}" max="${BRUSH_MAX}" step="1" value="${BRUSH_DEFAULT}"></div>
      <div class="d-eyes">
        <div class="seg" role="group" aria-label="Cover"><button type="button" data-m="band" aria-pressed="true">Both eyes</button><button type="button" data-m="perEye" aria-pressed="false">Each eye</button></div>
        <div class="sw brows"><span id="brows-l">Eyebrows</span><button type="button" class="toggle" role="switch" aria-checked="false" aria-labelledby="brows-l" aria-label="Include eyebrows"></button></div>
      </div>
    </div></div>
    <div class="tools" role="toolbar" aria-label="Tools"></div>`;
  host.append(el);

  const toolsEl = el.querySelector('.tools')!;
  const buttons = new Map<string, HTMLButtonElement>();
  for (const [t, label] of TOOLS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `tool tool-${t}`;
    b.innerHTML = `${ICON[t]}<span>${label}</span>`;
    if (t !== 'look') b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => (t === 'look' ? opts.onLook() : opts.onTool(t)));
    buttons.set(t, b);
    toolsEl.append(b);
  }

  const drawer = el.querySelector<HTMLElement>('.drawer')!;
  const drawerIn = el.querySelector<HTMLElement>('.drawer-in')!;
  drawerIn.inert = true;
  const sizeLab = el.querySelector<HTMLLabelElement>('.d-size label')!;
  const sizeVal = el.querySelector('.d-size .val')!;
  const size = el.querySelector<HTMLInputElement>('#brush-size')!;
  const showSize = (): void => {
    sizeVal.textContent = `${size.value} px`;
  };
  showSize();
  size.addEventListener('input', () => {
    showSize();
    opts.onBrushSize(Number(size.value));
  });

  const eyes: EyesOptions = { mode: 'band', brows: false };
  el.querySelectorAll<HTMLButtonElement>('[data-m]').forEach((b) =>
    b.addEventListener('click', () => {
      if (eyes.mode === b.dataset.m) return;
      eyes.mode = b.dataset.m as EyesOptions['mode'];
      el.querySelectorAll('[data-m]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      opts.onEyesOptions({ ...eyes });
    }),
  );
  const brows = el.querySelector<HTMLButtonElement>('.d-eyes .toggle')!;
  brows.addEventListener('click', () => {
    eyes.brows = !eyes.brows;
    brows.setAttribute('aria-checked', String(eyes.brows));
    opts.onEyesOptions({ ...eyes });
  });

  // let the photo area follow the dock's height as the drawer slides
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--dock-h', `${el.offsetHeight}px`);
    opts.onResize();
  }).observe(el);

  let eyesAvailable: boolean | null = null;
  let eyesBusy = false;
  const syncEyes = (): void => {
    const b = buttons.get('eyes')!;
    b.disabled = eyesBusy || eyesAvailable === false;
    b.setAttribute('aria-busy', String(eyesBusy));
    b.title = eyesAvailable === false ? 'Face finding isn’t available here' : '';
  };

  return {
    el,
    setTool(t) {
      for (const [name, b] of buttons) if (name !== 'look') b.setAttribute('aria-pressed', String(name === t));
      const d = drawerFor(t);
      drawer.dataset.show = d ?? '';
      drawer.setAttribute('aria-hidden', String(d === null));
      drawer.classList.toggle('on', d !== null);
      drawerIn.inert = d === null; // a closed drawer's controls must not be reachable with Tab
      if (d === 'size') sizeLab.textContent = t === 'erase' ? 'Erase size' : 'Paint size';
    },
    setEyesBusy(b) {
      eyesBusy = b;
      syncEyes();
    },
    setEyesAvailable(ok) {
      eyesAvailable = ok;
      syncEyes();
    },
    eyesOptions: () => ({ ...eyes }),
    button: (name) => buttons.get(name)!,
  };
}
