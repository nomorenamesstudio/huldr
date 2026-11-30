# Setup

## What you need

Node 22. The render script runs TypeScript directly on Node's type stripping, and the Pages workflow builds with the same version.

## Dev

```
npm install
npm run dev
```

The MediaPipe WASM files don't live in the repo — `predev` copies them from `node_modules/@mediapipe/tasks-vision/wasm` into `public/wasm/` before every dev run, and `prebuild` does the same before every build. The face model in `public/models/` is committed, so after `npm install` the app is complete.

## Test

```
npm test              # everything
npx vitest run tests/pipeline.test.ts   # one file
npx tsc --noEmit       # type check
```

## Build and preview

```
npm run build     # dist/
npm run preview   # vite serving dist/
```

Don't open `dist/index.html` as a file — module scripts don't load over `file://`, so you'll get the guard message instead of the app. Serve the folder:

```
npx serve dist
# or
python3 -m http.server -d dist
```

## The Python reference

The look was ported from `glitchcensor.py`. The two PRNGs differ, so the outputs can't match numerically — the comparison is visual, deliberately. To render both side by side:

```
python3 -m venv .venv
.venv/bin/pip install pillow numpy
```

Then, with a photo picked:

```
.venv/bin/python glitchcensor.py photo.jpg ref.jpg --box X,Y,W,H --seed 7
.venv/bin/python -c "from PIL import Image, ImageOps; ImageOps.exif_transpose(Image.open('photo.jpg')).convert('RGB').save('photo.ppm')"
node scripts/render.ts photo.ppm ours.ppm --box X,Y,W,H --seed 7
```

The second line strips the EXIF rotation and converts to the PPM `render.ts` reads; the third writes `ours.ppm`. Open it with an image viewer, or convert it first:

```
.venv/bin/python -c "from PIL import Image; Image.open('ours.ppm').save('ours.png')"
```

Expect the same family of look with a more abstract core in ours. `render.ts` also takes `--intensity`, `--bleed`, `--jag`, `--scale` (1–4), `--colour auto|colour|mono` and `--no-scramble`.

`.venv/` and `*.ppm` are gitignored.

## Deploying to GitHub Pages

`.github/workflows/pages.yml` deploys on every push to `main` (and on manual dispatch): `npm ci`, `npm test`, `npm run build`, then it uploads `dist` and publishes it. One-time setup in the repo: Settings → Pages → Source: **GitHub Actions**. Nothing else to configure — asset paths are relative (`base: './'` in `vite.config.ts`), so the site works under `/huldr/` or any sub-path.

## Releasing

huldr uses semver: fixes bump the patch, features the minor, anything that changes how a saved photo looks for the same settings counts as a feature.

1. Every change adds a dated line under `## Unreleased` in `docs/CHANGELOG.md`.
2. To release, bump `version` in `package.json` (the start screen footer shows it), turn `## Unreleased` into `## X.Y.Z (date)` with a short summary on top, and leave a fresh empty `## Unreleased` above it.
3. The owner approves the notes. Then push, wait for the Pages deploy, tag `vX.Y.Z` and publish a GitHub release with the same notes.
