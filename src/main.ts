import './style.css';
import type { Rect } from './img.ts';
import type { FromWorker } from './protocol.ts';
import { detectAvailable, detectEyes, scaleBoxes } from './detect/faces.ts';
import { EXAMPLES, pickExamples } from './examples.ts';
import { registerSW } from './sw-register.ts';
import { ANALOG_DEFAULTS, ASCII_DEFAULTS, DEFAULTS, DITHER_DEFAULTS, MELT_DEFAULTS, type AnalogEffect, type Region, type Settings } from './types.ts';
import { mountBoxBar } from './ui/boxbar.ts';
import { assignEffects } from './ui/effects.ts';
import { mountDock, type DockTool, type EyesOptions } from './ui/dock.ts';
import { ICON } from './ui/icons.ts';
import { copyRegions, createHistory, snapshot, type Snapshot } from './ui/history.ts';
import { isCompareKey, spaceAction, type FocusKind } from './ui/keys.ts';
import { mountLook } from './ui/look.ts';
import { brokenDownloadWebview, mountSave } from './ui/save.ts';
import { latestWins } from './ui/serial.ts';
import { dlog, debugOn } from './ui/debuglog.ts';
import { mountTips } from './ui/tips.ts';
import { showToast } from './ui/toast.ts';
import { mountTools } from './ui/tools.ts';
import { MAX_DISPLAY_PIXELS, View } from './ui/view.ts';
import { mountZoom } from './ui/zoom.ts';

document.getElementById('file-guard')?.remove();
registerSW();

const state = {
  name: '',
  W: 0,
  H: 0,
  regions: [] as Region[],
  nextId: 1,
  settings: { ...DEFAULTS, analog: { ...ANALOG_DEFAULTS }, seed: Math.floor(Math.random() * 2 ** 31) } as Settings,
  tool: 'box' as DockTool,
  selected: null as number | null,
};

const desktop = matchMedia('(min-width: 900px)');

/* ---------- markup ---------- */

const app = document.getElementById('app')!;
app.innerHTML = `
  <section class="empty" id="empty">
    <h1 class="mark" data-t="huldr">huldr</h1>
    <p class="lede">Scrub eyes and faces from your photos under an aesthetic glitch, not a boring black bar.</p>
    <div class="empty-actions">
      <button type="button" class="btn primary big" id="choose">${ICON.photo}<span>Choose a photo</span></button>
    </div>
    <p class="fine"><span class="line">Your photo never leaves this device.</span><span class="line">Location and camera data are removed.</span><span class="drop-hint">You can also drop or paste one here.</span></p>
    <section class="examples" id="examples" aria-labelledby="examples-title">
      <h2 id="examples-title">Try an example</h2>
      <div class="thumbs"></div>
      <p class="photo-credits" id="photo-credits"></p>
    </section>
    <footer class="start-footer">
      <p>Made with <span class="heart" aria-label="love">♥</span> by <a href="https://nomorenames.studio" target="_blank" rel="noopener">No More Names Studio</a></p>
      <p class="version"><a href="https://github.com/nomorenamesstudio/huldr/releases/tag/v${__APP_VERSION__}" target="_blank" rel="noopener">${ICON.github}<span>v${__APP_VERSION__}</span></a></p>
    </footer>
  </section>
  <section class="editor" id="editor" hidden>
    <header class="top">
      <button type="button" class="mark home" data-t="huldr" id="home" aria-label="huldr, back to the start">huldr</button>
      <div class="top-r">
        <button type="button" class="btn ghost" id="newphoto" aria-label="New photo">${ICON.photo}<span>New photo</span></button>
        <button type="button" class="btn ghost" id="original" aria-label="Hold to see the original">${ICON.eye}<span>Original</span></button>
        <button type="button" class="btn primary" id="save">${ICON.save}<span>Save</span></button>
      </div>
    </header>
    <div class="stage" id="stage"></div>
  </section>
  <div class="loading" id="loading" hidden role="status"><span class="spinner" aria-hidden="true"></span><span>Opening photo…</span></div>
  <input type="file" id="file" accept="image/*" hidden>`;

