# Unlimited-SVG

Reference-to-SVG with [Baidu Unlimited-SVG](https://github.com/baidu/Unlimited-SVG) on a user-supplied patched Ollama
runtime. The default path stays stock Ollama
([Stage 4](PRODUCT_VISION.md#4--drawing-and-reference-recognition-done)).

## Status

Opt-in and experimental (owner, 2026-12-06). Today it exists only as the Stage 4 harness
([experiments/stage4/README.md](../experiments/stage4/README.md)) plus the SVG crop and sanitize step. Planned, in
later PRs: a vectorize pipeline in `packages/agent`, a CLI `vectorize` command and MCP tool, and a desktop toggle.

## Setup

Build and serve the patched runtime as in
[Patched Ollama runtime](../experiments/stage4/README.md#patched-ollama-runtime), then pull the model into that
server's store: `OLLAMA_HOST=127.0.0.1:11435 ollama pull hf.co/Pragmaticl/Unlimited-SVG-GGUF:Q8_0`.

## Behaviour

Defaults chosen; the owner may override them.

- Off by default. Host is always `127.0.0.1`; port 11435 (the separate patched server) or 11434.
- Only verified model digests run:

  | Model | Digest | Status |
  | --- | --- | --- |
  | `hf.co/Pragmaticl/Unlimited-SVG-GGUF:Q8_0` | `0a23981b32bedc7f47497bd835c8d6a5f0c6cc3d3a56d030aa2aa14783631a05` | Supported: 1060 prompt tokens for the 2048 input. |
  | `hf.co/markldn/Unlimited-SVG-GGUF:Q8_0` | `4aacb3b4277c92d0eb9ba5e1fe13f76b6989f54cbdf281c1a9aa5d4491469444` | Tiles on stock Ollama (1207 tokens); runs only if the self-test reports 1060. |

- A runtime self-test sends a 2048 probe and reads the prompt token count: 1060 is the single 2048 view, 1207 means
  the runtime tiles. A tiled or unknown runtime is refused with an explanation, and nothing is imported.
- Model output goes through `vetSvg`, crop and sanitize, `vetSvg` again, then `import.svg` only.
- Recognition runs only on request. The reference image is kept as a hidden node below the vector group.
- Input limits: 8192 px per side, 32 MP, 32 MiB.
- No automatic fallback: the error suggests direct reconstruction.

## Switching to stock Ollama

All must hold:

1. llama.cpp master has a merged change (such as [ggml-org/llama.cpp#33456](https://github.com/ggml-org/llama.cpp/pull/33456)
   or equivalent) that, for DeepSeek-OCR-style projectors, reads `clip.vision.preproc_image_size` as the global view,
   treats `preproc_max_tiles` 0 as no tiles, drops the extra newline after the image, computes the 2048 view's SAM
   global attention without the ~12 GiB bias, and accepts the projector type the chosen GGUF declares
   (`unlimitedsvg` for Pragmaticl, or `deepseekocr` plus those keys).
2. An Ollama release vendors a llama.cpp build at or above that change. Check the pinned llama.cpp build in the
   release's source (for the builds already checked, see
   [Patched Ollama runtime](../experiments/stage4/README.md#patched-ollama-runtime)).
3. Ollama still routes this architecture through `libmtmd`, not its own Go engine.
4. A pullable public GGUF carries the needed metadata (Pragmaticl today); pin its digest.

### Verify a switch

- The self-test reports 1060 prompt tokens, not 1207.
- `npx tsx experiments/stage4/geometry.ts --pipeline unlimited-svg --runtime ollama --ollama-port 11434 --ollama-model pragmaticl`
  on the cat gives Ref -> SVG no worse than the Transformers baseline (3.72 / 2.40 %) and SVG -> import at most
  0.1 % ([results](../experiments/stage4/README.md#results-the-cat)).

Then make 11434 the default port and update the Stage 4 status line.
