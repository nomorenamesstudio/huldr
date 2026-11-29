# Licenses

huldr itself is MIT licensed; see [LICENSE](LICENSE).

Bundled third-party files keep their own licenses:

- **MediaPipe Tasks Vision** (`@mediapipe/tasks-vision` 1.2.3, JS + WASM, vendored into `public/wasm/`): Apache-2.0.
  Source: https://github.com/google-ai-edge/mediapipe — npm: https://www.npmjs.com/package/@mediapipe/tasks-vision
  License: https://www.apache.org/licenses/LICENSE-2.0
- **Face Landmarker model** (`public/models/face_landmarker.task`, MediaPipe `face_landmarker` float16/1): Apache-2.0.
  Source: https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
  Model docs: https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker

## Example photos (public/examples/)

Example photos for the start screen, README screenshots and manual testing. They are **not** covered by the MIT licence. Each was resized (long side ≤ 2400 px) and re-saved as JPEG with no EXIF/ICC/XMP; thumbnails in `public/examples/thumbs/` are square crops of the same photos. Downloaded 2026-11-29.

- **woman-curls.jpg**: "A woman with an afro is looking at the camera" by Good Faces on Unsplash. Unsplash License (free use, modification and redistribution; no selling unaltered copies, no compiling into a competing service). https://unsplash.com/photos/xmSWVeGEnJw
- **woman-mono.jpg**: "Grayscale photo of woman wearing necklace and top" by Rachel McDermott on Unsplash. Unsplash License (as above). https://unsplash.com/photos/0fN7Fxv1eWA
- **group.jpg**
  - Title: Portrait photograph of three women 1912
  - Author: Frank R. Snyder (Flickr: Miami University Libraries – Digital Collections)
  - Licence: Public domain (copyright expired; published before January 1, 1931 in the United States; source copyright injected into the public domain; out of copyright in source country)
  - Source page: https://commons.wikimedia.org/wiki/File%3APortrait_photograph_of_three_women_1912_%283190651147%29.jpg
  - Download date: 2026-11-29

## Fonts (src/assets/fonts/)

- **Geist Sans (variable)** and **Geist Pixel Square**, by Vercel in collaboration with basement.studio. SIL Open Font License 1.1 (full text in `src/assets/fonts/OFL.txt`). Copied from the `geist` 1.9.2 npm package.
