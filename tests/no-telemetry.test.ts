import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** every file under dir, recursively */
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`],
  );
}

/**
 * protobuf runtimes bake two googleapis string constants into every binary:
 * type URLs (`type.googleapis.com/<message>`, part of the proto3 Any wire format)
 * and Go package paths (`google.golang.org/genproto/googleapis/<pkg>`, descriptor
 * metadata). Both are data compared in-process and never fetched, so they are the
 * only tolerated shapes; every other googleapis mention is a telemetry endpoint.
 */
function benignProtoRef(buf: Buffer, i: number): boolean {
  const before = buf.subarray(Math.max(0, i - 40), i).toString('latin1');
  const after = buf.subarray(i + 10).toString('latin1'); // 'googleapis'.length === 10
  return (
    (before.endsWith('type.') && /^\.com\/[\w./-]*/.test(after)) ||
    (before.endsWith('genproto/') && /^\/[\w./-]*/.test(after))
  );
}

describe('no telemetry in the build output', () => {
  it.skipIf(!existsSync('dist'))('no odml.pa.googleapis.com anywhere; googleapis only as proto constants', () => {
    const offenders: string[] = [];
    for (const f of files('dist')) {
      const buf = readFileSync(f);
      if (buf.includes('odml.pa.googleapis.com')) offenders.push(`${f}: odml.pa.googleapis.com`);
      for (let i = buf.indexOf('googleapis'); i !== -1; i = buf.indexOf('googleapis', i + 1))
        if (!benignProtoRef(buf, i)) offenders.push(`${f}: googleapis`);
    }
    expect(offenders).toEqual([]);
  });
});
