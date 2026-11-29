import './style.css';
import type { Rect } from './img.ts';
import type { FromWorker } from './protocol.ts';
import { loadImage } from './image/load.ts';
import { detectAvailable, detectEyes, scaleBoxes } from './detect/faces.ts';
import { registerSW } from './sw-register.ts';
import { DEFAULTS, type Region, type Settings } from './types.ts';
import { mountAutoDetect, mountControls, mountRegionPanel, mountToolbar, type AutoDetectHandle, type ToolbarHandle } from './ui/controls.ts';
import { showToast } from './ui/toast.ts';
import { mountTools, type Tool, type ToolsHandle } from './ui/tools.ts';
import { View } from './ui/view.ts';

document.getElementById('file-guard')?.remove();

registerSW(); // once at startup

type AppState = {
  name: string;
  W: number;
  H: number;
  regions: Region[];
  nextId: number;
  settings: Settings;
  quality: number;
  tool: Tool;
  selected: number | null;
};

const state: AppState = {
  name: '',
  W: 0,
  H: 0,
  regions: [],
  nextId: 1,
  settings: { ...DEFAULTS, seed: Math.floor(Math.random() * 2 ** 31) },
  quality: 92,
  tool: 'rect',
  selected: null,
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
    <div id="toolbar"></div>
    <section id="autodetect"></section>
    <div id="controls"></div>
    <section id="region-panel" hidden aria-label="Selected region"></section>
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

const regionPanel = $('region-panel');

let tools!: ToolsHandle;
let toolbar!: ToolbarHandle;
let autoDetect!: AutoDetectHandle;

tools = mountTools(view, {
  regions: () => state.regions,
  selected: () => state.selected,
  select: (id) => {
    state.selected = id;
    updateRegionPanel();
  },
  allocId: () => state.nextId++,
  W: () => state.W,
  H: () => state.H,
  tool: () => state.tool,
  changed: (final) => {
    requestRender(final);
    updateRegionPanel();
  },
});
view.onViewChange = () => tools.draw();

toolbar = mountToolbar($('toolbar'), {
  tool: state.tool,
  onTool: (t) => setTool(t),
  onBrushSize: (px) => tools.setBrushSize(px),
  onEraser: (on) => tools.setEraser(on),
});

mountRegionPanel(regionPanel, {
  onDelete: () => tools.deleteSelected(),
  onReroll: () => tools.rerollSelected(),
});

autoDetect = mountAutoDetect($('autodetect'), { onDetect: () => void runDetect() });

function setTool(t: Tool): void {
  state.tool = t;
  toolbar.setTool(t);
  tools.draw();
}

function updateRegionPanel(): void {
  regionPanel.hidden = state.selected === null || !state.regions.some((r) => r.id === state.selected);
}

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
  state.regions = []; // new image -> clear regions + selection
  state.nextId = 1;
  state.selected = null;
  updateRegionPanel();
  dirty = [];
  clearTimeout(renderTimer);
  job++; // drop any in-flight render of the previous image
  sourceBitmap = bitmap;
  view.setImage(bitmap, img.width, img.height);
  worker.postMessage({ type: 'load', image: img }, [img.data.buffer]);
  emptyBtn.hidden = true;
  compareBtn.disabled = false;
  exportBtn.disabled = false;
  exportNote.hidden = true;
  tools.draw();
  refreshDetectAvailable(seq);
}

/* ---- auto-detect eyes (main thread; downscaled 1024px-long-side bitmap) ---- */

let sourceBitmap: ImageBitmap | null = null;
let detectAvailableCached = false;

function refreshDetectAvailable(seq: number): void {
  autoDetect.setAvailable(false);
  detectAvailableCached = false;
  detectAvailable()
    .then((ok) => {
      if (seq !== loadSeq) return; // a newer image superseded this check
      detectAvailableCached = ok;
      autoDetect.setAvailable(ok);
    })
    .catch(() => {
      if (seq !== loadSeq) return;
      detectAvailableCached = false;
      autoDetect.setAvailable(false);
    });
}

async function runDetect(): Promise<void> {
  if (!sourceBitmap || !state.W || !state.H || !detectAvailableCached) return;
  const W = state.W;
  const H = state.H;
  const mode = autoDetect.mode();
  const brows = autoDetect.brows();
  autoDetect.setBusy(true);
  try {
    const scale = Math.min(1, 1024 / Math.max(W, H)); // long side 1024, never upscale
    const resizeWidth = Math.max(1, Math.round(W * scale));
    const resizeHeight = Math.max(1, Math.round(H * scale));
    const small = await createImageBitmap(sourceBitmap, { resizeWidth, resizeHeight });
    const bitmapW = small.width; // read before close()
    let boxes;
    try {
      boxes = await detectEyes(small, mode, brows);
    } finally {
      small.close();
    }
    const scaled = scaleBoxes(boxes, W / bitmapW, W, H).filter((b) => b.w > 0 && b.h > 0);
    if (scaled.length === 0) {
      showToast('No faces found. Draw a box instead.');
      setTool('rect');
      return;
    }
    for (const b of scaled) {
      state.regions.push({ id: state.nextId++, kind: 'rect', x: b.x, y: b.y, w: b.w, h: b.h });
    }
    requestRender(true);
    tools.draw();
    updateRegionPanel();
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Auto-detect failed.');
  } finally {
    autoDetect.setBusy(false);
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
