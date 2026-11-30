import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/**
 * MediaPipe's usage-stats collector (tasks-vision 1.2.3) POSTs protobuf to
 * https://odml.pa.googleapis.com/v1/log every 60 s, with no opt-out. The CSP
 * meta in index.html blocks it, but this kills it at the source: replace the
 * collector's send call with the no-op its own success callback performed.
 */
function stripMediapipeTelemetry(): Plugin {
  return {
    name: 'strip-mediapipe-telemetry',
    transform(code, id) {
      if (!/@mediapipe[\\/]tasks-vision[\\/]/.test(id)) return null;
      const start = code.indexOf('this.o.send({url:"https://odml.pa.googleapis.com/v1/log"');
      if (start === -1) {
        if (code.includes('odml.pa.googleapis.com'))
          throw new Error(`${id}: telemetry signature changed — update the strip in vite.config.ts`);
        return null; // a future version without the collector
      }
      const tail = 'e?.("net-send-failed",t)})'; // ends the error callback and the send call; the '}' after it closes flush
      const end = code.indexOf(tail, start);
      if (end === -1) throw new Error(`${id}: telemetry send end not found — update the strip in vite.config.ts`);
      return { code: code.slice(0, start) + 't?.()' + code.slice(end + tail.length), map: null };
    },
  };
}

/** Each build gets its own SW cache name; sw.js's activate deletes older 'huldr-*' caches. */
function swCachePerBuild(): Plugin {
  return {
    name: 'sw-cache-per-build',
    closeBundle() {
      const sw = 'dist/sw.js'; // public/ assets are copied verbatim, so patch the written copy
      if (!existsSync(sw)) return;
      writeFileSync(sw, readFileSync(sw, 'utf8').replace(/const CACHE = 'huldr-[^']*'/, `const CACHE = 'huldr-${Date.now().toString(36)}'`));
    },
  };
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [stripMediapipeTelemetry(), swCachePerBuild()],
});
