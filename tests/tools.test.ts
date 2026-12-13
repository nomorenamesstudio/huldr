import { describe, expect, it } from 'vitest';
import { roundBox } from '../src/ui/tools.ts';

describe('roundBox', () => {
  it('integer boxes are unchanged', () => {
    expect(roundBox({ x: 3, y: 5, w: 10, h: 20 })).toEqual({ x: 3, y: 5, w: 10, h: 20 });
  });

  it('floors x/y and ceils the far edges', () => {
    // x 1.2..4.3, y 2.8..7.4 -> 1..5, 2..8
    expect(roundBox({ x: 1.2, y: 2.8, w: 3.1, h: 4.6 })).toEqual({ x: 1, y: 2, w: 4, h: 6 });
    // far edges round outward even when x/y are already integers
    expect(roundBox({ x: 5, y: 5, w: 2.5, h: 3.2 })).toEqual({ x: 5, y: 5, w: 3, h: 4 });
    // integer-valued floats stay put
    expect(roundBox({ x: 4.0, y: 6.0, w: 8.0, h: 12.0 })).toEqual({ x: 4, y: 6, w: 8, h: 12 });
  });

  it('a sub-pixel box snaps to a 1px box', () => {
    expect(roundBox({ x: 5.2, y: 5.2, w: 0.4, h: 0.4 })).toEqual({ x: 5, y: 5, w: 1, h: 1 });
  });
});

import { fadeLevel, isTap, routePointer, TAP_PX } from '../src/ui/tools.ts';

describe('Look tap vs drag', () => {
  it('a finger that barely moves is a tap, a drag is not', () => {
    expect(isTap(0, 0)).toBe(true);
    expect(isTap(3, 4)).toBe(true); // 5 px
    expect(isTap(TAP_PX, 0)).toBe(true);
    expect(isTap(7, 7)).toBe(true); // 9.9 px
    expect(isTap(8, 8)).toBe(false); // 11.3 px
    expect(isTap(40, 0)).toBe(false);
    expect(isTap(0, -30)).toBe(false);
  });
});

describe('pointer routing with Look open on a phone', () => {
  it('one pointer moves the photo, never the tool', () => {
    expect(routePointer(true, 1)).toBe('view');
  });

  it('two fingers still pinch/pan the view, Look open or not', () => {
    expect(routePointer(true, 2)).toBe('pinch');
    expect(routePointer(false, 2)).toBe('pinch');
  });

  it('a closed Look keeps the tool', () => {
    expect(routePointer(false, 1)).toBe('tool');
  });
});

describe('paint highlight fade', () => {
  it('is full at release, half way at 350 ms, gone after 700 ms', () => {
    expect(fadeLevel(0)).toBe(1);
    expect(fadeLevel(350)).toBeCloseTo(0.5);
    expect(fadeLevel(700)).toBe(0);
    expect(fadeLevel(5000)).toBe(0);
    expect(fadeLevel(-10)).toBe(1);
  });
});
