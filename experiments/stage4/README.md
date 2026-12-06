# Stage 4: geometry extraction harness

First slice of the [Stage 4 plan](PLAN.md): reference image -> SVG -> vetted SVG -> `import.svg`, with every
artifact kept so fidelity loss can be attributed to the tracer/model or to the importer. Pipelines: deterministic
`vtracer`, and the `unlimited-svg` model under two runtimes. Python tooling lives in local venvs here, not in any
package, as in the [SVG-specialist probe](../svg-specialists/README.md).

## Setup

```sh
python3 -m venv experiments/stage4/.venv
experiments/stage4/.venv/bin/pip install -r experiments/stage4/requirements.txt
```

[`requirements.txt`](requirements.txt) pins `vtracer` (tracer) and `resvg-py` (independent SVG renderer, resvg
bindings). The harness calls them through [`tools.py`](tools.py) with `python -I`.

### Unlimited-SVG

```sh
uv venv --python 3.12 experiments/stage4/.venv-usvg
uv pip install --python experiments/stage4/.venv-usvg -r experiments/stage4/requirements-unlimited-svg.txt
experiments/stage4/.venv-usvg/bin/hf download baidu/Unlimited-SVG \
  --revision b639846504cd82058351bd2db65da17c4a848b6c --local-dir <snapshot-dir>
ollama pull hf.co/markldn/Unlimited-SVG-GGUF:Q8_0
```

