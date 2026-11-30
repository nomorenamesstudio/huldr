import { cropImg, type Img } from './img.ts';
import { encodeJpeg } from './jpeg/encoder.ts';
import { encodePng } from './png/encoder.ts';
import { renderAll } from './glitch/pipeline.ts';
import type { FromWorker, ToWorker } from './protocol.ts';

export type WorkerState = { source: Img | null; out: Img | null; lastOkJob: number | null };

function hasAlpha(img: Img): boolean {
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < 255) return true;
  return false;
}

/**
 * Pure worker logic: mutate `st`, return the message to post (null = none).
 * Only the PNG export returns a promise. worker.ts only wires this to self.onmessage.
 */
export function handleMessage(
  st: WorkerState,
  msg: Exclude<ToWorker, { type: 'loadFile' }>,
): FromWorker | null | Promise<FromWorker> {
  if (msg.type === 'load') {
    st.source = msg.image;
    st.out = null; // a new image invalidates any previous render
    st.lastOkJob = null;
    return null;
  }
  if (st.source === null) return { type: 'error', job: msg.job, message: 'no image loaded' };
  try {
    if (msg.type === 'render') {
      // shortcut: renderAll clones the full source per edit (~30 ms at 24 MP, in the worker). Restore only the dirty rects if it shows up in profiles.
      st.out = null; // drop before re-rendering: peak stays 2 buffers, and a throw leaves no stale render to export
      const { image, dirty } = renderAll(st.source, msg.regions, msg.settings);
      st.out = image;
      st.lastOkJob = msg.job;
      return {
        type: 'rendered',
        job: msg.job,
        crops: dirty.map((rect) => ({ rect, image: cropImg(image, rect) })),
      };
    }
    // export: our own encoder, no restart interval, no canvas, no metadata by construction.
    // The export must name the render it belongs to; never fall back to the source or a stale render.
    if (st.out === null || st.lastOkJob !== msg.renderJob)
      return {
        type: 'error',
        job: msg.job,
        message: "Couldn't save: the preview failed to render. Try again, or use a smaller block size.",
      };
    // captured before the async encode: a render arriving mid-encode cannot swap the image
    const out = st.out;
    // PNG only when something is actually see-through; JPEG exactly as before otherwise
    if (hasAlpha(out))
      return encodePng(out).then(
        (bytes): FromWorker => ({ type: 'exported', job: msg.job, bytes, mime: 'image/png' }),
        (e): FromWorker => ({ type: 'error', job: msg.job, message: e instanceof Error ? e.message : String(e) }),
      );
    return { type: 'exported', job: msg.job, bytes: encodeJpeg(out, { quality: msg.quality }), mime: 'image/jpeg' };
  } catch (e) {
    return { type: 'error', job: msg.job, message: e instanceof Error ? e.message : String(e) };
  }
}
