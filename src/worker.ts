import type { FromWorker, ToWorker } from './protocol.ts';
import { handleMessage, type WorkerState } from './workerCore.ts';

// Minimal cast: tsconfig keeps the DOM lib (tests run in Node), so `self` is a
// Window here. No /// <reference lib="webworker" />: it clashes with the DOM lib.
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(msg: FromWorker, transfer: Transferable[]): void;
};

const state: WorkerState = { source: null, out: null, lastOkJob: null };

ctx.onmessage = (e) => {
  const r = handleMessage(state, e.data);
  if (r === null) return;
  const transfer: Transferable[] =
    r.type === 'rendered' ? r.crops.map((c) => c.image.data.buffer) : r.type === 'exported' ? [r.jpeg.buffer] : [];
  ctx.postMessage(r, transfer);
};
