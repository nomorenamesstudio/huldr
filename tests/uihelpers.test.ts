import { describe, expect, it, vi } from 'vitest';
import { placeBar } from '../src/ui/boxbar.ts';
import { tipPosition } from '../src/ui/tips.ts';
import { QUALITY, runSave, saveLabel, saveMethod } from '../src/ui/save.ts';
import { spillLabel } from '../src/ui/look.ts';
import { drawerFor } from '../src/ui/dock.ts';

const area = { x: 0, y: 0, w: 400, h: 600 };

describe('placeBar', () => {
  it('centres above the box by default', () => {
    expect(placeBar({ x: 100, y: 200, w: 200, h: 50 }, { w: 180, h: 42 }, area)).toEqual({ x: 110, y: 146, below: false });
  });
  it('flips below when there is no room above', () => {
    expect(placeBar({ x: 100, y: 20, w: 200, h: 50 }, { w: 180, h: 42 }, area)).toEqual({ x: 110, y: 82, below: true });
  });
  it('clamps to the area edges with an 8 px margin', () => {
    expect(placeBar({ x: -50, y: 200, w: 60, h: 50 }, { w: 180, h: 42 }, area).x).toBe(8);
    expect(placeBar({ x: 380, y: 200, w: 60, h: 50 }, { w: 180, h: 42 }, area).x).toBe(400 - 180 - 8);
  });
});

describe('tipPosition', () => {
  const tip = { w: 280, h: 90 };
  it('sits above the target when it fits, arrow over the target centre', () => {
    const p = tipPosition({ x: 250, y: 500, w: 60, h: 50 }, area, tip, 'above');
    expect(p.side).toBe('above');
    expect(p.y).toBe(500 - 90 - 14);
    expect(p.x).toBe(400 - 280 - 8);
    expect(p.arrowX).toBe(250 + 30 - p.x);
  });
  it('goes below when there is no room above', () => {
    const p = tipPosition({ x: 20, y: 30, w: 60, h: 50 }, area, tip, 'above');
    expect(p.side).toBe('below');
    expect(p.y).toBe(30 + 50 + 14);
    expect(p.x).toBe(8);
  });
  it('keeps the arrow inside the bubble', () => {
    const p = tipPosition({ x: 0, y: 500, w: 4, h: 4 }, area, tip, 'above');
    expect(p.arrowX).toBeGreaterThanOrEqual(18);
  });
});

describe('save', () => {
  it('prefers share, then the picker, then a download', () => {
    expect(saveMethod({ canShareFiles: true, hasPicker: true })).toBe('share');
    expect(saveMethod({ canShareFiles: false, hasPicker: true })).toBe('picker');
    expect(saveMethod({ canShareFiles: false, hasPicker: false })).toBe('download');
  });
  it('labels each method', () => {
    expect(saveLabel('share')).toBe('Save to Photos');
    expect(saveLabel('picker')).toBe('Save as…');
    expect(saveLabel('download')).toBe('Download');
  });
  it('maps quality names', () => {
    expect(QUALITY).toEqual({ smaller: 80, high: 92, best: 98 });
  });
  it('treats AbortError as a cancel, not an error', async () => {
    const file = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
    const abort = Object.assign(new Error('x'), { name: 'AbortError' });
    const share = vi.fn().mockRejectedValue(abort);
    expect(await runSave('share', file, 'a.jpg', { share })).toBe('cancelled');
    const boom = vi.fn().mockRejectedValue(new Error('nope'));
    await expect(runSave('share', file, 'a.jpg', { share: boom })).rejects.toThrow('nope');
    const ok = vi.fn().mockResolvedValue(undefined);
    expect(await runSave('share', file, 'a.jpg', { share: ok })).toBe('saved');
    expect(ok.mock.calls[0][0].files[0].name).toBe('a.jpg');
  });
});

describe('look labels', () => {
  it('names spill levels', () => {
    expect([0, 0.3, 0.5, 0.8, 1, 1.4, 1.5, 2].map(spillLabel)).toEqual(['Off', 'Low', 'Low', 'Medium', 'Medium', 'High', 'High', 'Max']);
  });
});

describe('dock', () => {
  it('opens the drawer only for tools with options', () => {
    expect(drawerFor('box')).toBeNull();
    expect(drawerFor('paint')).toBe('size');
    expect(drawerFor('erase')).toBe('size');
    expect(drawerFor('eyes')).toBe('eyes');
  });
});

import { latestWins } from '../src/ui/serial.ts';

describe('latestWins', () => {
  it('runs once at a time and replays only the newest request made meanwhile', async () => {
    const seen: number[] = [];
    let release!: () => void;
    const run = latestWins(async (n: number) => {
      seen.push(n);
      if (n === 1) await new Promise<void>((r) => (release = r));
    });
    run(1);
    run(2);
    run(3); // 2 is superseded by 3 while 1 runs
    expect(seen).toEqual([1]);
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([1, 3]);
  });
  it('cancel() drops a queued request', async () => {
    const seen: number[] = [];
    let release!: () => void;
    const run = latestWins(async (n: number) => {
      seen.push(n);
      if (n === 1) await new Promise<void>((r) => (release = r));
    });
    run(1);
    run(2);
    run.cancel();
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([1]);
  });
});

import { shouldClose } from '../src/ui/sheetdrag.ts';

describe('sheet drag to close', () => {
  it('closes on a long drag or a quick flick, not on a small nudge', () => {
    expect(shouldClose(100, 600)).toBe(true);
    expect(shouldClose(40, 50)).toBe(true);
    expect(shouldClose(40, 400)).toBe(false);
    expect(shouldClose(10, 10)).toBe(false);
    expect(shouldClose(-120, 100)).toBe(false);
  });
});

import { isCompareKey, spaceAction } from '../src/ui/keys.ts';

describe('hold keys', () => {
  it('Space pans only when the editor is up and no control owns the key', () => {
    expect(spaceAction('other', true)).toEqual({ pan: true, prevent: true });
    expect(spaceAction('other', false)).toEqual({ pan: false, prevent: false });
    expect(spaceAction('text', true)).toEqual({ pan: false, prevent: false });
    expect(spaceAction('button', true)).toEqual({ pan: false, prevent: false });
    expect(spaceAction('slider', true)).toEqual({ pan: false, prevent: true }); // swallowed, or the panel scrolls
  });
  it('backslash compares, by key or by code', () => {
    expect(isCompareKey({ key: '\\', code: 'Backslash' })).toBe(true);
    expect(isCompareKey({ key: '\\', code: '' })).toBe(true);
    expect(isCompareKey({ key: '§', code: 'Backslash' })).toBe(true); // layouts that print something else there
    expect(isCompareKey({ key: 'a', code: 'KeyA' })).toBe(false);
    expect(isCompareKey({ key: ' ', code: 'Space' })).toBe(false);
  });
});

import { isPull } from '../src/ui/sheetdrag.ts';

describe('sheet pull intent', () => {
  it('needs a clear downward move', () => {
    expect(isPull(0, 30)).toBe(true);
    expect(isPull(2, 8)).toBe(false); // a wobble
    expect(isPull(30, 30)).toBe(false); // diagonal, could be a slider
    expect(isPull(0, -30)).toBe(false);
  });
});