// Messenger/Facebook's Android webview can't save files: say so before anyone edits a photo
if (brokenDownloadWebview(navigator.userAgent)) {
  const b = document.createElement('div');
  b.className = 'iab-banner';
  b.setAttribute('role', 'alert');
  b.textContent = 'This in-app browser can’t save files. Tap ⋮ or ••• and choose “Open in Chrome” (or your browser) to save your photo.';
  document.body.prepend(b);
  document.body.classList.add('iab');
  const fit = () => document.body.style.setProperty('--iab-h', `${b.offsetHeight}px`);
  fit();
  addEventListener('resize', fit);
}

const $ = (id: string) => document.getElementById(id)!;
const empty = $('empty');
const editor = $('editor');
const stage = $('stage');
const fileInput = $('file') as HTMLInputElement;
const thumbs = document.querySelector('#examples .thumbs')!;
const shown = pickExamples(EXAMPLES, 3);
$('examples').hidden = shown.length === 0;
for (const ex of shown) {
  const fig = document.createElement('figure');
  fig.className = 'example';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'thumb';
  b.setAttribute('aria-label', `Try the example: ${ex.label}, photo by ${ex.by}`);
  const img = document.createElement('img');
  img.src = `./examples/thumbs/${ex.file}`;
  img.alt = '';
  img.loading = 'lazy';
  b.append(img);
  b.addEventListener('click', () => void loadExample(ex.file));
  fig.append(b);
  thumbs.append(fig);
}
// photo credits, right under the example thumbnails
const credits = $('photo-credits');
credits.append('Example photos by ');
shown.forEach((ex, i, all) => {
  const a = document.createElement('a');
  a.href = ex.url;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = ex.by;
  credits.append(a, i === all.length - 1 ? ' on Unsplash.' : i === all.length - 2 ? ' and ' : ', ');
});

/* ---------- view, tools, chrome ---------- */

const view = new View(stage);
let defaultEffect: AnalogEffect = 'burn'; // UI only: the one Look effect, stamped on every box (engine still supports one per box)
const boxbar = mountBoxBar(stage, {
  onReroll: () => tools.rerollSelected(),
  onDelete: () => tools.deleteSelected(),
});
const zoom = mountZoom(stage, view);

/* ---------- undo / redo ---------- */

const history = createHistory<Snapshot>(50);
function pushHistory(): void {
  history.push(snapshot(state, defaultEffect));
  syncUndoButtons();
}

// floating stack on the photo's top-left, mirroring the zoom stack (zoom.ts)
const undoEl = document.createElement('div');
undoEl.className = 'undo';
undoEl.setAttribute('role', 'group');
undoEl.setAttribute('aria-label', 'Undo and redo');
undoEl.innerHTML = `<button type="button" data-u="undo" aria-label="Undo">${ICON.undo}</button><button type="button" data-u="redo" aria-label="Redo">${ICON.redo}</button>`;
undoEl.addEventListener('pointerdown', (e) => e.stopPropagation()); // taps must not reach the photo's tool handlers
stage.append(undoEl);
const undoBtn = undoEl.querySelector<HTMLButtonElement>('[data-u=undo]')!;
const redoBtn = undoEl.querySelector<HTMLButtonElement>('[data-u=redo]')!;
function syncUndoButtons(): void {
  undoBtn.setAttribute('aria-disabled', String(!history.canUndo()));
  redoBtn.setAttribute('aria-disabled', String(!history.canRedo()));
}

// a held pointer is a drag, stroke or slider mid-flight; undo/redo wait for it to end
const activePointers = new Set<number>();
window.addEventListener('pointerdown', (e) => activePointers.add(e.pointerId), true);
for (const t of ['pointerup', 'pointercancel'] as const) window.addEventListener(t, (e) => activePointers.delete(e.pointerId), true);
window.addEventListener('blur', () => activePointers.clear()); // a pointer lost outside the window must not wedge undo
// iOS Safari ignores user-scalable=no and touch-action for pinch; its gesture events are the only page-zoom block (the photo's own zoom uses pointer events, so it is unaffected)
document.addEventListener('gesturestart', (e) => e.preventDefault());

