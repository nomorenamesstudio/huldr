import type { RectLike } from './boxbar.ts';

const MARGIN = 8;
const GAP = 14;
const ARROW_MIN = 18;

/** Bubble placement next to its target: above if it fits (or below), clamped to the area, arrow over the target. */
export function tipPosition(
  target: RectLike,
  area: RectLike,
  tip: { w: number; h: number },
  prefer: 'above' | 'below',
): { x: number; y: number; side: 'above' | 'below'; arrowX: number } {
  const cx = target.x + target.w / 2;
  const x = Math.round(Math.max(area.x + MARGIN, Math.min(area.x + area.w - tip.w - MARGIN, cx - tip.w / 2)));
  const yAbove = target.y - tip.h - GAP;
  const yBelow = target.y + target.h + GAP;
  const fitsAbove = yAbove >= area.y + MARGIN;
  const fitsBelow = yBelow + tip.h <= area.y + area.h - MARGIN;
  const side = prefer === 'above' ? (fitsAbove || !fitsBelow ? 'above' : 'below') : fitsBelow || !fitsAbove ? 'below' : 'above';
  const arrowX = Math.round(Math.max(ARROW_MIN, Math.min(tip.w - ARROW_MIN, cx - x)));
  return { x, y: Math.round(side === 'above' ? yAbove : yBelow), side, arrowX };
}

export type Tip = { text: string; target(): HTMLElement | null; prefer: 'above' | 'below'; anchor?: 'center' };

const KEY = 'huldr.tipsSeen';
function seen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
function markSeen(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    /* private mode: they'll show again next time, that's fine */
  }
}

/** One-time tips that point at what they explain. start() is a no-op once they've been seen. */
export function mountTips(host: HTMLElement, tips: Tip[]): { start(): void; reflow(): void } {
  let i = -1;
  const el = document.createElement('div');
  el.className = 'tip';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  host.append(el);

  function place(): void {
    if (i < 0 || i >= tips.length) return;
    const t = tips[i];
    const target = t.target();
    const tr = target?.getBoundingClientRect();
    if (!target || !tr || tr.width === 0) {
      el.hidden = true; // target not visible right now (a sheet is open); try again on the next reflow
      return;
    }
    el.hidden = false;
    const hr = host.getBoundingClientRect();
    // targets inside the dock point from above the whole dock, so the tip never covers its drawer
    const dock = target.closest('.dock')?.getBoundingClientRect();
    const top = dock ? Math.min(tr.top, dock.top) : tr.top;
    const rect =
      t.anchor === 'center'
        ? { x: tr.left - hr.left + tr.width / 2 - 1, y: tr.top - hr.top + tr.height * 0.55, w: 2, h: 2 }
        : { x: tr.left - hr.left, y: top - hr.top, w: tr.width, h: tr.bottom - top };
    const p = tipPosition(rect, { x: 0, y: 0, w: hr.width, h: hr.height }, { w: el.offsetWidth, h: el.offsetHeight }, t.prefer);
    el.dataset.side = p.side;
    el.style.setProperty('--ax', `${p.arrowX}px`);
    el.style.transform = `translate(${p.x}px, ${p.y}px)`;
  }

  function show(): void {
    if (i >= tips.length) {
      el.hidden = true;
      markSeen();
      return;
    }
    el.innerHTML = `<div><b>Tip ${i + 1} of ${tips.length}</b><span></span></div><button type="button">Got it</button>`;
    el.querySelector('span')!.textContent = tips[i].text;
    el.querySelector('button')!.addEventListener('click', () => {
      i++;
      show();
    });
    place();
    requestAnimationFrame(place); // second pass once the bubble has its real size
  }

  return {
    start(): void {
      if (i >= 0 || seen()) return;
      i = 0;
      show();
    },
    reflow: place,
  };
}
