/** Full-size analog smoke benchmark: `node scripts/bench-analog.ts` (Node 22+). */
import { performance } from 'node:perf_hooks';
import { createImg, type Img } from '../src/img.ts';
import { renderAll } from '../src/glitch/pipeline.ts';
import { ANALOG_DEFAULTS, DEFAULTS, type AnalogEffect, type RectRegion } from '../src/types.ts';

const W = 6000;
const H = 4000;

/** Seeded noisy RGB image, so the benchmark exercises a real photo-sized crop. */
function noisyImg(): Img {
  const img = createImg(W, H);
  let s = 0x12345678;
  for (let p = 0; p < img.data.length; p += 4) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const r = s & 255;
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const g = s & 255;
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const b = s & 255;
    img.data[p] = r;
    img.data[p + 1] = g;
    img.data[p + 2] = b;
  }
  return img;
}

const src = noisyImg();
for (const effect of ['burn', 'tear', 'scratch'] as const satisfies readonly AnalogEffect[]) {
  const regions: RectRegion[] = [
    { id: 1, kind: 'rect', x: 1200, y: 900, w: 800, h: 500, analog: effect },
    { id: 2, kind: 'rect', x: 3600, y: 2200, w: 800, h: 500, analog: effect },
  ];
  const start = performance.now();
  renderAll(src, regions, { ...DEFAULTS, technique: 'analog', seed: 1, analog: { ...ANALOG_DEFAULTS } });
  const ms = performance.now() - start;
  console.log(`${effect}: ${ms.toFixed(0)} ms`);
}