function restore(s: Snapshot): void {
  state.regions = copyRegions(s.regions); // fresh copies: later edits must not reach into the stored step
  Object.assign(state.settings, s.settings); // in place: Look holds this object
  state.settings.analog = { ...s.settings.analog ?? ANALOG_DEFAULTS };
  state.settings.melt = { ...s.settings.melt ?? MELT_DEFAULTS };
  state.settings.dither = { ...s.settings.dither ?? DITHER_DEFAULTS };
  state.settings.ascii = { ...s.settings.ascii ?? ASCII_DEFAULTS };
  state.nextId = s.nextId;
  state.selected = s.selected;
  defaultEffect = s.defaultEffect;
  look.sync(s.defaultEffect);
  tools.draw(); // redraws the overlay; the box bar follows via drawn()
  requestRender(true);
  save.refresh(); // an open Save sheet re-prepares so it never holds stale bytes
}

function undo(): void {
  if (activePointers.size) return;
  const s = history.undo();
  if (!s) return;
  restore(s);
  syncUndoButtons();
}
function redo(): void {
  if (activePointers.size) return;
  const s = history.redo();
  if (!s) return;
  restore(s);
  syncUndoButtons();
}
undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);
syncUndoButtons();

const tools = mountTools(view, {
  regions: () => state.regions,
  selected: () => state.selected,
  select: (id) => {
    state.selected = id;
  },
  allocId: () => state.nextId++,
  W: () => state.W,
  H: () => state.H,
  tool: () => state.tool,
  lookOpen: () => look.isOpen() && !desktop.matches,
  closeLook: () => look.close(),
  changed: (final) => {
    requestRender(final);
    if (final) {
      pushHistory(); // one undo step per finished edit
      save.refresh(); // an open Save sheet re-prepares so it never holds stale bytes
    }
  },
  defaultEffect: () => defaultEffect,
  drawn: syncBoxBar,
});

/** keep the on-box bar in step with technique + selected box's effect */
function syncBoxBar(): void {
  const sel = state.regions.find((r) => r.id === state.selected);
  const mode = state.settings.technique === 'analog' ? 'analog' : 'glitch';
  boxbar.setMode(mode, sel?.analog ?? defaultEffect, state.settings.digital);
  boxbar.show(state.tool === 'paint' || state.tool === 'erase' ? null : tools.selectionRect());
}
view.onViewChange = () => {
  tools.draw();
  zoom.sync();
  tips.reflow();
};

const dock = mountDock(editor, {
  onTool: (t) => setTool(t),
  onLook: () => look.toggle(),
  onBrushSize: (px) => {
    tools.setBrushSize(px);
    tools.draw();
  },
  onEyesOptions: (o) => detect({ o, replace: true }),
  onResize: () => {
    syncInsets(); // the dock card grew or shrank: fit must follow
    tips.reflow();
  },
});

const look = mountLook(editor, state.settings, {
  onChange: (final) => {
    requestRender(final);
    if (final) pushHistory();
  },
  onTechnique: (t) => {
    if (t === 'analog') assignEffects(state.regions, defaultEffect); // every box keeps/gets an effect before Analog draws
    syncBoxBar();
  },
  onEffect: (e) => {
    defaultEffect = e;
    for (const r of state.regions) r.analog = e; // one effect for the whole photo
    requestRender(true);
    syncBoxBar();
    pushHistory(); // the effect seg reports here, not through onChange
  },
  onDigital: () => syncBoxBar(),
  onShuffleAll: () => {
    for (const r of state.regions) delete r.seed; // "all" means the re-rolled boxes too
    requestRender(true);
    pushHistory(); // the new settings.seed is part of this step's snapshot
  },
  onOpenChange: (open) => {
    editor.classList.toggle('look-open', open);
    tips.reflow();
    syncInsets(); // the side panel is over the canvas now (or isn't): refit if the view is still fitted
    // phone: move what's being edited above the sheet, so changes are visible (owner request)
    const box = tools.editedBox();
    if (open && box && !desktop.matches) {
      const visibleH = editor.getBoundingClientRect().bottom - look.el.offsetHeight - stage.getBoundingClientRect().top;
      view.reveal(box, Math.min(stage.clientHeight, visibleH));
    }
    if (!open) {
      // iOS Safari may have scrolled the page to the sheet's focused control
      if (document.scrollingElement && document.scrollingElement.scrollTop) document.scrollingElement.scrollTop = 0;
      view.unreveal(); // back to where you were, unless you moved the view meanwhile
    }
  },
});

