import { describe, expect, it } from 'vitest';
import { boxFromDrag, dragBox, hitTest, type Box } from '../src/ui/rectEdit.ts';

const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });

describe('hitTest', () => {
  const b = box(100, 100, 60, 40); // edges: x 100..160, y 100..140
  const R = 8;

  it('hits the four corners', () => {
    expect(hitTest(b, { x: 100, y: 100 }, R)).toBe('nw');
    expect(hitTest(b, { x: 160, y: 100 }, R)).toBe('ne');
    expect(hitTest(b, { x: 100, y: 140 }, R)).toBe('sw');
    expect(hitTest(b, { x: 160, y: 140 }, R)).toBe('se');
  });

  it('hits the four edges between the corners', () => {
    expect(hitTest(b, { x: 130, y: 100 }, R)).toBe('n');
    expect(hitTest(b, { x: 130, y: 140 }, R)).toBe('s');
    expect(hitTest(b, { x: 100, y: 120 }, R)).toBe('w');
    expect(hitTest(b, { x: 160, y: 120 }, R)).toBe('e');
  });

  it('inside away from the edges is move; corners win over edges', () => {
    expect(hitTest(b, { x: 130, y: 120 }, R)).toBe('move');
    expect(hitTest(b, { x: 104, y: 100 }, R)).toBe('nw');
  });

  it('points just outside within handleR still grab', () => {
    expect(hitTest(b, { x: 96, y: 120 }, R)).toBe('w');
    expect(hitTest(b, { x: 95, y: 95 }, R)).toBe('nw');
  });

  it('points beyond handleR outside are null', () => {
    expect(hitTest(b, { x: 200, y: 200 }, R)).toBeNull();
    expect(hitTest(b, { x: 100, y: 160 }, R)).toBeNull();
    expect(hitTest(b, { x: 169, y: 120 }, R)).toBeNull();
  });
});

describe('dragBox', () => {
  const b = box(100, 100, 60, 40);
  const W = 200, H = 200;

  it("dragging 'se' past 'nw' flips into a positive box", () => {
    expect(dragBox(b, 'se', -150, -120, W, H)).toEqual(box(10, 20, 90, 80));
  });

  it("dragging 'nw' past 'se' flips too", () => {
    expect(dragBox(b, 'nw', 150, 120, W, H)).toEqual(box(160, 140, 40, 60));
  });

  it('resizes clamp at the image edges', () => {
    expect(dragBox(b, 'se', 100, 100, W, H)).toEqual(box(100, 100, 100, 100));
    expect(dragBox(b, 'nw', -150, -150, W, H)).toEqual(box(0, 0, 160, 140));
  });

  it("'move' clamps at the image edges", () => {
    expect(dragBox(b, 'move', 500, 500, W, H)).toEqual(box(140, 160, 60, 40));
    expect(dragBox(b, 'move', -500, -500, W, H)).toEqual(box(0, 0, 60, 40));
    expect(dragBox(b, 'move', 10, -10, W, H)).toEqual(box(110, 90, 60, 40));
  });
});

describe('boxFromDrag', () => {
  it('zero area -> null (Review Focus 2)', () => {
    expect(boxFromDrag({ x: 50, y: 50 }, { x: 50, y: 50 }, 200, 200)).toBeNull();
    expect(boxFromDrag({ x: 50, y: 50 }, { x: 90, y: 50 }, 200, 200)).toBeNull(); // flat
    expect(boxFromDrag({ x: 50, y: 50 }, { x: 50, y: 90 }, 200, 200)).toBeNull(); // thin
  });

  it('3x3 drag -> 3x3 box', () => {
    expect(boxFromDrag({ x: 5, y: 5 }, { x: 8, y: 8 }, 200, 200)).toEqual(box(5, 5, 3, 3));
  });

  it('normalises direction and clamps to the image', () => {
    expect(boxFromDrag({ x: 80, y: 90 }, { x: 20, y: 30 }, 200, 200)).toEqual(box(20, 30, 60, 60));
    expect(boxFromDrag({ x: -20, y: 150 }, { x: 230, y: 190 }, 200, 200)).toEqual(box(0, 150, 200, 40));
    expect(boxFromDrag({ x: -50, y: -50 }, { x: -10, y: -10 }, 200, 200)).toBeNull();
  });
});
