# Unlimited-SVG

Reference-to-SVG with [Baidu Unlimited-SVG](https://github.com/baidu/Unlimited-SVG) on a user-supplied patched Ollama
runtime. The default path stays stock Ollama
([Stage 4](PRODUCT_VISION.md#4--drawing-and-reference-recognition-done)).

## Status

Opt-in and experimental (owner, 2026-12-06). It exists as the Stage 4 harness
([experiments/stage4/README.md](../experiments/stage4/README.md)), as the vectorize pipeline and runtime self-test in
`packages/agent` ([ARCHITECTURE](ARCHITECTURE.md#packagesagent-browser-safe-no-node-apis)), as the CLI command and
MCP tools below, and as the desktop's Vectorize action ([Desktop](#desktop)).

## Setup

Build and serve the patched runtime as in
[Patched Ollama runtime](../experiments/stage4/README.md#patched-ollama-runtime), then pull the model into that
server's store: `OLLAMA_HOST=127.0.0.1:11435 ollama pull hf.co/Pragmaticl/Unlimited-SVG-GGUF:Q8_0`.

## CLI and MCP

```bash
raveanima vectorize --check --ollama http://127.0.0.1:11435        # self-test only; exit 1 unless status is ok
raveanima vectorize cat.anima cat.png --ollama http://127.0.0.1:11435 [--model name] [--name text]
  [--width px] [--x px] [--y px] [--dump-input model-input.png]
raveanima mcp [--live] --vectorize-ollama http://127.0.0.1:11435 [--vectorize-model name]
```

`--ollama` has no default. The MCP tools `reference_vectorize {path, width?, x?, y?, name?}` and
`reference_vectorize_check` exist only with `--vectorize-ollama`; `path` must lie under a `--root` (default: home),
checked lexically (symlinks are not resolved), and `--live` imports into the open window. Every run does the
self-test before decoding. The result fits the whole artboard, centred, unless `width` (px) is given; `x`, `y` are its
top-left. One undo step adds the reference node (below) and the `import.svg` group above it; the CLI writes the
`.anima` (atomically) only after both succeed.

The reference node is a hidden image named `<name> reference` covering the group's box. It holds the model's view,
not the original file: the fitted region of the 2048 input (flattened on white, resampled), as JPEG of at most
2 MiB, halved until it fits. It is part of the document: saved, kept in undo history, decoded with every render and
carried into HTML exports (renderers preload hidden images because `visible` is animatable).

Measured on the cat into a 1024 x 683 document: 972 output tokens and reference vs import render 2.23 / 1.28 %, as
the harness ([results](../experiments/stage4/README.md#results-the-cat)).

Decoding is Skia (`@napi-rs/canvas`). A one-off comparison with Pillow 12.1.1 (the cat re-encoded by Pillow): PNG,
JPEG and WebP (lossy, lossless) decode to identical RGB; EXIF orientation is applied as by `exif_transpose`; Skia
premultiplies, which changes semi-transparent colours but not their flattening on white (all 256 x 256 colour/alpha
pairs identical). One deviation: Skia converts images tagged with a non-sRGB ICC profile (any format) or a PNG `gAMA`
to sRGB, Pillow passes raw values, so the model sees such an image's colours as displayed (a wide-gamut profile on the
cat: mean 7 levels apart). An untagged image and a PNG with an sRGB profile matched exactly.

## Desktop

The Prompt panel's settings button (sliders icon) holds the switch "Vectorize images" (off by default), the port
(`127.0.0.1:11435` or `:11434`, the two the CSP allows), the verified model and "Check runtime", which runs the
self-test and names its status in plain words; the settings live in `localStorage` (`anima.vectorize`). When on, an
image layer embedded as base64 PNG, JPEG or WebP shows Vectorize in the inspector, with the limits, self-test, vetting
and no fallback of [CLI and MCP](#cli-and-mcp). Cancel, or any scene edit while the run waits, applies nothing.

Placement is the image's box, so the image and its groups must not be rotated, skewed or flipped. One undo step hides
the image, renames it `<name> reference` and puts the `import.svg` group on its box, directly above it in the same
parent (scaled vertically if the box is stretched). The image itself is the reference, unlike the CLI's bounded
model's view: it is already in the document, at full quality, so nothing is added.

The webview decodes with `createImageBitmap` (EXIF orientation, ICC to sRGB, as Skia; an `<img>` where the options
are rejected), prepares the 2048 input in a module worker and encodes it with the canvas PNG encoder. In Chromium 157
the cat's model input is RGB-identical to the headless one; on the patched runtime one desktop run returned a CLI
run's geometry exactly, later runs differed by two nodes (render vs `cat.png` on white: 1.78 / 1.03 %, CLI
1.79 / 1.05 %). WebKitGTK, Tauri's Linux webview, is not measured.

## Planned behaviour

- Off by default. Loopback host only (`127.0.0.1`, `localhost`, `[::1]`); port 11435 (the separate patched server) or 11434.
- Only verified model digests run. Verified so far: Pragmaticl Q8_0, digest and expected prompt token
  count pinned in `USVG_MODELS` ([`vectorize.ts`](../packages/agent/src/vectorize.ts)); the harness's `OLLAMA_MODELS`
  ([`unlimited_svg.py`](../experiments/stage4/unlimited_svg.py)) mirrors it. The stock markldn GGUF lacks the single-view keys
  and is not verified on the patched runtime.
- A runtime self-test sends a 2048 probe with the model's prompt and compares the prompt token count with the single
  view's ([patched runtime](../experiments/stage4/README.md#patched-ollama-runtime)); a tiled or unknown runtime is
  refused with an explanation, and nothing is imported.
- Model output goes through `vetSvg`, crop and sanitize, `vetSvg` again, then `import.svg` only.
- Recognition runs only on request. The reference image is kept as a hidden node below the vector group
  ([reference node](#cli-and-mcp)).
- Input: PNG, JPEG or WebP; 8192 px per side and 32 MP, checked from the file header before decoding; 32 MiB.
- No automatic fallback: the error suggests direct reconstruction.

## Switching to stock Ollama

All must hold:

1. llama.cpp master has merged a change equivalent to the patch described under
   [Patched Ollama runtime](../experiments/stage4/README.md#patched-ollama-runtime) (single global view from
   `clip.vision.preproc_image_size`, no tiles, bounded SAM attention, the projector type the chosen GGUF declares).
   [ggml-org/llama.cpp#33456](https://github.com/ggml-org/llama.cpp/pull/33456) has the same goal; whether it covers
   all of it is unverified.
2. An Ollama release vendors a llama.cpp build at or above that change. Check the pinned llama.cpp build in the
   release's source (for the builds already checked, see
   [Patched Ollama runtime](../experiments/stage4/README.md#patched-ollama-runtime)).
3. Ollama still routes this architecture through `libmtmd`, not its own Go engine.
4. A pullable public GGUF carries the needed metadata (Pragmaticl today); pin its digest.

### Verify a switch

- The self-test reports the single view's prompt token count.
- `npx tsx experiments/stage4/geometry.ts --pipeline unlimited-svg --runtime ollama --ollama-port 11434 --ollama-model pragmaticl`
  on the cat gives Ref -> SVG no worse than the Transformers run and SVG -> import at most 0.1 %
  ([results](../experiments/stage4/README.md#results-the-cat)).

Then make 11434 the default port and update the Stage 4 status line.
