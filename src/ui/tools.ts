import type { AnalogEffect, BrushRegion, RectRegion, Region } from '../types.ts';
import { MCU } from '../types.ts';
import type { RectLike } from './boxbar.ts';
import { paintBlocks } from './brush.ts';
import { BRUSH_DEFAULT, BRUSH_MAX, BRUSH_MIN, type DockTool } from './dock.ts';
import { boxFromDrag, dragBox, hitTest, type Box, type Handle } from './rectEdit.ts';
import type { View } from './view.ts';

export type Tool = DockTool; // 'eyes' edits boxes exactly like 'box'

// Handle hit radius / drawn size in CSS px; coarse pointers (phones) get fat handles.
const coarsePointer = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
const handlePx = (): number => (coarsePointer?.matches ? 16 : 10);
const BONE = '#eeece6';
const INK = '#141416';
const HALO = 'rgba(0,0,0,0.55)';
const LIVE = '#ff3d8b'; // the wordmark's magenta: painted areas while a stroke is live
const LIVE_ALPHA = 0.5;
const FADE_MS = 700;
const reduceMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

/** Highlight strength after a stroke ends: 1 at release, 0 after FADE_MS. */
export function fadeLevel(msSinceRelease: number): number {
  return Math.max(0, Math.min(1, 1 - msSinceRelease / FADE_MS));
}