// On computers the canvas fills the window, so fit() must leave room for the
// floating cards: the Look side panel when open (right) and the dock (bottom).
// Measured from the live elements, so no CSS size is duplicated here.
const syncInsets = (): void => {
  view.insets = desktop.matches
    ? { right: look.isOpen() ? editor.clientWidth - look.el.offsetLeft : 0, bottom: editor.clientHeight - dock.el.offsetTop }
    : { right: 0, bottom: 0 };
  view.setLookPan(look.isOpen() && !desktop.matches);
  view.refit();
};
desktop.addEventListener('change', syncInsets);

const save = mountSave(editor, {
  requestExport,
  fileName: () => `${state.name.replace(/\.[^.]+$/, '') || 'photo'}_huldr.jpg`,
  size: () => ({ W: state.W, H: state.H }),
  onSaved: () => showToast('Saved'),
  onError: (msg) => showToast(msg),
});

const tips = mountTips(editor, [
  { text: 'Drag on the photo to cover something. Drag inside a box to move it.', target: () => stage, prefer: 'below', anchor: 'center' },
  { text: 'Find eyes covers every face it finds. Each box stays editable.', target: () => dock.button('eyes'), prefer: 'above' },
  { text: 'Look changes the style. The covered area is erased no matter what you pick.', target: () => dock.button('look'), prefer: 'above' },
]);

function setTool(t: DockTool): void {
  const was = state.tool;
  state.tool = t;
  dock.setTool(t);
  tools.draw();
  if (t === 'eyes' && was !== 'eyes') detect({ o: dock.eyesOptions(), replace: false });
}
dock.setTool('box');

/* ---------- worker ---------- */

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
let job = 0;
let lastRenderJob = 0;
let renderTimer: ReturnType<typeof setTimeout> | undefined;
let dirty: Rect[] = [];
const postedTechnique = new Map<number, string>(); // job -> "technique:digital" it renders with
let paintedTechnique: string | undefined;
let pendingExport: { job: number; resolve(b: Uint8Array): void; reject(e: Error): void } | null = null;
let pendingLoad: { resolve(d: { width: number; height: number }): void; reject(e: Error): void } | null = null;

let busyTimer: ReturnType<typeof setTimeout> | undefined;
/** a small spinner under the undo buttons and a pulse on the boxes/strokes being rendered, only for renders slower than 0.15 s */
function renderBusy(on: boolean): void {
  clearTimeout(busyTimer);
  if (on) {
    busyTimer = setTimeout(() => {
      stage.classList.add('rendering');
      view.pulse((allChanged ? state.regions : state.regions.filter((r) => changedIds.has(r.id))).map((region) => ({ region, blocks: allChanged || wholeIds.has(region.id) ? undefined : changedBlocks.get(region.id) })));
    }, 150);
  } else {
    stage.classList.remove('rendering');
    view.clearPulse();
  }
}

