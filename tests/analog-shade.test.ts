import { describe, expect, it } from 'vitest';
import { shade } from '../src/analog/height.ts';

const W = 48;
const H = 32;
const C = (W + H) / 2; // crest on the x+y = C line
const SLOPE = 8; // px of ramp on either side of the crest

/**
 * A ridge whose profile runs top-left → bottom-right: it rises from the
 * top-left corner, crests along x+y = C, and falls away to the bottom-right
 * corner. Its top-left slope (x+y < C) faces the fixed top-left light.
 */
function ridgeHeight(sign: number): Float32Array {
  const h = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) h[y * W + x] = sign * Math.max(0, 1 - Math.abs(x + y - C) / SLOPE);
  return h;
}

describe('shade', () => {
  it('shade: a ridge running top-left→bottom-right is brighter on its top-left side', () => {
    const light = shade(ridgeHeight(1), W, H, 1);
    const mean = (test: (x: number, y: number) => boolean): number => {
      let sum = 0,
        n = 0;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (test(x, y)) {
            sum += light[y * W + x];
            n++;
          }
      expect(n).toBeGreaterThan(0);
      return sum / n;
    };
    // probes on the ramps, clear of the crest kink and of the flat surrounds
    const tl = mean((x, y) => x + y >= C - 6 && x + y <= C - 3);
    const br = mean((x, y) => x + y >= C + 3 && x + y <= C + 6);
    expect(tl).toBeGreaterThan(br);
    expect(tl).toBeGreaterThan(1); // the lit slope comes out brighter than flat
    expect(br).toBeLessThan(1); // the far slope turns away
  });

  it('shade: flipping the height sign flips which side is brighter', () => {
    const light = shade(ridgeHeight(-1), W, H, 1);
    let tl = 0,
      br = 0,
      ntl = 0,
      nbr = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const d = x + y - C;
        if (d >= -6 && d <= -3) {
          tl += light[y * W + x];
          ntl++;
        } else if (d >= 3 && d <= 6) {
          br += light[y * W + x];
          nbr++;
        }
      }
    expect(tl / ntl).toBeLessThan(br / nbr);
  });

  it('shade: flat height map gives all 1.0', () => {
    const light = shade(new Float32Array(W * H), W, H, 1);
    for (let i = 0; i < light.length; i++) expect(light[i]).toBe(1);
  });

  it('shade: strength 0 gives all 1.0', () => {
    const light = shade(ridgeHeight(1), W, H, 0);
    for (let i = 0; i < light.length; i++) expect(light[i]).toBe(1);
  });
});
