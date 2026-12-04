# SVG-specialist models as scene drawers: probe

Question: can a local SVG-specialist model draw the Stage 0 scene (or its main object), to be brought in with
`import.svg` and then named, grouped, pivoted and animated by the general model? Measured 2026-12-04 on the
[Stage 0 environment](../stage0/README.md#baseline). Inference ran through Hugging Face transformers in separate
Python environments, not Ollama. The owner allowed that for this experiment only; it is not a product dependency.

## Models

| Model | Licence | Output | VRAM, time per sample |
| --- | --- | --- | --- |
| IntroSVG (Qwen2.5-VL-7B fine-tune) | Apache-2.0 weights; training-data licence not reviewed | plain SVG text | 15.7 GiB, 30-110 s |
| OmniSVG 1.1 (4B, Qwen2.5-VL-3B base) | Apache-2.0 card, but the base is Qwen Research (non-commercial) and the MMSVG training data is CC-BY-NC-SA-4.0 | custom SVG tokens decoded to paths | 7.9 GiB, 24 s |

Neither fits on the GPU next to `qwen3.8:27b`, so a pipeline would swap models per step. Both output a fixed
`0 0 200 200` square viewBox of filled paths with no groups, ids, names or strokes.

## Prompts and results

Each model's trained prompt template, IntroSVG with one greedy and two sampled runs, OmniSVG with four sampled runs
at its upstream illustration settings (temperature 0.6, top-p 0.9, top-k 60, 1 536 new tokens).

| Prompt | IntroSVG | OmniSVG |
| --- | --- | --- |
| Fixture step 1: "A cartoon cat sitting on the floor of a cosy room next to a window." | 3 of 3 closed SVGs: a window, room frames and furniture blocks, no cat | 1 of 4 finished; badges with a window or door, no cat |
| Single object: "A cute orange cartoon cat sitting, side view, with a long tail" | 3 of 3 closed SVGs: scattered ear-like triangles, a red blob, a squiggle; no cat | 0 of 4 finished within the token cap; fragments, no cat |

![IntroSVG samples: top row scene prompt, bottom row single-object prompt](introsvg-samples.png)

OmniSVG renders are described, not committed, because of its non-commercial terms.

## Finding

No sample out of 14 depicts a cat, for either the scene or the single object. The direct-command plans from
`qwen3.8:27b` in [Stage 0](../stage0/RESULTS.md) draw a recognizable, named and grouped cat in a room. These
checkpoints are not worth wiring into the harness, and a GGUF conversion of IntroSVG for Ollama (feasible) is not
worth doing for drawing quality this low.

Even with better drawings, the output is anonymous paths, so naming, grouping and pivots would have to be inferred
after import instead of being authored, and a whole scene would come as a square to fit onto the 16:9 artboard
(`import.svg` scales uniformly by width).

Not tested: OmniSVG with a larger token budget or its image-to-SVG mode (the local port is text-only), other
prompt phrasings, other SVG specialists.
