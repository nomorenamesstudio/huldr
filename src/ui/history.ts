import { ANALOG_DEFAULTS, ASCII_DEFAULTS, DITHER_DEFAULTS, MELT_DEFAULTS, type AnalogEffect, type Region, type Settings } from '../types.ts';

/** Everything an edit can change; snapshotted as a deep copy per step. */
export type EditState = { regions: Region[]; settings: Settings; nextId: number; selected: number | null };
export type Snapshot = EditState & { defaultEffect: AnalogEffect };

export type History<T> = {
  reset(s: T): void; // baseline: undoing every step lands here
  push(s: T): void; // state after a finished edit; drops the redo steps
  undo(): T | null;
  redo(): T | null;
  canUndo(): boolean;
  canRedo(): boolean;
};

/** A list of snapshots with a cursor. Pure, no DOM. */
export function createHistory<T>(limit = 50): History<T> {
  let stack: T[] = [];
  let cur = -1;
  return {
    reset(s) {
      stack = [s];
      cur = 0;
    },
    push(s) {
      stack.splice(cur + 1); // a new edit drops the redo steps
      stack.push(s);
      if (stack.length > limit + 1) stack.shift(); // the baseline plus `limit` edit steps
      cur = stack.length - 1;
    },
    undo() {
      return cur > 0 ? stack[--cur] : null;
    },
    redo() {
      return cur < stack.length - 1 ? stack[++cur] : null;
    },
    canUndo: () => cur > 0,
    canRedo: () => cur < stack.length - 1,
  };
}

/** Deep copy of a region list: brush block arrays included. */
export function copyRegions(regions: Region[]): Region[] {
  return regions.map((r) => (r.kind === 'brush' ? { ...r, blocks: r.blocks.slice() } : { ...r }));
}

/** Deep copy of everything an edit can change, plus the UI's default effect. */
export function snapshot(state: EditState, defaultEffect: AnalogEffect): Snapshot {
  return {
    regions: copyRegions(state.regions),
    settings: {
      ...state.settings,
      analog: { ...state.settings.analog ?? ANALOG_DEFAULTS },
      melt: { ...state.settings.melt ?? MELT_DEFAULTS },
      dither: { ...state.settings.dither ?? DITHER_DEFAULTS },
      ascii: { ...state.settings.ascii ?? ASCII_DEFAULTS },
    },
    nextId: state.nextId,
    selected: state.selected,
    defaultEffect,
  };
}
