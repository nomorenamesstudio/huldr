import { ICON } from './icons.ts';
import { dragToClose } from './sheetdrag.ts';

export type SaveMethod = 'share' | 'picker' | 'download';
export const QUALITY = { smaller: 80, high: 92, best: 98 } as const;
export type QualityName = keyof typeof QUALITY;

export function saveMethod(env: { canShareFiles: boolean; hasPicker: boolean }): SaveMethod {
  if (env.canShareFiles) return 'share';
  if (env.hasPicker) return 'picker';
  return 'download';
}

export function saveLabel(m: SaveMethod): string {
  return m === 'share' ? 'Save to Photos' : m === 'picker' ? 'Save as…' : 'Download';
}

type FileHandle = { createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }> };
type Apis = {
  share?: (d: { files: File[] }) => Promise<void>;
  picker?: (o: unknown) => Promise<FileHandle>;
  download?: (b: Blob, name: string) => void;
};

function anchorDownload(b: Blob, name: string): void {
  const url = URL.createObjectURL(b);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function browserApis(): Apis {
  const nav = navigator as Navigator & { share?: (d: { files: File[] }) => Promise<void> };
  const w = window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileHandle> };
  return { share: nav.share?.bind(nav), picker: w.showSaveFilePicker?.bind(window), download: anchorDownload };
}

/**
 * Hand the JPEG to the platform. Call it straight from the click handler: iOS only
 * opens the share sheet while the tap's user activation is still live.
 */
export async function runSave(m: SaveMethod, blob: Blob, name: string, apis: Apis = browserApis()): Promise<'saved' | 'cancelled'> {
  try {
    if (m === 'share' && apis.share) {
      await apis.share({ files: [new File([blob], name, { type: blob.type })] });
    } else if (m === 'picker' && apis.picker) {
      const types =
        blob.type === 'image/png'
          ? [{ description: 'PNG image', accept: { 'image/png': ['.png'] } }]
          : [{ description: 'JPEG image', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } }];
      const h = await apis.picker({ suggestedName: name, types });
      const w = await h.createWritable();
      await w.write(blob);
      await w.close();
    } else {
      (apis.download ?? anchorDownload)(blob, name);
    }
    return 'saved';
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') return 'cancelled';
    throw e;
  }
}

function detectMethod(sample: File): SaveMethod {
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  // touch devices with file sharing get the share sheet; desktops prefer a real "Save as…"
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  let canShareFiles = false;
  try {
    canShareFiles = coarse && !!nav.canShare?.({ files: [sample] });
  } catch {
    canShareFiles = false;
  }
  return saveMethod({ canShareFiles, hasPicker: 'showSaveFilePicker' in window });
}

export type SaveSheet = { open(): void; close(): void; isOpen(): boolean; refresh(): void };

/**
 * The Save sheet. Opening it asks for the export right away, so the bytes are
 * ready before the tap (see runSave); changing quality re-exports.
 */
