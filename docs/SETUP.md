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

## The render script

`scripts/render.ts` renders one photo from the command line. It reads and writes PPM:

```
magick photo.jpg -auto-orient photo.ppm
node scripts/render.ts photo.ppm ours.ppm --box X,Y,W,H --seed 7
magick ours.ppm ours.png
```

It also takes `--intensity`, `--bleed`, `--jag`, `--scale` (1–4), `--colour auto|colour|mono` and `--no-scramble`. `*.ppm` is gitignored.

## Deploying to GitHub Pages

`.github/workflows/pages.yml` deploys on every push to `main` (and on manual dispatch): `npm ci`, `npm test`, `npm run build`, then it uploads `dist` and publishes it. One-time setup in the repo: Settings → Pages → Source: **GitHub Actions**. Nothing else to configure — asset paths are relative (`base: './'` in `vite.config.ts`), so the site works under `/huldr/` or any sub-path.

## Releasing

huldr uses semver: fixes bump the patch, features the minor, anything that changes how a saved photo looks for the same settings counts as a feature.

Work happens on `dev`; `main` only moves at a release, through a pull request on GitHub. Pushes to `dev` and pull requests run the tests; only `main` deploys.

1. Every change lands on `dev` (feature branches merge into it) and adds a dated line under `## Unreleased` in `docs/CHANGELOG.md`.
2. To release, on `dev`: bump `version` in `package.json` (the start screen footer shows it), turn `## Unreleased` into `## X.Y.Z (date)` with a short summary on top, and leave a fresh empty `## Unreleased` above it.
3. The owner approves the notes. Push `dev`, open a pull request `dev` → `main` titled `Release vX.Y.Z` with the notes as its description, and merge it once the checks pass.
4. Wait for the Pages deploy from `main`, check the live site shows the new version, then tag `vX.Y.Z` on `main` and publish a GitHub release with the same notes.
