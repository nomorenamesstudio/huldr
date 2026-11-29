import type { Rect } from './img.ts';

/** UI grid block size in image px; the engine's block size is B = MCU * scale (spec §5.9). */
export const MCU = 16;

export type RectRegion = { id: number; kind: 'rect'; x: number; y: number; w: number; h: number; seed?: number; auto?: boolean }; // auto: made by Find eyes
export type BrushRegion = { id: number; kind: 'brush'; blocks: Uint8Array; cols: number; rows: number; seed?: number };
// blocks: one byte per 16 px image block, cols = ceil(W/16), rows = ceil(H/16); 1 = hidden
export type Region = RectRegion | BrushRegion;

export type Settings = {
  intensity: number;
  bleed: number;
  jag: number;
  seed: number;
  scramble: boolean;
  scale: number;
  colour: 'auto' | 'colour' | 'mono'; // spec §5.10
};
export const DEFAULTS: Settings = { intensity: 0.7, bleed: 1.0, jag: 2, seed: 0, scramble: true, scale: 1, colour: 'auto' }; // seed randomised by UI

/** Block-size scale for the UI's "Auto" (spec §5.9); the engine only ever sees an integer. */
export function autoScale(W: number, H: number): number {
  return Math.max(1, Math.min(4, Math.round(Math.max(W, H) / 1500)));
}

// hide: per-block mask over the core at the core's block size b (cols = ceil(coreW/b)), null for rect
// regions; w/h = bleed sizing (spec §5.4); b = block size in image px = MCU * scale (spec §5.9)
export type Core = { core: Rect; hide: Uint8Array | null; w: number; h: number; b: number };
