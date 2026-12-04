const on = typeof location !== 'undefined' && /[?&]debug\b/.test(location.search);
const lines: string[] = [];
let el: HTMLPreElement | null = null;
const t0 = performance.now();

/** Add ?debug to the URL for an on-screen log (phones have no console). A no-op otherwise. */
export function dlog(msg: string): void {
  if (!on) return;
  const line = `${((performance.now() - t0) / 1000).toFixed(1)}s ${msg}`;
  console.log('[huldr]', line);
  lines.push(line);
  if (lines.length > 16) lines.shift();
  if (!el) {
    el = document.createElement('pre');
    el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99;margin:0;padding:4px 6px;max-height:34vh;overflow:hidden;background:rgba(0,0,0,.78);color:#9f9;font:10px/1.3 monospace;pointer-events:none;white-space:pre-wrap';
    document.body.append(el);
  }
  el.textContent = lines.join('\n');
}

export const debugOn = on;
