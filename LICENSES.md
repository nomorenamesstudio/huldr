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

Example photos for README screenshots and manual testing. Only CC0 1.0 or public-domain
sources were used; licence verified on each file's own source page (Wikimedia Commons
licence box). No personality-rights warnings on any file. No photo of the project owner
is used. Each image was downloaded as the original, had EXIF orientation applied,
converted to RGB, resized so the long side is ≤ 2400 px (never upscaled; sources were
≥ 1200 px on the long side), saved as JPEG quality 90 with no EXIF/ICC/XMP, and each
output verified to have empty `Image.open(p).getexif()`. Download date: 2026-11-29.

- **portrait-colour.jpg**
  - Title: Guide at Little Norway, Blue Mounds, Wis. LCCN2017878934 (page's own title; transparency jacket reads "Minnesota Farmer, Kodachrome, 1940" and "FSA"; Library of Congress digital ID fsac.1a55005; LOC download https://cdn.loc.gov/service/pnp/fsac/1a55000/1a55000/1a55005v.jpg)
  - Author: Arthur Rothstein (Farm Security Administration photographer; deceased); United States Farm Security Administration / Office of War Information; Library of Congress
  - Licence: Public domain (work of a US government employee, Farm Security Administration / Office of War Information domestic photographic unit, PD-USGov; historical Kodachrome colour photograph, FSA/OWI Color Photographs collection; no personality rights)
  - Source page: https://commons.wikimedia.org/wiki/File%3AGuide_at_Little_Norway%2C_Blue_Mounds%2C_Wis._LCCN2017878934.jpg
  - Download date: 2026-11-29

- **portrait-mono.jpg**
  - Title: Portrait photograph of Jack London
  - Author: Arnold Genthe (1869–1942); scan from the United States Library of Congress, Prints and Photographs Division (digital ID agc.7a05476)
  - Licence: CC0 1.0 Universal (Creative Commons Zero, Public Domain Dedication); also public domain (US author deceased 1942; Library of Congress scan; Commons notes the LOC tag itself does not set copyright status, but the Commons licence box is CC0)
  - Source page: https://commons.wikimedia.org/wiki/File%3APortrait_photograph_of_Jack_London.jpg
  - Download date: 2026-11-29

- **group.jpg**
  - Title: Portrait photograph of three women 1912
  - Author: Frank R. Snyder (Flickr: Miami University Libraries – Digital Collections)
  - Licence: Public domain (copyright expired; published before January 1, 1931 in the United States; source copyright injected into the public domain; out of copyright in source country)
  - Source page: https://commons.wikimedia.org/wiki/File%3APortrait_photograph_of_three_women_1912_%283190651147%29.jpg
  - Download date: 2026-11-29

- **profile-left.jpg**
  - Title: Alexander Francis Chamberlain, portrait photograph, profile, facing left
  - Author: Unknown photographer (subject Alexander Francis Chamberlain; credit reference Gilbertson, Albert N. (1914), "In Memoriam: Alexander Francis Chamberlain", American Anthropologist 16(2):337–348)
  - Licence: Public domain (published before January 1, 1931 in the United States; out of copyright in source country; no personality rights retained indicated)
  - Source page: https://commons.wikimedia.org/wiki/File%3AAlexander_Francis_Chamberlain%2C_portrait_photograph%2C_profile%2C_facing_left.jpg
  - Download date: 2026-11-29

## Fonts (src/assets/fonts/)

- **Geist Sans (variable)** and **Geist Pixel Square**, by Vercel in collaboration with basement.studio. SIL Open Font License 1.1 (full text in `src/assets/fonts/OFL.txt`). Copied from the `geist` 1.9.2 npm package.
