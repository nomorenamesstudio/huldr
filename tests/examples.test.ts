import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { EXAMPLES, pickExamples } from '../src/examples.ts';

describe('examples', () => {
  it('every example has its photo and thumbnail', () => {
    for (const ex of EXAMPLES) {
      expect(existsSync(`public/examples/${ex.file}`), ex.file).toBe(true);
      expect(existsSync(`public/examples/thumbs/${ex.file}`), ex.file).toBe(true);
    }
  });

  it('picks three different examples, varying with the random source', () => {
    const a = pickExamples(EXAMPLES, 3, () => 0.1);
    const b = pickExamples(EXAMPLES, 3, () => 0.9);
    expect(new Set(a.map((e) => e.file)).size).toBe(3);
    expect(a.map((e) => e.file)).not.toEqual(b.map((e) => e.file));
  });
});
