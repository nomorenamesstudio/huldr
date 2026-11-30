import type { Img, Rect } from './img.ts';
import type { Region, Settings } from './types.ts';

export type ToWorker =
  | { type: 'load'; image: Img }
  | { type: 'loadFile'; file: Blob }
  | { type: 'render'; job: number; regions: Region[]; settings: Settings }
  | { type: 'export'; job: number; renderJob: number; quality: number };

export type Crop = { rect: Rect; image: Img };

export type FromWorker =
  | { type: 'loaded'; width: number; height: number }
  | { type: 'rendered'; job: number; crops: Crop[] }
  | { type: 'exported'; job: number; bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' }
  | { type: 'error'; job: number; message: string };