/** Round a box outward to integer pixels: floor x/y, ceil the far edges. */
export function roundBox(b: Box): Box {
  const x0 = Math.floor(b.x);
  const y0 = Math.floor(b.y);
  const x1 = Math.ceil(b.x + b.w);
  const y1 = Math.ceil(b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Screen px a pointer may wander and still count as a tap. */
export const TAP_PX = 10;

/** A press and release this close together is a tap, not a drag. */
export function isTap(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) <= TAP_PX;
}

export type PointerRoute = 'tool' | 'pinch' | 'view';

/**
 * One pointer on a phone with Look open moves the photo (the view's pan), not the
 * tool; two fingers always stay with the view's pinch/pan.
 */
export function routePointer(lookOpen: boolean, pointerCount: number): PointerRoute {
  if (pointerCount >= 2) return 'pinch';
  return lookOpen ? 'view' : 'tool';
}

/** CSS cursor for a hit-test result. */
export function cursorFor(h: Handle | null, tool: Tool): string {
  if (tool === 'paint' || tool === 'erase') return 'none';
  if (h === null) return 'crosshair';
  if (h === 'move') return 'move';
  if (h === 'nw' || h === 'se') return 'nwse-resize';
  if (h === 'ne' || h === 'sw') return 'nesw-resize';
  return h === 'n' || h === 's' ? 'ns-resize' : 'ew-resize';
}

export type ToolsHooks = {
  regions(): Region[];
  selected(): number | null;
  select(id: number | null): void;
  allocId(): number;
  W(): number;
  H(): number;
  tool(): Tool;
  lookOpen(): boolean; // phones: the Look sheet is open, so one-finger touches pan the photo
  closeLook(): void; // a tap on the photo closes Look
  changed(final: boolean): void; // a region was added, removed or mutated
  drawn(): void; // the overlay was redrawn (selection bar follows)
  defaultEffect(): AnalogEffect; // effect stamped on newly created boxes (UI state, never sent to the worker)
};

export type ToolsHandle = {
  draw(): void;
  deleteSelected(): void;
  rerollSelected(): void;
  setBrushSize(px: number): void;
  /** the selected region's bounds in host px, for the on-box bar; null when nothing is selected */
  selectionRect(): RectLike | null;
  editedBox(): Box | null; // image space: the selected area, else all areas together
};

type Pt = { x: number; y: number };

type Drag =
  | { kind: 'newRect'; pointerId: number; start: Pt; cur: Pt }
  | { kind: 'moveRect'; pointerId: number; region: RectRegion; handle: Handle; startBox: Box; start: Pt; moved: boolean }
  | { kind: 'paint'; pointerId: number; region: BrushRegion; last: Pt; created: boolean; startBlocks: Uint8Array }
  | { kind: 'erase'; pointerId: number; targets: BrushRegion[]; last: Pt; startBlocks: Uint8Array[] };

const typing = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement &&
  (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

/**
 * Tool routing on the view's pointer events. Middle-mouse and two-finger
 * gestures stay with the view; one finger / primary button goes to the tool.
 */
export function mountTools(view: View, hooks: ToolsHooks): ToolsHandle {
  const canvas = view.overlay.canvas;
  const host = canvas.parentElement as HTMLElement;

  let brushSize = BRUSH_DEFAULT;
  let drag: Drag | null = null;
  let hover: Pt | null = null; // last pointer position over the photo (for the brush ring)
  let hoverTouch = false;
  let lookTap: { id: number; x: number; y: number } | null = null; // a finger panning for Look; a tap closes it
  const activePointers = new Set<number>();
  // which painted areas glow, and since when the glow fades (null = while stroking)
  let glow: { ids: Set<number>; releasedAt: number | null } | null = null;
  let fadeRaf = 0;

  function liveLevel(r: BrushRegion): number {
    if (!glow || !glow.ids.has(r.id)) return 0;
    return glow.releasedAt === null ? 1 : fadeLevel(performance.now() - glow.releasedAt);
  }

  function startGlow(ids: number[]): void {
    cancelAnimationFrame(fadeRaf);
    glow = { ids: new Set(ids), releasedAt: null };
  }

  function releaseGlow(): void {
    if (!glow) return;
    if (reduceMotion?.matches) {
      glow = null;
      return;
    }
    glow.releasedAt = performance.now();
    const tick = (): void => {
      if (!glow || glow.releasedAt === null) return;
      draw();
      if (fadeLevel(performance.now() - glow.releasedAt) > 0) fadeRaf = requestAnimationFrame(tick);
      else {
        glow = null;
        draw();
      }
    };
    fadeRaf = requestAnimationFrame(tick);
  }

  const regions = (): Region[] => hooks.regions();
  const findRegion = (id: number | null): Region | null =>
    id === null ? null : regions().find((r) => r.id === id) ?? null;
  const isBrushTool = (): boolean => hooks.tool() === 'paint' || hooks.tool() === 'erase';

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

  function notify(final: boolean): void {
    hooks.changed(final);
    draw();
  }

  /* ---------- overlay drawing (screen space) ---------- */

  function screenBox(b: Box): { x: number; y: number; w: number; h: number } {
    const a = view.toScreen(b.x, b.y);
    const z = view.toScreen(b.x + b.w, b.y + b.h);
    return { x: Math.round(a.x) + 0.5, y: Math.round(a.y) + 0.5, w: Math.max(0, Math.round(z.x - a.x) - 1), h: Math.max(0, Math.round(z.y - a.y) - 1) };
  }

  function strokeBox(ctx: CanvasRenderingContext2D, b: Box, strong: boolean): void {
    const s = screenBox(b);
    ctx.save();
    ctx.lineWidth = strong ? 1.5 : 1;
    ctx.strokeStyle = HALO;
    ctx.setLineDash([]);
    ctx.strokeRect(s.x - 1, s.y - 1, s.w + 2, s.h + 2);
    ctx.strokeStyle = strong ? BONE : 'rgba(238,236,230,0.6)';
    ctx.setLineDash(strong ? [5, 4] : [3, 4]);
    ctx.strokeRect(s.x, s.y, s.w, s.h);
    ctx.restore();
  }

  function fillBlocks(ctx: CanvasRenderingContext2D, r: BrushRegion, strong: boolean, live = 0): void {
    ctx.save();
    ctx.fillStyle = live > 0 ? LIVE : BONE;
    ctx.globalAlpha = live > 0 ? Math.max(strong ? 0.22 : 0.12, LIVE_ALPHA * live) : strong ? 0.22 : 0.12;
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

  function drawHandles(ctx: CanvasRenderingContext2D, b: Box): void {
    const d = handlePx();
    ctx.save();
    ctx.fillStyle = BONE;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) {
      const s = view.toScreen(x, y);
      const px = Math.round(s.x) - d / 2;
      const py = Math.round(s.y) - d / 2;
      ctx.beginPath();
      ctx.roundRect(px, py, d, d, 3);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawRing(ctx: CanvasRenderingContext2D, p: Pt): void {
    const s = view.toScreen(p.x, p.y);
    const r = Math.max(3, (brushSize / 2) * view.screenScale());
    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = HALO;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = BONE;
    if (hooks.tool() === 'erase') ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.restore();
  }

  function draw(): void {
    const ctx = view.overlay;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const selId = hooks.selected();
    for (const r of regions()) {
      const selected = r.id === selId;
      if (r.kind === 'brush') {
        // painted areas only show during the stroke's glow, or while erasing (owner request)
        if (hooks.tool() === 'erase' || liveLevel(r) > 0) fillBlocks(ctx, r, selected, liveLevel(r));
        continue;
      }
      strokeBox(ctx, { x: r.x, y: r.y, w: r.w, h: r.h }, selected);
    }
    if (drag?.kind === 'newRect') {
      const a = drag.start, b = drag.cur;
      strokeBox(ctx, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }, true);
    }
    const sel = findRegion(selId);
    if (sel?.kind === 'rect' && !isBrushTool()) drawHandles(ctx, { x: sel.x, y: sel.y, w: sel.w, h: sel.h });
    if (isBrushTool() && hover && (!hoverTouch || drag)) drawRing(ctx, hover);
    hooks.drawn();
  }

  function editedBox(): Box | null {
    const sel = findRegion(hooks.selected());
    const boxes = (sel ? [sel] : regions()).map(bboxOf).filter((b): b is Box => b !== null);
    if (boxes.length === 0) return null;
    const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function selectionRect(): RectLike | null {
    if (drag) return null; // no bar while dragging
    const sel = findRegion(hooks.selected());
    const bb = sel ? bboxOf(sel) : null;
    if (!bb) return null;
    const a = view.toScreen(bb.x, bb.y);
    const z = view.toScreen(bb.x + bb.w, bb.y + bb.h);
    return { x: a.x, y: a.y, w: z.x - a.x, h: z.y - a.y };
  }

  /* ---------- box tool ---------- */

  const boxOfRect = (r: RectRegion): Box => ({ x: r.x, y: r.y, w: r.w, h: r.h });
  const handleR = (): number => handlePx() / view.screenScale();

  function applyMove(region: RectRegion, handle: Handle, startBox: Box, start: Pt, p: Pt): void {
    const nb = roundBox(dragBox(startBox, handle, p.x - start.x, p.y - start.y, hooks.W(), hooks.H()));
    region.x = nb.x;
    region.y = nb.y;
    region.w = nb.w;
    region.h = nb.h;
  }

  function startMoveRect(region: RectRegion, handle: Handle, p: Pt, pointerId: number): void {
    drag = { kind: 'moveRect', pointerId, region, handle, startBox: boxOfRect(region), start: p, moved: false };
  }

  /** What a press at p would grab: the selected box's handles first, then the topmost region. */
  function hitAt(p: Pt): { region: Region; handle: Handle | null } | null {
    const sel = findRegion(hooks.selected());
    if (sel?.kind === 'rect') {
      const h = hitTest(boxOfRect(sel), p, handleR());
      if (h) return { region: sel, handle: h };
    }
    const list = regions();
    for (let i = list.length - 1; i >= 0; i--) {
      const r = list[i];
      if (r.kind === 'rect') {
        const h = hitTest(boxOfRect(r), p, 0);
        if (h) return { region: r, handle: 'move' };
      } else if (hitBrush(r, p)) return { region: r, handle: null };
    }
    return null;
  }

  function boxDown(p: Pt, pointerId: number): void {
    const hit = hitAt(p);
    if (hit) {
      hooks.select(hit.region.id);
      if (hit.region.kind === 'rect') startMoveRect(hit.region, hit.handle ?? 'move', p, pointerId);
      return;
    }
    hooks.select(null);
    drag = { kind: 'newRect', pointerId, start: p, cur: p };
  }

  /* ---------- paint / erase ---------- */

  const radius = (): number => brushSize / 2;

  /** stamp a..b with overlapping circles so fast strokes leave no gaps */
  function stroke(region: BrushRegion, a: Pt, b: Pt, value: 0 | 1): void {
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const step = Math.max(1, radius() * 0.5);
    const n = Math.max(1, Math.ceil(dist / step));
    for (let i = 0; i <= n; i++) {
      paintBlocks(region.blocks, region.cols, region.rows, a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n, radius(), value);
    }
  }

  function paintDown(p: Pt, pointerId: number): void {
    const sel = findRegion(hooks.selected());
    let region: BrushRegion;
    let created = false;
    if (sel?.kind === 'brush') {
      region = sel;
    } else {
      const cols = Math.ceil(hooks.W() / MCU);
      const rows = Math.ceil(hooks.H() / MCU);
      region = { id: hooks.allocId(), kind: 'brush', blocks: new Uint8Array(cols * rows), cols, rows, analog: hooks.defaultEffect() };
      regions().push(region);
      created = true;
      hooks.select(region.id);
    }
    drag = { kind: 'paint', pointerId, region, last: p, created, startBlocks: region.blocks.slice() };
    startGlow([region.id]);
    stroke(region, p, p, 1);
    notify(false);
  }

  function eraseDown(p: Pt, pointerId: number): void {
    // Erase works on every painted area; boxes are removed with their Delete button
    const targets = regions().filter((r): r is BrushRegion => r.kind === 'brush');
    drag = { kind: 'erase', pointerId, targets, last: p, startBlocks: targets.map((t) => t.blocks.slice()) };
    startGlow(targets.map((t) => t.id));
    for (const t of targets) stroke(t, p, p, 0);
    notify(false);
  }

  function dropEmptyBrushes(list: BrushRegion[]): void {
    for (const r of list) {
      if (hasBlocks(r)) continue;
      removeRegion(r);
      if (hooks.selected() === r.id) hooks.select(null);
    }
  }

  /* ---------- drag lifecycle ---------- */

  function cancelDrag(): boolean {
    const d = drag;
    if (!d) return false;
    drag = null;
    releaseGlow();
    if (d.kind === 'moveRect') {
      Object.assign(d.region, d.startBox);
      notify(true);
    } else if (d.kind === 'paint') {
      d.region.blocks.set(d.startBlocks);
      if (d.created) {
        removeRegion(d.region);
        if (hooks.selected() === d.region.id) hooks.select(null);
      }
      notify(true);
    } else if (d.kind === 'erase') {
      d.targets.forEach((t, i) => t.blocks.set(d.startBlocks[i]));
      notify(true);
    } else draw();
    return true;
  }

  function releaseCapture(pointerId: number): void {
    try {
      if (host.hasPointerCapture(pointerId)) host.releasePointerCapture(pointerId);
    } catch {
      /* capture already lost */
    }
  }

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
    if (typing(e.target)) return;
    if (e.key === 'Escape') {
      if (cancelDrag()) return;
      if (hooks.selected() !== null) {
        hooks.select(null);
        draw();
      }
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && hooks.selected() !== null) {
      e.preventDefault();
      deleteSelected();
    }
  }

  /* ---------- pointer routing ---------- */

  function setCursor(p: Pt | null): void {
    if (view.spacePan) return; // the view owns the cursor (grab) while Space is held
    if (activePointers.size > 1) return;
    const hit = !isBrushTool() && p ? hitAt(p) : null;
    // painted areas can't be dragged with Box, so they get the plain crosshair, not "move"
    const c = isBrushTool() ? 'none' : hit?.region.kind === 'rect' ? cursorFor(hit.handle, hooks.tool()) : 'crosshair';
    host.style.cursor = c;
  }

  function onDown(e: PointerEvent): void {
    if (e.button !== 0) return; // middle-mouse pan stays with the view
    if (view.spacePan) return; // Space is held: the left drag pans, no box or stroke starts
    if (hooks.W() === 0 || hooks.H() === 0) return;
    activePointers.add(e.pointerId);
    const route = routePointer(hooks.lookOpen(), activePointers.size);
    if (route === 'pinch') {
      cancelDrag(); // two fingers: pinch/pan belongs to the view
      lookTap = null;
      return;
    }
    if (route === 'view') {
      // Look open on a phone: the view pans; onUp closes Look if this was a tap
      lookTap = { id: e.pointerId, x: e.clientX, y: e.clientY };
      e.preventDefault();
      return;
    }
    const p = view.toImage(e.clientX, e.clientY);
    hover = p;
    hoverTouch = e.pointerType === 'touch';
    const t = hooks.tool();
    if (t === 'paint') paintDown(p, e.pointerId);
    else if (t === 'erase') eraseDown(p, e.pointerId);
    else boxDown(p, e.pointerId);
    e.preventDefault();
    try {
      host.setPointerCapture(e.pointerId);
    } catch {
      /* pointer no longer active */
    }
    draw();
  }

  function onMove(e: PointerEvent): void {
    if (lookTap && e.pointerId === lookTap.id) return; // the view pans this finger; no tool hover or stroke
    // Space-drag pans; hover, ring and cursor stand still (an in-flight stroke continues)
    if (view.spacePan && !drag) return;
    const p = view.toImage(e.clientX, e.clientY);
    hover = p;
    hoverTouch = e.pointerType === 'touch';
    if (!drag || drag.pointerId !== e.pointerId || !activePointers.has(e.pointerId)) {
      setCursor(p);
      if (isBrushTool()) draw();
      return;
    }
    if (drag.kind === 'newRect') {
      drag.cur = p;
      draw();
    } else if (drag.kind === 'moveRect') {
      if (p.x !== drag.start.x || p.y !== drag.start.y) drag.moved = true;
      applyMove(drag.region, drag.handle, drag.startBox, drag.start, p);
      notify(false);
    } else if (drag.kind === 'paint') {
      stroke(drag.region, drag.last, p, 1);
      drag.last = p;
      notify(false);
    } else {
      for (const t of drag.targets) stroke(t, drag.last, p, 0);
      drag.last = p;
      notify(false);
    }
  }

  function onUp(e: PointerEvent): void {
    activePointers.delete(e.pointerId);
    releaseCapture(e.pointerId);
    if (lookTap) {
      if (e.pointerId !== lookTap.id) return; // the other finger of a pinch
      const t = lookTap;
      lookTap = null;
      if (isTap(e.clientX - t.x, e.clientY - t.y)) hooks.closeLook();
      return; // this press never drove a tool
    }
    if (!drag || drag.pointerId !== e.pointerId) return;
    const p = view.toImage(e.clientX, e.clientY);
    const d = drag;
    drag = null;
    if (e.pointerType === 'touch') hover = null; // the ring only shows while a finger is down

    if (d.kind === 'newRect') {
      const b = boxFromDrag(d.start, p, hooks.W(), hooks.H());
      if (b) {
        const rb = roundBox(b);
        const region: RectRegion = { id: hooks.allocId(), kind: 'rect', x: rb.x, y: rb.y, w: rb.w, h: rb.h, analog: hooks.defaultEffect() };
        regions().push(region);
        hooks.select(region.id);
        notify(true);
        return;
      }
      draw();
    } else if (d.kind === 'moveRect') {
      applyMove(d.region, d.handle, d.startBox, d.start, p);
      const s = d.startBox;
      if (d.moved || d.region.x !== s.x || d.region.y !== s.y || d.region.w !== s.w || d.region.h !== s.h) notify(true);
      else draw();
    } else if (d.kind === 'paint') {
      stroke(d.region, d.last, p, 1);
      dropEmptyBrushes([d.region]);
      releaseGlow();
      notify(true);
    } else {
      for (const t of d.targets) stroke(t, d.last, p, 0);
      dropEmptyBrushes(d.targets);
      releaseGlow();
      notify(true);
    }
  }

  function onCancel(e: PointerEvent): void {
    activePointers.delete(e.pointerId);
    releaseCapture(e.pointerId);
    if (lookTap?.id === e.pointerId) lookTap = null;
    if (drag?.pointerId === e.pointerId) cancelDrag();
  }

  function onLeave(): void {
    if (lookTap || drag) return;
    hover = null;
    if (isBrushTool()) draw();
  }

  host.addEventListener('pointerdown', onDown);
  host.addEventListener('pointermove', onMove);
  host.addEventListener('pointerup', onUp);
  host.addEventListener('pointercancel', onCancel);
  host.addEventListener('pointerleave', onLeave);
  window.addEventListener('keydown', onKey);

  return {
    draw,
    deleteSelected,
    rerollSelected,
    setBrushSize(px: number): void {
      brushSize = Math.min(BRUSH_MAX, Math.max(BRUSH_MIN, px));
    },
    selectionRect,
    editedBox,
  };
}
