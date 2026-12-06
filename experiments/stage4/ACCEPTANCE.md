# Stage 4 acceptance run

Run on 2026-12-06 against the [Stage 4 exit gate](../../docs/PRODUCT_VISION.md#4--drawing-and-reference-recognition-done)
and the [plan's acceptance list](PLAN.md#evidence-and-acceptance): direct reconstructions at `376b6f8`, recognition
replays at `c12f13f`, motion checks with the checks of `2db63ed`. The harness and its checks are described in the [README](README.md#direct-reconstruction).

## Environment

- Headless only: Node 22.12, `@napi-rs/canvas`, CLI `packages/headless/dist/anima.js` (rebuilt), resvg-py 0.5.0 for
  SVG rasterisation. Ryzen 5 7600X, 62 GB RAM, RTX 3090 24 GiB.
- Ollama 0.40.10: `gemma4:31b-it-q4_K_M` (`17ba34c06c80`), `qwen3.8:27b` (`aaee06c39dcf`). One model on the GPU at a
  time; Unlimited-SVG ran with no Ollama model loaded. Peak GPU memory was not sampled.
- Unlimited-SVG under upstream Transformers, settings and revision as in the [README](README.md#unlimited-svg).
- Every model call: temperature 0, seed 42, 3 attempts, scene checks on. gemma4 `num_ctx` 16384 / `num_predict`
  8192; qwen3.8 with thinking 24576 / 16384.
- One fixture, one run per configuration.

## Inputs

Reference [`fixtures/cat.png`](fixtures/cat.png) (1024 x 683). Documents carried into the motion checks:

| Id | Pipeline | Command |
| --- | --- | --- |
| B | Unlimited-SVG (Transformers) -> `import.svg` -> recognition by gemma4 | `geometry.ts --pipeline unlimited-svg`, then `recognize.ts --doc <run>/imported.anima --reference fixtures/cat.png` |
| C | Editor drawing [`fixtures/cat.anima`](fixtures/cat.anima) -> recognition by gemma4 | `recognize.ts --doc fixtures/cat.anima --reference fixtures/cat.png` |
| D | Direct reconstruction, qwen3.8 thinking, text request | `direct.ts --prompt text --model qwen3.8:27b --think --num-ctx 24576 --num-predict 16384` |
| E | Direct reconstruction, qwen3.8 thinking, no prompt | the same with `--prompt none` |

B and C reproduce the README's [geometry](README.md#results-the-cat) and [recognition](README.md#results) results;
at `c12f13f` both recognitions were replayed from their saved replies (`--mapping`) and gave the same documents.
The vtracer import (A) was not carried further: its outlines are one fused silhouette, so a moved tail leaves its
outline behind.

The no-prompt request is exactly `Recreate the attached reference image.`; the text request is in `PROMPTS` in
`direct.ts`. Both follow the agent's normal system prompt and the empty scene's JSON, with the reference PNG as the
attached image. The motion checks used gemma4 for every input, with the prompts `Animate the cat's tail wagging.`,
`Make the cat walk.`, `Make the tail wag slower.`, each building on the last. "Legs swing about the hips with a
slight body bob" was the criterion for the walk, not part of the prompt.

## Direct reconstruction

![Reference and the six direct reconstructions](direct-cat.jpg)

| Model | Request | Latency | Attempts | Nodes | Ref -> render | Structure | Pivots |
| --- | --- | --- | --- | --- | --- | --- | --- |
| gemma4 | text | 66.2 s | 3: child added under an ellipse; ears, eye, nose and whiskers off-canvas (artboard coords inside a placed group) | 17 | 17.03 / 13.89 % | Cat: body, head group (skull, ears, eye, nose, whiskers), 4 legs, tail; body a wedge, ears inside the head, tail an open line | legs, tail, head |
| gemma4 | none | 37.7 s | 2: child under an ellipse | 18 | 14.99 / 13.02 % | Same groups; ears a crossed bow-tie; tail fill and tail outline separate nodes | none |
| qwen3.8 think | text | 120.2 s (33.2 s load), 7 056 tokens | 1 | 15 | 9.81 / 7.55 % | Cat: tail, body, 4 named legs, head group (skull, ears, eye and highlight, nose, whiskers) | tail base, hips, neck |
| qwen3.8 think | none | 56.6 s, 4 617 tokens | 1 | 17 | 8.81 / 5.93 % | Flat: head ellipse, ears, eye, whiskers all siblings; ears float above the head; tail fill and outline separate | none |
| qwen3.8 | text | 28.2 s (4.5 s load) | 1 | 16 | 9.05 / 6.91 % | Head group; tail a thin stroke | tail, neck; legs none |
| qwen3.8 | none | 20.4 s | 1 | 16 | 8.12 / 6.35 % | Head group; tail a thick stroke without outline | none |

`Ref -> render` is the geometry harness's `meanAbsDiff / pctDiffering`. For comparison, Unlimited-SVG's SVG scores
3.72 / 2.40 % and vtracer's 1.96 / 1.14 %, and the import adds at most 0.02 % ([README](README.md#results-the-cat));
C is the reference's source, so it is exact by construction.

## Motion checks

![Walk at 0, 0.25, 0.5, 0.75 and 3 s; rows B, C, D, E](walk.jpg)

Check definitions: [README](README.md#motion-acceptance).

| | B Unlimited-SVG | C editor drawing | D direct, text | E direct, no prompt |
| --- | --- | --- | --- | --- |
| `accept.ts` verdict | pass | pass | pass | fails `move one tail` |
| Parts found | tail, head, 4 legs | tail, head, 4 legs | tail, head, 4 legs | tail fill and tail outline, head ellipse, 4 legs |
| Move one: tail, head, leg | pass, 0 px outside | pass | pass | tail fails: 1 546 px outside, the fill swings about the artboard origin away from its outline; head and leg pass |
| Tail wag | 13.5 s (5.3 s load), 1 attempt | 10.6 s, 2: pivot check, then pivot set at the base | 10.1 s, 2: pivot check, then pivot kept | 9.3 s, 1: keyed fill and outline together about one pivot |
| Walk | 15.2 s, 1: legs ±20° about the hips in diagonal pairs, body bob 10 twice per stride, body x +330 | 14.8 s, 1: legs ±20° diagonal, bob 10, x +300 | 14.4 s, 1: legs ±10°, each side's pair in phase, x +400, no bob | 17.9 s, 1: legs ±15° diagonal, body ellipse alone bobs, x +300 |
| Slower wag | 8.1 s, 1: full cycle 1 s -> 2 s, only the tail track changed | 7.8 s, same | 7.3 s, same | 9.2 s, same on both tail tracks |
| Ids and part names kept | every step | every step | every step | every step |
| Undo/redo, 3 steps | exact | exact | exact | exact |
| Save/reopen | identical document and renders | identical | identical | identical |
| CLI SVG (resvg) vs editor at 3 s | 0.020 % px | 0.017 % | 0.010 % | 0.011 % |
| Manual corrections | none | none | none | tail and head grouping |

In B, C and D head, tail and legs stay on the body through the walk: they are children of the moving body or cat
group, and no node property changed apart from pivots set for a swing (tail in C, legs in C and D). Visual checks,
which `accept.ts` cannot make (stranded or exposed geometry inside a part's region): rotated 20°, B's tail shows its
cut root end just outside the body outline, a few pixels; C's and D's tail roots and every leg top stay hidden under
the body; E's head ellipse turns without its eye and nose, which are siblings. Run outputs (traces, documents after
every step, contact sheets, `moves.png`, `export-compare.png`) stay outside the repo in `experiments/stage4/out/`.

## What fails or is weak

- **No prompt gives no rig.** Without the parts request no model set a pivot, qwen3.8 with thinking produced a flat
  list (no head group), and gemma4 and qwen3.8 with thinking split the tail into a fill and a separate outline: the
  same split-part failure as vtracer, caught by the move-one check (E). The motion prompts still worked on E because
  the agent keyed both tail nodes, but a user rotating "Tail" by hand moves only the fill.
- **Direct reconstruction is a redraw, not a trace.** Proportions, ear shape and the tail's curve differ; the best
  direct result differs in 5.9 to 7.5 % of pixels against 2.4 % for Unlimited-SVG. Pixels understate it: qwen3.8's
  thin-stroke tail scores 6.9 %. Every qwen3.8 result draws the far legs in front of the body.
- **gemma4 is a weak reconstructor**: a wedge body, ears inside the head, and in both variants a first plan that
  hung children on an ellipse. As the motion model it was reliable: 12 of 12 steps applied, two after one pivot
  correction.
- **qwen3.8 without thinking** returned one part in recognition, but here it reconstructed in one attempt with a
  head group in both variants, at a quarter of the thinking run's latency; its legs had no pivots.
- **The walk leaves the shot.** Every walk translates the cat 300 to 400 units over 6 s, so the head is out of
  frame from about 3.75 s. The off-canvas check flags only nodes fully off the artboard.
- **D's gait** swings each side's legs together and has no bob: plausible, stiffer than B and C.
- **Unlimited-SVG runs only outside stock Ollama**: under stock Ollama the model gets tiled input and the geometry is wrong
  ([README](README.md#results-the-cat)); the owner's decision is in
  [Stage 4's status](../../docs/PRODUCT_VISION.md#4--drawing-and-reference-recognition-done).
- The hand-drawn character, overlapping limbs and room fixtures were not tried.

## Verdict

With Ollama-only components the exit gate's steps pass on two paths, independently of Unlimited-SVG:

- **Reference import (D)**: qwen3.8 with thinking rebuilt the reference (120 s including load) as a named cat with
  head, tail and four legs as separate nodes with pivots at the joints; each moved alone without touching the rest,
  and the document saved and reopened identical. With gemma4 as the motion model, tail wag, walk and a
  single-motion revision then applied with stable ids, exact undo/redo and matching exports.
- **Drawn in editor (C)**: recognition grouped the existing nodes in place; every check passes.
- **No-prompt case (E)**: exercised. It reconstructs the picture but not a usable rig: the tail fails the move-one
  check and the head does not carry its features. Sending D's parts request as the fixed instruction for a bare
  reference is untested.

Unlimited-SVG plus recognition (B) passes every check too and has the most faithful geometry, but it needs
Transformers or a [patched Ollama](README.md#patched-ollama-runtime).

**Recommendation:** the simplest winning approach is direct reconstruction through the existing plan loop with a
local vision model and a fixed parts request (qwen3.8 with thinking here), plus the recognition pass for drawings
already in the editor. The more complex fixtures remain untested.
