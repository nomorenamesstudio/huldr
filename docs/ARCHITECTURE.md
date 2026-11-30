# Architecture

huldr is a pixel pipeline in plain TypeScript. The engine (`src/glitch`, `src/jpeg`) works on an RGBA `Img` — no DOM, no `ImageData` — so it runs in Node and the privacy invariants are unit tests rather than manual checks. The DOM only appears at the edges: file loading, the display canvas and the export download.

## The pipeline, per region

`applyRegion` in `src/glitch/pipeline.ts` runs these steps on the crop (the "canvas") around each region, in this order:

1. **Shape.** The ragged block shape (`shape.ts`): the core blocks of a rect (or the painted blocks of a brush), edges extended by random walks of up to `jag` blocks, plus sparse spark blocks. It always covers the whole core and depends only on the RNG.
2. **Erase.** Always on, at full resolution (`erase.ts`). Cells of `max(B, roundToB(shortSide/6))` — `B` is the block size, 16 × the block-size setting — become their integer mean plus seeded Gaussian noise (σ = 10), clamped. The erased shape is written into the output image before anything else reads it.
3. **Downscale.** Box average by the block-size scale (`resample.ts`), so the JPEG stage works in small space with 16 px blocks no matter how big the photo is.
4. **Scramble.** If on: block shuffle, band shear and RGB split inside the shape's bounding rect (`scramble.ts`). Pure looks — the detail is already gone.
5. **Encode.** Baseline JPEG, 4:2:0, quality 90, with a restart marker after every MCU (`jpeg/encoder.ts`).
6. **Corrupt.** Split the scan at the RST markers into per-MCU segments, then swap, smear and bit-rot them; headers and markers stay in place (`corrupt.ts`).
7. **Decode.** Our tolerant decoder resyncs at the next RST after a fault (`jpeg/decoder.ts`). Blocks after a fault keep the last decoded DC and drop their AC — flat colour, the way libjpeg behaves, not mid-grey.
8. **Upscale.** Nearest neighbour back to full resolution, so the block edges stay hard.
9. **Colour.** Mono regions get the shape area and the decoded glitch converted to luma here. `auto` decides per region *before* the erase, from pixels outside the shape only — a colour decision that read the core could leak detail.
10. **Tears and streaks.** Tears roll horizontal bands of the erased output; streaks grow the composite mask outside the shape.
11. **Composite.** The decoded glitch is pasted wherever the shape or the streaks set the mask.
12. **Slips.** Bands within the shape roll sideways, then the glitch is re-composited over the core in each band — no core pixel survives un-glitched.
13. **Drags.** Columns at the core edges are dragged outwards.

If all ten encode/corrupt/decode attempts fail to decode, the scrambled copy stands in as the glitch. The censor still holds.

The tears running *after* the erase is a deliberate fix to a real bug in the Python reference: there, tears rolled bands of the original image, so un-censored pixels could shift outside the mask and show. Here tears can only ever move erased pixels.

## Why our own JPEG codec

Three reasons, all boring and all decisive:

- **Restart markers.** The glitch needs one RST per MCU so corruption lands in tidy, resyncable segments. `canvas.toBlob('image/jpeg')` can't emit DRI/RST, so `jpeg/encoder.ts` is a hand-written baseline encoder (Annex K tables, 4:2:0).
- **Safari.** The corrupt JPEG is decoded by our own tolerant decoder because Safari's native decoder rejects corrupt JPEGs outright.
- **iOS canvas limits.** Export goes through the same encoder, straight from pixels. A 24 MP export would otherwise need a canvas over iOS Safari's ~16.7 M px area limit; we never build one. As a bonus, encoding from pixels means the export has no EXIF, GPS or embedded thumbnail by construction — there is no metadata path at all.

Round-trip quality is pinned too: an uncorrupted encode→decode at q90 has PSNR ≥ 35 dB (`round trip 256×192 smooth at q90 has PSNR ≥ 35 dB` in `tests/decoder.test.ts`), and the RST structure is checked byte-level (`emits 34 RST markers for 7×5 MCUs, cycling D0..D7 in order` in `tests/encoder.test.ts`).

## The worker split

The worker owns the full-resolution image; after load the main thread only ever sees the scaled-down display copy.

- On load, the main thread decodes the file (in strips, under the iOS canvas area limit, EXIF orientation applied) and transfers the full-res source to the worker once.
- Every edit sends only the region list and settings, debounced at 150 ms, with an incrementing job number; results from stale jobs are dropped. The worker re-renders all regions from the source and posts back the affected crops; the main thread patches its display canvas (capped at 16 M px).
- Export is a message too: the worker encodes the JPEG, the main thread downloads the blob.
- Auto-detect is the one exception: MediaPipe needs `importScripts`, which module workers lack, so detection runs on the main thread — one-off, on a bitmap downscaled to a 1024 px long side, about 100 ms.
- **MediaPipe telemetry.** `@mediapipe/tasks-vision` ships an always-on Google usage-stats collector that POSTs protobuf to `odml.pa.googleapis.com` every 60 s, with no opt-out. The build strips it: a Vite transform in `vite.config.ts` replaces the collector's send call with a no-op, and `tests/no-telemetry.test.ts` (run after `npm run build`, as CI does) fails if the endpoint reappears in `dist/`. The CSP in `index.html` stays as a second layer — if the strip ever regresses, the browser still refuses the connection.

Memory: the worker holds two full-res buffers, about 96 MB each at 24 MP. Fine on current phones; if iOS ever chokes, the release valve is dropping the output buffer between renders.

