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

export async function detectEyes(bitmap: ImageBitmap, mode: 'band' | 'perEye', brows: boolean): Promise<Box[]> {
  const { FaceLandmarker } = await import('@mediapipe/tasks-vision');
  const result = (await landmarker()).detect(bitmap);
  const groups: EyeGroups = {
    left: uniqueIndices(FaceLandmarker.FACE_LANDMARKS_LEFT_EYE),
    right: uniqueIndices(FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE),
    leftBrow: uniqueIndices(FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW),
    rightBrow: uniqueIndices(FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW),
  };
  return eyeBoxes(result.faceLandmarks, groups, bitmap.width, bitmap.height, mode, brows);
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
