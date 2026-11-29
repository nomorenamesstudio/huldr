import { describe, expect, it } from 'vitest';
import { paintBlocks } from '../src/ui/brush.ts';

const withBlocks = (cols: number, rows: number, pts: [number, number][]): Uint8Array => {
  const b = new Uint8Array(cols * rows);
  for (const [c, r] of pts) b[r * cols + c] = 1;
  return b;
};

describe('paintBlocks', () => {
  it('r=1 at (20,20) -> only block (1,1)', () => {
    const cols = 8, rows = 8;
    const blocks = new Uint8Array(cols * rows);
    expect(paintBlocks(blocks, cols, rows, 20, 20, 1, 1)).toBe(true);
    expect(blocks).toEqual(withBlocks(cols, rows, [[1, 1]]));
  });

  it('r=10 at (16,16) -> the four blocks around the corner', () => {
    const cols = 8, rows = 8;
    const blocks = new Uint8Array(cols * rows);
    expect(paintBlocks(blocks, cols, rows, 16, 16, 10, 1)).toBe(true);
    expect(blocks).toEqual(withBlocks(cols, rows, [[0, 0], [1, 0], [0, 1], [1, 1]]));
  });

  it('painting at or beyond the image edge stays in range', () => {
    const cols = 4, rows = 4; // image 64x64
    const blocks = new Uint8Array(cols * rows);
    paintBlocks(blocks, cols, rows, -50, -50, 30, 1); // fully outside
    paintBlocks(blocks, cols, rows, 500, 500, 30, 1); // fully outside
    paintBlocks(blocks, cols, rows, -5, 8, 10, 1);    // brushes in from the left edge
    expect(blocks).toEqual(withBlocks(cols, rows, [[0, 0], [0, 1]]));
    expect(paintBlocks(blocks, cols, rows, 63, 63, 1, 1)).toBe(true); // bottom-right pixel
    expect(blocks).toEqual(withBlocks(cols, rows, [[0, 0], [0, 1], [3, 3]]));
  });

  it('repainting the same circle returns false', () => {
    const cols = 8, rows = 8;
    const blocks = new Uint8Array(cols * rows);
    expect(paintBlocks(blocks, cols, rows, 20, 20, 1, 1)).toBe(true);
    expect(paintBlocks(blocks, cols, rows, 20, 20, 1, 1)).toBe(false);
  });

  it('value 0 clears only the touched blocks', () => {
    const cols = 8, rows = 8;
    const blocks = new Uint8Array(cols * rows);
    paintBlocks(blocks, cols, rows, 16, 16, 10, 1);
    paintBlocks(blocks, cols, rows, 50, 50, 1, 1);
    expect(paintBlocks(blocks, cols, rows, 16, 16, 10, 0)).toBe(true);
    expect(blocks).toEqual(withBlocks(cols, rows, [[3, 3]]));
    expect(paintBlocks(blocks, cols, rows, 50, 50, 1, 0)).toBe(true);
    expect(blocks).toEqual(new Uint8Array(cols * rows));
  });
});
