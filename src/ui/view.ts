import type { Rect } from '../img.ts';
import type { Crop } from '../protocol.ts';
import { coreOf } from '../glitch/geometry.ts';
import { MCU, type Region } from '../types.ts';

/**
 * Display canvas size cap. Phones get 6 MP: two canvases of a 12 MP photo are ~100 MB,
 * and iOS caps canvas memory per page (the export always comes from the full-size image).
 */
export const MAX_DISPLAY_PIXELS =
  typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 6_000_000 : 16_000_000;

/**
 * The image viewport: a display canvas (image scaled down to MAX_DISPLAY_PIXELS),
 * a pristine copy of the same bitmap behind it for "hold to compare", and a
 * screen-resolution overlay for tools. Zoom = wheel/pinch, pan = middle mouse,
 * Space-drag or two fingers; \ holds the original for comparison.
 */
export class View {
  onViewChange: () => void = () => {};

  readonly overlay: CanvasRenderingContext2D;

  /**
   * Screen px the photo must not fit under: the floating dock (bottom) and Look
   * side panel (right) on computers, where the canvas fills the whole window.
   * Set by main.ts; 0 on phones, where the stage already ends above the dock.
   */
  insets = { right: 0, bottom: 0 };

  private host: HTMLElement;
  private wrap: HTMLDivElement;
  private cvImg: HTMLCanvasElement;
  private cvOrig: HTMLCanvasElement;
  private cvOverlay: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private ctxOrig: CanvasRenderingContext2D;
  private tmp: HTMLCanvasElement;
  private tmpCtx: CanvasRenderingContext2D;
  private bitmap: ImageBitmap | null = null;
  private W = 0;
  private H = 0;
  private sc = 1; // image px → display canvas px
  private bs = 1; // image px → source bitmap px (the display bitmap may be pre-scaled)
  private fitted = true;
  private dw = 0;
  private dh = 0;
  private z = 1;
  private tx = 0;
  private ty = 0;
  private pan: { x: number; y: number } | null = null;
  private space = false;
  private lookPan = false;
  private pinchDist = 0;
  private pinchMid = { x: 0, y: 0 };
  private pointers = new Map<number, { x: number; y: number }>();

  constructor(host: HTMLElement) {
    this.host = host;
    host.classList.add('view');
    const cv = (cls: string) => {
      const c = document.createElement('canvas');
      c.className = cls;
      return c;
    };
    this.cvOrig = cv('cv-orig');
    this.cvImg = cv('cv-img');
    this.cvOverlay = cv('cv-overlay');
    this.wrap = document.createElement('div');
    this.wrap.className = 'view-wrap';
    this.wrap.append(this.cvOrig, this.cvImg);
    host.append(this.wrap, this.cvOverlay);
    this.ctx = this.cvImg.getContext('2d', { alpha: false })!;
    this.ctxOrig = this.cvOrig.getContext('2d', { alpha: false })!;
    this.overlay = this.cvOverlay.getContext('2d')!;
    this.tmp = document.createElement('canvas');
    this.tmpCtx = this.tmp.getContext('2d')!;

    // The overlay is screen-resolution: keep it matched to the host size, and
    // refit the image when the space under it changes (bottom sheet, resizes).
    new ResizeObserver(() => {
      this.cvOverlay.width = host.clientWidth;
      this.cvOverlay.height = host.clientHeight;
      if (this.bitmap && this.fitted) this.fit();
      else this.onViewChange();
    }).observe(host);

    host.addEventListener('pointerdown', this.onDown);
    host.addEventListener('pointermove', this.onMove);
    host.addEventListener('pointerup', this.onUp);
    host.addEventListener('pointercancel', this.onUp);
    host.addEventListener('wheel', this.onWheel, { passive: false });
  }

