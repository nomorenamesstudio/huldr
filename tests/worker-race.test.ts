import { describe, expect, it, vi } from 'vitest';
import { decodeJpeg } from '../src/jpeg/decoder.ts';

// Real worker.ts message handling; only the browser decode primitives are faked.
const g = globalThis as Record<string, unknown>;
const finish = new Map<string, () => void>();
const posted: { type: string; [k: string]: unknown }[] = [];
const DIMS: Record<string, [number, number]> = { 'a-huge.jpg': [400, 300], 'b-small.jpg': [40, 30], 'c.heic': [1, 1] };

g.createImageBitmap = (file: { name: string }) =>
  new Promise((resolve) => {
    const [w, h] = DIMS[file.name];
    finish.set(file.name, () => resolve({ width: w, height: h, close: () => {} }));
  });
g.OffscreenCanvas = class {
  getContext() {
    return { clearRect: vi.fn(), drawImage: vi.fn(), getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) }) };
  }
};
g.self = { onmessage: null, postMessage: (m: { type: string }) => posted.push(m) };

const tick = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

describe('worker loadFile ordering', () => {
  it('a slower, older load never replaces the newest photo', async () => {
    await import('../src/worker.ts');
    const send = (data: unknown) => (g.self as { onmessage: (e: { data: unknown }) => Promise<void> }).onmessage({ data });
    void send({ type: 'loadFile', file: { name: 'a-huge.jpg', type: 'image/jpeg' } });
    void send({ type: 'loadFile', file: { name: 'b-small.jpg', type: 'image/jpeg' } });
    finish.get('b-small.jpg')!();
    await tick();
    finish.get('a-huge.jpg')!();
    await tick();
    expect(posted.filter((m) => m.type === 'loaded')).toEqual([{ type: 'loaded', width: 40, height: 30 }]);

    // and the worker really holds photo B: export the render and look at its size
    await send({ type: 'render', job: 1, regions: [], settings: { intensity: 0.7, bleed: 1, jag: 2, seed: 1, scramble: true, scale: 1, colour: 'auto' } });
    await send({ type: 'export', job: 2, renderJob: 1, quality: 90 });
    const exp = posted.find((m) => m.type === 'exported') as unknown as { bytes: Uint8Array };
    const img = decodeJpeg(exp.bytes);
    expect([img.width, img.height]).toEqual([40, 30]);
  });

  it('a stale load error is not reported', async () => {
    posted.length = 0;
    const send = (data: unknown) => (g.self as { onmessage: (e: { data: unknown }) => Promise<void> }).onmessage({ data });
    void send({ type: 'loadFile', file: { name: 'c.heic', type: 'image/heic' } }); // rejects immediately
    void send({ type: 'loadFile', file: { name: 'b-small.jpg', type: 'image/jpeg' } });
    await tick();
    finish.get('b-small.jpg')!();
    await tick();
    expect(posted.map((m) => m.type)).toEqual(['loaded']);
  });
});
