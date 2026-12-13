import { describe, expect, it } from 'vitest';
import { createHistory, snapshot, type EditState } from '../src/ui/history.ts';
import { DEFAULTS, ASCII_DEFAULTS, DITHER_DEFAULTS, MELT_DEFAULTS, type Settings } from '../src/types.ts';

describe('createHistory', () => {
  it('undo() at the start returns null', () => {
    const h = createHistory<string>();
    h.reset('base');
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
    expect(h.undo()).toBeNull();
  });

  it('push, undo and redo move the cursor through the steps', () => {
    const h = createHistory<string>();
    h.reset('base');
    h.push('one');
    h.push('two');
    expect(h.canUndo()).toBe(true);
    expect(h.undo()).toBe('one');
    expect(h.undo()).toBe('base'); // undoing every step lands on the baseline
    expect(h.undo()).toBeNull();
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(true);
    expect(h.redo()).toBe('one');
    expect(h.redo()).toBe('two');
    expect(h.redo()).toBeNull();
    expect(h.canRedo()).toBe(false);
  });

  it('a new push drops the redo steps', () => {
    const h = createHistory<string>();
    h.reset('base');
    h.push('one');
    h.push('two');
    h.undo(); // sitting on 'one'
    h.push('three'); // 'two' is gone
    expect(h.canRedo()).toBe(false);
    expect(h.redo()).toBeNull();
    expect(h.undo()).toBe('one');
    expect(h.undo()).toBe('base');
    expect(h.undo()).toBeNull();
  });

  it('keeps the last 50 edit steps', () => {
    const h = createHistory<number>();
    h.reset(0);
    for (let i = 1; i <= 80; i++) h.push(i);
    let oldest: number | null = null;
    let steps = 0;
    for (let s = h.undo(); s !== null; s = h.undo()) {
      oldest = s;
      steps++;
    }
    expect(steps).toBe(50);
    expect(oldest).toBe(30); // the oldest 30 pushes fell off the cap
  });

  it('reset starts a fresh history', () => {
    const h = createHistory<string>();
    h.reset('a');
    h.push('b');
    h.reset('fresh');
    expect(h.canUndo()).toBe(false);
    expect(h.canRedo()).toBe(false);
    expect(h.undo()).toBeNull();
    h.push('x');
    expect(h.undo()).toBe('fresh');
  });
});

describe('snapshot with Melt', () => {
  it('keeps digital and a private copy of melt', () => {
    const settings: Settings = { ...DEFAULTS, digital: 'melt', melt: { reach: 0.8, drip: 0.6, wobble: 0.4, taper: 0.7, sort: 0.5 } };
    const state: EditState = { regions: [], settings, nextId: 1, selected: null };
    const snap = snapshot(state, 'burn');

    expect(snap.settings.digital).toBe('melt');
    expect(snap.settings.melt).toEqual({ reach: 0.8, drip: 0.6, wobble: 0.4, taper: 0.7, sort: 0.5 });

    state.settings.melt!.reach = 0.1;
    expect(snap.settings.melt!.reach).toBe(0.8);
    expect(snap.settings.melt).not.toBe(MELT_DEFAULTS);
  });
});

describe('snapshot with Dither and ASCII', () => {
  it('keeps digital and private copies of dither and ascii', () => {
    const settings: Settings = {
      ...DEFAULTS,
      digital: 'dither',
      dither: { ...DITHER_DEFAULTS, palette: '4', size: 0.6 },
      ascii: { ...ASCII_DEFAULTS, chars: 'kana', ink: 'colour' },
    };
    const state: EditState = { regions: [], settings, nextId: 1, selected: null };
    const snap = snapshot(state, 'burn');

    expect(snap.settings.digital).toBe('dither');
    expect(snap.settings.dither).toEqual({ ...DITHER_DEFAULTS, palette: '4', size: 0.6 });
    expect(snap.settings.ascii).toEqual({ ...ASCII_DEFAULTS, chars: 'kana', ink: 'colour' });

    state.settings.dither!.palette = '8';
    state.settings.ascii!.chars = 'binary';
    expect(snap.settings.dither!.palette).toBe('4');
    expect(snap.settings.ascii!.chars).toBe('kana');
    expect(snap.settings.dither).not.toBe(DITHER_DEFAULTS);
    expect(snap.settings.ascii).not.toBe(ASCII_DEFAULTS);
  });
});
