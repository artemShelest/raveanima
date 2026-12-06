# Stage 3 acceptance run

Run on 2026-12-05 against the [Stage 3 exit gate](../../docs/PRODUCT_VISION.md#3--rendering-styles-done), at commit
`7862a03` (line boil). The style rules are the `style.set` description in
[`packages/core/src/commands-style.ts`](../../packages/core/src/commands-style.ts).

## Environment

- Desktop UI in the browser dev server (`npm run dev -w @raveanima/desktop`, Chrome), CLI
  `packages/headless/dist/anima.js` (rebuilt, unchanged), `@napi-rs/canvas` 1.0.11, Node 22.12, Ryzen 5 7600X,
  62 GB RAM.
- Ollama 0.40.10, `qwen3.8:27b`, Prompt panel defaults (`apps/desktop/src/prompt.ts`).
- Screenshots timed out (screen locked), so the UI was driven with DOM events in the page: the Open button (its
  file input given the file), the top-bar style selects and reseed button, Layers clicks, timeline key drag and
  click, Inspector fields, Ctrl+Z / Ctrl+Shift+Z, the Prompt panel's Run button. The preview was read from the
  page's canvas. Diffs use `diffScenes` from `@raveanima/agent` on the document before and after each step.
- Scene: the Stage 2 cat (1280x720, 30 fps, Camera group, 6 s clip with tail wag, zoom and pan).
- Pixel metric: share of pixels where a channel differs by more than 40/255, as in `packages/headless/test/style.test.ts`.

## Steps

| Step | Action | Outcome |
| --- | --- | --- |
| 1 | Cadence On twos; Animate, Tail's 1.5 s key dragged to 1.2 s | Style switch changed only `doc.style`; the drag only the tail's rotation track, one undo step |
| 1 | Tone Mono; Design, Head X +40 in the Inspector | Only `style.tone`; then only Head `transform.x` |
| 1 | Light boil, Ink, Strong boil, reseed, On threes | Each changed only its `style` field; the rest of the document JSON-identical |
| 1 | Ctrl+Z x7, then Ctrl+Shift+Z x7 | Undid the five style switches, the Head move and Mono in order, each to the exact earlier document; redo restored them |
| 1 | Smooth; Animate, Tail's 4.5 s key 18° to 25°; Colour; No boil | Only `style`, then only the rotation track, then only `style` |
| 1 | Compare with the same three edits applied by CLI `batch` to the unstyled scene | Identical apart from `style: {seed: 1}`; PNG and SVG at 0, 1.2 and 3.5 s byte-identical |
| 2 | Ink, on twos, Strong boil (2.9), seed 7, t = 2.1 s: PNG and SVG exported twice, then after reopening in the desktop and saving back | Document identical after the round trip; all PNGs byte-identical, all SVGs byte-identical |
| 2 | SVGs at frames 61 to 66, camera matrix masked | Frames 62 and 63 identical, 64 and 65 identical; 61, 64 and 66 differ (next drawing); seed 8 differs. The camera matrix changes every frame, so held PNGs are not pixel-identical |
| 3 | Preview canvas at 0.8x vs CLI PNG `--scale 0.8`, frame 62, on twos, Strong boil, seed 7 | Colour 0.006 %, mono 0.001 %, ink 0.223 % (mean 0.10, 0.09, 0.52 of 255) |
| 3 | CLI PNG vs Skia-rasterised SVG, 1x, same frames | Colour 0.002 %, mono 0 %, ink 0.009 %. The desktop's SVG export equals the CLI's byte for byte in all three tones |
| 4 | Probe scene (blur, shadow, image, translucent light thick stroke, text), ink with boil | See [unsupported effects](#unsupported-effects) |
| 5 | HTML export by CLI, opened in Chrome | Plays; the ink canvas has no non-grey pixel |
| 5 | Prompt, nothing selected: "Make it look hand-drawn in black and white." | 13.6 s incl. model load, 1 attempt: `style.set {cadence: 2, tone: "ink", boil: 3}`, only `doc.style` changed; undo and redo exact |
| 5 | "Make it smooth and in colour again." | 6.5 s, 1 attempt: style removed, document identical to the edited scene |

![Tone by cadence and boil, same frame](style-grid.jpg)

![Boil on twos: the outline holds for two frames](boil-hold.jpg)

![Preview canvas, CLI PNG and their difference](preview-vs-export.jpg)

The scene has whiskers (2-unit strokes) but no text, so fonts play no part in its comparisons. The ink
difference is antialiasing: Chrome and Skia cover black-on-white edge pixels differently, and ink has only such
edges. The run log, the documents after every step and the frames are kept outside the repo
(`stage3-gate/RUN-LOG.txt` in the session scratchpad).

## Unsupported effects

No path rasterises a vector SVG: the cat SVGs contain no `<image>` and no `data:` URL, and the probe SVG has
exactly one `<image>`, its authored image. Measured on a 400x240 probe, Chrome canvas against the SVG rasterised
by Chrome:

| Effect | SVG | Lottie |
| --- | --- | --- |
| Line boil | Exported as the boiled outlines | Authored outlines; warns |
| Image in ink | `anima-tone` filter; no pixel differs | Image keeps its colours; warns |
| Translucent ink band (light stroke wider than 8) | Band group; at most 1/255 apart | Players may show the band through the white stroke; warns |
| Blur | `feGaussianBlur stdDeviation = blur/2` in linearRGB, while the canvas draws `blur(blur * scale)` in sRGB: the SVG blur is half as wide (mean 6.1, max 41 of 255 in the region) | Top-level layers only; warns otherwise |
| Shadow | `feDropShadow stdDeviation = blur/2` matches canvas `shadowBlur` (0 % over 40); ink draws no shadow | Top-level layers only; warns otherwise |
| Text | `font-family` with a `sans-serif` fallback; the canvas font has none, so a missing font falls back to serif on canvas (3.2 % over 40) | Not exported; warns |

Skia's SVG module, used by the headless check, does not draw `<image>`, so image fidelity was checked in Chrome only.

## What fails or is weak

- **Key edit on a held frame.** On twos or threes the playhead snaps to the start of the hold. Clicking the
  tail's 1.5 s key put the playhead at 1.467 s and the Inspector showed 17.98°; typing 30° added a key at 1.467 s
  beside the 1.5 s key instead of changing it. Nothing is lost and one Undo removes it, but the key the user
  selected is not the one edited. Dragging a key, and editing keys in Smooth, work. *Fixed after the run:* while
  the playhead shows the selected key, edits to its property change that key.
- **Seed left behind.** After a reseed, returning cadence, tone and boil to their defaults in the top bar leaves
  `style: {seed: 1}`: the reseed button hides at No boil and no control sets seed 0. It renders byte-identically
  to no style; `style.set {seed: 0}` (agent or CLI) removes it, and the prompt above did. *Fixed after the run:* No boil also
  sets seed 0, in the same undo step.
- **CLI Lottie export is silent.** `anima export file.anima out.json` writes the file without the warnings
  (`exportTo` passes no list to `exportLottie`). `anima run file.anima export.lottie`, MCP `export_file` and the
  desktop report them; the desktop toast shows the first of them and the count. *Fixed after the run:* the CLI
  prints them in its result's `warnings`, as `anima run` does.
- SVG blur is half the canvas blur and blends in linearRGB (table above). This predates Stage 3; the cat scene
  has no blur.
- Held frames are pixel-identical only without camera motion: the camera group moves every frame by design.
- The HTML embed's page background is the authored `doc.background`, so an ink player sits on a beige letterbox.
- The prompt chose boil 3, not a preset, so the boil select shows a custom "Boil 3" entry. Hand-drawn pose quality
  (redrawing a pose, not wobbling it) is out of scope for procedural boil.

## Verdict

The Stage 3 exit gate is met. The same clip was switched between smooth, on twos and on threes, between colour,
mono and ink, and between no, Light and Strong boil and a new seed, with tail timing and value edits and a part
moved in between: every switch changed only `style`, undo and redo crossed them in order, and the edits survived
to the end, identical to the same edits made without any style. A frame at seed 7, t = 2.1 s reproduced
byte-identically in PNG and SVG across runs and a reopen. Preview and export differ in at most 0.22 % of pixels
(ink edge antialiasing) and PNG and SVG in at most 0.01 %. Effects that an export cannot carry are listed above,
Lottie warns about them, and no SVG is rasterised. The run's open issues, editing a key inside a hold, the
leftover seed and the CLI's silent Lottie export, were fixed after it.
