# Unlimited-SVG

Reference-to-SVG with [Baidu Unlimited-SVG](https://github.com/baidu/Unlimited-SVG) on a user-supplied patched Ollama
runtime. The default path stays stock Ollama
([Stage 4](PRODUCT_VISION.md#4--drawing-and-reference-recognition-done)).

## Status

Opt-in and experimental (owner, 2026-12-06). It exists as the Stage 4 harness
([experiments/stage4/README.md](../experiments/stage4/README.md)) and, agent-side only, as the vectorize pipeline and
runtime self-test in `packages/agent` ([ARCHITECTURE](ARCHITECTURE.md#packagesagent-browser-safe-no-node-apis)).
Planned, in later PRs: a CLI `vectorize` command and MCP tool, and a desktop toggle.

## Setup

Build and serve the patched runtime as in
[Patched Ollama runtime](../experiments/stage4/README.md#patched-ollama-runtime), then pull the model into that
server's store: `OLLAMA_HOST=127.0.0.1:11435 ollama pull hf.co/Pragmaticl/Unlimited-SVG-GGUF:Q8_0`.

## Planned behaviour

- Off by default. Host always `127.0.0.1`; port 11435 (the separate patched server) or 11434.
- Only verified model digests run. Verified so far: Pragmaticl Q8_0, digest and expected prompt token
  count pinned in `USVG_MODELS` ([`vectorize.ts`](../packages/agent/src/vectorize.ts)); the harness's `OLLAMA_MODELS`
  ([`unlimited_svg.py`](../experiments/stage4/unlimited_svg.py)) mirrors it. The stock markldn GGUF lacks the single-view keys
  and is not verified on the patched runtime.
- A runtime self-test sends a 2048 probe with the model's prompt and compares the prompt token count with the single
  view's ([patched runtime](../experiments/stage4/README.md#patched-ollama-runtime)); a tiled or unknown runtime is
  refused with an explanation, and nothing is imported.
- Model output goes through `vetSvg`, crop and sanitize, `vetSvg` again, then `import.svg` only.
- Recognition runs only on request. The reference image is kept as a hidden node below the vector group.
- Input limits: 8192 px per side, 32 MP, 32 MiB.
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
