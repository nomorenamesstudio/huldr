let el: HTMLDivElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Bottom toast, auto-hides. role="status" so screen readers announce it politely. */
export function showToast(msg: string): void {
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(timer);
  timer = setTimeout(() => el!.classList.remove('show'), 3500);
}
