import { describe, expect, it } from 'vitest';
import { GLYPHS, type Glyph } from '../src/glitch/font.ts';
import type { AsciiChars } from '../src/types.ts';

const SETS: AsciiChars[] = ['symbols', 'numbers', 'binary', 'kana'];

const ink = (g: Glyph): number => g.bits.reduce((n, v) => n + v, 0);

describe('GLYPHS', () => {
  it('has a non-empty set for every character choice', () => {
    for (const name of SETS) expect(GLYPHS[name].length).toBeGreaterThan(0);
  });

  it('gives every glyph in a set the same size', () => {
    for (const name of SETS) {
      const sizes = new Set(GLYPHS[name].map((g) => `${g.w}x${g.h}`));
      expect(sizes.size).toBe(1);
    }
  });

  it('orders each set by ink density, lightest first', () => {
    for (const name of SETS) {
      const counts = GLYPHS[name].map(ink);
      for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
    }
  });

  it('has at least 24 kana', () => {
    expect(GLYPHS.kana.length).toBeGreaterThanOrEqual(24);
  });

  it('has exactly two binary glyphs', () => {
    expect(GLYPHS.binary.length).toBe(2);
  });
});
