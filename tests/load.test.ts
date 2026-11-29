import { describe, expect, it } from 'vitest';
import type { Img } from '../src/img.ts';
import { flattenAlpha, loadImage } from '../src/image/load.ts';

function px(...rgba: number[]): Img {
  return { width: 1, height: 1, data: new Uint8ClampedArray(rgba) };
}

describe('flattenAlpha', () => {
  it('a fully transparent pixel becomes white', () => {
    const img = px(255, 0, 0, 0);
    flattenAlpha(img);
    expect([...img.data]).toEqual([255, 255, 255, 255]);
  });

  it('half-transparent black becomes mid-grey', () => {
    const img = px(0, 0, 0, 128);
    flattenAlpha(img);
    for (const c of [img.data[0], img.data[1], img.data[2]]) {
      expect(c).toBeGreaterThanOrEqual(126);
      expect(c).toBeLessThanOrEqual(128);
    }
    expect(img.data[3]).toBe(255);
  });

  it('opaque pixels are unchanged', () => {
    const img = px(10, 20, 30, 255);
    flattenAlpha(img);
    expect([...img.data]).toEqual([10, 20, 30, 255]);
  });
});

describe('loadImage', () => {
  it('rejects HEIC with the exact message before touching any DOM API', async () => {
    await expect(loadImage(new Blob([], { type: 'image/heic' }))).rejects.toThrow(
      "HEIC isn't supported. Export the photo as JPEG or PNG first.",
    );
  });
});
