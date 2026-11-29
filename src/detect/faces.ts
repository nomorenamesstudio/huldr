import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { eyeBoxes, type EyeGroups } from './eyes.ts';
import type { Box } from '../ui/rectEdit.ts';

let landmarkerPromise: Promise<FaceLandmarker> | null = null;

function landmarker(): Promise<FaceLandmarker> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
      const wasmFileset = await FilesetResolver.forVisionTasks('./wasm');
      return FaceLandmarker.createFromOptions(wasmFileset, {
        baseOptions: { modelAssetPath: './models/face_landmarker.task' },
        runningMode: 'IMAGE',
        numFaces: 10,
      });
    })();
    // a failed load must not be cached forever: clear it so the next click retries
    landmarkerPromise.catch(() => {
      landmarkerPromise = null;
    });
  }
  return landmarkerPromise;
}

function uniqueIndices(connections: readonly { start: number; end: number }[]): number[] {
  return [...new Set(connections.flatMap((c) => [c.start, c.end]))];
}

export async function detectAvailable(): Promise<boolean> {
  try {
    const res = await fetch('./models/face_landmarker.task', { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

type R = { x: number; y: number; w: number; h: number };

/** Overlapping square tiles (side `tile`, step `stride`) that cover a w×h image edge to edge. */
export function tileRects(w: number, h: number, tile: number, stride: number): R[] {
  if (w <= tile && h <= tile) return [{ x: 0, y: 0, w, h }];
  const starts = (len: number): number[] => {
    if (len <= tile) return [0];
    const out: number[] = [];
    for (let p = 0; p + tile < len; p += stride) out.push(p);
    out.push(len - tile);
    return out;
  };
  const out: R[] = [];
  for (const y of starts(h)) for (const x of starts(w)) out.push({ x, y, w: Math.min(tile, w), h: Math.min(tile, h) });
  return out;
}

const iou = (a: R, b: R): number => {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
};

/** The same face found by several passes becomes one box: the union, so nothing shrinks. */
export function mergeBoxes(boxes: R[], threshold = 0.3): R[] {
  const out: R[] = [];
  for (const b of boxes) {
    const hit = out.findIndex((o) => iou(o, b) > threshold);
    if (hit < 0) {
      out.push({ ...b });
      continue;
    }
    const o = out[hit];
    const x0 = Math.min(o.x, b.x), y0 = Math.min(o.y, b.y);
    out[hit] = { x: x0, y: y0, w: Math.max(o.x + o.w, b.x + b.w) - x0, h: Math.max(o.y + o.h, b.y + b.h) - y0 };
  }
  return out;
}

/**
 * Find eye boxes. The detector looks at a 128 px version of whatever it's given,
 * so small faces in group shots vanish in a whole-image pass; overlapping tiles
 * catch them, and duplicates merge.
 */
export async function detectEyes(bitmap: ImageBitmap, mode: 'band' | 'perEye', brows: boolean): Promise<Box[]> {
  const { FaceLandmarker } = await import('@mediapipe/tasks-vision');
  const lm = await landmarker();
  const groups: EyeGroups = {
    left: uniqueIndices(FaceLandmarker.FACE_LANDMARKS_LEFT_EYE),
    right: uniqueIndices(FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE),
    leftBrow: uniqueIndices(FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW),
    rightBrow: uniqueIndices(FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW),
  };
  const W = bitmap.width, H = bitmap.height;
  const all: Box[] = eyeBoxes(lm.detect(bitmap).faceLandmarks, groups, W, H, mode, brows);
  const tile = Math.max(256, Math.round(0.45 * Math.max(W, H)));
  for (const t of tileRects(W, H, tile, Math.round(tile * 0.6))) {
    if (t.w === W && t.h === H) continue;
    const sub = await createImageBitmap(bitmap, t.x, t.y, t.w, t.h);
    try {
      // tile-normalised landmarks -> whole-image normalised
      const faces = lm.detect(sub).faceLandmarks.map((f) => f.map((p) => ({ x: (p.x * t.w + t.x) / W, y: (p.y * t.h + t.y) / H })));
      all.push(...eyeBoxes(faces, groups, W, H, mode, brows));
    } finally {
      sub.close();
    }
  }
  return mergeBoxes(all);
}

// scale boxes from a downscaled bitmap back up to W×H; floor start, ceil end, clamp
export function scaleBoxes(boxes: Box[], factor: number, W: number, H: number): Box[] {
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  return boxes.map((b) => {
    const x0 = clamp(Math.floor(b.x * factor), W);
    const y0 = clamp(Math.floor(b.y * factor), H);
    const x1 = clamp(Math.ceil((b.x + b.w) * factor), W);
    const y1 = clamp(Math.ceil((b.y + b.h) * factor), H);
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  });
}
