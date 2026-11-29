import type { Rect } from './img.ts';

export const MCU = 16;

export type RectRegion = { id: number; kind: 'rect'; x: number; y: number; w: number; h: number; seed?: number };
export type BrushRegion = { id: number; kind: 'brush'; blocks: Uint8Array; cols: number; rows: number; seed?: number };
// blocks: one byte per 16 px image block, cols = ceil(W/16), rows = ceil(H/16); 1 = hidden
export type Region = RectRegion | BrushRegion;

export type Settings = { intensity: number; bleed: number; jag: number; seed: number; scramble: boolean };
export const DEFAULTS: Settings = { intensity: 0.7, bleed: 1.0, jag: 2, seed: 0, scramble: true }; // seed randomised by UI

// hide: per-block mask over the core (cols = ceil(coreW/16)), null for rect regions; w/h = bleed sizing (spec §5.4)
export type Core = { core: Rect; hide: Uint8Array | null; w: number; h: number };
