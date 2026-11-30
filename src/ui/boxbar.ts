import type { AnalogEffect } from '../types.ts';
import { ICON } from './icons.ts';

export type RectLike = { x: number; y: number; w: number; h: number };
const MARGIN = 8;

/** Where the selected box's action bar goes: centred above, flipped below near the top, clamped to the area. */
export function placeBar(box: RectLike, bar: { w: number; h: number }, area: RectLike, gap = 12): { x: number; y: number; below: boolean } {
  const cx = box.x + box.w / 2;
  const x = Math.round(Math.max(area.x + MARGIN, Math.min(area.x + area.w - bar.w - MARGIN, cx - bar.w / 2)));
  const above = box.y - gap - bar.h;
  if (above >= area.y + MARGIN) return { x, y: Math.round(above), below: false };
  return { x, y: Math.round(box.y + box.h + gap), below: true };
}

export type BoxBarMode = 'glitch' | 'analog';

export type BoxBar = {
  show(box: RectLike | null): void;
  /** Glitch keeps today's bar; Analog adds Burn / Tear / Scratch and names re-roll after the effect. */
  setMode(mode: BoxBarMode, effect?: AnalogEffect): void;
};

const EFFECTS: readonly [AnalogEffect, string, string][] = [
  ['burn', 'Burn', ICON.flame],
  ['tear', 'Tear', ICON.tear],
  ['scratch', 'Scratch', ICON.scratch],
];

/** Floating bar on the selected box. Coordinates are host-local px. */
export function mountBoxBar(host: HTMLElement, opts: { onReroll(): void; onDelete(): void; onEffect(e: AnalogEffect): void }): BoxBar {
  const el = document.createElement('div');
  el.className = 'boxbar';
  el.setAttribute('role', 'toolbar');
  el.setAttribute('aria-label', 'Selected box');
  el.hidden = true;
  el.dataset.mode = 'glitch';
  el.innerHTML = `${EFFECTS.map(
    ([e, label, icon]) => `<button type="button" data-fx="${e}" aria-pressed="false" aria-label="${label}">${icon}<span>${label}</span></button>`,
  ).join('')}<button type="button" data-a="reroll">${ICON.dice}<span>New glitch</span></button><button type="button" data-a="delete">${ICON.trash}<span>Delete</span></button>`;
  const reroll = el.querySelector<HTMLElement>('[data-a=reroll]')!;
  const rerollLabel = reroll.querySelector('span')!;
  let mode: BoxBarMode = 'glitch';
  let effect: AnalogEffect = 'burn';
  for (const [e] of EFFECTS) el.querySelector(`[data-fx=${e}]`)!.addEventListener('click', () => opts.onEffect(e));
  reroll.addEventListener('click', opts.onReroll);
  el.querySelector('[data-a=delete]')!.addEventListener('click', opts.onDelete);
  // taps on the bar must not reach the photo's tool handlers
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  host.append(el);

  function place(): void {
    const p = placeBar(lastBox ?? { x: 0, y: 0, w: 0, h: 0 }, { w: el.offsetWidth, h: el.offsetHeight }, { x: 0, y: 0, w: host.clientWidth, h: host.clientHeight });
    el.style.transform = `translate(${p.x}px, ${p.y}px)`;
  }

  let lastBox: RectLike | null = null;
  const bar: BoxBar = {
    show(box) {
      lastBox = box;
      if (!box) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      place();
    },
    setMode(m, e) {
      mode = m;
      effect = e ?? 'burn';
      el.dataset.mode = mode;
      el.classList.toggle('analog', mode === 'analog');
      for (const [name] of EFFECTS) {
        const b = el.querySelector(`[data-fx=${name}]`)!;
        b.toggleAttribute('hidden', mode !== 'analog');
        b.setAttribute('aria-pressed', String(mode === 'analog' && name === effect));
      }
      rerollLabel.textContent = mode === 'analog' ? `New ${effect}` : 'New glitch';
      reroll.setAttribute('aria-label', rerollLabel.textContent);
      // widths changed; re-place on the selected box
      if (!el.hidden) place();
    },
  };
  return bar;
}