// which boxes/strokes changed since the last finished render: only those pulse while it runs
const lastSig = new Map<number, string>();
let lastSettingsSig = '';
let changedIds = new Set<number>();
const lastBlocks = new Map<number, Uint8Array>(); // painted blocks at the last post
let changedBlocks = new Map<number, Uint8Array>(); // blocks painted or erased since the last finished render
let wholeIds = new Set<number>(); // regions that pulse in full
let allChanged = false;
function trackChanges(): void {
  const settingsSig = JSON.stringify(state.settings);
  if (settingsSig !== lastSettingsSig) allChanged = true; // a Look change re-renders every box
  lastSettingsSig = settingsSig;
  const seen = new Set<number>();
  for (const r of state.regions) {
    seen.add(r.id);
    // a brush's painted blocks are tracked on their own, so only the new strokes pulse, not the whole brush
    const sig = JSON.stringify(r.kind === 'rect' ? [r.kind, r.x, r.y, r.w, r.h, r.analog, r.seed] : [r.kind, r.cols, r.rows, r.analog, r.seed]);
    const prev = lastBlocks.get(r.id);
    if (lastSig.get(r.id) !== sig || (r.kind === 'brush' && prev?.length !== r.blocks.length)) {
      changedIds.add(r.id);
      changedBlocks.delete(r.id); // restyled or new: the whole region pulses
      wholeIds.add(r.id);
    } else if (r.kind === 'brush' && prev) {
      let any = false;
      const acc = changedBlocks.get(r.id) ?? new Uint8Array(r.blocks.length);
      for (let k = 0; k < r.blocks.length; k++) if ((r.blocks[k] !== 0) !== (prev[k] !== 0)) {
          acc[k] = 1;
          any = true;
        }
      if (any) {
        changedIds.add(r.id);
        changedBlocks.set(r.id, acc);
      }
    }
    lastSig.set(r.id, sig);
    if (r.kind === 'brush') lastBlocks.set(r.id, r.blocks.slice());
  }
  for (const id of [...lastSig.keys()]) if (!seen.has(id)) {
    lastSig.delete(id);
    lastBlocks.delete(id);
  }
}

const postedAt = new Map<number, number>();
function watchdog(j: number): void {
  const t = performance.now();
  const tick = setInterval(() => {
    if (j !== lastRenderJob || !renderInFlight) return clearInterval(tick);
    dlog(`...job ${j} still running after ${Math.round((performance.now() - t) / 1000)}s`);
  }, 4000);
}

