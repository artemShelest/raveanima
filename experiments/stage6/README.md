# Stage 6: portable vector animation formats harness

Measures what each delivery format keeps of a RaveAnima clip, for the
[Stage 6 investigation](../../docs/PRODUCT_VISION.md#6--portable-vector-animation-bonus). Findings:
[REPORT.md](REPORT.md). No product code is involved beyond calling the existing exporters; the two throwaway
helpers here (`flipbook.ts`, `boil-bake.ts`) are measurement aids, not exporters.

## Setup

```sh
npm run build -w @raveanima/player     # the HTML embed inlines packages/player/dist/anima-player.iife.js
npm ci --prefix experiments/stage6     # independent players, local to this directory (about 120 MB)
```

The players run in Node (Skottie through `canvaskit-wasm`) and in headless Chrome driven by `playwright-core`
against an installed Chrome (`--chrome`, default `/usr/bin/google-chrome`; no browser download, `--disable-gpu`).
Chrome loads files from a static server the script starts on `127.0.0.1` for the run. `ffmpeg` is needed only for
`--video`.

## Run

```sh
npx tsx experiments/stage6/export.ts --video     # exports + RaveAnima reference frames
node experiments/stage6/players.mjs              # dotLottie check, schema check, five players
npx tsx experiments/stage6/measure.ts            # sizes, fidelity, contact sheets

# pingpong baked into Lottie: Skottie, then lottie-web and dotLottie on the out/pingpong-* clips it writes
npx tsx experiments/stage6/pingpong.ts
node experiments/stage6/players.mjs --players lottie-web,dotlottie --only pingpong-cat-camera,pingpong-cat-twos,pingpong-cat-twos-cut,pingpong-cat-walk-traced,pingpong-cat-walk-threes,pingpong-owl-idle
npx tsx experiments/stage6/pingpong.ts

# dotLottie state machines in dotlottie-web: hand-written owl machine variants, real pointer events (results/sm-probe.json)
node experiments/stage6/sm-probe.mjs
```

`players.mjs` is plain JavaScript because its dependencies live only in this directory: the root typecheck
(`experiments/**/*.ts`) must pass without them. `--only a,b` limits it to some directories of `out/`; `--players`
to some players, and then it leaves `players.json` alone.

## Scenes

`scenes.ts` lists them. Fixtures are copies of earlier gate documents, so the run does not depend on any model:

| Scene | Fixture | What it exercises |
| --- | --- | --- |
| `cat-camera` | `fixtures/cat-camera.anima`, the [Stage 2](../stage2/ACCEPTANCE.md) final shot | Camera group zoom and pan, eased tail wag |
| `cat-twos-boil` | the same, `style.set {cadence: 2, boil: 2.9, seed: 7}` | Holds and boil in colour |
| `cat-ink-twos-boil` | the same, plus `tone: "ink"`: the [Stage 3](../stage3/ACCEPTANCE.md) gate setting | Ink bands, holds, boil |
| `cat-walk-traced` | `fixtures/cat-walk-traced.anima`, [Stage 4](../stage4/ACCEPTANCE.md) input B after the motion checks | Traced paths, walk cycle, many eased keys |
| `cat-walk-threes` | the same, `style.set {cadence: 3}` | Holds of every node with no camera moving underneath |
| `street-ink` | `fixtures/street-ink.anima`, [ink-style](../ink-style/RESULTS.md) street, strokes, arm 1, t0 s42 follow-up | Model-chosen on twos, ink, boil 10, camera |
| `owl-interactive` | [`examples/owl-interactive.anima`](../../examples/owl-interactive.anima) | Gradients, 3 clips, a state machine |

Sampled frames (`sampleFrames`): 0 to 3 (each hold on twos), the quarter points, a mid-clip pair and the last frame.

## Output (`out/`, gitignored)

| File | Content |
| --- | --- |
| `<scene>/scene.anima`, `scene.min.anima` | The styled document as saved (2-space JSON) and minified. |
| `lottie.json`, `lottie-<anim>.json` | `exportLottie` of the active clip; per clip when there are several. Warnings in `manifest.json`. |
| `scene.lottie` | `exportDotLottie`: dotLottie v2 with every clip, the active one initial. Warnings and each clip's frame count in `manifest.json`. |
| `static.svg` | `exportSvg` at t = 0. |
| `flipbook.svg` | Experimental: every frame's `exportSvg` stacked, one discrete SMIL `display` animation per drawing. |
| `embed.html` | `embedHtml` with the player bundle. |
| `boil-bake.json` | Estimate only: per drawn shape, one hold key per drawing with its boiled outline, in the Lottie path encoding. |
| `video.mp4`, `video.webm` | `--video`: the headless video export, the raster baseline. |
| `ref/`, `ref-noboil/`, `ref-smooth/` | RaveAnima's PNG at each sampled frame; the same without boil; without boil and holds (controls). |
| `skottie/`, `lottie-web/`, `dotlottie/`, `smil-flipbook/`, `html-embed/` | Each player's frame. lottie-web uses its SVG renderer; dotlottie is `@lottiefiles/dotlottie-web` (ThorVG) on `scene.lottie`, opening its initial animation. |
| `dotlottie-clip/<clip>/`, `dotlottie-json/<clip>/` | Scenes with several clips: dotlottie-web on each clip of `scene.lottie` loaded by id, and on the clip's `lottie-<clip>.json`, at 0, the quarter points and the last frame of the clip. |
| `sheet.jpg` | Reference and every player at one sampled frame. |
| `players.json` | Chrome version, player errors, Lottie schema check (`@lottie-animation-community/lottie-specs`, each scene's `lottie.json`), the embed's state machine probe, the dotLottie check: `@dotlottie/dotlottie-js` `validateDotLottie`, the manifest's version and initial animation, each animation read back, the animation dotlottie-web opens with and loads by id. |
| `sm-probe/` | `sm-probe.mjs`: the product's `product.lottie` and `embed.html` of the owl, and each hand-written state machine variant as `<variant>.lottie` with its `s/owl.json` as `<variant>.json`. Its results go straight to the committed `results/sm-probe.json`. |
| `results.json`, `results.md` | Sizes (raw, gzip -9, brotli 11) and fidelity tables: mean and worst sampled frame, against the unboiled render, frames inside a hold against the smooth control; the dotLottie check, each clip of `scene.lottie` against its Lottie JSON. |

`measure.ts` also writes `results.md` and a copy of `players.json` to the committed [results/](results/), the run
the report quotes.

Fidelity is the Stage 4 metric (`../stage4/fidelity.ts`) per frame: mean absolute channel difference out of 255
and the share of pixels where a channel differs by more than 32. The flipbook is sampled mid-frame, off the discrete
SMIL boundaries. The harness pauses `<anima-player>` and sets its `currentTime`, and turns
a state machine off (`state-machine="none"`) to compare the clip. Before that, the state machine probe moves the
mouse onto the artboard's centre, clicks and leaves, and records the state after each step.
