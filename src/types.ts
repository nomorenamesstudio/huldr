import type { Rect } from './img.ts';

/** UI grid block size in image px; the engine's block size is B = MCU * scale (spec §5.9). */
export const MCU = 16;

export type RectRegion = { id: number; kind: 'rect'; x: number; y: number; w: number; h: number; seed?: number; auto?: boolean; analog?: AnalogEffect }; // auto: made by Find eyes
export type BrushRegion = { id: number; kind: 'brush'; blocks: Uint8Array; cols: number; rows: number; seed?: number; analog?: AnalogEffect; pad?: number }; // pad: analog canvas margin override, set when boxes are merged
// blocks: one byte per 16 px image block, cols = ceil(W/16), rows = ceil(H/16); 1 = hidden
export type Region = RectRegion | BrushRegion;

// analog (0.2): the per-box effect is kept even while in Glitch mode, so switching
// back and forth keeps each box's pick (design: State)
export type AnalogEffect = 'burn' | 'tear' | 'scratch' | 'mirror';
// numbers are 0..1 sliders, one value per effect shared by all boxes with it;
// scratchSpread/mirror* optional so existing AnalogSettings literals type-check (missing = ANALOG_DEFAULTS)
// holes always show the single DARK colour (owner, 0.2): no backdrop setting
export type AnalogSettings = { burnSize: number; burnRim: number; tearRough: number; scratchViolence: number; scratchWidth: number; scratchSpread?: number; tearPaper?: number; mirrorReach?: number; mirrorMissing?: number; mirrorShatter?: number; mirrorMaterial?: number }; // mirrorMaterial: 0 plastic, 1 glass
export const ANALOG_DEFAULTS: AnalogSettings = { burnSize: 0.5, burnRim: 0.5, tearRough: 0.5, scratchViolence: 0.5, scratchWidth: 0.5, scratchSpread: 0.35, tearPaper: 0.5, mirrorReach: 0.2, mirrorMissing: 0.15, mirrorShatter: 0.5, mirrorMaterial: 0 };

// Digital (0.4): one style for the whole photo, like Analog's effect; missing = 'glitch'
export type DigitalEffect = 'glitch' | 'melt' | 'dither' | 'ascii';
// Dither and ASCII (design 2026-12-13): sliders 0..1, discrete choices as words like Settings.colour; missing = defaults
export type DitherSettings = { size: number; palette: 'bw' | '4' | '8'; pattern: 'grid' | 'diffuse'; overflow: number; ragged: number; shape: number };
export const DITHER_DEFAULTS: DitherSettings = { size: 0.55, palette: 'bw', pattern: 'grid', overflow: 0.5, ragged: 0.6, shape: 0 };
export type AsciiChars = 'symbols' | 'numbers' | 'binary' | 'kana';
export type AsciiSettings = { size: number; ink: 'light' | 'colour'; ground: 'black' | 'photo'; chars: AsciiChars; overflow: number; ragged: number; shape: number };
export const ASCII_DEFAULTS: AsciiSettings = { size: 0.7, ink: 'light', ground: 'black', chars: 'symbols', overflow: 0.35, ragged: 0.45, shape: 0 };
// Melt sliders, 0..1 each; missing = MELT_DEFAULTS
export type MeltSettings = { reach: number; drip: number; wobble: number; taper: number; sort: number };
export const MELT_DEFAULTS: MeltSettings = { reach: 0.35, drip: 0.5, wobble: 0.3, taper: 0, sort: 0 };

export type Settings = {
  intensity: number;
  bleed: number;
  jag: number;
  seed: number;
  scramble: boolean;
  scale: number;
  colour: 'auto' | 'colour' | 'mono'; // spec §5.10
  // optional so every existing Settings literal still type-checks; missing = glitch / ANALOG_DEFAULTS
  technique?: 'glitch' | 'analog';
  analog?: AnalogSettings;
  digital?: DigitalEffect;
  melt?: MeltSettings;
  dither?: DitherSettings;
  ascii?: AsciiSettings;
};
export const DEFAULTS: Settings = { intensity: 0.7, bleed: 1.0, jag: 2, seed: 0, scramble: true, scale: 1, colour: 'auto', technique: 'glitch', analog: ANALOG_DEFAULTS, digital: 'glitch', melt: MELT_DEFAULTS, dither: DITHER_DEFAULTS, ascii: ASCII_DEFAULTS }; // seed randomised by UI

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
