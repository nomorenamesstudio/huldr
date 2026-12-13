# Changelog

All notable changes to huldr are recorded here. Each entry is dated and tagged Feature / Fix / Break.

## Unreleased

## 0.4.0 (2026-12-13)

Digital grows from one style to four. Glitch gets company: Melt, Dither and ASCII, each with its own settings in Look.

- **Melt:** the photo above the box melts down over the face in thin datamosh strands with long drips. Reach pulls more of the photo into the melt, Drip sets how far it runs, Wobble sways the strands, Taper picks square or pointed ends, and Sort turns the drips into pixel-sorted gradients.
- **Dither:** the face becomes a dot pattern, black and white or a few of the photo's own colours, in a grid or diffused, spilling past the box with a speckled edge.
- **ASCII:** the face becomes characters picked by brightness: symbols, numbers, binary or Japanese kana, light or coloured, on black or on the photo.
- **Shape:** Dither and ASCII can spill in a box, a round cloud or an irregular blob, a new one on every re-roll.
- **Move the photo with Look open:** on phones, drag with one finger to move the photo and pinch to zoom while you change settings. A tap on the photo still closes Look.

<details>
<summary>Development log for 0.4.0</summary>

- 2026-12-13 Feature: Melt, a second Digital style (Glitch is now under Digital): the photo above the box melts down over it in thin datamosh strands with long drips. Reach, Drip, Wobble, Taper (square or pointed ends) and Sort (pixel-sorted gradients inside the drips).
- 2026-12-13 Feature: two more Digital styles. Dither turns the face into a dot pattern (B&W or photo colours) that spills into the photo; ASCII turns it into characters, from symbols to binary and Japanese kana.
- 2026-12-13 Feature: Shape slider for Dither and ASCII (box, round, organic blob).
- 2026-12-13 Fix: Dither and ASCII overflow thins out by dropping whole dots and characters, never by opacity.
- 2026-12-13 Fix: Melt always wipes in 16 px blocks, so Block size never grows the hidden area past the box or the paint; Block size is a Glitch-only setting.
- 2026-12-13 Fix: on phones the photo can be moved and zoomed while Look is open; a tap on the photo still closes Look.
- 2026-12-13 README: one grid of all 8 styles on the same photo.
- 2026-12-13 Feature: a small GitHub icon before the version on the start screen.
- 2026-12-13 Tests: two heavy tests get 30 s, as they exceed 5 s when the whole suite runs in parallel.
</details>

## 0.3.1 (2026-12-13)

On phones the page no longer zooms, so you can't get stuck in a zoomed-in screen.

- **No page zoom:** pinching or double-tapping the controls used to zoom the whole page, and with the Look panel closed there was no way back out. Pinch and double-tap now zoom only the photo.

<details>
<summary>Development log for 0.3.1</summary>

- 2026-12-13 Fix: pinch and double-tap no longer zoom the page on phones; only the photo zooms.
</details>

## 0.3.0 (2026-12-13)

Analog gets a fourth style: Mirror, a shattered mirror over the face. Seven years of bad luck not included.

- **Mirror:** an impact point crushes the box into tiny splinters, so nothing of the face survives, and cracks run out from it across the photo. Each pane of glass shifts, twists and tilts a little, as real broken mirrors do.
- **Plastic or Glass:** Plastic barely moves and keeps the cracks soft; Glass throws the panes about and cracks harder.
- **Reach, Missing, Shatter:** Reach runs the cracks from just around the box out to every edge of the photo. Missing lets shards fall out to the dark backing, whole panes near the top of the slider. Shatter sets how fine the break is.
- **Boxes and strokes:** a box gets one impact that covers it; a painted strip gets a row of small impacts.
- **Fresh examples:** the start screen shows three of eight example photos, a new pick on every load.

<details>
<summary>Development log for 0.3.0</summary>

- 2026-12-13 Fix: Mirror renders about 40% faster (12 MP, Glass, full Missing: 2.7 s to 1.7 s at worst) with the same look.
- 2026-12-13 Feature: the start screen shows three of eight example photos, a fresh random pick on every load.
- 2026-12-13 Fix: Mirror pane borders follow the drawn cracks exactly, so fallen-out panes no longer leave needle-shaped holes; no cracks or dust are drawn over fallen-out glass.
- 2026-12-13 Feature: Mirror at high Missing drops whole panes, not just splinters.
- 2026-12-13 Feature: Mirror cracks glint and fade along their length instead of reading as drawn lines; no halo around them.
- 2026-12-13 Feature: Mirror at full Reach runs its cracks to every photo edge, and panes tilt in depth more as Reach grows.
- 2026-12-13 Feature: Mirror's Material switch (Plastic / Glass); Reach now only sets how far cracks run.
- 2026-12-12 Feature: Mirror, a broken-mirror censor style with Reach, Missing and Shatter.
- 2026-12-05 Feature: `?debug` adds a "copy scene" button that copies the drawn boxes, strokes, settings and seeds as JSON, to replay the same scene in another build.
</details>

