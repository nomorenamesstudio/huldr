/** A touch only becomes a sheet pull once it clearly heads down (not a wobble, not sideways). */
export function isPull(dx: number, dy: number): boolean {
  return dy > 10 && dy > Math.abs(dx) * 1.5;
}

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

/**
 * Pull down on a sheet's scrolling body to close it, but only while the body is
 * scrolled to the top; otherwise the gesture scrolls as usual. Touch events,
 * because pointer events get cancelled as soon as the browser starts scrolling.
 */
export function dragBodyToClose(sheet: HTMLElement, body: HTMLElement, close: () => void, enabled: () => boolean): void {
  let start: { x: number; y: number; t: number } | null = null;
  let dragging = false;
  body.addEventListener(
    'touchstart',
    (e) => {
      // controls keep their own gestures: never steal a slider, switch or button
      const onControl = (e.target as HTMLElement).closest('input, button, select, .seg, .toggle');
      if (!enabled() || e.touches.length !== 1 || onControl) {
        start = null;
        return;
      }
      const t = e.touches[0];
      start = body.scrollTop <= 0 ? { x: t.clientX, y: t.clientY, t: performance.now() } : null;
      dragging = false;
    },
    { passive: true },
  );
  body.addEventListener(
    'touchmove',
    (e) => {
      if (!start) return;
      const dy = e.touches[0].clientY - start.y;
      const dx = e.touches[0].clientX - start.x;
      if (!dragging) {
        if (dy <= 0 || body.scrollTop > 0 || Math.abs(dx) > Math.abs(dy)) {
          start = null; // scrolling into the content, or sideways: not ours
          return;
        }
        if (!isPull(dx, dy)) return; // not decided yet
      }
      dragging = true;
      e.preventDefault(); // we own this gesture now: no scroll bounce
      sheet.style.transition = 'none';
      sheet.style.transform = `translateY(${Math.max(0, dy)}px)`;
    },
    { passive: false },
  );
  const end = (e: TouchEvent): void => {
    if (!start || !dragging) {
      start = null;
      return;
    }
    const dy = (e.changedTouches[0]?.clientY ?? start.y) - start.y;
    const ms = performance.now() - start.t;
    start = null;
    dragging = false;
    sheet.style.transition = '';
    sheet.style.transform = '';
    if (e.type === 'touchend' && shouldClose(dy, ms)) close();
  };
  body.addEventListener('touchend', end);
  body.addEventListener('touchcancel', end);
}
