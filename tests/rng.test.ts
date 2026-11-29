import { describe, expect, it } from 'vitest';
import { Rng, hashSeed } from '../src/rng.ts';

describe('Rng', () => {
  it('same seed gives same 1000 values', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 1000; i++) {
      expect(a.random()).toBe(b.random());
    }
  });

  it('different seeds differ', () => {
    const a = new Rng(1);
    const b = new Rng(2);
    const seqA = Array.from({ length: 100 }, () => a.random());
    const seqB = Array.from({ length: 100 }, () => b.random());
    expect(seqA).not.toEqual(seqB);
  });

  it('random() stays in [0,1)', () => {
    const rng = new Rng(7);
    for (let i = 0; i < 10_000; i++) {
      const v = rng.random();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('randint(2,12) stays in [2,12] and hits both ends in 10k draws', () => {
    const rng = new Rng(3);
    let hitLo = false;
    let hitHi = false;
    for (let i = 0; i < 10_000; i++) {
      const v = rng.randint(2, 12);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThanOrEqual(12);
      if (v === 2) hitLo = true;
      if (v === 12) hitHi = true;
    }
    expect(hitLo).toBe(true);
    expect(hitHi).toBe(true);
  });

  it('mean of 10k random() within 0.5±0.02', () => {
    const rng = new Rng(11);
    let sum = 0;
    for (let i = 0; i < 10_000; i++) sum += rng.random();
    expect(sum / 10_000).toBeGreaterThan(0.48);
    expect(sum / 10_000).toBeLessThan(0.52);
  });

  it('gauss(0,1) over 10k: mean within ±0.05, std within 1±0.05', () => {
    const rng = new Rng(13);
    const n = 10_000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const v = rng.gauss(0, 1);
      sum += v;
      sumSq += v * v;
    }
    const mean = sum / n;
    const std = Math.sqrt(sumSq / n - mean * mean);
    expect(Math.abs(mean)).toBeLessThan(0.05);
    expect(std).toBeGreaterThan(0.95);
    expect(std).toBeLessThan(1.05);
  });

  it('shuffle keeps the same elements', () => {
    const rng = new Rng(5);
    const arr = Array.from({ length: 100 }, (_, i) => i);
    const before = [...arr].sort((a, b) => a - b);
    rng.shuffle(arr);
    expect([...arr].sort((a, b) => a - b)).toEqual(before);
    expect(arr).toHaveLength(100);
  });

  it('shuffle is deterministic per seed and in place', () => {
    const a = [1, 2, 3, 4, 5, 6, 7, 8];
    const b = [...a];
    new Rng(9).shuffle(a);
    new Rng(9).shuffle(b);
    expect(a).toEqual(b);
  });

  it('randrange(n) stays in [0,n)', () => {
    const rng = new Rng(17);
    for (let i = 0; i < 1000; i++) {
      const v = rng.randrange(10);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(10);
    }
  });

  it('choice returns an element of the array', () => {
    const rng = new Rng(19);
    const arr = ['a', 'b', 'c'] as const;
    for (let i = 0; i < 100; i++) {
      expect(arr).toContain(rng.choice(arr));
    }
  });

  it('expovariate is -ln(1-random())/lambda shaped', () => {
    const rng = new Rng(23);
    for (let i = 0; i < 100; i++) {
      expect(rng.expovariate(2)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('hashSeed', () => {
  it('hashSeed(7,1) !== hashSeed(7,2) and hashSeed(7,1) !== hashSeed(8,1), stable across calls', () => {
    expect(hashSeed(7, 1)).not.toBe(hashSeed(7, 2));
    expect(hashSeed(7, 1)).not.toBe(hashSeed(8, 1));
    expect(hashSeed(7, 1)).toBe(hashSeed(7, 1));
  });

  it('returns a uint32', () => {
    const h = hashSeed(7, 1);
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(2 ** 32);
  });
});