  setImage(bitmap: ImageBitmap, W: number, H: number): void {
    if (this.bitmap && this.bitmap !== bitmap) this.bitmap.close(); // review finding 4
    this.bitmap = bitmap;
    this.bs = bitmap.width / W;
    // before this the canvases are the 300x150 default and opaque black; CSS hides them
    this.host.classList.add('has-image');
    this.W = W;
    this.H = H;
    this.sc = Math.min(1, Math.sqrt(MAX_DISPLAY_PIXELS / (W * H)));
    this.dw = Math.max(1, Math.round(W * this.sc));
    this.dh = Math.max(1, Math.round(H * this.sc));
    for (const c of [this.cvImg, this.cvOrig]) {
      c.width = this.dw;
      c.height = this.dh;
    }
    for (const ctx of [this.ctx, this.ctxOrig]) {
      // canvas sizing resets these; the big downscale deserves 'high'
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, this.dw, this.dh);
    }
    this.host.classList.remove('comparing');
    this.fit();
  }

  /** Pulse the areas being rendered, so a slow render visibly acknowledges the edit. Boxes pulse as boxes, painted strokes block by block;
   *  `blocks` (one byte per 16 px image block) limits a brush to just the blocks that changed. */
  pulse(items: { region: Region; blocks?: Uint8Array }[]): void {
    this.clearPulse();
    for (const { region: r, blocks } of items) {
      const c = coreOf(r, this.W, this.H, MCU);
      if (c === null) continue;
      let el: HTMLElement;
      let x0 = c.core.x0, y0 = c.core.y0, w = c.core.x1 - c.core.x0, h = c.core.y1 - c.core.y0;
      if (c.hide === null) el = document.createElement('div');
      else {
        const cols = r.kind === 'brush' ? r.cols : 0;
        // the blocks to show: just the changed ones, else the whole brush
        const mine = blocks ?? (r.kind === 'brush' ? r.blocks : new Uint8Array(0));
        let bx0 = Infinity, by0 = Infinity, bx1 = -1, by1 = -1;
        for (let k = 0; k < mine.length; k++) {
          if (mine[k] === 0) continue;
          const i = k % cols, j = (k - i) / cols;
          bx0 = Math.min(bx0, i); bx1 = Math.max(bx1, i); by0 = Math.min(by0, j); by1 = Math.max(by1, j);
        }
        if (bx1 < 0) continue;
        const cv = document.createElement('canvas');
        cv.width = bx1 - bx0 + 1;
        cv.height = by1 - by0 + 1;
        const g = cv.getContext('2d')!;
        g.fillStyle = '#2fe0ff';
        for (let k = 0; k < mine.length; k++) if (mine[k] !== 0) g.fillRect((k % cols) - bx0, Math.floor(k / cols) - by0, 1, 1);
        el = cv;
        x0 = bx0 * MCU;
        y0 = by0 * MCU;
        w = Math.min(this.W - x0, (bx1 - bx0 + 1) * MCU);
        h = Math.min(this.H - y0, (by1 - by0 + 1) * MCU);
      }
      el.className = 'pulse';
      el.style.cssText = `left:${x0 * this.sc}px;top:${y0 * this.sc}px;width:${w * this.sc}px;height:${h * this.sc}px`;
      this.wrap.append(el);
    }
  }

  clearPulse(): void {
    this.wrap.querySelectorAll('.pulse').forEach((e) => e.remove());
  }

  /** Repaint the whole display from the pristine bitmap (drops every earlier crop). */
  restoreAll(): void {
    if (this.bitmap) this.ctx.drawImage(this.bitmap, 0, 0, this.dw, this.dh);
  }

  /** Undo the previous dirty rects from the pristine bitmap, then draw the fresh crops (scaled). */
  patch(crops: Crop[], previousDirty: Rect[]): void {
    if (!this.bitmap) return;
    for (const r of previousDirty) {
      const x0 = Math.max(0, Math.min(r.x0, this.W));
      const y0 = Math.max(0, Math.min(r.y0, this.H));
      const x1 = Math.max(x0, Math.min(r.x1, this.W));
      const y1 = Math.max(y0, Math.min(r.y1, this.H));
      if (x1 === x0 || y1 === y0) continue;
      const b = this.bs;
      this.ctx.drawImage(
        this.bitmap,
        x0 * b, y0 * b, (x1 - x0) * b, (y1 - y0) * b,
        x0 * this.sc, y0 * this.sc, (x1 - x0) * this.sc, (y1 - y0) * this.sc,
      );
    }
    for (const c of crops) {
      const cw = c.image.width;
      const ch = c.image.height;
      if (cw === 0 || ch === 0) continue; // ImageData throws on an empty crop, which would leave the rest unpainted
      if (this.tmp.width !== cw || this.tmp.height !== ch) {
        this.tmp.width = cw;
        this.tmp.height = ch;
      }
      this.tmpCtx.putImageData(new ImageData(c.image.data as Uint8ClampedArray<ArrayBuffer>, cw, ch), 0, 0);
      this.ctx.drawImage(
        this.tmp,
        0, 0, cw, ch,
        c.rect.x0 * this.sc, c.rect.y0 * this.sc, cw * this.sc, ch * this.sc,
      );
    }
  }

  showOriginal(on: boolean): void {
    this.host.classList.toggle('comparing', on);
  }

  /** Space is held: a left drag pans (graphics-software style) instead of the tool. */
  setSpace(on: boolean): void {
    this.space = on;
    this.host.style.cursor = on ? 'grab' : ''; // tools.ts re-sets it on the next move after release
  }

  /** Phones with Look open: one finger pans the photo instead of running the tool. */
  setLookPan(on: boolean): void {
    this.lookPan = on;
  }

  get spacePan(): boolean {
    return this.space;
  }

  /** Client (screen) coordinates → full-resolution image pixels. */
  toImage(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.host.getBoundingClientRect();
    return {
      x: (clientX - r.left - this.tx) / (this.z * this.sc),
      y: (clientY - r.top - this.ty) / (this.z * this.sc),
    };
  }

  /** Full-resolution image pixels → canvas-local screen px (overlay coordinates). */
  toScreen(imgX: number, imgY: number): { x: number; y: number } {
    return { x: imgX * this.z * this.sc + this.tx, y: imgY * this.z * this.sc + this.ty };
  }

  /** Current screen px per image px (zoom × display scale). */
  screenScale(): number {
    return this.z * this.sc;
  }

  /** Zoom in or out around the middle of the free area (the view minus insets). */
  zoomBy(factor: number): void {
    if (!this.bitmap) return;
    this.zoomAt((this.host.clientWidth - this.insets.right) / 2, (this.host.clientHeight - this.insets.bottom) / 2, factor);
    this.apply();
    this.onViewChange();
  }

  /** On-screen size relative to the photo's real pixels, in %. */
  zoomPercent(): number {
    return this.z * this.sc * 100;
  }

  fit(): void {
    this.fitted = true;
    if (!this.dw) return;
    // the photo fits into what the floating cards leave free, not the whole host
    const hw = Math.max(1, this.host.clientWidth - this.insets.right);
    const hh = Math.max(1, this.host.clientHeight - this.insets.bottom);
    this.z = Math.min(hw / this.dw, hh / this.dh);
    this.tx = (hw - this.dw * this.z) / 2;
    this.ty = (hh - this.dh * this.z) / 2;
    this.apply();
    this.onViewChange();
  }

  /** Fit again, but only while nothing has panned or zoomed the view away (cards came or went). */
  refit(): void {
    if (this.bitmap && this.fitted) this.fit();
  }

  /**
   * Bring an image-space box into the top `visibleH` px of the view (e.g. above
   * the phone Look sheet): zoom out only if it doesn't fit, then centre it there.
   * Leaves the view alone when the box is already in sight.
   */
  reveal(box: { x: number; y: number; w: number; h: number }, visibleH: number): void {
    this.revealed = null; // a reveal that moves nothing has nothing to undo
    const hw = this.host.clientWidth;
    const m = 16;
    if (!this.bitmap || box.w <= 0 || box.h <= 0 || visibleH <= 2 * m) return;
    let s = this.z * this.sc;
    const a = this.toScreen(box.x, box.y);
    if (a.x >= m && a.y >= m && a.x + box.w * s <= hw - m && a.y + box.h * s <= visibleH - m) return;
    // saved before anything changes, as the image point at the view's centre: iOS
    // Safari resizes the view while the sheet is open, so absolute px would drift
    const c = { x: (hw / 2 - this.tx) / s, y: (this.host.clientHeight / 2 - this.ty) / s };
    const before = { z: this.z, cx: c.x, cy: c.y, fitted: this.fitted };
    const fit = Math.min((hw - 2 * m) / box.w, (visibleH - 2 * m) / box.h);
    if (s > fit) this.z = Math.max(0.02, fit / this.sc);
    s = this.z * this.sc;
    this.fitted = false;
    this.tx = hw / 2 - (box.x + box.w / 2) * s;
    this.ty = visibleH / 2 - (box.y + box.h / 2) * s;
    this.revealed = { before };
    this.apply();
    this.onViewChange();
  }

  /** Undo the last reveal, unless you zoomed or panned since (those clear it). */
  unreveal(): void {
    const r = this.revealed;
    this.revealed = null;
    if (!r) return;
    if (r.before.fitted) return this.fit(); // fitted again, so later resizes keep refitting
    const s = r.before.z * this.sc;
    this.z = r.before.z;
    this.tx = this.host.clientWidth / 2 - r.before.cx * s;
    this.ty = this.host.clientHeight / 2 - r.before.cy * s;
    this.apply();
    this.onViewChange();
  }
  private revealed: { before: { z: number; cx: number; cy: number; fitted: boolean } } | null = null;

  private apply(): void {
    this.wrap.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.z})`;
  }

  private toHost(clientX: number, clientY: number): { x: number; y: number } {
    const r = this.host.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  }

  private zoomAt(px: number, py: number, factor: number): void {
    this.fitted = false;
    this.revealed = null; // you moved the view yourself: closing Look leaves it
    const nz = Math.min(64, Math.max(0.02, this.z * factor));
    const k = nz / this.z;
    this.tx = px - (px - this.tx) * k;
    this.ty = py - (py - this.ty) * k;
    this.z = nz;
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (!this.bitmap) return;
    // trackpad two-finger scroll pans; pinch (ctrlKey) and mouse-wheel notches zoom
    const notch = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
    if (!e.ctrlKey && !notch) {
      this.fitted = false;
      this.revealed = null; // you moved the view yourself: closing Look leaves it
      this.tx -= e.deltaX;
      this.ty -= e.deltaY;
    } else {
      const p = this.toHost(e.clientX, e.clientY);
      this.zoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022)));
    }
    this.apply();
    this.onViewChange();
  };

  private onDown = (e: PointerEvent): void => {
    // middle button, or Space held with the left mouse button: drag pans the photo
    if (e.button === 1 || (this.space && e.button === 0 && e.pointerType === 'mouse')) {
      e.preventDefault(); // suppress the autoscroll icon
      this.host.setPointerCapture(e.pointerId);
      this.pan = { x: e.clientX, y: e.clientY };
      this.host.classList.add('panning');
      return;
    }
    if (e.pointerType === 'touch') {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1 && this.lookPan) {
        this.host.setPointerCapture(e.pointerId);
        this.pan = { x: e.clientX, y: e.clientY };
        this.host.classList.add('panning');
      }
      if (this.pointers.size === 2) {
        this.pan = null; // a second finger turns the pan into a pinch
        this.host.classList.remove('panning');
        for (const id of this.pointers.keys()) this.host.setPointerCapture(id);
        const p = this.pinchInfo();
        if (p) {
          this.pinchDist = p.dist;
          this.pinchMid = p.mid;
        }
      }
      return;
    }
    if (this.lookPan && e.button === 0) {
      // a mouse or pen on a narrow window pans the photo while Look is open, just like a finger
      e.preventDefault();
      this.host.setPointerCapture(e.pointerId);
      this.pan = { x: e.clientX, y: e.clientY };
      this.host.classList.add('panning');
    }
  };

  private pinchInfo(): { dist: number; mid: { x: number; y: number } } | null {
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return null;
    const r = this.host.getBoundingClientRect();
    return {
      dist: Math.hypot(a.x - b.x, a.y - b.y),
      mid: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top },
    };
  }

  private onMove = (e: PointerEvent): void => {
    if (this.pan) {
      this.fitted = false;
      this.revealed = null; // you moved the view yourself: closing Look leaves it
      this.tx += e.clientX - this.pan.x;
      this.ty += e.clientY - this.pan.y;
      this.pan = { x: e.clientX, y: e.clientY };
      // keep the pinch anchor current: a second finger must start from here, not the first touch
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.apply();
      this.onViewChange();
      return;
    }
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size < 2) return;
    const p = this.pinchInfo();
    if (!p) return;
    if (this.pinchDist > 0 && p.dist > 0) this.zoomAt(p.mid.x, p.mid.y, p.dist / this.pinchDist);
    this.fitted = false;
    this.revealed = null; // you moved the view yourself: closing Look leaves it
    this.tx += p.mid.x - this.pinchMid.x;
    this.ty += p.mid.y - this.pinchMid.y;
    this.pinchDist = p.dist;
    this.pinchMid = p.mid;
    this.apply();
    this.onViewChange();
  };

  private onUp = (e: PointerEvent): void => {
    if (this.pan) {
      this.pan = null;
      this.host.classList.remove('panning');
    }
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchDist = 0;
  };
}
