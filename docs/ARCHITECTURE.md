# Architecture

npm workspaces: `packages/*` and `apps/*`. One command registry is the API for the UI, CLI, MCP server and bridge,
so every surface drives the same document through the same validated commands.

## `packages/core` (TypeScript, no DOM)

| Module | Role |
| --- | --- |
| `types.ts`, `doc.ts`, `schema.ts` | Document model: plain JSON, ids like `n1` (nodes) and `a1` (animations); zod schemas. |
| `editor.ts` | Command registry and snapshot undo. `historyKey` coalesces drags into one undo step, `batch` is atomic. |
| `commands.ts`, `commands-edit.ts`, `commands-sm.ts`, `commands-camera.ts` | Every command, with zod params. Registered together in `index.ts`. `camera.setup` keeps the scene in one top-level group marked by `doc.camera`; pan and zoom are that group's transform tracks. |
| `animation.ts`, `easing.ts` | Keyframe evaluation and looping. `evaluate` gives motion values; `evaluateFrame` (and the state machine runtime) samples drawings at the `doc.style` cadence, with the camera group's tracks kept smooth. |
| `style.ts`, `boil.ts`, `commands-style.ts` | `doc.style` (`style.set`): cadence, tone and line boil definitions. `toned` recolours an evaluated document and `boiled` redraws its outlines keyed by the drawing frame `applyDrawing` tags it with (in a WeakMap, off the document); `renderDocument` and `exportSvg` apply both, boil first, so hit-testing never sees them; `lottie.ts` the tone plus hold keys. The stored scene is never changed. |
| `paint-roles.ts` | Ink drawing styles (`InkStyle`, [spec](INK_STYLE_EXPERIMENTS.md#conditional-ui-switch-if-prompt-only-is-unreliable)): finite swatches (`INK_SWATCHES`, accent and its derived darker variant from `inkPalette`) and `checkPaintRoles`, which checks every sampled frame as drawn (cadence holds, key midpoints, the tone) against each paint role. Query command `style.checkPaints`. |
| `knockout.ts` | `style.knockout`: paper fills on unfilled stroked shapes that another object's lines show through ([Occlusion](INK_STYLE_EXPERIMENTS.md#occlusion)). |
| `statemachine.ts` | State machine runtime. |
| `geometry.ts`, `props.ts`, `color.ts` | Path math, dotted property paths (`transform.x`), colour parsing. |
| `render.ts` | Renderer over a Canvas2D subset, plus SVG export. |
| `svg-import.ts`, `lottie.ts`, `dotlottie.ts`, `dotlottie-sm.ts`, `embed.ts` | SVG import, Lottie export, dotLottie v2 export (every clip through `exportLottieClip`, each state machine mapped by `dotlottie-sm.ts`, zipped with `fflate`), self-contained HTML player page. |
| `svg-sanitize.ts` | Model SVG output to importable SVG: `extractSvg` takes the first complete `<svg>` element, `sanitizeSvg` vets it, drops metadata and foreign namespaces, and crops the viewBox back to the source using the preprocessing record `Prep`. |
| `guide.ts` | `GUIDE`, the primer agents read via `anima_guide` / `anima guide`, also part of the prompt agent's system prompt. |

`PRODUCT_NAME` lives in `index.ts`.

## `packages/headless`

`render.ts` (PNG via `@napi-rs/canvas`, contact sheets, ffmpeg video), `cli.ts`, `mcp.ts`, `backend.ts` (`LocalBackend`
runs in-process, `BridgeBackend` drives the desktop window). `vectorize.ts` reads, header-checks and decodes a
reference image for the agent package's `vectorizeReference` and places the result through either backend
([Unlimited-SVG](UNLIMITED_SVG.md#cli-and-mcp)).
`node build.mjs` bundles to `dist/anima.js`, which is committed so MCP setups can run it without a build.

## `packages/agent` (browser-safe, no Node APIs)

The prompt loop: prompt to local Ollama (`ollama.ts`), plan of allowlisted commands (`context.ts`, `plan.ts`), atomic
apply with rollback, scene checks (`checks.ts`) and correction retries in `session.ts` `runStep`, with an optional
`AbortSignal`, injected preview renderer and per-attempt callback. Behaviour is specified in
[experiments/stage0/README.md](../experiments/stage0/README.md), its CLI harness. An optional `scope` (node ids,
expanded to their descendants when the step starts; `scope.ts`) is named in the request, and a plan that deletes,
reparents, restacks, edits or changes a track of any other existing node is rolled back and corrected; unlike a
scene check it is never kept on the last attempt. New nodes are allowed anywhere. An optional `inkStyle`
(`ink-style.ts`) sends the style's paint contract with the request and rolls back a plan that adds paint-role
issues or a first drawing that cannot draw, with one repair and then a clear failure; new nodes estimated to be out
of view get the same repair and are then kept with a warning; a kept plan ends with `style.knockout` in the same undo
step ([Ink style](../experiments/stage0/README.md#ink-style)).

`usvg-prep.ts`: `prepareUnlimitedSvg` turns decoded RGBA into the [Unlimited-SVG](UNLIMITED_SVG.md) model input
(2048 x 2048, grey padded) and its `Prep`, byte-identical to `prepare` in
[`unlimited_svg.py`](../experiments/stage4/unlimited_svg.py) under Pillow 13.0.0 (a port of `ImageOps.contain` /
`pad` and Pillow's bicubic `Resample.c`), so the product needs no Python. Input is straight-alpha RGBA; a
premultiplying decoder (Skia) changes semi-transparent colours, but not their flattening on white, which is all the
model sees. `alphaFlatten` is set only when some pixel is not opaque. It enforces the input size limits.

`vectorize.ts`: `vectorizeReference` runs the [Unlimited-SVG behaviour](UNLIMITED_SVG.md#planned-behaviour) from RGBA
to a vetted, cropped and sanitized SVG and never touches an editor; `checkVectorRuntime` is the self-test and
`requireVectorRuntime` throws unless it passes. The caller injects the PNG encoder (and optionally where
`prepareUnlimitedSvg` runs) and places the result with `import.svg`. `usvg-input.ts` checks the byte, format and size
limits from the image header, before decoding; `usvg-node.ts` turns a result into the batch that vectorizes an image
layer in place ([`--node`](UNLIMITED_SVG.md#cli-and-mcp)).

## `packages/player`

`<anima-player>` web component for any web page.

## `apps/desktop` (Tauri 2)

- React UI. `src/store.ts` is the hub: `editProp` is a design edit, or an auto-key in Animate mode.
- `src/canvas/Canvas.tsx`: tools, selection, handles, pen. `src/panels/*`: inspector, layers, timeline, state machine.
- `src/platform.ts`: Tauri IPC and the bridge listener.
- `src/prompt.ts`, `src/panels/Prompt.tsx`: the Prompt panel drives `@raveanima/agent` `runStep` on the live editor
  and stops a run whose scene changed while the model was answering (`src/sceneGuard.ts`). The webview calls Ollama
  directly, so the CSP `connect-src` in `src-tauri/tauri.conf.json` allows `http://127.0.0.1:11434` and, for the
  patched [Unlimited-SVG](UNLIMITED_SVG.md#desktop) runtime, `http://127.0.0.1:11435` only.
- `src/ink-pref.ts`, `src/panels/InkStyle.tsx`: the Prompt panel's ink Style select, a preference per
  absolute file path in localStorage (`anima.inkStyle:<file path>`) passed to `runStep` as `SessionConfig.inkStyle`
  and `accent`.
- `src/vectorize.ts`, `src/usvg-image.ts`, `src/usvg.worker.ts`, `src/panels/Vectorize.tsx`: the desktop
  [Unlimited-SVG](UNLIMITED_SVG.md#desktop) path; the browser decoder and PNG encoder stand in for the headless Skia
  ones, and `prepareUnlimitedSvg` runs in a module worker.
- Rust `src-tauri/src/main.rs`: file IO, `video_start` / `video_frame` / `video_finish` piping frames to ffmpeg, and
  the agent bridge HTTP server on `127.0.0.1:47900`.
