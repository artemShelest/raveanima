# Stage 4 — reference-to-animatable-vector experiment

Status: proposed experiment, not implementation or a dependency decision. Start after Stage 3 is accepted. Keep the experiment headless and small; owner reviews evidence before desktop integration.

## Hypothesis

[Baidu Unlimited-SVG](https://github.com/baidu/Unlimited-SVG) is an image-to-SVG reconstruction model, not an animator or a demonstrated text-to-image generator. Its DeepSeek-OCR-derived vision encoder and sparse decoder are designed to handle long SVG outputs from images. This differs from the unsuccessful text-to-SVG [specialist probe](../svg-specialists/README.md): the reference supplies the composition and appearance rather than asking the specialist to invent them.

Use a specialist for geometry, a local vision-capable Ollama model for semantic recognition, and the existing agent for motion. Keep direct text-to-native-node generation as the default text-only path. No new authoritative scene graph.

## First slice: compare geometry extraction

Use the same reference for each pipeline:
1. Vision-capable Ollama model directly reconstructs named native nodes using the existing plan loop.
2. VTracer (or equivalent deterministic tracer) produces SVG; import and recognize its objects using Ollama.
3. Unlimited-SVG produces SVG; import and recognize its objects using the same Ollama recognition pass.

Start with one simple side-view cartoon cat with a distinct head, torso, legs and tail. Then repeat with a hand-drawn character, overlapping limbs and a furnished room if the first case warrants it. Use self-authored or suitably licensed references; save source images, original SVGs, imported .anima documents, renders, commands and configuration. Include a reference-only request with no text prompt and a drawing made in the editor (recognize existing native nodes directly where possible; do not needlessly rasterize and retrace them).

Test vectorization separately from import and semantics:
- Compare the original reference with the sanitized SVG render, then compare that with RaveAnima's import render. Record where fidelity was lost; an importer limitation is not a model failure.
- Preserve aspect ratio and track all preprocessing transforms (including the upstream 2048-square padding and alpha flattening); do not mistake padding for scene geometry. Normalize placement on the artboard.
- Reuse `import.svg` and the existing core SVG importer. Record unsupported elements, clipping/masks, filters, text, gradients and compound contours as applicable. Reject incomplete or invalid SVG. Never silently flatten a vector result into a raster image.
- Treat generated XML as untrusted: bound size, path/point count, nesting and numeric ranges; reject active content, external resources, DTD/entity declarations and unsafe references before any rendering/import. Keep original model output separate from the sanitized artifact.

## Second slice: semantic recognition

A faithful SVG is not necessarily a meaningful object hierarchy. Give the vision model the original reference, a normal render, and a numbered/color-coded render of native nodes with stable IDs. Include compact metadata (bounds, parent, draw order, fill/stroke, contour count), not every Bézier coordinate. For crowded scenes use a selected region or isolated-node thumbnails so labels and occluded nodes remain distinguishable.

Ask for an explicit mapping from existing node IDs to semantic objects and independently movable parts, with proposed pivots in a declared coordinate space and uncertainty when necessary. Use the existing typed plan loop to apply `node.update`, `node.group`, `node.reparent` and `node.setPivot` where sufficient. Preserve appearance, world transforms and stacking (including interleaved layers); reject or flag regroupings that change the reference pose. A numbered preview is a diagnostic aid, not an authored style or a second scene graph.

Check that each referenced ID exists and is used consistently, pivots are sensible, unrelated geometry/tracks remain unchanged, and the author can correct grouping or selection. Apply as one atomic undoable operation; cancellation or rejected plans leave the project/history unchanged. Use the existing scope checks. Keep `import.svg` a controlled ingestion step rather than granting the general model unrestricted import or filesystem access.

Occlusion is a separate problem: a visible tail or arm may be split into several shapes, fused with another silhouette, or missing hidden geometry. A group alone cannot repair this. Flag missing geometry and attempt only explicit, targeted completion with a preview and easy correction; record failures rather than hardcoding the expected character. Compare whole-image vectorization to cropped/object-first reconstruction only if grouping or occlusion actually fails.

## Runtime gate

Product inference remains local Ollama only, as specified by [PRODUCT_VISION](../../docs/PRODUCT_VISION.md). First probe available GGUF/vision-projector conversions and whether Ollama actually accepts image input, produces complete SVG, and preserves the model's preprocessing and resolution. A model importing successfully is not evidence that vision works. Verify model/license provenance, exact revisions and conversion/runtime compatibility.

For this isolated experiment only, a local upstream Transformers or vLLM run (or compatible llama.cpp implementation) is acceptable if needed to establish the quality baseline. See the [official instructions](https://github.com/baidu/Unlimited-SVG#inference) and [weights](https://huggingface.co/baidu/Unlimited-SVG). Pin/review upstream remote model code before execution; do not treat trust_remote_code as harmless. No network inference, no remote fallback, no production dependency on another runtime. If the experiment succeeds outside Ollama but the Ollama path fails, report that explicitly and obtain an owner decision before any product integration. Measure model load/swap costs and peak memory on the existing hardware.

## Evidence and acceptance

Record per fixture and pipeline: exact inputs, model versions and settings, wall-clock latency (including load/swap), peak GPU/RAM, token/output length, SVG validity, path/point counts, import warnings, visual fidelity, grouping/part accuracy, pivots, manual corrections and animation success. Use identical motion requests and retain failed attempts. Evaluate fidelity visually and optionally with image comparisons; pixel similarity alone does not measure animatability.

- Import the cat, animate its tail, then request walking (or a plausible walk cycle for the reference pose). Tail/head/legs should remain separately editable, with stable IDs; moving them must not drag unrelated parts or expose obvious missing geometry without warning.
- Revise only one motion, preview/scrub, undo/redo and save/reopen; export SVG/PNG and compare with the editor. Verify existing unrelated objects and tracks remain intact.
- Exercise the no-prompt and existing-drawing cases, and document whether the more complex fixtures work without excessive manual cleanup.

Minimum Stage 4 gate remains the original simple-reference, targeted-edit and save/reopen test. Walking is a stronger comparative stress test, not a reason to block all reference import on full character rigging. Recommend the simplest winning approach or a negative result; no desktop overhaul or speculative importer/model framework.

## Later, only if justified

Use the same recognition pass for arbitrary SVGs, backgrounds and existing drawings. Investigate alternate reference poses mapped to persistent semantic part IDs and discrete pose replacement for flipbook cadence, rather than assuming independent SVGs can morph point-for-point. Do not vectorize every frame independently: it forfeits identity, consistency and editability. Defer hidden-geometry reconstruction, parallax and topology-aware deformation until actual examples require them.
