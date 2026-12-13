# Licenses

huldr itself is MIT licensed; see [LICENSE](LICENSE).

Bundled third-party files keep their own licenses:

- **MediaPipe Tasks Vision** (`@mediapipe/tasks-vision` 1.2.3, JS + WASM, vendored into `public/wasm/`): Apache-2.0.
  Source: https://github.com/google-ai-edge/mediapipe — npm: https://www.npmjs.com/package/@mediapipe/tasks-vision
  License: https://www.apache.org/licenses/LICENSE-2.0
- **Face Landmarker model** (`public/models/face_landmarker.task`, MediaPipe `face_landmarker` float16/1): Apache-2.0.
  Source: https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
  Model docs: https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker
- **UI icons (src/ui/icons.ts)**: line icons by Richard9394 (**MingCute**), Apache-2.0; their path data is copied inline.
  Source: https://github.com/Richard9394/MingCute
  License: https://www.apache.org/licenses/LICENSE-2.0
  Three icons in the same file (`glitch`, `tear`, `scratch`) are custom drawings in MingCute's style, not MingCute artwork.

## Example photos (public/examples/)

Example photos for the start screen (three shown at random), README screenshots and manual testing. They are **not** covered by the MIT licence. Each was resized (long side ≤ 2400 px) and re-saved as JPEG with no EXIF/ICC/XMP; thumbnails in `public/examples/thumbs/` are square crops of the same photos. Downloaded 2026-11-29; the five sample photos below were added as examples on 2026-12-13.

- **woman-curls.jpg**: "A woman with an afro is looking at the camera" by Good Faces on Unsplash. Unsplash License (free use, modification and redistribution; no selling unaltered copies, no compiling into a competing service). https://unsplash.com/photos/xmSWVeGEnJw
- **woman-mono.jpg**: "Grayscale photo of woman wearing necklace and top" by Rachel McDermott on Unsplash. Unsplash License (as above). https://unsplash.com/photos/0fN7Fxv1eWA
- **couple.jpg**: "Woman in white sweater wearing black framed eyeglasses" by Blake Carpenter on Unsplash. Unsplash License (as above). https://unsplash.com/photos/9ooMr_r7BlY

## Sample photos (docs/images/samples/)

Sample photos for the README and release screenshots. They are **not** covered by the MIT licence. Since 2026-12-13 they also ship with the app as examples (copies in `public/examples/`). Each was resized (long side ≤ 2400 px) and re-saved as JPEG with no EXIF/ICC/XMP. Downloaded 2026-11-30.

- **pink-wall.jpg**: "Woman staring directly at camera near pink wall" by Jimmy Fermin on Unsplash. Unsplash License (as above). https://unsplash.com/photos/bqe0J0b26RQ
- **black-top.jpg**: "Woman in black scoop neck shirt" by Filipp Romanovski on Unsplash. Unsplash License (as above). https://unsplash.com/photos/CGKYNN3uuVo
- **pinstripe.jpg**: "Smiling woman wearing white and black pinstriped collared top" by Štefan Štefančík on Unsplash. Unsplash License (as above). https://unsplash.com/photos/QXevDflbl8A
- **blue-top.jpg**: "Person wearing blue top smiling" by Vince Fleming on Unsplash. Unsplash License (as above). https://unsplash.com/photos/j3lf-Jn6deo
- **hoodie.jpg**: "Man wearing Lacoste zip-up hooded top" by Jessica Radanavong on Unsplash. Unsplash License (as above). https://unsplash.com/photos/D6t70k8F28w

## Fonts (src/assets/fonts/)

- **Geist Sans (variable)** and **Geist Pixel Square**, by Vercel in collaboration with basement.studio. SIL Open Font License 1.1 (full text in `src/assets/fonts/OFL.txt`). Copied from the `geist` 1.9.2 npm package.

## Glyph bitmaps (src/glitch/font.ts)

Digit and katakana glyph bitmaps in `src/glitch/font.ts` are rendered from Noto Sans Mono CJK JP, © Google, SIL Open Font License 1.1.