let renderInFlight = false; // the worker renders one job at a time and can't drop queued ones, so don't stack them behind a slow render
let renderAgain = false;
function postRender(force = false): void {
  if (renderInFlight && !force) {
    renderAgain = true; // run once more, with the latest state, as soon as the current render lands
    return;
  }
  renderInFlight = true;
  renderAgain = false;
  job++;
  lastRenderJob = job;
  renderBusy(true);
  trackChanges();
  if (debugOn) {
    dlog(`POST job ${job} ${state.settings.technique}/${state.settings.digital ?? 'glitch'} ${state.W}x${state.H} regions: ${state.regions.map((r) => (r.kind === 'rect' ? `#${r.id} rect ${r.x},${r.y} ${r.w}x${r.h} ${r.analog}` : `#${r.id} brush ${r.blocks.reduce((n, v) => n + (v ? 1 : 0), 0)}blk ${r.analog}`)).join(' | ')}`);
    postedAt.set(job, performance.now());
    watchdog(job);
  }
  postedTechnique.set(job, `${state.settings.technique}:${state.settings.digital ?? 'glitch'}`);
  worker.postMessage({ type: 'render', job, regions: state.regions, settings: state.settings });
}

/** final=true renders now; otherwise debounced 150 ms. */
function requestRender(final: boolean): void {
  if (!state.W) return;
  clearTimeout(renderTimer);
  if (final) postRender();
  else renderTimer = setTimeout(postRender, 150);
}

/** Render the current state and encode it; the worker refuses if that render failed. */
function requestExport(quality: number): Promise<Uint8Array> {
  clearTimeout(renderTimer);
  postRender(true);
  const renderJob = lastRenderJob;
  job++;
  pendingExport?.reject(new Error('superseded'));
  return new Promise((resolve, reject) => {
    pendingExport = { job, resolve, reject };
    worker.postMessage({ type: 'export', job, renderJob, quality });
  });
}

worker.onmessage = (e: MessageEvent<FromWorker>) => {
  const m = e.data;
  if (m.type === 'loaded') {
    pendingLoad?.resolve(m);
    pendingLoad = null;
  } else if (m.type === 'rendered') {
    if (m.job !== lastRenderJob) {
      dlog(`dropped stale job ${m.job} (latest ${lastRenderJob})`);
      return; // a newer render is already posted
    }
    renderInFlight = false;
    changedIds = new Set();
    changedBlocks = new Map();
    wholeIds = new Set();
    allChanged = false;
    renderBusy(false);
    // remember what this render paints BEFORE painting, so a paint that throws half-way is still undone next time;
    // a technique or Digital effect switch repaints from scratch so no crop of the other look can linger
    const before = dirty;
    dirty = m.crops.map((c) => c.rect);
    const technique = postedTechnique.get(m.job);
    for (const j of postedTechnique.keys()) if (j <= m.job) postedTechnique.delete(j); // older jobs were superseded and never painted
    if (technique !== paintedTechnique) view.restoreAll();
    paintedTechnique = technique;
    dlog(`DONE job ${m.job} in ${Math.round(performance.now() - (postedAt.get(m.job) ?? 0))}ms, ${m.crops.length} crops ${m.crops.map((c) => `${c.rect.x1 - c.rect.x0}x${c.rect.y1 - c.rect.y0}`).join(',')}`);
    try {
      view.patch(m.crops, before);
    } catch (err) {
      dlog(`PAINT FAILED: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (renderAgain) postRender();
  } else if (m.type === 'exported') {
    if (pendingExport?.job === m.job) pendingExport.resolve(m.jpeg);
    pendingExport = null;
  } else if (m.type === 'error') {
    dlog(`ERROR job ${m.job}: ${m.message}`);
    if (m.job === lastRenderJob) {
      renderBusy(false); // a failed render must not leave the spinner on
      renderInFlight = false;
    }
    if (m.job === lastRenderJob && pendingExport) return; // the export refusal right behind it says it once
    if (m.job === -1 && pendingLoad) {
      pendingLoad.reject(new Error(m.message));
      pendingLoad = null;
    } else if (pendingExport?.job === m.job) {
      pendingExport.reject(new Error(m.message));
      pendingExport = null;
    } else showToast(m.message);
  }
};
worker.onerror = (e) => {
  dlog(`WORKER ERROR: ${e.message}`);
  renderInFlight = false;
  showToast(`Worker error: ${e.message}`);
};

if (debugOn) {
  // ?debug: copy what's drawn (regions, settings, seeds) as JSON, to replay the same scene in another build
  const btn = document.createElement('button');
  btn.textContent = 'copy scene';
  btn.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top) + 6px);left:50%;transform:translateX(-50%);z-index:99;font:600 12px system-ui;padding:6px 12px;border-radius:99px;border:0;background:#2fe0ff;color:#141416';
  btn.addEventListener('click', async () => {
    const json = JSON.stringify({
      name: state.name, W: state.W, H: state.H, settings: state.settings,
      regions: state.regions.map((r) => (r.kind === 'brush' ? { ...r, blocks: undefined, set: [...r.blocks.keys()].filter((k) => r.blocks[k] !== 0) } : r)),
    });
    try {
      await navigator.clipboard.writeText(json);
      dlog(`copied scene (${json.length} chars)`);
    } catch {
      const ta = document.createElement('textarea'); // no clipboard (not a secure page): select it by hand
      ta.value = json;
      ta.style.cssText = 'position:fixed;inset:10% 4%;z-index:100;width:92%;height:40%';
      document.body.append(ta);
      ta.select();
    }
  });
  document.body.append(btn);
}

window.addEventListener('error', (e) => dlog(`ERROR: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => dlog(`REJECTED: ${String(e.reason)}`));

/* ---------- loading ---------- */

let loadSeq = 0;
let detectOk: boolean | null = null;
let currentFile: Blob | null = null;

const loading = $('loading');
async function loadFile(file: File): Promise<void> {
  const seq = ++loadSeq;
  loading.hidden = false;
  try {
    await openFile(file, seq);
  } finally {
    if (seq === loadSeq) loading.hidden = true;
  }
}

async function openFile(file: File, seq: number): Promise<void> {
  let dims: { width: number; height: number };
  try {
    // full-resolution decode happens in the worker
    dims = await new Promise((resolve, reject) => {
      pendingLoad?.reject(new Error('superseded'));
      pendingLoad = { resolve, reject };
      worker.postMessage({ type: 'loadFile', file });
    });
  } catch (err) {
    if (seq === loadSeq && !(err instanceof Error && err.message === 'superseded'))
      showToast(err instanceof Error ? err.message : 'Couldn’t read this image.');
    return;
  }
  if (seq !== loadSeq) return;
  const { width: W, height: H } = dims;
  let bitmap: ImageBitmap;
  try {
    const sc = Math.min(1, Math.sqrt(MAX_DISPLAY_PIXELS / (W * H)));
    bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
      resizeWidth: Math.max(1, Math.round(W * sc)),
      resizeHeight: Math.max(1, Math.round(H * sc)),
      resizeQuality: 'high',
    });
  } catch {
    if (seq === loadSeq) showToast('Couldn’t read this image.');
    return;
  }
  if (seq !== loadSeq) {
    bitmap.close();
    return;
  }
  save.close(); // a sheet prepared for the previous photo must not stay live
  detect.cancel();
  currentFile = file;
  state.name = file.name;
  state.W = W;
  state.H = H;
  state.regions = [];
  state.nextId = 1;
  state.selected = null;
  dirty = [];
  clearTimeout(renderTimer);
  job++;
  lastRenderJob = job; // drop any in-flight render of the previous photo
  renderInFlight = false;
  renderAgain = false;
  lastSig.clear();
  lastBlocks.clear();
  changedBlocks = new Map();
  wholeIds = new Set();
  changedIds = new Set();
  empty.hidden = true;
  editor.hidden = false;
  view.setImage(bitmap, W, H);
  view.fit();
  look.setImage(W, H);
  look.reset(); // a new photo starts from the default look
  defaultEffect = 'burn';
  setTool('box');
  requestRender(true);
  history.reset(snapshot(state, defaultEffect)); // a new photo starts with an empty history
  syncUndoButtons();
  if (detectOk === null) {
    dock.setEyesAvailable(null);
    detectAvailable().then(
      (ok) => {
        detectOk = ok;
        dock.setEyesAvailable(ok);
      },
      () => {
        detectOk = false;
        dock.setEyesAvailable(false);
      },
    );
  }
  requestAnimationFrame(() => tips.start());
}

/* ---------- find eyes ---------- */

// one detection at a time; option changes made meanwhile re-run with the newest options
const detect = latestWins(async ({ o, replace }: { o: EyesOptions; replace: boolean }) => {
  if (!currentFile || !state.W) return;
  if (detectOk === false) {
    showToast('Face finding isn’t available here. Draw a box instead.');
    setTool('box');
    return;
  }
  const seq = loadSeq; // a new photo mid-detection makes these results stale
  dock.setEyesBusy(true);
  const { W, H } = state;
  try {
    const scale = Math.min(1, 1600 / Math.max(W, H)); // long side 1600, never upscale
    const small = await createImageBitmap(currentFile, {
      imageOrientation: 'from-image',
      resizeWidth: Math.max(1, Math.round(W * scale)),
      resizeHeight: Math.max(1, Math.round(H * scale)),
    });
    const bw = small.width;
    let boxes;
    try {
      boxes = await detectEyes(small, o.mode, o.brows);
    } finally {
      small.close();
    }
    if (seq !== loadSeq) return;
    const found = scaleBoxes(boxes, W / bw, W, H).filter((b) => b.w > 0 && b.h > 0);
    const before = state.regions.length;
    if (replace || found.length) state.regions = state.regions.filter((r) => !(r.kind === 'rect' && r.auto));
    const mutated = found.length > 0 || state.regions.length !== before; // "no faces" that removed nothing is no edit
    if (state.selected !== null && !state.regions.some((r) => r.id === state.selected)) state.selected = null;
    if (found.length === 0) {
      showToast('No faces found. Draw a box instead.');
      setTool('box');
    }
    for (const b of found) state.regions.push({ id: state.nextId++, kind: 'rect', x: b.x, y: b.y, w: b.w, h: b.h, auto: true, analog: defaultEffect });
    if (mutated) pushHistory(); // the whole batch is one undo step
    requestRender(true);
    save.refresh();
    tools.draw();
  } catch (err) {
    if (seq === loadSeq) showToast(err instanceof Error ? err.message : 'Finding faces failed.');
  } finally {
    dock.setEyesBusy(false);
  }
});

/* ---------- inputs ---------- */

$('choose').addEventListener('click', () => fileInput.click());
$('newphoto').addEventListener('click', () => fileInput.click());
// the wordmark goes back to the start screen (the photo stays loaded until a new one replaces it)
$('home').addEventListener('click', () => {
  save.close();
  if (look.isOpen() && !desktop.matches) look.close();
  editor.hidden = true;
  empty.hidden = false;
});
fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  fileInput.value = '';
  if (f) void loadFile(f);
});
async function loadExample(name: string): Promise<void> {
  try {
    const res = await fetch(`./examples/${name}`);
    if (!res.ok) throw new Error();
    await loadFile(new File([await res.blob()], name, { type: 'image/jpeg' }));
  } catch {
    showToast('Couldn’t load the example.');
  }
}
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dragging');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  const f = e.dataTransfer?.files?.[0];
  if (f) void loadFile(f);
});
window.addEventListener('paste', (e) => {
  const f = e.clipboardData?.files?.[0];
  if (f) void loadFile(f);
});

