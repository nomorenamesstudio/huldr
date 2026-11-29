import './style.css';
import type { Rect } from './img.ts';
import type { FromWorker } from './protocol.ts';
import { loadImage } from './image/load.ts';
import { DEFAULTS, type Region, type Settings } from './types.ts';
import { mountControls } from './ui/controls.ts';
import { showToast } from './ui/toast.ts';
import { View } from './ui/view.ts';

document.getElementById('file-guard')?.remove();

type AppState = {
  name: string;
  W: number;
  H: number;
  regions: Region[];
  nextId: number;
  settings: Settings;
  quality: number;
};

const state: AppState = {
  name: '',
  W: 0,
  H: 0,
  regions: [],
  nextId: 1,
  settings: { ...DEFAULTS, seed: Math.floor(Math.random() * 2 ** 31) },
  quality: 92,
};

const app = document.getElementById('app')!;
app.innerHTML = `
  <main id="stage">
    <div id="viewhost"></div>
    <button type="button" id="empty" aria-label="Open an image file">
      <span class="empty-box">
        <strong>Drop a photo, paste one, or pick a file</strong>
        <span>Nothing leaves your device.</span>
      </span>
    </button>
  </main>
  <aside id="panel">
    <h1>huldr</h1>
    <button type="button" id="open-btn">Open image…</button>
    <div id="controls"></div>
    <button type="button" id="compare-btn" disabled>Hold to compare</button>
    <div id="export-row">
      <button type="button" id="export-btn" disabled>Export JPEG</button>
      <span id="export-note" hidden>metadata stripped ✓</span>
    </div>
  </aside>
  <input type="file" id="file-input" accept="image/jpeg,image/png,image/webp" hidden>
`;

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const stage = $('stage');
const emptyBtn = $('empty') as HTMLButtonElement;
const openBtn = $('open-btn') as HTMLButtonElement;
const compareBtn = $('compare-btn') as HTMLButtonElement;
const exportBtn = $('export-btn') as HTMLButtonElement;
const exportNote = $('export-note');
const fileInput = $('file-input') as HTMLInputElement;

const view = new View($('viewhost'));
mountControls($('controls'), state.settings, onControlsChange, (q) => {
  state.quality = q;
});

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

// job correlates render/export requests; results whose job isn't the latest are dropped.
let job = 0;
let renderTimer: ReturnType<typeof setTimeout> | undefined;
let dirty: Rect[] = [];
let loadSeq = 0;

function postRender(): void {
  job++;
  worker.postMessage({ type: 'render', job, regions: state.regions, settings: state.settings });
}

/** final=true renders now; otherwise debounced 150 ms (the worker is FIFO, so late debounce wins). */
function requestRender(final: boolean): void {
  if (!state.W) return;
  clearTimeout(renderTimer);
  if (final) postRender();
  else renderTimer = setTimeout(postRender, 150);
}

function onControlsChange(s: Settings, final: boolean): void {
  requestRender(final);
}

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.type === 'rendered') {
    if (m.job !== job) return; // a newer render is already posted
    view.patch(m.crops, dirty);
    dirty = m.crops.map((c) => c.rect);
  } else if (m.type === 'exported') {
    download(m.jpeg);
  } else {
    showToast(m.message);
  }
};
worker.onerror = (e) => showToast(`Worker error: ${e.message}`);

function download(jpeg: Uint8Array): void {
  const blob = new Blob([jpeg as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${state.name.replace(/\.[^.]+$/, '') || 'image'}_huldr.jpg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  exportNote.hidden = false;
}

async function loadFile(file: File): Promise<void> {
  const seq = ++loadSeq;
  let img;
  try {
    img = await loadImage(file);
  } catch (err) {
    if (seq === loadSeq) showToast(err instanceof Error ? err.message : "Couldn't read this image.");
    return;
  }
  if (seq !== loadSeq) return; // a newer drop/pick superseded this decode

  // Display bitmap from the already-decoded pixels (the file is decoded exactly once,
  // in loadImage); awaited before the buffer is transferred to the worker.
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(
      new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height),
    );
  } catch {
    if (seq === loadSeq) showToast("Couldn't read this image.");
    return;
  }

  state.name = file.name;
  state.W = img.width;
  state.H = img.height;
  state.regions = [];
  state.nextId = 1;
  dirty = [];
  clearTimeout(renderTimer);
  job++; // drop any in-flight render of the previous image
  view.setImage(bitmap, img.width, img.height);
  worker.postMessage({ type: 'load', image: img }, [img.data.buffer]);
  emptyBtn.hidden = true;
  compareBtn.disabled = false;
  exportBtn.disabled = false;
  exportNote.hidden = true;

  // TEMP(?demo): dev-only test region so the pipeline is manually checkable before the
  // rectangle tool exists. Delete this block when Task 10 lands.
  if (new URLSearchParams(location.search).has('demo')) {
    const w = Math.round(state.W * 0.25);
    const h = Math.round(state.H * 0.25);
    state.regions.push({
      id: state.nextId++,
      kind: 'rect',
      x: Math.round((state.W - w) / 2),
      y: Math.round((state.H - h) / 2),
      w,
      h,
    });
    requestRender(false);
  }
}

// Load: file picker, drop, paste
openBtn.addEventListener('click', () => fileInput.click());
emptyBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  fileInput.value = '';
  if (f) void loadFile(f);
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  stage.classList.add('drag');
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) stage.classList.remove('drag');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  stage.classList.remove('drag');
  const f = e.dataTransfer?.files?.[0];
  if (f) void loadFile(f);
});
window.addEventListener('paste', (e) => {
  const f = e.clipboardData?.files?.[0];
  if (f) void loadFile(f);
});

// Compare: hold the button, or hold Space (ignored while typing in a control)
const compareDown = () => {
  if (state.W) view.showOriginal(true);
};
const compareUp = () => view.showOriginal(false);
compareBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  compareDown();
});
for (const type of ['pointerup', 'pointerleave', 'pointercancel'] as const) {
  compareBtn.addEventListener(type, compareUp);
}
const typing = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement &&
  (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || typing(e.target)) return;
  e.preventDefault(); // no page scroll, no accidental button activation
  compareDown();
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') compareUp();
});

// Export: flush any debounced render first (the worker handles messages in order),
// so the file always matches the current settings.
exportBtn.addEventListener('click', () => {
  if (!state.W) return;
  clearTimeout(renderTimer);
  postRender();
  worker.postMessage({ type: 'export', job, quality: state.quality });
});
