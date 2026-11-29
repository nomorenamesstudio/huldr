# huldr

<!-- screenshot: header image, the app with a photo loaded, an eye band selected, glitch bleeding past the box -->

A photo censor that runs entirely in your browser. It erases the area you pick for real, then makes it look like a corrupted JPEG — streaks, tears and blocky rot instead of a black bar.

*huldr* (Old Norse): hidden; also the name of a seiðr witch in the Ynglinga saga.

## Why it exists

I wanted to post photos of people without posting their eyes, and I didn’t trust blur. Blur can be partly reversed. Fine pixelation keeps more detail than it looks like it does. And most glitch filters only shuffle pixels around, which leaves a jigsaw a patient person can put back together. A black bar is honest, but it’s ugly and it advertises that something was hidden.

So huldr is a privacy tool first. Before any glitch happens, it averages the area away in coarse cells and adds noise. That destroys the detail for good. Then it scrambles and corrupts what’s left, so the censor reads as “this JPEG broke here”, not “someone hid something here”. The glitch is the costume; the erase is the censor.

That’s a testable claim, not a promise. The [detail-independence test](docs/ARCHITECTURE.md#privacy-invariants-and-the-tests-that-pin-them) perturbs pixels inside the censored area while keeping each cell’s average, and the entire exported image must stay byte-identical. If any trace of the original detail reached the output, inside the box or smuggled outside it, the test would fail.

## How to use it

<!-- screenshot: tool row and controls with a half-painted brush region -->

1. **Load** a photo: tap Choose a photo, drop it in or paste it. JPEG, PNG and WebP. No photo handy? Pick one of the example photos under "Try an example".
2. **Cover** what to hide with the tools at the bottom: **Box** (drag a rectangle), **Paint** and **Erase** (brush, with a size slider), or **Find eyes** (one tap, one box per face; pick Both eyes or Each eye, and whether to include eyebrows). Tap a box for **New glitch** or **Delete**.
3. **Look** changes the style: Glitch, Spill, Ragged edge, Block size (S to XL, scaled to the photo), Colour (Auto, Colour or Mono), Shuffle pixels and Variation.
4. **Original**: press and hold it, or hold `Space`, to see the photo underneath.
5. **Save**: phones get the share sheet (Save to Photos), Chrome on a computer asks where to save, other browsers download `<name>_huldr.jpg`. Metadata is stripped.

One thing you can’t tune: the erase. No slider can weaken it, on purpose. Everything you adjust changes the costume, never the censor.

## Privacy facts

- Nothing leaves your device. No uploads, no analytics, no requests to any other origin. The page’s CSP won’t allow them even if something tried.
- It works offline after your first visit. A small service worker caches the app.
- Face detection runs on your device. The MediaPipe model and its WASM ship with the page (about 15 MB, downloaded only when you first press the button).
- The export carries no EXIF, no GPS, no embedded thumbnails. The file is re-encoded from raw pixels, so there’s nowhere for metadata to hide.

## Run it locally

You need Node 22.

```
npm install
npm run dev
```

To try a built copy, serve `dist`. Opening `dist/index.html` as a file won’t work (the app will tell you the same thing):

```
npx serve dist
# or
python3 -m http.server -d dist
```

Tests: `npm test`. Day-to-day details are in [docs/SETUP.md](docs/SETUP.md) and the full pipeline in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md); everything else is linked from [docs/INDEX.md](docs/INDEX.md).

<!-- screenshot: mobile layout at 380 px width, brush tool active -->

## FAQ

**Is it really irreversible?**

Yes. The area is averaged away before the glitch touches it, and the detail-independence test would catch any leak. What survives in the file is the cell colour and noise — the mood of the area, not the content.

**Does it upload anything?**

No. The image never leaves the tab. Watch the network panel during a full session if you like; nothing goes out.

**Why not blur instead?**

Blur can be partly reversed with deconvolution, fine pixelation keeps more than it looks like it does, and a glitch that only shuffles pixels leaves a jigsaw a patient person can put back. All three also announce that something was hidden. The erase here is stronger and the glitch is better-looking.

**Does it work on phones?**

Yes — pinch zoom, one-finger draw, and the heavy work runs in a worker so the UI stays responsive. A 24 MP phone photo is the intended case, not the edge case.

**HEIC?**

No. Browsers can’t decode iPhone HEICs, so export the photo as JPEG or PNG first. The app says the same if you try.

<!-- screenshot: before/after pair, the same eye band, original next to the exported glitch -->

## License

MIT; see [LICENSE](LICENSE). The bundled MediaPipe model and WASM files are Apache-2.0; the details are in [LICENSES.md](LICENSES.md).
