import { describe, expect, it } from 'vitest';
import { createHistory } from '../src/ui/history.ts';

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