## Per-region seeds

Each region gets its own PRNG, seeded from `hashSeed(globalSeed, region.id)`, where `id` is a creation counter that's never reused. A per-region seed override replaces the hash. Move, resize or re-roll one region and the others don't redraw (`regions are independent: moving B 100 px leaves A's canvas area identical`, `tests/pipeline.test.ts`). Regions apply in id order and each reads the output of the ones before it, so overlaps compose.

## Privacy invariants and the tests that pin them

- **No core detail reaches the output — anywhere.** Perturb pixels inside the censored cells while keeping every cell's mean, and the *entire* output must be byte-identical. `tests/pipeline.test.ts`: `detail independence rect: perturbed cells -> identical whole output` and its brush twin, over seeds {1,2,3} × bleed {0,2} × scramble on/off × scale {1,2,4} × colour {auto,mono}; plus the overlapping-regions case `perturbing only A's cells: whole [A,B] output identical` and `detail independence with auto on a greyscale image: identical whole output`. `tests/erase.test.ts`: `detail independence: +20/-20 on R of two pixels in the same cell -> byte-identical output`.
- **The censor can't be weakened from the UI.** Cells are never finer than `max(B, shortSide/6)` and no slider touches that. `tests/erase.test.ts`: `scale 4 (spec §5.9): cells stay whole 64 px blocks, never finer`.
- **The shape always covers the core.** `tests/shape.test.ts`: `contains every core block (rect) and every hide block (brush) for jag 0..5`; `tests/erase.test.ts`: `covers the whole shape, not just the core (spec §5.8)`; `tests/scale.test.ts` keeps the upscaled shape mask constant on aligned block groups at every scale.
- **Nothing outside the canvas changes.** `tests/pipeline.test.ts`: `containment: outside all canvas rects equals the source`; `tests/bleed.test.ts`: `never overflows` (bandY at the canvas bottom) and `never write outside the canvas Img (1000 seeds, bleed 2)`.
- **Same seed, same picture.** `tests/pipeline.test.ts`: `deterministic: two renders are byte-identical`, over the same matrix. Byte-identical per browser engine — `Math.log`/`Math.cos` can differ in the last bit across engines, which `src/rng.ts` notes.
- **Corruption never crashes the render.** `tests/pipeline.test.ts`: `1000 seeds never throw (96x64, intensity 1, bleed 2)`; the decoder's tolerance is pinned by `tests/decoder.test.ts` (`scan bit flips never throw`, `truncated scan never throws`).

## Analog (0.2)

A photo is either Glitch or Analog (`Settings.technique`); `renderAll` sends every region through `applyRegion` or `applyAnalog` (`src/analog/apply.ts`). Look picks one analog effect for the whole photo and stamps it on every box (`Region.analog`); the engine itself would take a different effect per box.

`applyAnalog`, per region:

1. **Core** at a fixed 16 px grid (`coreOf(region, W, H, 16)`), whatever the glitch block size is, so holes hug the drawn box.
2. **Canvas:** the core padded by a per-effect share of its long side (`src/analog/pad.ts`: Burn 1.2, Tear 0.6, Scratch 0.6), clamped to the image.
3. **Erase:** the same `erase` as the glitch, over the plain core blocks (jag 0). This is the privacy step; nothing after it can bring detail back.
4. **Soften:** a blur written only inside the erased area, so its cells never read as digital squares. Scratch-out also **feathers** the erased edge into the photo (`feather` in `blur.ts`), since thin scratches show it.
5. **Effect:** `burn.ts`, `tear.ts` or `scratch.ts` draw on the canvas crop. They read only the crop (erased inside, untouched outside), settings and the region's RNG.

Shared helpers: seeded noise (`noise.ts`), height-field shading with one fixed top-left light (`height.ts`), a stroke rasteriser (`stroke.ts`), and per-patch masks (`patches.ts`: a painted area splits into 8-connected patches, each with its own hole, tear or hatching).

**Why the erase stays under every effect:** the effects are drawings, and some are partly see-through (scorch, stain, gaps between scratches). With the erase underneath, what shows through is cell means plus noise, never detail, so the v0.1 detail-independence argument holds for every effect and every slider value.

Tests: `tests/analog.test.ts` runs the v0.1 invariants for every effect × seeds × rect and painted shapes × each slider at both extremes: `detail independence, containment, deterministic (analog)`, `1000 seeds never throw`, the overlap case, `fuzz: 200 random cases -> detail independence`, and the edge cases. Each effect also has its own look tests (`analog-burn`, `analog-tear`, `analog-scratch`, `analog-scratch-clip`): coverage of the target (hole or char for Burn, hole for Tear, at least 85% gouged for Scratch-out), no straight canvas cuts, and the specific looks the owner asked for. Glitch output is pinned by hash (`tests/glitch-pin.test.ts`), so analog work can't change it.

## Where things live

- `src/analog/` — the analog technique: `apply.ts`, the three effects and their helpers.
- `src/glitch/` — the pipeline and its steps: shape, erase, scramble, corrupt, bleed (tears, streaks, slips, drags), colour, resample.
- `src/jpeg/` — the encoder, the tolerant decoder and the shared tables.
- `src/worker.ts`, `src/workerCore.ts`, `src/protocol.ts` — the worker and its messages.
- `src/ui/` — view, tools (rect, brush), controls.
- `src/detect/` — the MediaPipe eye-detect wrapper.
- `src/image/load.ts` — file decoding: strips, orientation, transparency, the HEIC message.
