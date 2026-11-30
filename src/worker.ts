import type { FromWorker, ToWorker } from './protocol.ts';
import { loadImage } from './image/load.ts';
import { handleMessage, type WorkerState } from './workerCore.ts';

// Minimal cast: tsconfig keeps the DOM lib (tests run in Node), so `self` is a
// Window here. No /// <reference lib="webworker" />: it clashes with the DOM lib.
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(msg: FromWorker, transfer: Transferable[]): void;
};

const state: WorkerState = { source: null, out: null, lastOkJob: null };

let loadSeq = 0;

ctx.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === 'loadFile') {
    // full-resolution decode happens here, off the main thread. Decodes can finish
    // out of order, so only the newest load may become the source (or report an error).
    const seq = ++loadSeq;
    try {
      const image = await loadImage(msg.file);
      if (seq !== loadSeq) return;
      handleMessage(state, { type: 'load', image });
      ctx.postMessage({ type: 'loaded', width: image.width, height: image.height }, []);
    } catch (err) {
      if (seq !== loadSeq) return;
      ctx.postMessage({ type: 'error', job: -1, message: err instanceof Error ? err.message : String(err) }, []);
    }
    return;
  }
  const r = handleMessage(state, msg);
  if (r === null) return;
  const m = r instanceof Promise ? await r : r; // the PNG export lands asynchronously
  const transfer: Transferable[] =
    m.type === 'rendered' ? m.crops.map((c) => c.image.data.buffer) : m.type === 'exported' ? [m.bytes.buffer] : [];
  ctx.postMessage(m, transfer);
};