$('save').addEventListener('click', () => save.open());

// Original: press and hold the button, or hold \ (Lightroom's before/after key)
const original = $('original');
const compare = (on: boolean): void => {
  if (state.W) view.showOriginal(on);
  original.classList.toggle('held', on);
};
original.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  compare(true);
});
for (const t of ['pointerup', 'pointerleave', 'pointercancel'] as const) original.addEventListener(t, () => compare(false));
original.addEventListener('contextmenu', (e) => e.preventDefault());
const typing = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
// what has focus, as far as Space is concerned (keys.ts decides what it does there)
const focusKind = (t: EventTarget | null): FocusKind => {
  if (!(t instanceof HTMLElement)) return 'other';
  if (t instanceof HTMLInputElement && t.type === 'range') return 'slider';
  if (typing(t)) return 'text';
  return t instanceof HTMLButtonElement || t.tagName === 'A' ? 'button' : 'other';
};
// Space pans the photo, like graphics software — unless a control owns the key
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space') return;
  const a = spaceAction(focusKind(e.target), !editor.hidden);
  if (a.prevent) e.preventDefault();
  view.setSpace(a.pan);
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') view.setSpace(false);
});
window.addEventListener('blur', () => view.setSpace(false)); // no keyup arrives after a focus loss mid-hold
window.addEventListener('keydown', (e) => {
  if (!isCompareKey(e) || e.repeat || typing(e.target) || editor.hidden) return;
  e.preventDefault();
  compare(true);
});
window.addEventListener('keyup', (e) => {
  if (isCompareKey(e)) compare(false);
});
// Undo / redo: ⌘/Ctrl+Z, Shift+⌘/Ctrl+Z, ⌘/Ctrl+Y — never while typing (tools.ts's rule)
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || typing(e.target) || editor.hidden) return;
  const k = e.key.toLowerCase();
  if (k !== 'z' && k !== 'y') return;
  e.preventDefault();
  (k === 'y' || e.shiftKey ? redo : undo)();
});