export function mountSave(
  host: HTMLElement,
  opts: {
    requestExport(quality: number): Promise<{ bytes: Uint8Array; mime: string }>;
    fileName(mime: string): string;
    size(): { W: number; H: number };
    onSaved(): void;
    onError(msg: string): void;
  },
): SaveSheet {
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  scrim.hidden = true;
  const el = document.createElement('div');
  el.className = 'sheet save';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-labelledby', 'save-title');
  el.innerHTML = `
    <div class="drag-zone"><div class="grab" aria-hidden="true"></div>
    <div class="sheet-head"><h2 id="save-title">Save photo</h2><button type="button" class="icon-btn close" aria-label="Close">${ICON.close}</button></div></div>
    <div class="save-prev"><div class="prev-box"><img alt=""><span class="spinner" aria-hidden="true"></span></div><div class="meta"><b></b><span class="dims"></span><span>Location and camera details removed</span><span class="png-note" hidden>Saved as PNG to keep the see-through holes.</span></div></div>
    <div class="row quality-row"><div class="lab">Quality</div>
      <div class="seg" role="group" aria-label="Quality">
        <button type="button" data-q="smaller">Smaller</button><button type="button" data-q="high" aria-pressed="true">High</button><button type="button" data-q="best">Best</button>
      </div></div>
    <button type="button" class="btn primary wide go" disabled>${ICON.save}<span class="spinner" aria-hidden="true"></span><span class="go-label">Preparing…</span></button>`;
  host.append(scrim, el);

  const img = el.querySelector('img')!;
  const nameEl = el.querySelector('.meta b')!;
  const dims = el.querySelector('.dims')!;
  const qualityRow = el.querySelector<HTMLElement>('.quality-row')!;
  const pngNote = el.querySelector<HTMLElement>('.png-note')!;
  const go = el.querySelector<HTMLButtonElement>('.go')!;
  const goLabel = go.querySelector('.go-label')!;
  let quality: QualityName = 'high';
  let blob: Blob | null = null;
  let previewUrl: string | null = null;
  let method: SaveMethod = 'download';
  let token = 0;
  let open = false;

  function prepare(): void {
    const my = ++token;
    blob = null;
    go.disabled = true;
    go.classList.add('busy');
    el.classList.add('preparing');
    goLabel.textContent = 'Preparing…';
    opts.requestExport(QUALITY[quality]).then(
      ({ bytes, mime }) => {
        if (my !== token || !open) return;
        const isPng = mime === 'image/png';
        const name = opts.fileName(mime);
        blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
        method = detectMethod(new File([blob], name, { type: mime }));
        nameEl.textContent = name;
        const { W, H } = opts.size();
        dims.textContent = `${isPng ? 'PNG' : 'JPEG'}, ${W} × ${H}`;
        qualityRow.hidden = isPng; // PNG is lossless; quality does nothing
        pngNote.hidden = !isPng;
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = URL.createObjectURL(blob);
        img.src = previewUrl;
        el.classList.remove('preparing');
        go.classList.remove('busy');
        goLabel.textContent = saveLabel(method);
        go.disabled = false;
      },
      (err: unknown) => {
        if (my !== token) return;
        goLabel.textContent = 'Couldn’t prepare';
        el.classList.remove('preparing');
        go.classList.remove('busy');
        opts.onError(err instanceof Error ? err.message : String(err));
      },
    );
  }

  function setOpen(on: boolean): void {
    open = on;
    el.classList.toggle('open', on);
    scrim.hidden = !on;
    if (on) {
      nameEl.textContent = opts.fileName('image/jpeg'); // provisional; prepare() corrects it to PNG
      const { W, H } = opts.size();
      dims.textContent = `JPEG, ${W} × ${H}`;
      qualityRow.hidden = false;
      pngNote.hidden = true;
      prepare();
      go.focus({ preventScroll: true });
    } else {
      token++;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = null;
      img.removeAttribute('src');
    }
  }

  el.querySelectorAll<HTMLButtonElement>('[data-q]').forEach((b) =>
    b.addEventListener('click', () => {
      quality = b.dataset.q as QualityName;
      el.querySelectorAll('[data-q]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      prepare();
    }),
  );
  go.addEventListener('click', () => {
    if (!blob) return;
    runSave(method, blob, opts.fileName(blob.type)).then(
      (r) => {
        if (r === 'saved') {
          setOpen(false);
          opts.onSaved();
        }
      },
      (err: unknown) => opts.onError(err instanceof Error ? err.message : 'Couldn’t save the photo.'),
    );
  });
  el.querySelector('.close')!.addEventListener('click', () => setOpen(false));
  dragToClose(el, el.querySelector<HTMLElement>('.drag-zone')!, () => setOpen(false), () => matchMedia('(max-width: 899.5px)').matches);
  scrim.addEventListener('click', () => setOpen(false));
  window.addEventListener('keydown', (e) => {
    if (open && e.key === 'Escape') setOpen(false);
  });

  return {
    open: () => setOpen(true),
    close: () => {
      if (open) setOpen(false);
    },
    isOpen: () => open,
    refresh: () => {
      if (open) prepare();
    },
  };
}
