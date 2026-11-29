import { describe, expect, it, vi } from 'vitest';
import { canvasOf, coreOf } from '../src/glitch/geometry.ts';
import { type Img } from '../src/img.ts';
import { decodeJpeg } from '../src/jpeg/decoder.ts';
import { DEFAULTS, MCU, type RectRegion, type Region, type Settings } from '../src/types.ts';
import { handleMessage, type WorkerState } from '../src/workerCore.ts';
import { noisyImg } from './helpers.ts';

// stub switch: make renderAll throw to exercise workerCore's failure path
const fail = vi.hoisted(() => ({ render: false }));
vi.mock('../src/glitch/pipeline.ts', async (importActual) => {
  const actual = await importActual<typeof import('../src/glitch/pipeline.ts')>();
  return {
    ...actual,
    renderAll: (source: Img, regions: Region[], settings: Settings) => {
      if (fail.render) throw new RangeError('out of memory');
      return actual.renderAll(source, regions, settings);
    },
  };
});

const W = 200;
const H = 160;

function stateWith(img?: Img): WorkerState {
  const st: WorkerState = { source: null, out: null, lastOkJob: null };
  if (img) handleMessage(st, { type: 'load', image: img });
  return st;
}

function canvasFor(r: RectRegion): { x0: number; y0: number; x1: number; y1: number } {
  // B as in applyRegion (spec §5.9): the block size comes from the settings
  const c = coreOf(r, W, H, MCU * DEFAULTS.scale);
  if (c === null) throw new Error('region hides nothing');
  return canvasOf(c, DEFAULTS, W, H);
}

describe('handleMessage', () => {
  it('load returns null, then render 2 regions gives 2 crops on their canvases', () => {
    const st = stateWith();
    const img = noisyImg(W, H, 1);
    expect(handleMessage(st, { type: 'load', image: img })).toBeNull();

    const regions: RectRegion[] = [
      { id: 1, kind: 'rect', x: 20, y: 24, w: 60, h: 40 },
      { id: 2, kind: 'rect', x: 120, y: 80, w: 50, h: 30 },
    ];
    const r = handleMessage(st, { type: 'render', job: 7, regions, settings: DEFAULTS });
    expect(r).not.toBeNull();
    if (r?.type !== 'rendered') throw new Error(`expected rendered, got ${JSON.stringify(r)}`);
    expect(r.job).toBe(7);
    expect(r.crops).toHaveLength(2);
    for (let i = 0; i < 2; i++) {
      expect(r.crops[i].rect).toEqual(canvasFor(regions[i]));
      expect(r.crops[i].image.width).toBe(r.crops[i].rect.x1 - r.crops[i].rect.x0);
      expect(r.crops[i].image.height).toBe(r.crops[i].rect.y1 - r.crops[i].rect.y0);
    }
  });

  it('render with no regions gives rendered with 0 crops', () => {
    const st = stateWith(noisyImg(W, H, 2));
    const r = handleMessage(st, { type: 'render', job: 3, regions: [], settings: DEFAULTS });
    expect(r).toEqual({ type: 'rendered', job: 3, crops: [] });
  });

  it('export after a successful render returns a JPEG of the rendered image', () => {
    const img = noisyImg(100, 70, 3);
    const st = stateWith(img);
    const rendered = handleMessage(st, { type: 'render', job: 8, regions: [], settings: DEFAULTS });
    expect(rendered?.type).toBe('rendered');
    const r = handleMessage(st, { type: 'export', job: 9, renderJob: 8, quality: 90 });
    expect(r?.type).toBe('exported');
    if (r?.type !== 'exported') throw new Error('unreachable');
    expect(r.job).toBe(9);
    expect(r.jpeg[0]).toBe(0xff);
    expect(r.jpeg[1]).toBe(0xd8);
    const decoded = decodeJpeg(r.jpeg);
    expect(decoded.width).toBe(img.width);
    expect(decoded.height).toBe(img.height);
  });

  it('export with no successful render is an error, never the source', () => {
    const st = stateWith(noisyImg(W, H, 4));
    const r = handleMessage(st, { type: 'export', job: 9, renderJob: 9, quality: 90 });
    expect(r).toEqual({
      type: 'error',
      job: 9,
      message: "Couldn't save: the preview failed to render. Try again, or use a smaller block size.",
    });
  });

  it('a render that throws clears the output, so the export is an error; a later good render unblocks it', () => {
    const st = stateWith(noisyImg(W, H, 5));
    fail.render = true;
    expect(handleMessage(st, { type: 'render', job: 1, regions: [], settings: DEFAULTS })).toEqual({
      type: 'error',
      job: 1,
      message: 'out of memory',
    });
    fail.render = false;
    expect(handleMessage(st, { type: 'export', job: 2, renderJob: 1, quality: 90 })?.type).toBe('error');
    expect(handleMessage(st, { type: 'render', job: 2, regions: [], settings: DEFAULTS })?.type).toBe('rendered');
    expect(handleMessage(st, { type: 'export', job: 3, renderJob: 2, quality: 90 })?.type).toBe('exported');
  });

  it('export naming a render other than the last successful one is an error', () => {
    const st = stateWith(noisyImg(W, H, 6));
    expect(handleMessage(st, { type: 'render', job: 1, regions: [], settings: DEFAULTS })?.type).toBe('rendered');
    expect(handleMessage(st, { type: 'export', job: 2, renderJob: 0, quality: 90 })?.type).toBe('error');
  });

  it('render or export before load is an error', () => {
    const st = stateWith();
    const r = handleMessage(st, { type: 'render', job: 1, regions: [], settings: DEFAULTS });
    expect(r).toEqual({ type: 'error', job: 1, message: 'no image loaded' });
    const e = handleMessage(st, { type: 'export', job: 2, renderJob: 2, quality: 90 });
    expect(e).toEqual({ type: 'error', job: 2, message: 'no image loaded' });
  });
});