[`unlimited_svg.py`](unlimited_svg.py) runs the model; its settings follow upstream
[`infer_hf.py`](https://github.com/baidu/Unlimited-SVG/blob/7dca319d1a34bf09476d76dbb88163508fcc9793/infer_hf.py).
The snapshot's remote code (`trust_remote_code`) was reviewed at that revision: apart from names it is DeepSeek-OCR
revision `9f30c71f441d010e5429c532364a86705536c53a`, with no network or subprocess use, and its only `eval` sits on
the `save_results` path that `eval_mode` skips. Before loading, the runner checks the SHA-256 of `config.json` (its
`auto_map` picks the modules), the snapshot's five top-level `.py` files and the weights against the reviewed values
in `SNAPSHOT_SHA256`, and refuses on any mismatch (about 4 s, mostly the 6.7 GB weights). It then loads offline
(`HF_HUB_OFFLINE`) with the Hugging Face module cache in the output directory. It needs a CUDA GPU (about 13.5 GiB).

The Ollama runtime uses the same venv for the shared preprocessing, talks to `127.0.0.1:11434` only (`http.client`:
no proxy, no redirects) and refuses a model whose digest is not the recorded one. The
[markldn GGUF](https://huggingface.co/markldn/Unlimited-SVG-GGUF) (HF revision
`f54081eec87ea8d3d93a6103e026ef5bdd2ee8f8`, Ollama manifest `4aacb3b4277c`, F16 projector) is the one Ollama
accepts. The [Pragmaticl GGUF](https://huggingface.co/Pragmaticl/Unlimited-SVG-GGUF) (revision
`98c99f44e7022b88b13a04e0658592c85e73f9b2`) fails every request: Ollama cannot load its projector (`Failed to load
CLIP model`); its model card requires a patched llama.cpp.

## Fixture

[`make-cat.ts`](make-cat.ts) builds `fixtures/cat.anima` with `node.add` commands and renders `fixtures/cat.png`
(1024 x 683, opaque). It models a drawing made in the editor: flat paths, rects and ellipses with default names
(`Path 1`, `Rect 2`, ...), no groups. Rerun it with `npx tsx experiments/stage4/make-cat.ts`.

## Run

```sh
npx tsx experiments/stage4/geometry.ts --pipeline vtracer
npx tsx experiments/stage4/geometry.ts --vtracer '{"hierarchical":"cutout"}'
npx tsx experiments/stage4/geometry.ts --pipeline unlimited-svg --usvg-model <snapshot-dir>
npx tsx experiments/stage4/geometry.ts --pipeline unlimited-svg --runtime ollama
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--pipeline` | `vtracer` | `vtracer` or `unlimited-svg`. |
| `--fixture` | `fixtures/cat.png` | Reference raster. |
| `--out` | `out/<pipeline>[-<runtime>]-<fixture>-<timestamp>` | Output directory (`out/` is gitignored). |
| `--vtracer` | `{}` | JSON object merged over the default `vtracer.Config` settings in `geometry.ts`. |
| `--runtime` | `transformers` | `unlimited-svg` only: `transformers` or `ollama`. |
| `--usvg-python` | `$USVG_PYTHON`, else `.venv-usvg/bin/python` | Interpreter of the Unlimited-SVG venv. |
| `--usvg-model` | `$USVG_MODEL` | Snapshot directory; required by `transformers`. |

`--out` must be new or empty. Each stage runs in order; if `raw.svg` is missing (no complete `<svg>` in the model
output, or the output hit the token cap) or fails `vetSvg` (core, limits in `SVG_VET_LIMITS`), the run stops before any render or import and `metrics.json` records why. The vet is
this harness's ingestion gate; `import.svg` itself does not call it.

Unlimited-SVG preprocessing is upstream's: EXIF transpose, alpha composited onto white, fitted and centred on a
2048 x 2048 gray (127) canvas with bicubic resampling, prompt `<image> SVG:`, greedy, at most 30 000 new tokens. The
model answers in a 1024 x 1024 viewBox that is the padded canvas at half scale; `cropViewBox` maps it back to the
source through `prep.json`, so padding never becomes scene geometry. The Ollama runtime sends the same padded PNG
with prompt ` SVG:` (the template adds the image), temperature 0, `num_ctx` 32768. It unloads the model first, then
times a cold and a warm request; the cold response is the one used. The harness loads the reference itself without
EXIF orientation, so fixtures must be stored upright.

## Output

| File | Content |
| --- | --- |
| `prep.json` | How the pipeline's input was made from the source: fitted (rounded size), then padded by padX/padY processed px, alpha flattened. Identity for vtracer. |
| `settings.json` | Pipeline settings and tool versions (model revision and expected snapshot hashes, or Ollama digest). |
| `input-2048.png` | Unlimited-SVG only: the padded image the model saw. |
| `output.txt` | Unlimited-SVG only: the model's text, untouched. `output-warm.txt` if the warm Ollama answer differed. |
| `raw.svg` | Tracer output, or the first complete `<svg>...</svg>` in `output.txt`. |
| `sanitized.svg` | Vetted and re-serialized by [`sanitize.ts`](sanitize.ts), viewBox cropped back to the source. |
| `svg-render.png` | `sanitized.svg` rendered by resvg at the source size on white. |
| `imported.anima`, `import-render.png` | `import.svg` into an artboard of the source size (fitted and centred), rendered by RaveAnima. |
| `compare.png` | Reference, svg render, import render side by side. |
| `metrics.json` | Wall-clock ms per stage (`tool`: the tracer or model generation alone), versions, runtime `stats` (load/generate time, tokens, peak GPU/RAM), vet results for raw and sanitized SVG, import node count, warnings and top-level `hierarchy` (name, type, child count), fidelity. |

Fidelity is per pixel at the source size after compositing on white: `meanAbsDiff` (mean absolute RGB difference,
0-255) and `pctDiffering` (pixels whose largest channel difference exceeds 32). GPU memory is sampled every 100 ms
with NVML over the whole device, reported above the idle baseline.

## Results: the cat

Measured 2026-12-06 on the [Stage 0 machine](../stage0/README.md#baseline) (RTX 3090 24 GiB), model files in the page
cache. vtracer 1.0.0 with defaults (`stacked`, `spline`, `color_precision` 6, `filter_speckle` 4); Unlimited-SVG
bf16 under torch 2.6.0+cu124 / transformers 4.46.3; Ollama 0.40.10; resvg-py 0.5.0.

![rows: vtracer, unlimited-svg transformers, unlimited-svg ollama; columns: reference, resvg render, RaveAnima import render](cat-compare.jpg)

| Pipeline | Runtime | Latency | Peak VRAM | Tokens / SVG bytes | Paths / points | Ref -> SVG | SVG -> import | Groups / names | Warnings |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| vtracer defaults | CPU | 0.05 s trace | n/a | 13 454 B | 15 / 453 | 1.96 / 1.14 % | 0.09 / 0.04 % | none, every node `path` | none |
| vtracer `cutout` | CPU | 0.05 s trace | n/a | 59 202 B | 15 / 2 288 | 1.61 / 0.80 % | 0.07 / 0.02 % | none, every node `path` | none |
| unlimited-svg | Transformers bf16 | 6.6 s load + 11.1 s generate (19.8 s with start-up) | 13.5 GiB (torch 12.7 alloc), RAM 19.4 GiB | 1060 in, 944 out / 2 394 B | 15 / 67 | 3.72 / 2.40 % | 0.07 / 0.02 % | 9 named groups | none |
| unlimited-svg | Ollama markldn Q8_0 | cold 4.7 s (2.0 load), warm 2.0 s | 8.3 GiB (Ollama: 6.35), runner RSS 3.2 GiB | 1207 in, 1200 out / 2 947 B | 20 / 84 | 22.91 / 18.21 % | 0.05 / 0.01 % | 10 named groups | none |

Values `Ref -> SVG` and `SVG -> import` are `meanAbsDiff / pctDiffering`. Transformers groups, child counts in
brackets: background (1), tail (1), far-legs (2), body (1), ears (3), head (1), eye (2), mouth (2), near-legs (2).

- **vtracer is visually faithful but not part-shaped.** The remaining difference is a 1 px band along the outlines
  (curve fit and antialiasing) and a slightly thicker back edge on the tail. Fills are clustered averages within a
  few levels of the originals (`#f1993e` for `#f29a3f`). Every outline, both whiskers included, is one dark
  silhouette path (one 11-contour compound path with `cutout`) under separate fills for torso, head, tail, each leg,
  ears, eye, highlight and nose, so moving the tail fill would leave its outline behind. It emits no ids.
- **Unlimited-SVG works outside Ollama.** Under upstream Transformers the cat comes back nearly whole: right
  composition, outlines, whiskers, eye highlight, nose. Loss is small: the body ellipse is slightly larger, the near
  ear's inner pink became light orange, fills are a few levels off (`#f79e3c` for the body). The SVG is compact and
  edit-friendly: integer coordinates, one stroke colour `#29251e` with width and joins inherited from groups, 67
  points against vtracer's 453.
- **Semantic grouping is the finding.** The model emits `<g id>` per part in paint order, back legs behind the body,
  and `import.svg` keeps each id as the group's node name, so the imported document already has `tail`, `head`,
  `far-legs`, `near-legs` nodes. Each outline is the part's own stroke rather than vtracer's single shared
  silhouette, so moving the tail moves its outline. Whether these groups are good animation parts is for the
  semantic pass.
- **The Ollama path fails on geometry, not on SVG.** The response is complete, valid and named, but the geometry is
  wrong: the tail is three stacked circles under the body, the background starts at y 355 instead of
  170 (white band), legs are misplaced, and `near-legs` holds two copies of the head outline that cover the eye, nose
  and mouth. The most likely cause is preprocessing: Ollama sends 1207 prompt tokens where upstream's single 2048
  view gives 1060, a count consistent with DeepSeek-OCR's tiled mode (a global view plus 3 x 3 640 tiles) rather
  than the view the model was trained on. The server log was not readable here to confirm the tiling, and a GGUF
  conversion or Q8_0 quantization fault is not excluded. Greedy output is repeatable across runs for the cold
  request, but the warm request differed in a few coordinates and fills.
- **The importer is lossless here** for all three (at most 0.02 % of pixels between the resvg and RaveAnima
  renders); every loss above is the tracer's or the model's.
- Ollama is faster and lighter (2 s warm, 8.3 GiB); Transformers needs 13.5 GiB of the 24 GiB card and 19 GiB of
  RAM. Loads above are from the page cache; a first load from disk measured 27.5 s cold under Ollama (13.6 s load)
  and 11.7 s under Transformers.

Per the [runtime gate](PLAN.md#runtime-gate), product integration of Unlimited-SVG needs an owner decision: the
working runtime is not Ollama, and the Ollama runtime gives wrong geometry, most likely because it does not
reproduce the model's preprocessing.
