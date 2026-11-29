/** Whether a downward drag should close a sheet: far enough, or a quick flick. */
export function shouldClose(dy: number, ms: number): boolean {
  return dy > 80 || (dy > 24 && dy / Math.max(1, ms) > 0.5);
}

/**
 * Drag a bottom sheet down by its header to close it. The sheet follows the
 * finger, then either closes or springs back. Only for phone layouts.
 */
export function dragToClose(sheet: HTMLElement, zone: HTMLElement, close: () => void, enabled: () => boolean): void {
  let start: { y: number; t: number; id: number } | null = null;
  zone.addEventListener('pointerdown', (e) => {
    if (!enabled() || (e.target as HTMLElement).closest('button, input')) return;
    start = { y: e.clientY, t: performance.now(), id: e.pointerId };
    zone.setPointerCapture(e.pointerId);
    sheet.style.transition = 'none';
  });
  zone.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.id) return;
    sheet.style.transform = `translateY(${Math.max(0, e.clientY - start.y)}px)`;
  });
  const end = (e: PointerEvent): void => {
    if (!start || e.pointerId !== start.id) return;
    const dy = e.clientY - start.y;
    const ms = performance.now() - start.t;
    start = null;
    sheet.style.transition = '';
    sheet.style.transform = '';
    if (e.type === 'pointerup' && shouldClose(dy, ms)) close();
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
}
