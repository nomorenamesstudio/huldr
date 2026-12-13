import type { AnalogEffect, DigitalEffect } from '../types.ts';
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
  /** Re-roll is named after the technique's look: New glitch, New melt, or New burn / tear / scratch / shatter. */
  setMode(mode: BoxBarMode, effect?: AnalogEffect, digital?: DigitalEffect): void;
};

/** Floating bar on the selected box. Coordinates are host-local px. */
export function mountBoxBar(host: HTMLElement, opts: { onReroll(): void; onDelete(): void }): BoxBar {
  const el = document.createElement('div');
  el.className = 'boxbar';
  el.setAttribute('role', 'toolbar');
  el.setAttribute('aria-label', 'Selected box');
  el.hidden = true;
  el.dataset.mode = 'glitch';
  el.innerHTML = `<button type="button" data-a="reroll">${ICON.dice}<span>New glitch</span></button><button type="button" data-a="delete">${ICON.trash}<span>Delete</span></button>`;
  const reroll = el.querySelector<HTMLElement>('[data-a=reroll]')!;
  const rerollLabel = reroll.querySelector('span')!;
  let mode: BoxBarMode = 'glitch';
  let effect: AnalogEffect = 'burn';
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
    setMode(m, e, digital) {
      mode = m;
      effect = e ?? 'burn';
      el.dataset.mode = mode;
      el.classList.toggle('analog', mode === 'analog');
      rerollLabel.textContent = mode === 'analog' ? (effect === 'mirror' ? 'New shatter' : `New ${effect}`) : digital === 'melt' ? 'New melt' : 'New glitch';
      reroll.setAttribute('aria-label', rerollLabel.textContent);
      // widths changed; re-place on the selected box
      if (!el.hidden) place();
    },
  };
  return bar;
}
