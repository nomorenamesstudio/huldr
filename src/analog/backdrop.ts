import type { Backdrop } from '../types.ts';

/** What shows through burn holes and tears (Print only). Transparent keeps the
 *  paper RGB under alpha 0, never original pixels: a viewer that drops alpha
 *  must still see nothing of what was there. */
export function backdropRgba(b: Backdrop): [number, number, number, number] {
  if (b === 'dark') return [38, 32, 28, 255];
  if (b === 'transparent') return [242, 238, 228, 0];
  return [242, 238, 228, 255];
}
