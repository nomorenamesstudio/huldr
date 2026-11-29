import { copyFile, mkdir, readdir } from 'node:fs/promises';

const src = 'node_modules/@mediapipe/tasks-vision/wasm';
const dest = 'public/wasm';

await mkdir(dest, { recursive: true });
for (const entry of await readdir(src, { withFileTypes: true })) {
  if (entry.isFile()) await copyFile(`${src}/${entry.name}`, `${dest}/${entry.name}`);
}