## 0.2.2 (2026-12-05)

Analog gets much faster with painted strokes, boxes that sit together tear as one, and Tear learns to rip off the edge of the photo properly.

- **One hole, not two:** Tear and Scratch-out boxes that touch, overlap or sit close (like Find eyes' two eyes) now draw a single merged hole.
- **Torn off the edge:** a Tear near or touching a photo edge opens as a ragged, broad bite following the paint, not a box or a funnel. Tears running to the same edge join, and any scrap of photo cut off between them is torn away.
- **Faster painting:** Burn with many separate strokes no longer takes minutes (900 blocks in 100 patches: 48 s to 2 s), long Tear strokes render on a smaller canvas, and painting no longer stacks slow renders behind each other.
- **It shows it's working:** the boxes and strokes that are rendering pulse until they land.
- **Cleaner switching:** moving between Glitch and Analog repaints the photo from scratch, so nothing from the other style lingers.
- **Debugging:** add `?debug` to the address for an on-screen log of every render (phones have no console).

<details>
<summary>Development log for 0.2.2</summary>

- 2026-12-04 Fix: a Tear near an image edge opens as a ragged, broad bite instead of a funnel; tears running to the same edge join and scraps of photo cut off between them are torn away.
- 2026-12-04 Fix: Tear on a long painted stroke no longer works on a photo-sized canvas; its margin is capped at 160 px (edges still reach the border), so big strokes render faster.
- 2026-12-04 Fix: a Tear near (or touching) an image edge now opens as a wedge that widens toward the edge and follows the painted shape, instead of a box-shaped cut.
- 2026-12-04 Fix: painting many separate strokes with Burn no longer takes minutes; each separate patch burns in its own small canvas (900 blocks in 100 patches: 48 s to 2 s).
- 2026-12-04 Fix: switching between Glitch and Analog repaints the photo from scratch, and a paint that fails half-way is cleaned up on the next render, so no crop of the other technique can linger on screen.
- 2026-12-04 Feature: while a render takes more than a moment, the boxes and painted strokes being rendered pulse, so a slow Tear or Scratch visibly acknowledges the edit.
- 2026-12-04 Fix: only one render runs at a time, so painting a big area no longer queues several slow renders behind each other.
- 2026-12-04 Fix: Analog boxes with the same effect that touch or overlap now merge into one hole (Tear and Scratch-out used to draw each box on top of the other). Tear and Scratch-out boxes whose holes would run into each other (judged from box distance, like Find eyes' two eyes) join too.
- 2026-12-05 Feature: `?debug` shows the render lifecycle (post, done in N ms, stale, errors, a "still running" watchdog) in an on-screen log.
- 2026-12-05 Fix: a render whose paint threw no longer blocks the next queued render.
</details>

## 0.2.1 (2026-12-02)

Facebook and Messenger's in-app browser on Android can't save files, so huldr now says so up front.

- A yellow banner on every screen tells people in that browser to open huldr in Chrome (or their usual browser) before they spend time on a photo they couldn't save.

<details>
<summary>Development log for 0.2.1</summary>

- 2026-12-02 Fix: the Facebook/Messenger Android in-app browser silently drops downloads; a yellow banner on the start and editor screens asks people to open huldr in a real browser.
- 2026-12-01 Fix: the "huldr needs to be served, not opened as a file" notice no longer flashes on the live site over a slow connection; it only shows when the page really is opened from disk.
</details>

## 0.2.0 (2026-12-01)

Analog is here: when a glitch isn't the mood, huldr damages the print instead. Plus Undo and Redo, new icons, and a desktop editor where the photo gets the whole window.

- **Analog** in Look: a Glitch / Analog switch. Under Analog, one effect covers the whole photo and Look shows only that effect's settings.
- **Burn** melts a charred hole through the photo, with a bubbled rim and a scorch halo; **Spread** and **Rim** set the hole and its edge.
- **Tear** rips the piece out to the dark page behind, with a textured paper band and a torn emulsion edge; **Roughness** and **Paper** set the rip.
- **Scratch-out** keys the person away with frantic key-scratch hatching down to the paper; **Spread**, **Violence** and **Stroke width** set the marks.
- **Undo and Redo** for every edit (boxes, painting, Find eyes, Look), with buttons by the photo and ⌘/Ctrl+Z.
- A real **favicon** (ICO + 32 px PNG) so Safari and older browsers show the icon in the tab.
- **On computers** the photo fills the window, with the tools floating over it; Look starts closed. Hold **Space** and drag to pan; hold `\` to compare with the original (it used to be Space).
- **New icons** from MingCute.

<details>
<summary>Development log for 0.2.0</summary>

- 2026-12-01 Change: new UI icons from MingCute (Apache-2.0); the three effect icons are custom in its style.
- 2026-12-01 Fix: on computers, the photo fills the window below the top bar; the dock, Look panel, undo/redo and zoom float over it as cards, and Fit keeps the photo clear of them.
- 2026-12-01 Fix: the zoom controls sit on the floating cards' grid — same left inset as undo/redo, bottom-aligned with the dock.
- 2026-12-01 Change: hold `Space` and drag to pan the photo, like graphics software; comparing with the original moved to `\` (Lightroom's before/after key).
- 2026-12-01 Change: on computers, the Look panel starts closed when you open a photo; open it from the dock.
- 2026-11-30 Feature: Undo and Redo for every edit (boxes, painting, Find eyes, Look), with buttons by the photo and ⌘/Ctrl+Z.
- 2026-11-30 Change: Tear looks like a real torn print (textured surface under the hole, uneven paper core, curled emulsion edge, fibres), and Roughness now goes from a clean rip to a violent one.
- 2026-11-30 Feature: shared shading and stroke helpers for the analog styles.
- 2026-11-30 Feature: analog foundation: Glitch/Analog technique in the engine, softened erase under analog boxes, analog privacy tests.
- 2026-11-30 Feature: Look has a Glitch / Analog switch; under Analog, Look picks one effect for the whole photo (Burn, Tear or Scratch) and shows only its settings.
- 2026-11-30 Feature: Burn: analog boxes can burn through, with a charred, bubbled rim and a scorched halo.
- 2026-11-30 Feature: Tear: analog boxes can be torn out of the print, with a fibrous paper edge, or cut off at the photo's edge.
- 2026-11-30 Feature: Scratch-out: analog boxes can be scratched out with frantic key-scratch hatching down to the paper.
- 2026-11-30 Change: Burn's Rim goes much thicker at the top of its range, and Spread visibly grows small boxes like found eyes too.
- 2026-11-30 Change: painted areas only show their highlight while painting or erasing (or when selected).
- 2026-11-30 Feature: on phones, opening Look moves the box or painted area you're editing above the sheet, so you can see the change.
- 2026-11-30 Feature: Scratch has a Spread setting for small, tight scratches, and long shapes are scratched along their length.
- 2026-11-30 Fix: burns on painted areas are organic instead of following the paint's square steps.
- 2026-11-30 Change: Burn and Tear holes are always Dark; the Backdrop setting is gone (owner request).
- 2026-11-30 Fix: a real favicon (ICO + 32 px PNG) so Safari and older browsers show the icon in tabs; the SVG one stays for the rest.
- 2026-11-30 Change: Tear has no loose paper hairs anymore (owner); the cracks, paper band and torn edge stay.
- 2026-11-30 Feature: Tear has a Paper setting: how much white paper shows, from bare stretches (0) to a wide band and white all the way round.
- 2026-11-30 Change: the analog engine renders several times faster — wide zones sample their noise on coarse grids, the soften and feather blurs run only on the area they can touch, and the hole's edge stays pixel-exact; a full-size render per effect is timed by scripts/bench-analog.ts.

</details>

## 0.1.3 (2026-11-30)

- Fix: on iPhone, huldr added to the home screen fills the whole screen; the tool dock no longer floats above a blank band at the bottom.

<details>
<summary>Development log for 0.1.3</summary>

- 2026-11-30 Fix: home-screen apps on iOS use 100vh instead of 100dvh, which iOS reports short by the status bar (WebKit bug 301994).

</details>

## 0.1.2 (2026-11-30)

Add huldr to your home screen. It has its own icon now and opens full screen like an app, offline too.

- Feature: app icon, and huldr can be added to the home screen as an app (web app manifest, favicon, Apple touch icon).

<details>
<summary>Development log for 0.1.2</summary>

- 2026-11-30 Feature: app icon (the wordmark's pixel h), web app manifest, favicon, Apple touch icon.

</details>

## 0.1.1 (2026-11-30)

- Change: sharper copy. huldr scrubs eyes, faces and other identifiers like tattoos for good, under an aesthetic glitch instead of a boring black bar, and it now says up front that location and camera data are removed.
- Change: new header image and social card with the new line.
- Fix: the start screen's small print reads as short lines with no lone last words.

<details>
<summary>Development log for 0.1.1</summary>

- 2026-11-30 Fix: the start screen's small print is two short lines with no lone last words.
- 2026-11-30 Change: sharper copy: huldr scrubs eyes, faces and other identifiers for good, and says that location and camera data (EXIF, GPS) are stripped too.

</details>

## 0.1.0 (2026-11-30)

First public release, live at https://huldr.nomorenames.studio.

- Feature: hide eyes and faces behind a real JPEG glitch. The area is erased for good first (averaged into coarse cells plus noise), then scrambled and corrupted, so nothing underneath can be recovered. Tests check this on every change.
- Feature: Find eyes covers every face it finds with one tap, as one band or one box per eye, with or without eyebrows. It runs on the device.
- Feature: Box, Paint and Erase tools; each box has New glitch and Delete.
- Feature: Look: Glitch, Spill, Ragged edge, Block size S to XL (scaled to the photo), Colour (Auto, Colour, Mono), Shuffle pixels and Re-roll.
- Feature: Save like an app: the share sheet on phones (Save to Photos), "Save as…" in Chrome, a download elsewhere. The JPEG carries no EXIF, GPS or thumbnail.
- Feature: nothing leaves your device, and it works offline after the first visit. MediaPipe's usage statistics are stripped out of the build.
- Feature: built phone-first: pinch zoom, a see-through Look sheet, one-time tips, three example photos.

<details>
<summary>Development log for 0.1.0</summary>

- 2026-11-29 Feature: project scaffold (Vite, TypeScript, Vitest), seeded RNG, shared image and region types.
- 2026-11-29 Feature: bleed effects (scanline tears, glitch streaks, pixel drags, jagged edge mask), with bands clipped to the canvas.
- 2026-11-29 Feature: irreversible erase step (coarse cell averaging + seeded noise), region geometry, pixel scramble.
- 2026-11-29 Feature: baseline JPEG encoder (4:2:0, Annex K tables) with a restart marker after every MCU.
- 2026-11-29 Feature: pure helpers for the rectangle tool, brush block painting and eye-box padding.
- 2026-11-29 Feature: tolerant baseline JPEG decoder that resyncs at restart markers and never throws on a corrupt scan.
- 2026-11-29 Feature: scan splitting and segment corruption (swap, smear, bit rot) ported from the reference script.
- 2026-11-29 Feature: worker message types and image loader (HEIC message, EXIF orientation, strip reads under the iOS canvas limit, transparency flattened to white).
- 2026-11-29 Feature: full glitch pipeline with privacy tests (detail independence, containment, determinism) and a PPM render script for visual checks.
- 2026-11-29 Fix: scripts use real Node types instead of hand-declared shims.
- 2026-11-29 Feature: background worker that owns the full-resolution image, returns only changed crops and encodes the export JPEG.
- 2026-11-29 Feature: service worker for offline use and a GitHub Pages deploy workflow.
- 2026-11-29 Feature: on-device eye detection backend (MediaPipe Face Landmarker shipped locally, loaded lazily).
- 2026-11-29 Feature: app shell with drop/paste/pick loading, zoom and pan, live controls, hold-to-compare and JPEG export.
- 2026-11-29 Feature: ragged block-shaped glitch outline with sparks and slips instead of a rectangle; corrupt blocks keep their neighbour colour.
- 2026-11-29 Feature: rectangle and brush tools, region panel (delete, re-roll), on-device eye auto-detect button, offline service worker registration.
- 2026-11-29 Feature: block size setting (1x-4x, 16-64 px blocks, auto by photo size); jag edges no longer flatten at bleed 0.
- 2026-11-29 Feature: colour mode (auto/colour/mono); auto renders a greyscale glitch on greyscale photos.
- 2026-11-29 Feature: README, architecture, setup and index docs.
- 2026-11-29 Feature: block size and colour controls, mobile bottom-sheet layout, floating region actions on phones.
- 2026-11-29 Fix: auto-detect label before a photo is loaded; no empty black canvas before load.
- 2026-11-29 Fix: saving refuses unless it matches a successful render (never the uncensored source); MediaPipe usage telemetry stripped at build time; offline cache refreshes per release; failed model loads retry; CI typechecks.
- 2026-11-29 Feature: UI redesign: first screen, tool dock (Box, Paint, Erase, Find eyes, Look) with an options drawer, on-box New glitch/Delete, Look as a sheet or floating panel, zoom buttons, one-time tips, platform-native saving, Geist and Geist Pixel fonts; photos decode in the worker.
- 2026-11-29 Feature: four public-domain example photos behind "Try an example".
- 2026-11-29 Fix: Find eyes also scans overlapping tiles, so small faces in group photos are found.
- 2026-11-29 Fix: a slower earlier photo load can no longer replace the newest photo in the worker; Find eyes re-runs with options changed mid-detection and ignores results for a replaced photo; the Save sheet closes on a new photo and re-prepares after edits.
- 2026-11-29 Fix (privacy): painted areas that reached further left than their top row or further right than their bottom row were left uncovered; the brush core is now a true bounding box, pinned by a 200-shape fuzz test.
- 2026-11-29 Feature: New photo button in the editor.
- 2026-11-29 Feature: drag the Look sheet down by its header to close it; the phone Look sheet is see-through so the preview stays visible.
- 2026-11-29 Fix: Find eyes no longer adds extra boxes on close-ups; tiles only add whole faces that are not already found.
- 2026-11-29 Feature: tapping the huldr wordmark goes back to the start screen.
- 2026-11-29 Feature: painted and erased areas glow magenta while you stroke, then fade back.
- 2026-11-29 Fix: the wordmark split stayed aligned after it became a button.
- 2026-11-29 Feature: the start screen shows three example thumbnails to pick from.
- 2026-11-29 Fix: holding Original also hides outlines, paint fill and the box bar.
- 2026-11-29 Change: example photos are now two Unsplash photos (Unsplash License, credited in LICENSES.md) plus the public-domain 1912 group photo.
- 2026-11-29 Change: the third example is an Unsplash couple photo (two faces) instead of the 1912 group.
- 2026-11-29 Fix: tidier Variation row in Look; the Find eyes options fit on one line; the dock hides behind the open Look sheet on phones.
- 2026-11-29 Change: Look no longer shows the variation number; Shuffle all stays.
- 2026-11-29 Change: a new photo starts from the default look; Variation is one line with a Re-roll button.
- 2026-11-29 Fix: secondary buttons inside sheets have enough contrast to read as buttons.
- 2026-11-29 Fix: the Look sheet header and handle stay put while its settings scroll; pulling down at the top of the settings closes it; the Save sheet drags closed by its header too.
- 2026-11-29 Fix: sliders and switches in the Look sheet no longer trigger the pull-to-close; rounded handle; no intro line.
- 2026-11-29 Change: the phone Look sheet has no title row, fades its settings out at the top when scrolled, and is more see-through.
- 2026-11-29 Change: the Choose a photo button has a photo icon.
- 2026-11-29 Feature: loaders while a photo opens, while the Save preview is prepared, and for renders slower than 0.3 s.
- 2026-11-29 Change: block sizes S/M/L/XL scale with the photo (1%-4% of the long side, up to 192 px blocks); Auto removed, M is the default.
- 2026-11-29 Fix: saving a large photo on iPhone no longer reloads the page; the JPEG encoder works in 16-row strips (12 MP export: +12 MB instead of ~340 MB, byte-identical output) and phones use a 6 MP display canvas.
- 2026-11-29 Fix: Look is a proper dialog on phones and takes focus; closed drawer controls are skipped by Tab; painted areas show a crosshair under Box; a failed render during Save shows one message, not two.
- 2026-11-29 Docs: README rewritten with header, logo, screenshots and an SEO/GEO-friendly FAQ; page title, description, social card and llms.txt for the Pages site.
- 2026-11-29 Docs: Sponsor button (FUNDING.yml), Support section and studio footer.
- 2026-11-29 Feature: each example thumbnail credits its photographer, linked to the photo on Unsplash.
- 2026-11-30 Change: the start screen has a footer with the photo credits and the studio line; thumbnail captions removed.
- 2026-11-30 Change: the start screen is centred.
- 2026-11-30 Feature: the version number in the start screen footer, linked to its release.
- 2026-11-30 Change: the photo credits sit right under the example thumbnails.

</details>
