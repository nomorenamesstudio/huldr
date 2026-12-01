<p align="center"><img src="docs/images/header.png" alt="huldr: a photo of a woman whose eyes are covered by a colourful JPEG glitch, next to the huldr wordmark" width="100%"></p>
<p align="center"><sub>Photo by <a href="https://unsplash.com/photos/xmSWVeGEnJw">Good Faces</a> on Unsplash</sub></p>

# huldr: scrub eyes and faces from photos with a glitch

huldr is a free, open-source photo censor that runs in your browser. It scrubs eyes, faces and anything else that gives someone away, like tattoos or name tags, for good, then covers the spot with a corrupted-JPEG glitch instead of a black bar. EXIF and GPS data are stripped on save, nothing is uploaded, and it works offline.

**[Open huldr](https://huldr.nomorenames.studio/)**, no install and no account.

*huldr* (Old Norse): hidden. Also the name of a seiðr witch in the Ynglinga saga.

<table>
  <tr>
    <td width="50%"><img src="docs/images/before.jpg" alt="The original photo: a woman with curly hair looking past the camera"></td>
    <td width="50%"><img src="docs/images/after.jpg" alt="The same photo after huldr: her eyes are replaced by streaks and blocks of corrupted JPEG data"></td>
  </tr>
  <tr>
    <td align="center">Before</td>
    <td align="center">After one tap on Find eyes</td>
  </tr>
</table>
<p align="center"><sub>Photo by <a href="https://unsplash.com/photos/xmSWVeGEnJw">Good Faces</a> on Unsplash</sub></p>

## Why it exists

Privacy and anonymity keep becoming a bigger part of everyday life, and a face in a photo gives away more than most of us think. So I wanted an aesthetic way to scrub identity out of our photos, one that still looks good when you post it. The usual tools didn’t cut it. Blur can be partly reversed. Fine pixelation keeps more detail than it looks like it does. Most glitch filters only shuffle pixels around, which leaves a jigsaw a patient person can put back together. And a black bar is honest, but it’s ugly and it shouts that something was hidden.

So huldr is a privacy tool first. Before any glitch happens, it averages the area away in coarse cells and adds noise. That destroys the detail for good. Then it scrambles and corrupts what's left, so the censor reads as “this JPEG broke here”, not “someone hid something here”. The glitch is the costume; the erase is the censor.

If a glitch isn't the mood, Analog covers the spot the way a print gets damaged: Burn melts a charred hole through it, Tear rips the piece out to the dark page behind, and Scratch-out keys the person away. Every edit has Undo and Redo now, so nothing you try is permanent. The erase underneath is the same non-negotiable one as always.

That’s a testable claim, not a promise. The [detail-independence test](docs/ARCHITECTURE.md#privacy-invariants-and-the-tests-that-pin-them) changes pixels inside the censored area while keeping each cell’s average, and the whole exported image has to stay byte-identical. If any trace of the original detail reached the output, inside the box or smuggled outside it, the test would fail.

## How to use it

<p align="center"><img src="docs/images/editor-desktop.jpg" alt="huldr on a computer: the photo in the middle, the tool bar at the bottom and the floating Look panel on the right" width="100%"></p>
<p align="center"><sub>Photo by <a href="https://unsplash.com/photos/xmSWVeGEnJw">Good Faces</a> on Unsplash</sub></p>

1. **Load** a photo: tap Choose a photo, drop it in or paste it. JPEG, PNG and WebP. No photo handy? Pick one under “Try an example”.
2. **Cover** what to hide with the tools at the bottom: **Box** (drag a rectangle), **Paint** and **Erase** (a brush with a size slider) or **Find eyes** (one tap, one box per face; choose Both eyes or Each eye, with or without eyebrows). Tap a box for **New glitch** or **Delete**.
3. **Look** changes the style: Glitch, Spill, Ragged edge, Block size (S to XL, scaled to the photo), Colour (Auto, Colour or Mono), Shuffle pixels and Re-roll.
4. **Original**: press and hold it, or hold `\`, to see the photo underneath. Hold `Space` and drag to pan the photo around.
5. **Save**: phones get the share sheet (Save to Photos), Chrome on a computer asks where to save it, other browsers download `<name>_huldr.jpg`.

One thing you can’t tune is the erase. No slider can weaken it, on purpose. Everything you adjust changes the costume, never the censor.

<table>
  <tr>
    <td width="33%"><img src="docs/images/start-phone.jpg" alt="The centred start screen on a phone: Choose a photo, three example photos and the footer"></td>
    <td width="33%"><img src="docs/images/editor-phone.jpg" alt="A couple on a phone screen, both faces covered by the glitch after Find eyes"></td>
    <td width="33%"><img src="docs/images/look-phone.jpg" alt="The see-through Look sheet on a phone, with the glitched photo visible behind it"></td>
  </tr>
</table>
<p align="center"><sub>Example photos by <a href="https://unsplash.com/photos/xmSWVeGEnJw">Good Faces</a>, <a href="https://unsplash.com/photos/0fN7Fxv1eWA">Rachel McDermott</a> and <a href="https://unsplash.com/photos/9ooMr_r7BlY">Blake Carpenter</a> on Unsplash</sub></p>

## Analog

When a glitch isn't the mood, Analog damages the print instead. Burn melts a charred hole through the photo, Tear rips the piece out to the dark page behind, and Scratch-out keys the person away in frantic key scratches. Each has its own settings in Look, and every edit still has Undo and Redo.

<p align="center"><img src="docs/images/analog-trio.jpg" alt="Three portraits, each with the eyes gone: burned through in the first, torn out to a white paper edge in the second, scratched out in white key marks in the third" width="100%"></p>
<p align="center"><sub>Burn, Tear and Scratch-out, at their default settings. Photos by <a href="https://unsplash.com/photos/j3lf-Jn6deo">Vince Fleming</a>, <a href="https://unsplash.com/photos/CGKYNN3uuVo">Filipp Romanovski</a> and <a href="https://unsplash.com/photos/D6t70k8F28w">Jessica Radanavong</a> on Unsplash</sub></p>

<p align="center"><img src="docs/images/analog-burn.jpg" alt="Before and after Burn: a smiling man in a cap, then the same photo with a charred hole burned through where his eyes were" width="100%"></p>
<p align="center"><sub>Burn, before and after</sub></p>

<p align="center"><img src="docs/images/analog-tear.jpg" alt="Before and after Tear: a woman against a yellow wall, then the same photo with the piece around her eyes torn out to a white paper edge" width="100%"></p>
<p align="center"><sub>Tear, before and after</sub></p>

<p align="center"><img src="docs/images/analog-scratch.jpg" alt="Before and after Scratch-out: a man in a black beanie, then the same photo with his eyes scratched away in white key marks" width="100%"></p>
<p align="center"><sub>Scratch-out, before and after</sub></p>

## Privacy facts

- Nothing leaves your device. No uploads, no analytics, no requests to any other origin. The page’s security policy wouldn’t allow them even if something tried.
- It works offline after your first visit. A small service worker keeps a copy of the app.
- Face finding runs on your device too. The MediaPipe model ships with the page (about 15 MB, downloaded the first time you tap Find eyes). Its built-in usage stats are stripped out when huldr is built, and a test fails the build if they ever come back.
- Saved photos carry no EXIF, no GPS and no embedded thumbnail. The file is re-encoded from raw pixels, so there’s nowhere for metadata to hide.

## FAQ

**How do I hide someone’s eyes in a photo?**

Open huldr, load the photo and tap Find eyes. It finds every face and covers the eyes with a glitch. You can move or resize each box, paint over anything else you want gone, and save. It takes about ten seconds.

**Is blurring a face enough to anonymise a photo?**

Often not. Blur can be partly reversed, and light pixelation keeps more of the face than it seems to. huldr averages the area into coarse cells first, which throws the detail away for good, and only then adds the glitch on top.

**Can someone undo the glitch and see the original?**

No. The detail is gone before the glitch is drawn, so there’s nothing underneath to recover. The project’s tests check this on every change: edit the hidden pixels in a way that keeps each cell’s average, and the saved file must not change by a single byte.

**Does huldr upload my photos?**

No. Everything happens in your browser tab, and huldr makes no network requests while you use it. Open your browser’s network panel during a session if you want to check.

**Does it remove EXIF and GPS data?**

Yes. The saved JPEG is written from scratch from the pixels, so location, camera details and embedded thumbnails are never copied over.

**Does it work on iPhone and Android?**

Yes. It’s built phone-first: pinch to zoom, one finger to draw, and Save goes straight to your photo library through the share sheet. Big phone photos are the normal case, not the edge case.

**Can I use HEIC photos?**

On an iPhone, the photo picker hands huldr a JPEG automatically, so it just works. A `.heic` file dropped in from somewhere else won’t open; export it as JPEG or PNG first.

**Is huldr free?**

Yes, and open source under the MIT licence. No account, no watermark, no limits.

## Run it locally

You need Node 22.

```
npm install
npm run dev
```

To try a built copy, serve `dist`. Opening `dist/index.html` as a file won’t work, and the app will tell you so:

```
npx serve dist
# or
python3 -m http.server -d dist
```

Tests run with `npm test`. Setup details are in [docs/SETUP.md](docs/SETUP.md), the full pipeline is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and everything else is linked from [docs/INDEX.md](docs/INDEX.md).

## License

MIT, see [LICENSE](LICENSE). The bundled MediaPipe model and WASM files are Apache-2.0, the Geist fonts are SIL OFL 1.1, and the example photos come from Unsplash under the Unsplash License (not MIT). The photographers and details are in [LICENSES.md](LICENSES.md).

## Support

Free, MIT, no telemetry, no accounts. If huldr saves you from one more black bar, you can [buy me a coffee](https://www.buymeacoffee.com/nomorenames).

[![GitHub stars](https://img.shields.io/github/stars/nomorenamesstudio/huldr?style=for-the-badge&color=ff3d8b)](https://github.com/nomorenamesstudio/huldr/stargazers)

Made with ♥ by [No More Names Studio](https://nomorenames.studio)
