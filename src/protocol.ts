import type { Img, Rect } from './img.ts';
import type { Region, Settings } from './types.ts';

export type ToWorker =
  | { type: 'load'; image: Img }
  | { type: 'render'; job: number; regions: Region[]; settings: Settings }
  | { type: 'export'; job: number; renderJob: number; quality: number };

export type Crop = { rect: Rect; image: Img };

export type FromWorker =
  | { type: 'rendered'; job: number; crops: Crop[] }
  | { type: 'exported'; job: number; jpeg: Uint8Array }
  | { type: 'error'; job: number; message: string };
