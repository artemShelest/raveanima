# Stage 4: reference-to-vector harness

Harness for the [Stage 4 plan](PLAN.md): geometry extraction (reference image -> SVG -> vetted SVG -> `import.svg`,
with every artifact kept so fidelity loss can be attributed to the tracer/model or to the importer; deterministic
`vtracer`, and the `unlimited-svg` model under two runtimes), semantic recognition, direct reconstruction and
motion acceptance. Python tooling lives in local venvs here, not in any package, as in the
[SVG-specialist probe](../svg-specialists/README.md).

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

The Ollama runtime uses the same venv for the shared preprocessing, talks to loopback only (`127.0.0.1`, default port 11434; `http.client`:
no proxy, no redirects) and refuses a model whose digest is not the recorded one. The
[markldn GGUF](https://huggingface.co/markldn/Unlimited-SVG-GGUF) (HF revision
`f54081eec87ea8d3d93a6103e026ef5bdd2ee8f8`, Ollama manifest `4aacb3b4277c`, F16 projector) is the one Ollama
accepts. The [Pragmaticl GGUF](https://huggingface.co/Pragmaticl/Unlimited-SVG-GGUF) (revision
`98c99f44e7022b88b13a04e0658592c85e73f9b2`) fails every request: Ollama cannot load its projector (`Failed to load
CLIP model`); its model card requires a patched llama.cpp. `--ollama-port` and `--ollama-model markldn|pragmaticl`
point the runner at another loopback Ollama, such as the [patched runtime](#patched-ollama-runtime), with each
model's digest pinned in `OLLAMA_MODELS`.

`experiments/stage4/.venv-usvg/bin/python -I experiments/stage4/tools.py prep-golden [image ...]` runs `prepare` on
the test patterns (or the given images) and prints the SHA-256 of each 2048 result's RGB bytes and its `prep`: the
golden values of `packages/agent/test/usvg-prep.test.ts`. It needs this venv's Pillow (`pillow==13.0.0`, the version
the model runs were prepared with); the `.venv` above has none.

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
npx tsx experiments/stage4/geometry.ts --pipeline unlimited-svg --runtime ollama --ollama-port 11435 --ollama-model pragmaticl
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
| `--ollama-port` | `11434` | `ollama` only: port of the loopback Ollama. |
| `--ollama-model` | `markldn` | `ollama` only: `markldn` or `pragmaticl`, digests pinned in `OLLAMA_MODELS`. |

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
| `sanitized.svg` | Vetted and re-serialized by [`svg-sanitize.ts`](../../packages/core/src/svg-sanitize.ts), viewBox cropped back to the source. |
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
  and mouth. Ollama sends 1207 prompt tokens where upstream's single 2048 view gives 1060: it tiles the image (cause
  and fix under [Patched Ollama runtime](#patched-ollama-runtime)). Greedy output is repeatable across runs for the
  cold request, but the warm request differed in a few coordinates and fills.
- **The importer is lossless here** for all three (at most 0.02 % of pixels between the resvg and RaveAnima
  renders); every loss above is the tracer's or the model's.
- Ollama is faster and lighter (2 s warm, 8.3 GiB); Transformers needs 13.5 GiB of the 24 GiB card and 19 GiB of
  RAM. Loads above are from the page cache; a first load from disk measured 27.5 s cold under Ollama (13.6 s load)
  and 11.7 s under Transformers.

Stock Ollama gives wrong geometry because it does not reproduce the model's preprocessing; a patched runtime
does (below). The decision under the [runtime gate](PLAN.md#runtime-gate) is in
[Stage 4's status](../../docs/PRODUCT_VISION.md#4--drawing-and-reference-recognition-done).

### Patched Ollama runtime

Ollama runs DeepSeek-OCR-style projectors through llama.cpp's `libmtmd`, which hard-codes a 1024 global view and
640 tiles for them (`tools/mtmd/clip.cpp`, `PROJECTOR_TYPE_DEEPSEEKOCR`); only the tile counts are read from GGUF
metadata, and nothing in a Modelfile, the API or the environment reaches the view size. That is the 1207-token input
above. Ollama 0.40.10 (llama.cpp `b11803`) and the latest release, 0.40.21 (`e0e730131950`, llama.cpp `b12973`), both
behave this way: 0.40.21 unpatched gives 1207 tokens and 22.64 / 18.14 % on the cat.

The [Xylolabs patch](https://huggingface.co/Xylolabs/Unlimited-SVG-GGUF) `llama.cpp-unlimited-svg.patch` (SHA-256
`517be2c46e64cf9d17079ac3e31ef3a73b3d8d00f385bbb2d129c9d3ae682167`, the same file the Pragmaticl card names, base
llama.cpp `ce94c097`) fixes it. Its `mtmd` part (4 files, +50 / -11) reads `clip.vision.preproc_image_size` as the
global view, treats `preproc_max_tiles` 0 as no tiles, drops the extra newline after the image, computes the 2048
view's SAM global attention one head at a time (avoiding a 12 GiB bias), and accepts projector type `unlimitedsvg`.
It has no network or build-script changes. [llama.cpp #33456](https://github.com/ggml-org/llama.cpp/pull/33456),
open upstream, has the same goal but splits the attention into blocks of query rows instead; it was not tested here.
Once a llama.cpp release with such a change is vendored, stock Ollama should need no change of its own (inferred).

Build, all in user space, without touching the system install: extract the official `ollama-linux-amd64.tar.zst`
of 0.40.21 (SHA-256 `cd138f8e33433ad7d5c227859e7dc04f6333e69fb1ad1729da5d972602064d7b`, as in the release's
`sha256sum.txt`); configure Ollama's own llama.cpp with `cmake -S llama/server --preset cpu` from the 0.40.21
source (it fetches `b12973`, onto which the patch applies cleanly); apply the patch's `mtmd` hunks, build only the
`mtmd` target (about 1.5 min; no Go or nvcc needed); replace `lib/ollama/libmtmd.so.1.1.0` in the extracted
release. Serve it on loopback with its own store:
`OLLAMA_HOST=127.0.0.1:11435 OLLAMA_MODELS=<store> <release>/bin/ollama serve`.

![patched runtime, Pragmaticl Q8_0: reference, resvg render, RaveAnima import render](cat-ollama-patched.jpg)

| Model on the patched runtime | Tokens | Ref -> SVG | SVG -> import | Latency | Peak VRAM | Groups |
| --- | --- | --- | --- | --- | --- | --- |
| Pragmaticl Q8_0 (`0a23981b32be`) | 1060 in, 972 out | 2.24 / 1.30 % | 0.07 / 0.02 % | cold 4.6 s (2.1 load), warm 1.7 s | 8.0 GiB (Ollama: 6.75) | 11 named, incl. `tail`, `head`, `far-legs`, `near-leg`, `rear-leg` |
| markldn Q8_0, local copy with keys added (below; not pinned in the harness) | 1060 in, 971 out | 2.09 / 1.04 % | 0.07 / 0.02 % | cold 4.5 s, warm 1.7 s | 8.0 GiB | 10 named: the Transformers set with `nose` and `whiskers` for `mouth` |

The input matches upstream's single 2048 view (1060 tokens), and the cat beats the Transformers run (3.72 / 2.40 %)
at about 60 % of its peak GPU memory: outlines, tail, ears, eye highlight, nose and whiskers are in place.
Pragmaticl paints the far ear body orange and names the whiskers `fang`; the markldn copy keeps the ear dark. One
fixture, one run each, Q8_0 against bf16. The markldn copy was written with llama.cpp `b12973`'s `gguf-py`: the
projector GGUF with `clip.vision.preproc_image_size` 2048 and `preproc_min_tiles`/`preproc_max_tiles` 0 added,
tensors untouched; it was not run on an unpatched runtime.

## Semantic recognition

Second slice of the [plan](PLAN.md#second-slice-semantic-recognition), on the three cat documents: A, the vtracer
import; B, the Unlimited-SVG Transformers import; C, [`fixtures/cat.anima`](fixtures/cat.anima) as drawn in the
editor (recognized in place, never rasterized and retraced).

```sh
npx tsx experiments/stage4/recognize.ts --doc out/<run>/imported.anima --reference experiments/stage4/fixtures/cat.png
npx tsx experiments/stage4/recognize.ts --doc experiments/stage4/fixtures/cat.anima --model qwen3.8:27b --think --num-ctx 24576 --num-predict 16384
npx tsx experiments/stage4/recognize.ts --doc <doc> --mapping out/<run>/raw.txt   # replay a saved reply, no model
```

Defaults: `gemma4:31b-it-q4_K_M`, temperature 0, seed 42, `num_ctx` 16384, `num_predict` 4096, no thinking, Ollama
at `127.0.0.1:11434` only.

- **Sheet** ([`sheet.ts`](sheet.ts)): every shape node gets a label, its draw order from 1. The numbered image
  repaints each node in its own flat colour at document scale with a 100-unit grid and puts the label where the
  node's visible area is thickest (a leader line for small or covered nodes). Metadata per node: label, name, type,
  parent, draw order, world bounds, fill, stroke, contour count and visible pixels; existing groups by label. The
  request is one `/api/chat` call with the reference (A, B), the normal render and the numbered image, and an
  Ollama `format` schema.
- **Mapping, not plan**: the model returns parts (name, member labels, parent part, pivot in document coordinates,
  note) and flags (`fused`, `missing`, `occluded`, `split`, `other`). [`regroup.ts`](regroup.ts) turns that into a
  typed plan of `node.update`, `node.group`, `node.reparent` and `node.setPivot`, plus `node.delete` for imported
  groups the plan empties. The model's job stays at what it can see; the code does what it would get wrong: local
  pivot coordinates, reusing an imported group that already holds exactly a part's nodes (rename, or reparent child
  parts into it), refs to new groups.
- **Checks** ([`gate.ts`](gate.ts), table-tested in [`gate.test.ts`](gate.test.ts)): a part with unknown or
  repeated labels, a repeated or unsafe name, or a parent cycle is dropped. Every part, pivot and deletion is tried
  on a scratch copy against the checks of the final apply, and a failing part hands its members to its parent part.
  Those checks: no shape deleted; no two overlapping shapes swap front and back; every shape keeps its world matrix,
  effective visibility, opacity, group effects and clip mask ids; no node changes parent while it, an old or a new ancestor has
  tracks on any property; the camera group is untouched; a clip group keeps its first child (the
  mask) in place; the render matches (no RGBA channel off by more than 8); only names, parents, transforms and
  group children change; a deleted node is a group that had children and no tracks; a pivot never moves on a node with rotation or scale tracks. A pivot farther outside the part than
  the `packages/agent` scene-check margin is dropped. The plan is applied through `applyPlan` as one undo step that
  rolls back on any failure. Each run first applies a plan that must restack (a node grouped with the last one,
  lifted over a node it overlaps) to a copy, and fails unless it is rejected with document and history unchanged.
- **Stacking is checked on overlapping pairs only**: vtracer's stacked order puts disjoint fills between a part's
  members (the head fill below the legs), so a strict draw-order rule would reject every head in A with no visible
  change. Finding the pairs renders each shape alone at rest and compares masks pairwise, O(n^2) in shapes; a
  shape with tracks on itself or an ancestor counts as overlapping every other shape.
- **Smoke test** ([`smoke.ts`](smoke.ts)): the same request for every case: the part named `tail` rotates 0, 25, 0,
  -25, 0 degrees from its rest angle over 2 s, then `head` lifts 40 units and settles; a 9-frame contact sheet; changed pixels outside
  the moving part's swept bounds; `recognized.anima` and `animated.anima` saved and reloaded.

Output per run: `before.png`, `numbered.png`, `nodes.json`, `system-prompt.txt`, `user-prompt.txt`, `raw.txt`,
`mapping.json`, `plan.json`, `validation.json` (rejections, flags, checks, drill), `after.png`,
`recognized.anima`, `animated.anima`, `contact.png`, `metrics.json` (model digest, settings, prompt sizes,
timings, tokens, thinking).

### Results

Measured 2026-12-06, same machine, Ollama 0.40.10: gemma4 `17ba34c06c80`, qwen3.8 `aaee06c39dcf`. Latency is the
warm request; the first request loads the model (gemma4 47.1 s, qwen3.8 38.4 s from the page cache). Prompts are
2.6 to 3.2 k characters of metadata plus two or three 1024 or 1200 px images (2.6 k prompt tokens for gemma4,
3.7 to 4.0 k for qwen3.8). Correct parts are judged against head, ears, eye, nose and whiskers, torso, tail, near
legs, far legs.

| Case | Model | Latency | Parts | Correct parts | Pivots | Validation | Animate smoke |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A vtracer | gemma4 | 12.0 s | 11 of 12 | 7/8 proposed; the fused outline mapped as `whiskers` in the head | joints, one ear pivot dropped | head rejected (it would lift the outline over body and legs), applied, 0 px | tail fill swings, its outline stays; no head part |
| A vtracer | qwen3.8 think | 45.5 s | 11 | 7/8; outline put in `body`, whiskers have no node | joints | applied, 0 px | tail and head fills move, outlines stay behind |
| A vtracer | qwen3.8 | 9.7 s | 1 | 0/8: everything in `cat` | n/a | applied, 0 px | no tail or head |
| B Unlimited-SVG | gemma4 | 9.3 s | 12 | 8/8 | tail, legs, head at joints; both ear pivots inside the head, dropped | applied, 0 px; 4 emptied groups deleted | clean, 0 px outside |
| B Unlimited-SVG | qwen3.8 think | 35.5 s | 9 | 8/8, legs as near and far pairs | joints; ears at the pair's centre | applied, 0 px; 1 emptied group deleted | clean, 0 px outside |
| B Unlimited-SVG | qwen3.8 | 43.8 s (38.4 load) | 1 | 0/8 | n/a | applied, 0 px | no tail or head |
| C editor | gemma4 | 8.9 s | 12 | 8/8 | tail, head at joints; legs, eye, nose at their bounds' top-left corner | applied, 0 px | clean, 0 px outside |
| C editor | qwen3.8 think | 44.4 s | 13 | 8/8, inner ear a child of the near ear | joints: leg tops, ear bases; inner-ear pivot dropped | applied, 0 px | clean, 0 px outside |
| C editor | qwen3.8 | 5.2 s | 1 | 0/8 | n/a | applied, 0 px | no tail or head |

In every run the drill was rejected with document and history unchanged, the applied plan was one undo step that
undo and redo restore exactly, and both saved documents reloaded identical in document and every sampled render.

![left: numbered sheet of C; right: qwen3.8 think, tail wag frames 0 to 1.88 s](recognize-cat.jpg)

- **Fused outlines (A) are flagged, not fixed.** vtracer draws every outline as one silhouette path under the
  fills. gemma4 and qwen3.8 with thinking both flag it `fused`; grouping cannot split it, so the moved tail and head
  fills leave a dark tail and a dark rim behind. The whiskers exist only inside that path, so no part can hold them;
  no model flagged them `missing`. The pixel measure cannot see this: the stranded outline lies inside the swept
  region, so it reads 0 px outside; only the contact sheet shows it.
- **gemma4's A mapping put the silhouette in the head** as `whiskers`, so the head group would raise the outline
  above body and legs; the stacking check rejected the head and its features fell back to `body`. Rejection is per
  part, so the tail, legs, ears, eye and nose still applied, and the silhouette node is now named `whiskers`.
- **qwen3.8 needs thinking.** Without it, the same prompt returns one part holding every node in all three cases.
  With it, the mappings are the most complete and its pivots the best placed, at about four times gemma4's
  latency (2.3 to 3.5 k output tokens, mostly thinking).
- **Pivots**: gemma4 often copies a bounds corner for small parts; ear pivots placed in the head fail the
  near-bounds rule and are dropped, which leaves the default pivot rather than a wrong one.
- **Names** are free text: `leg_back_far`, `far-legs`, `back_leg_left` (qwen3.8 on C, for the far hind leg). The
  smoke test finds parts by `tail` and `head` in the name; a consumer needing stable roles would need a fixed
  vocabulary in the schema.
- **Imported groups are reused or emptied.** On B the parts mostly matched the importer's groups, which were kept
  or renamed, and child parts were reparented into the existing `head` group. Where the model split or regrouped an
  imported group (gemma4 made each leg and ear its own part; both models split `mouth` into nose and whiskers), the
  plan ends by deleting the emptied group in the same undo step (`deletedGroups` in `validation.json`: `far-legs`,
  `ears`, `mouth` and `near-legs` for gemma4, `mouth` for qwen3.8).
- Replaying a saved reply with `--mapping` reproduces its plan; the B group deletions come from such replays of the
  recorded replies.

## Direct reconstruction

Pipeline 1 of the [plan](PLAN.md#first-slice-compare-geometry-extraction): the vision model rebuilds the reference
as native nodes through the `@raveanima/agent` plan loop (`runStep`, scene checks on, 3 attempts), with no SVG.

```sh
npx tsx experiments/stage4/direct.ts --prompt text
npx tsx experiments/stage4/direct.ts --prompt none --model qwen3.8:27b --think --num-ctx 24576 --num-predict 16384
```

The artboard is the reference's size with its top-left pixel as background. The loop's preview image is the
reference PNG itself, and the request is `PROMPTS[--prompt]` in [`direct.ts`](direct.ts): `text` asks for named,
grouped parts with pivots at the joints; `none`, the no-prompt case, sends only `Recreate the attached reference
image.` Both go after the agent's usual system prompt and scene JSON. Defaults: `gemma4:31b-it-q4_K_M`,
temperature 0, seed 42, `num_ctx` 16384, `num_predict` 8192. Output: `trace.json` (every attempt, rejected plans
included), `direct.anima`, `render.png`, `compare.png` and `metrics.json` (latency, attempts, hierarchy with pivots,
fidelity as in the geometry harness).

## Motion acceptance

[`accept.ts`](accept.ts) runs the [acceptance](PLAN.md#evidence-and-acceptance) checks on one document and exits
non-zero if any fails (`verdict` in `metrics.json` lists each item):

```sh
npx tsx experiments/stage4/accept.ts --doc out/<recognize-run>/recognized.anima
npx tsx experiments/stage4/accept.ts --doc out/<direct-run>/direct.anima
```

- **Parts** by name, as whole words after splitting `camelCase`, `snake_case` and hyphens: every outermost drawn
  node named `tail` (all of them form the tail), the first `head`, every `leg`/`paw`; shortest name, then id, first.
  Missing tail, head or legs fail.
- **Move one** (the minimum gate): the first tail node, the head and the first leg are each rotated 20° in the rest
  pose with `node.update` on a copy. Only that node may change; no pixel outside its padded before/after bounds may
  move, some pixel inside must; the copy must reopen identical (`moved-<id>.anima`, `moves.png`). Geometry
  stranded inside the region (an outline left behind, an exposed cut) is visible only in `moves.png`.
- **Motion**: `MOTION`, three prompts in order through `runStep` (defaults as above plus a preview of the current
  frame): tail wag, walk, slower wag. Each must apply and keep every existing id and part name; the wag must key a
  tail rotation and the walk a rotation on every leg, each spanning at least 5°; the revision may change only tail
  tracks (at least one), no node, clip or document setting, and must lengthen the wag's full cycle (the next key
  repeating key 0's value in the same direction, else the last key). Per step: trace, document, 9-frame contact sheet, scene diff.
- **Afterwards**: undo and redo through every applied step against the per-step documents; save and reopen
  (document and renders at five times); the headless CLI's PNG and SVG at mid-shot against the editor render
  (`export-compare.png`). The CLI PNG uses the editor's renderer, so it matches by construction (0 %); only the SVG,
  rasterised by resvg, is an independent check (at most 0.1 % of pixels may differ).

It needs `npm run build -w @raveanima/headless`. Results: [ACCEPTANCE.md](ACCEPTANCE.md).
