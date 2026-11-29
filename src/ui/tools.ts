import type { BrushRegion, RectRegion, Region } from '../types.ts';
import { MCU } from '../types.ts';
import { paintBlocks } from './brush.ts';
import { boxFromDrag, dragBox, hitTest, type Box, type Handle } from './rectEdit.ts';
import type { View } from './view.ts';

export type Tool = 'rect' | 'brush';

export const BRUSH_MIN = 8;
export const BRUSH_MAX = 400;
export const BRUSH_DEFAULT = 48;

// Handle hit radius and drawn size in CSS px; coarse pointers (phones) get fat 16 px handles.
const coarsePointer = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
const handlePx = (): number => (coarsePointer?.matches ? 16 : 8);
const FILL_ALPHA = 0.3; // translucent accent for hidden blocks

/** Round a box outward to integer pixels: floor x/y, ceil the far edges. */
export function roundBox(b: Box): Box {
  const x0 = Math.floor(b.x);
  const y0 = Math.floor(b.y);
  const x1 = Math.ceil(b.x + b.w);
  const y1 = Math.ceil(b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export type ToolsHooks = {
  regions(): Region[];
  selected(): number | null;
  select(id: number | null): void;
  allocId(): number;
  W(): number;
  H(): number;
  tool(): Tool;
  changed(final: boolean): void; // a region was added, removed or mutated
};

export type ToolsHandle = {
  draw(): void;
  deleteSelected(): void;
  rerollSelected(): void;
  setBrushSize(px: number): void;
  brushSize(): number;
  setEraser(on: boolean): void;
  eraser(): boolean;
};

type Pt = { x: number; y: number };

type Drag =
  | { kind: 'newRect'; pointerId: number; start: Pt; cur: Pt }
  | { kind: 'moveRect'; pointerId: number; region: RectRegion; handle: Handle; startBox: Box; start: Pt; moved: boolean }
  | { kind: 'brush'; pointerId: number; region: BrushRegion; value: 0 | 1; last: Pt; created: boolean; startBlocks: Uint8Array };

const typing = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement &&
  (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

function readVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/**
 * Tool routing on the view's pointer events (Pointer Events only, setPointerCapture).
 * Middle-mouse and two-finger gestures stay with the view; one finger / primary
 * button goes to the active tool. Draws region outlines + handles on view.overlay.
 */
export function mountTools(view: View, hooks: ToolsHooks): ToolsHandle {
  const canvas = view.overlay.canvas;
  const host = canvas.parentElement as HTMLElement;

  const accent = readVar('--accent', '#5ef2e0');
  const muted = readVar('--muted', '#8f8f99');

  let brushSize = BRUSH_DEFAULT;
  let eraser = false;
  let drag: Drag | null = null;
  const activePointers = new Set<number>();

  /* ---------- region helpers ---------- */

  const regions = (): Region[] => hooks.regions();
  const findRegion = (id: number | null): Region | null =>
    id === null ? null : regions().find((r) => r.id === id) ?? null;

  function removeRegion(r: Region): void {
    const list = regions();
    const i = list.indexOf(r);
    if (i >= 0) list.splice(i, 1);
  }

  /** bounding box in image px; null = nothing hidden */
  function bboxOf(r: Region): Box | null {
    if (r.kind === 'rect') return { x: r.x, y: r.y, w: r.w, h: r.h };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let row = 0; row < r.rows; row++) {
      for (let col = 0; col < r.cols; col++) {
        if (r.blocks[row * r.cols + col] !== 1) continue;
        if (col < x0) x0 = col;
        if (row < y0) y0 = row;
        if (col + 1 > x1) x1 = col + 1;
        if (row + 1 > y1) y1 = row + 1;
      }
    }
    if (x0 === Infinity) return null;
    return { x: x0 * MCU, y: y0 * MCU, w: (x1 - x0) * MCU, h: (y1 - y0) * MCU };
  }

  const hasBlocks = (r: BrushRegion): boolean => r.blocks.includes(1);

  function hitBrush(r: BrushRegion, p: Pt): boolean {
    const col = Math.floor(p.x / MCU);
    const row = Math.floor(p.y / MCU);
    if (col < 0 || row < 0 || col >= r.cols || row >= r.rows) return false;
    return r.blocks[row * r.cols + col] === 1;
  }

  /* ---------- change notification ---------- */

  function notify(final: boolean): void {
    hooks.changed(final);
    draw();
  }

  /* ---------- overlay drawing (screen space, 1 px lines) ---------- */

  function strokeRect(ctx: CanvasRenderingContext2D, b: Box, color: string, dashed: boolean): void {
    const a = view.toScreen(b.x, b.y);
    const z = view.toScreen(b.x + b.w, b.y + b.h);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    if (dashed) ctx.setLineDash([4, 4]);
    ctx.strokeRect(
      Math.round(a.x) + 0.5,
      Math.round(a.y) + 0.5,
      Math.max(0, Math.round(z.x - a.x) - 1),
      Math.max(0, Math.round(z.y - a.y) - 1),
    );
    ctx.restore();
  }

  function fillBlocks(ctx: CanvasRenderingContext2D, r: BrushRegion): void {
    ctx.save();
    ctx.fillStyle = accent;
    ctx.globalAlpha = FILL_ALPHA;
    for (let row = 0; row < r.rows; row++) {
      for (let col = 0; col < r.cols; col++) {
        if (r.blocks[row * r.cols + col] !== 1) continue;
        const a = view.toScreen(col * MCU, row * MCU);
        const z = view.toScreen((col + 1) * MCU, (row + 1) * MCU);
        ctx.fillRect(a.x, a.y, z.x - a.x, z.y - a.y);
      }
    }
    ctx.restore();
  }

  function handlePoints(b: Box): Pt[] {
    const x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
    const xm = (x0 + x1) / 2, ym = (y0 + y1) / 2;
    return [
      { x: x0, y: y0 }, { x: xm, y: y0 }, { x: x1, y: y0 },
      { x: x0, y: ym }, { x: x1, y: ym },
      { x: x0, y: y1 }, { x: xm, y: y1 }, { x: x1, y: y1 },
    ];
  }

  function drawHandles(ctx: CanvasRenderingContext2D, b: Box): void {
    ctx.save();
    ctx.fillStyle = accent;
    const d = handlePx();
    for (const p of handlePoints(b)) {
      const s = view.toScreen(p.x, p.y);
      ctx.fillRect(Math.round(s.x) - d / 2, Math.round(s.y) - d / 2, d, d);
    }
    ctx.restore();
  }

  function draw(): void {
    const ctx = view.overlay;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const selId = hooks.selected();
    const list = regions();
    for (const r of list) {
      const selected = r.id === selId;
      if (r.kind === 'brush') fillBlocks(ctx, r);
      const bb = bboxOf(r);
      if (bb) strokeRect(ctx, bb, selected ? accent : muted, false);
    }
    if (drag?.kind === 'newRect') {
      const a = drag.start, b = drag.cur;
      strokeRect(
        ctx,
        { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) },
        accent,
        true,
      );
    }
    const sel = findRegion(selId);
    if (sel) {
      const bb = bboxOf(sel);
      if (bb) drawHandles(ctx, bb);
    }
  }

  /* ---------- rect tool ---------- */

  const boxOfRect = (r: RectRegion): Box => ({ x: r.x, y: r.y, w: r.w, h: r.h });

  function applyMove(region: RectRegion, handle: Handle, startBox: Box, start: Pt, p: Pt): void {
    const nb = roundBox(dragBox(startBox, handle, p.x - start.x, p.y - start.y, hooks.W(), hooks.H()));
    region.x = nb.x;
    region.y = nb.y;
    region.w = nb.w;
    region.h = nb.h;
  }

  function startMoveRect(region: RectRegion, handle: Handle, p: Pt, pointerId: number): void {
    drag = {
      kind: 'moveRect',
      pointerId,
      region,
      handle,
      startBox: { x: region.x, y: region.y, w: region.w, h: region.h },
      start: p,
      moved: false,
    };
  }

  function rectDown(p: Pt, pointerId: number): void {
    const handleR = handlePx() / view.screenScale();
    const list = regions();
    const sel = findRegion(hooks.selected());

    // 1. handles on the selected rect win
    if (sel?.kind === 'rect') {
      const h = hitTest(boxOfRect(sel), p, handleR);
      if (h) {
        startMoveRect(sel, h, p, pointerId);
        return;
      }
    }
    // 2. topmost region under the point
    for (let i = list.length - 1; i >= 0; i--) {
      const r = list[i];
      const hit = r.kind === 'rect' ? hitTest(boxOfRect(r), p, handleR) !== null : hitBrush(r, p);
      if (!hit) continue;
      hooks.select(r.id);
      if (r.kind === 'rect') {
        const h = hitTest(boxOfRect(r), p, handleR);
        startMoveRect(r, h ?? 'move', p, pointerId);
      }
      return;
    }
    // 3. a drawn handle/outline on the selected region keeps it selected (no-op)
    const bb = sel ? bboxOf(sel) : null;
    if (sel && bb && hitTest(bb, p, handleR) !== null) return;
    // 4. empty space -> draft a new rect; click on empty deselects
    hooks.select(null);
    drag = { kind: 'newRect', pointerId, start: p, cur: p };
  }

  /* ---------- brush tool ---------- */

  const radius = (): number => brushSize / 2;

  function paintAt(region: BrushRegion, p: Pt, value: 0 | 1): void {
    paintBlocks(region.blocks, region.cols, region.rows, p.x, p.y, radius(), value);
  }

  /** paint a segment a..b with overlapping stamps so fast strokes leave no gaps */
  function paintSegment(region: BrushRegion, a: Pt, b: Pt, value: 0 | 1): void {
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const step = Math.max(1, radius() * 0.5);
    const n = Math.max(1, Math.ceil(dist / step));
    for (let i = 1; i <= n; i++) {
      paintAt(region, { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }, value);
    }
  }

  function brushDown(p: Pt, pointerId: number): void {
    const value: 0 | 1 = eraser ? 0 : 1;
    const sel = findRegion(hooks.selected());
    let region: BrushRegion;
    let created = false;
    if (sel?.kind === 'brush') {
      region = sel;
    } else if (value === 1) {
      const cols = Math.ceil(hooks.W() / MCU);
      const rows = Math.ceil(hooks.H() / MCU);
      region = { id: hooks.allocId(), kind: 'brush', blocks: new Uint8Array(cols * rows), cols, rows };
      regions().push(region); // blocks allocated once per region
      created = true;
      hooks.select(region.id);
    } else {
      return; // eraser with no brush region selected has nothing to erase
    }
    const startBlocks = region.blocks.slice();
    drag = { kind: 'brush', pointerId, region, value, last: p, created, startBlocks };
    paintAt(region, p, value);
    notify(false);
  }

  /* ---------- drag lifecycle ---------- */

  function cancelDrag(): boolean {
    const d = drag;
    if (!d) return false;
    drag = null;
    if (d.kind === 'moveRect') {
      d.region.x = d.startBox.x;
      d.region.y = d.startBox.y;
      d.region.w = d.startBox.w;
      d.region.h = d.startBox.h;
      notify(true);
    } else if (d.kind === 'brush') {
      d.region.blocks.set(d.startBlocks);
      if (d.created) {
        removeRegion(d.region);
        if (hooks.selected() === d.region.id) hooks.select(null);
      }
      notify(true);
    } else {
      draw();
    }
    return true;
  }

  function releaseCapture(pointerId: number): void {
    try {
      if (host.hasPointerCapture(pointerId)) host.releasePointerCapture(pointerId);
    } catch {
      /* capture already lost */
    }
  }

  /* ---------- keyboard ---------- */

  function deleteSelected(): void {
    const id = hooks.selected();
    if (id === null) return;
    cancelDrag();
    const r = findRegion(id);
    if (!r) return;
    removeRegion(r);
    hooks.select(null);
    notify(true);
  }

  function rerollSelected(): void {
    const r = findRegion(hooks.selected());
    if (!r) return;
    r.seed = Math.floor(Math.random() * 2 ** 31);
    notify(true);
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      cancelDrag();
      hooks.select(null);
      draw();
      return;
    }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    if (typing(e.target) || hooks.selected() === null) return;
    e.preventDefault();
    deleteSelected();
  }

  /* ---------- pointer routing ---------- */

  function onDown(e: PointerEvent): void {
    if (e.button !== 0) return; // middle-mouse pan and right button stay with the view
    if (hooks.W() === 0 || hooks.H() === 0) return;

    activePointers.add(e.pointerId);
    if (activePointers.size >= 2) {
      // two-finger gesture: hand it to the view (pinch/pan), abort any tool drag
      cancelDrag();
      return;
    }

    const p = view.toImage(e.clientX, e.clientY);
    if (hooks.tool() === 'rect') rectDown(p, e.pointerId);
    else brushDown(p, e.pointerId);

    e.preventDefault();
    try {
      host.setPointerCapture(e.pointerId);
    } catch {
      /* pointer no longer active */
    }
    draw();
  }

  function onMove(e: PointerEvent): void {
    if (!activePointers.has(e.pointerId) || !drag || drag.pointerId !== e.pointerId) return;
    const p = view.toImage(e.clientX, e.clientY);

    if (drag.kind === 'newRect') {
      drag.cur = p;
      draw();
    } else if (drag.kind === 'moveRect') {
      if (p.x !== drag.start.x || p.y !== drag.start.y) drag.moved = true;
      applyMove(drag.region, drag.handle, drag.startBox, drag.start, p);
      notify(false);
    } else {
      paintSegment(drag.region, drag.last, p, drag.value);
      drag.last = p;
      notify(false);
    }
  }

  function onUp(e: PointerEvent): void {
    activePointers.delete(e.pointerId);
    releaseCapture(e.pointerId);
    if (!drag || drag.pointerId !== e.pointerId) return;
    const p = view.toImage(e.clientX, e.clientY);
    const d = drag;
    drag = null;

    if (d.kind === 'newRect') {
      const b = boxFromDrag(d.start, p, hooks.W(), hooks.H());
      if (b) {
        const rb = roundBox(b);
        const region: RectRegion = { id: hooks.allocId(), kind: 'rect', x: rb.x, y: rb.y, w: rb.w, h: rb.h };
        regions().push(region);
        hooks.select(region.id);
        notify(true);
        return;
      }
    } else if (d.kind === 'moveRect') {
      applyMove(d.region, d.handle, d.startBox, d.start, p);
      const changed =
        d.moved ||
        d.region.x !== d.startBox.x ||
        d.region.y !== d.startBox.y ||
        d.region.w !== d.startBox.w ||
        d.region.h !== d.startBox.h;
      if (changed) notify(true);
      else draw();
      return;
    } else {
      paintSegment(d.region, d.last, p, d.value);
      if (!hasBlocks(d.region)) {
        removeRegion(d.region);
        if (hooks.selected() === d.region.id) hooks.select(null);
      }
      notify(true);
      return;
    }
    draw();
  }

  function onCancel(e: PointerEvent): void {
    activePointers.delete(e.pointerId);
    releaseCapture(e.pointerId);
    if (drag?.pointerId === e.pointerId) cancelDrag();
  }

  host.addEventListener('pointerdown', onDown);
  host.addEventListener('pointermove', onMove);
  host.addEventListener('pointerup', onUp);
  host.addEventListener('pointercancel', onCancel);
  window.addEventListener('keydown', onKey);

  return {
    draw,
    deleteSelected,
    rerollSelected,
    setBrushSize(px: number): void {
      brushSize = Math.min(BRUSH_MAX, Math.max(BRUSH_MIN, px));
    },
    brushSize: () => brushSize,
    setEraser(on: boolean): void {
      eraser = on;
    },
    eraser: () => eraser,
  };
}
