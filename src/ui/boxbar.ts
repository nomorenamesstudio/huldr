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

export type BoxBar = { show(box: RectLike | null): void };

/** Floating "New glitch / Delete" bar that sits on the selected box. Coordinates are host-local px. */
export function mountBoxBar(host: HTMLElement, opts: { onReroll(): void; onDelete(): void }): BoxBar {
  const el = document.createElement('div');
  el.className = 'boxbar';
  el.setAttribute('role', 'toolbar');
  el.setAttribute('aria-label', 'Selected box');
  el.hidden = true;
  el.innerHTML = `<button type="button" data-a="reroll">${ICON.dice}<span>New glitch</span></button><button type="button" data-a="delete">${ICON.trash}<span>Delete</span></button>`;
  el.querySelector('[data-a=reroll]')!.addEventListener('click', opts.onReroll);
  el.querySelector('[data-a=delete]')!.addEventListener('click', opts.onDelete);
  // taps on the bar must not reach the photo's tool handlers
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  host.append(el);
  return {
    show(box) {
      if (!box) {
        el.hidden = true;
        return;
      }
      el.hidden = false;
      const p = placeBar(box, { w: el.offsetWidth, h: el.offsetHeight }, { x: 0, y: 0, w: host.clientWidth, h: host.clientHeight });
      el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    },
  };
}
