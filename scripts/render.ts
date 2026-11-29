// Dev/visual-checkpoint CLI: render the glitch pipeline on a P6 PPM (Task 7 step 5).
import { renderAll } from '../src/glitch/pipeline.ts';
import type { RectRegion, Settings } from '../src/types.ts';
import { readPpm, writePpm } from './ppm.ts';

// shortcut: no @types/node in the repo (the plan adds no dev dependencies), so
// `process` is declared by hand and fs comes through a non-literal specifier.
// Drop both and import the built-ins normally once @types/node exists.
declare const process: { argv: string[]; exit(code?: number): never };
const fs = (await import('node:fs' as string)) as {
  readFileSync(path: string): Uint8Array;
  writeFileSync(path: string, data: Uint8Array): void;
};

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

const USAGE =
  'usage: node scripts/render.ts in.ppm out.ppm --box x,y,w,h [--box ...] [--seed N] [--intensity F] [--bleed F] [--jag N] [--no-scramble]';

const args = process.argv.slice(2);
if (args.length < 2) fail(USAGE);
const [inPath, outPath] = args;

// defaults as in glitchcensor.py; seed falls back to a random value when omitted
let intensity = 0.7;
let bleed = 1.0;
let jag = 2;
let scramble = true;
let seed: number | null = null;
const boxes: { x: number; y: number; w: number; h: number }[] = [];

for (let i = 2; i < args.length; i++) {
  const arg = args[i];
  const value = (): string => {
    const v = args[++i];
    if (v === undefined) fail(`${arg} needs a value`);
    return v;
  };
  if (arg === '--box') {
    const parts = value().split(',').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) fail('--box needs x,y,w,h');
    boxes.push({ x: parts[0], y: parts[1], w: parts[2], h: parts[3] });
  } else if (arg === '--seed') {
    seed = Number(value());
    if (!Number.isInteger(seed)) fail('--seed needs an integer');
  } else if (arg === '--intensity') intensity = Number(value());
  else if (arg === '--bleed') bleed = Number(value());
  else if (arg === '--jag') jag = Number(value());
  else if (arg === '--no-scramble') scramble = false;
  else fail(`unknown argument ${arg}\n${USAGE}`);
}
if (boxes.length === 0) fail('No regions: pass --box x,y,w,h');
if (seed === null) seed = Math.floor(Math.random() * 2 ** 31);

const regions: RectRegion[] = boxes.map((b, i) => ({ id: i + 1, kind: 'rect', ...b }));
const s: Settings = { intensity, bleed, jag, seed, scramble };
const { image } = renderAll(readPpm(fs.readFileSync(inPath)), regions, s);
fs.writeFileSync(outPath, writePpm(image));
console.log(`censored ${boxes.length} region(s) -> ${outPath} (seed ${seed})`);
