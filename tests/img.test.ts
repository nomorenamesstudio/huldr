import { describe, expect, it } from 'vitest';
import { cloneImg, createImg, cropImg, pasteImg, type Img, type Rect } from '../src/img.ts';

function patternImg(w: number, h: number): Img {
  const img = createImg(w, h);
  for (let p = 0; p < w * h; p++) {
    img.data[p * 4 + 0] = p % 251;
    img.data[p * 4 + 1] = (p * 3) % 251;
    img.data[p * 4 + 2] = (p * 7) % 251;
  }
  return img;
}

describe('createImg', () => {
  it('creates w*h*4 zeroed data with alpha 255', () => {
    const img = createImg(3, 5);
    expect(img.width).toBe(3);
    expect(img.height).toBe(5);
    expect(img.data.length).toBe(3 * 5 * 4);
    for (let i = 0; i < img.data.length; i++) {
      expect(img.data[i]).toBe(i % 4 === 3 ? 255 : 0);
    }
  });
});

describe('cropImg + pasteImg', () => {
  it('crop then paste round trip equals the original', () => {
    const img = patternImg(8, 6);
    const rect: Rect = { x0: 2, y0: 1, x1: 6, y1: 5 };
    const cropped = cropImg(img, rect);
    expect(cropped.width).toBe(rect.x1 - rect.x0);
    expect(cropped.height).toBe(rect.y1 - rect.y0);
    const out = cloneImg(img);
    pasteImg(out, cropped, rect.x0, rect.y0);
    expect(out.data).toEqual(img.data);
  });

  it('full-image crop then paste round trip equals the original', () => {
    const img = patternImg(7, 9);
    const cropped = cropImg(img, { x0: 0, y0: 0, x1: img.width, y1: img.height });
    const out = cloneImg(img);
    pasteImg(out, cropped, 0, 0);
    expect(out.data).toEqual(img.data);
  });

  it('cloneImg copies data', () => {
    const img = patternImg(4, 4);
    const copy = cloneImg(img);
    expect(copy.data).toEqual(img.data);
    copy.data[0] = 123;
    expect(img.data[0]).not.toBe(123);
  });
});
