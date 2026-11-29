import { ICON } from './icons.ts';
import type { View } from './view.ts';

/** +/−/fit buttons (and a % readout on computers) over the photo. */
export function mountZoom(host: HTMLElement, view: View): { sync(): void } {
  const el = document.createElement('div');
  el.className = 'zoom';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', 'Zoom');
  el.innerHTML = `<button type="button" data-z="out" aria-label="Zoom out">${ICON.minus}</button><span class="pct" aria-live="off"></span><button type="button" data-z="in" aria-label="Zoom in">${ICON.plus}</button><button type="button" data-z="fit" aria-label="Fit to screen">${ICON.fit}</button>`;
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  host.append(el);
  const pct = el.querySelector('.pct')!;
  el.querySelector('[data-z=in]')!.addEventListener('click', () => view.zoomBy(1.25));
  el.querySelector('[data-z=out]')!.addEventListener('click', () => view.zoomBy(0.8));
  el.querySelector('[data-z=fit]')!.addEventListener('click', () => view.fit());
  return {
    sync() {
      pct.textContent = `${Math.round(view.zoomPercent())}%`;
    },
  };
}
