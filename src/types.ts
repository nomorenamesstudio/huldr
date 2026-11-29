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

/** Largest block-size scale the engine accepts: B = 16 × 12 = 192 px. */
export const MAX_SCALE = 12;

export type BlockSize = 's' | 'm' | 'l' | 'xl';
/** Block edge as a share of the photo's long side, so S..XL look the same on any photo. */
const BLOCK_SHARE: Record<BlockSize, number> = { s: 0.01, m: 0.016, l: 0.025, xl: 0.04 };

/** Block size → integer engine scale for this photo (spec §5.9, owner request 2026-11-29). */
export function blockScale(W: number, H: number, size: BlockSize): number {
  return Math.max(1, Math.min(MAX_SCALE, Math.round((Math.max(W, H) * BLOCK_SHARE[size]) / MCU)));
}

// hide: per-block mask over the core at the core's block size b (cols = ceil(coreW/b)), null for rect
// regions; w/h = bleed sizing (spec §5.4); b = block size in image px = MCU * scale (spec §5.9)
export type Core = { core: Rect; hide: Uint8Array | null; w: number; h: number; b: number };
