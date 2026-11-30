import type { AnalogEffect, Region } from '../types.ts';

/** Set `analog` on every region missing one; never overwrites an existing pick.
 *  Used when a new box is made and when switching Glitch -> Analog. */
export function assignEffects(regions: Region[], def: AnalogEffect): void {
  for (const r of regions) if (r.analog == null) r.analog = def;
}
