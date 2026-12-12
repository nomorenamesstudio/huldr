import { describe, expect, it } from 'vitest';
import { Rng } from '../src/rng.ts';
import type { Rect } from '../src/img.ts';
import type { Impact } from '../src/analog/mirror/impacts.ts';
import { buildLabels, mirrorCanvas, reachRadius, type Shard } from '../src/analog/mirror/web.ts';

/** A circular hand-built impact (rect boxes get elliptical ones from impactsOf). */
function imp(x: number, y: number, rx: number, ry = rx): Impact {
  return { x, y, rx, ry, strength: Math.max(rx, ry) };
}

function at(canvas: Rect, labels: Int32Array, x: number, y: number): number {
  return labels[(y - canvas.y0) * (canvas.x1 - canvas.x0) + (x - canvas.x0)]!;
}

/** Label changes along a circle, used to count radials: at a radius that stays
 *  inside the first ring, every change is a radial crack. */
function transitions(labels: Int32Array, canvas: Rect, c: Impact, radius: number): number {
  const n = 4096;
  let prev = -2;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const th = (i / n) * 2 * Math.PI;
    const l = at(canvas, labels, Math.round(c.x + Math.cos(th) * radius), Math.round(c.y + Math.sin(th) * radius));
    if (prev !== -2 && l !== prev) count++;
    prev = l;
  }
  return count;
}

describe('mirror web', () => {
  it('radial count: shatter 0 -> 8 sectors, shatter 1 -> 14', () => {
    const c = imp(500, 500, 8);
    // reach 1 on a 1000 px photo: R is ~88 box radii, so the ring boundaries
    // stay far outside the sample circle and every label change is a radial
    const canvas: Rect = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
    const a = buildLabels([c], canvas, 1, 0, 1000, 1000, new Rng(1));
    expect(transitions(a.labels, canvas, c, 1.2 * 8)).toBe(8);
    const b = buildLabels([c], canvas, 1, 1, 1000, 1000, new Rng(1));
    expect(transitions(b.labels, canvas, c, 1.2 * 8)).toBe(14);
  });

  it('reach 0 is local: a 100 px box on a 2000 px photo stays under 500x500', () => {
    const c = imp(1000, 1000, 50 * Math.SQRT2); // the corner ellipse of a 100x100 box
    const canvas = mirrorCanvas([c], 0, 2000, 2000);
    expect(canvas.x1 - canvas.x0).toBeLessThan(500);
    expect(canvas.y1 - canvas.y0).toBeLessThan(500);
    expect(canvas.x0).toBeGreaterThan(0);
    expect(canvas.y0).toBeGreaterThan(0);
  });

  it('reach 1 reaches edges: the canvas is the full image', () => {
    const c = imp(1000, 1000, 70);
    expect(mirrorCanvas([c], 1, 2000, 2000)).toEqual({ x0: 0, y0: 0, x1: 2000, y1: 2000 });
  });

  it('beyond R untouched: labels farther than R are -1', () => {
    const c = imp(200, 200, 40);
    const canvas: Rect = { x0: 0, y0: 0, x1: 400, y1: 400 };
    const { labels } = buildLabels([c], canvas, 0, 0.5, 400, 400, new Rng(3));
    const R = reachRadius(c, 0, 400, 400);
    for (let y = 0; y < 400; y++) {
      for (let x = 0; x < 400; x++) {
        const d = Math.hypot(x - c.x, y - c.y);
        if (d > R + 2) expect(at(canvas, labels, x, y)).toBe(-1);
        else if (d < R - 20) expect(at(canvas, labels, x, y)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('dense centre: shards inside the dense zone are far smaller than outside', () => {
    const c = imp(250, 250, 40);
    const canvas = mirrorCanvas([c], 0, 500, 500);
    const { labels, shards } = buildLabels([c], canvas, 0, 0.5, 500, 500, new Rng(4));
    const counts = new Map<number, number>();
    for (const l of labels) if (l >= 0) counts.set(l, (counts.get(l) ?? 0) + 1);
    const dense: number[] = [];
    const outer: number[] = [];
    for (const s of shards) {
      const n = counts.get(s.id) ?? 0;
      if (n === 0) continue;
      (s.d === 0 ? dense : outer).push(n);
    }
    expect(dense.length).toBeGreaterThan(20);
    expect(outer.length).toBeGreaterThan(5);
    const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
    expect(mean(dense)).toBeLessThan(mean(outer) / 10);
  });

  it('two impacts split ownership at the midpoint', () => {
    const a = imp(200, 300, 60);
    const b = imp(600, 300, 60);
    const canvas = mirrorCanvas([a, b], 0.5, 800, 600);
    const { labels, shards } = buildLabels([a, b], canvas, 0.5, 0.5, 800, 600, new Rng(5));
    const left = at(canvas, labels, 380, 300);
    const right = at(canvas, labels, 620, 300);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeGreaterThanOrEqual(0);
    expect(shards[left]!.owner).toBe(0);
    expect(shards[right]!.owner).toBe(1);
  });

  it('box in corner renders inside bounds', () => {
    const c = imp(5, 5, 20);
    const canvas = mirrorCanvas([c], 0.6, 200, 200);
    const { labels, shards } = buildLabels([c], canvas, 0.6, 0.5, 200, 200, new Rng(9));
    let covered = 0;
    for (const l of labels) {
      expect(l === -1 || (l >= 0 && l < shards.length)).toBe(true);
      if (l >= 0) covered++;
    }
    expect(covered).toBeGreaterThan(0);
    expect(shards.length).toBeGreaterThan(0);
  });

  it('deterministic: same seed gives the same labels and shards', () => {
    const run = (): { labels: Int32Array; shards: Shard[] } =>
      buildLabels([imp(100, 100, 30, 20), imp(180, 140, 25)], { x0: 0, y0: 0, x1: 300, y1: 300 }, 0.7, 0.5, 300, 300, new Rng(11));
    const x = run();
    const y = run();
    expect(Array.from(x.labels)).toEqual(Array.from(y.labels));
    expect(x.shards).toEqual(y.shards);
  });
});
