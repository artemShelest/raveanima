# Product direction: AI-assisted vector cartoons

Status: proposed steering document for this fork. This describes the destination and an incremental experiment plan, not an instruction to implement everything at once.

## Vision

Think Flash meets an AI-assisted flipbook. Make a cartoon by drawing or describing a scene, then moving its objects through time. A person should be able to do this without learning a professional animation suite, writing prompts for every frame, or understanding the underlying scene graph.

The output is vector-native (not necessarily SVG). The author retains editable geometry, control over motion and the ability to continue editing a saved project. AI assists the author; it does not replace the project with a sequence of unrelated generated images.

The initial product runs locally. All AI inference goes through local Ollama, including text reasoning, vision and structured tool use. Ordinary deterministic geometry, image processing, rendering and encoding do not need an AI model. No cloud account, API key, remote inference or hidden fallback. If an operation cannot be done satisfactorily with available local models, expose the limitation and investigate it separately rather than silently violating this constraint.

## Intended authoring flow

1. **Create the initial frame.** Start from a text prompt, a drawing made in the editor, an imported reference image, or any combination of these. An image or drawing alone is a valid starting point; a prompt is optional. The result is a composition of editable vector shapes, not a flattened raster. Preserve the author's original drawing/reference for optional comparison.
2. **Recognize objects.** Automatically identify meaningful objects and movable parts, group their geometry and give them persistent identities. For example, a cat consists of a body, head, legs and tail, which can be selected and transformed independently or together. Existing user-created shapes should become addressable immediately. Recognition is editable and fallible: the author can correct a name, grouping, pivot or selection without starting over.
3. **Animate.** Move, rotate, resize, deform or otherwise edit selected objects at keyframes manually or by natural language. Describe changes relative to the existing scene ("the cat turns its head toward the window"), not a fresh image. Specify timing, poses and camera movement either visually or through prompts. Preview, scrub, play, undo, revise and continue. Preserve unchanged objects and previous keyframes unless the user asks to change them.
4. **Choose the look.** Switch between smooth interpolation and a hand-drawn, flipbook-like presentation of the same animation. Offer adjustable drawing cadence, line variation and related settings. Independently choose black-and-white (ink, no tonal shading), monochrome with shades, or color with shades. The style is non-destructive; switching it must not regenerate the scene or lose editable motion.
5. **Save and export.** Reopen a project and keep editing it with or without AI. Export any selected frame as SVG or a raster image (PNG initially), preserving the chosen look wherever supported. Export animations using existing formats where appropriate; a vector animation delivery format is a separate investigation.

Camera: ordinary 2D pan and zoom first, with optional layered parallax/depth if necessary. Introduce 3D awareness only for concrete cases that cannot be handled convincingly with 2D/2.5D, such as a substantial viewpoint change. A full 3D editor, skeletal rigging system or physical simulation is not an initial goal. Do not claim that arbitrary hidden geometry can be recovered from a single reference.

## UX principles

- The obvious path is canvas + prompt + a minimal timeline + playback. Direct manipulation should remain available at all times. Hide professional tooling behind progressive disclosure rather than deleting useful existing capabilities prematurely.
- A user should be able to make a short cartoon without knowing paths, easing curves, keyframe property names or how to write an AI workflow.
- Show a proposed edit or its result promptly; make cancellation, correction and undo cheap. Reuse selections and context, so users can say "make it slower" or "only the tail".
- Manual drawing, editing, animation, saving and export must remain functional with Ollama stopped. Missing models or failed inference should have useful errors, not corrupt projects.
- Do not require per-frame prompts, external agent setup, graph programming or managing several AI runtimes for routine use.

## Starting point: RaveAnima, not a new engine

This fork already has useful primitives. The upstream [README](../README.md), [engineering notes](../CLAUDE.md) and [document types](../packages/core/src/types.ts) describe the following:

| Existing building block | Intended use |
| --- | --- |
| `packages/core` | Plain JSON .anima documents, stable node IDs, names, parent/child hierarchy, geometry, pivots, typed command registry, atomic batches, undo, keyframes, easing and rendering. |
| `packages/headless` | CLI, MCP, local and live backends, render previews/contact sheets and existing export paths. Use these for the first experiments before changing the desktop UI. |
| `apps/desktop` | Existing React/Tauri canvas, direct manipulation, selection, auto-key and timeline. Start by simplifying or augmenting this interface, not rewriting it. |
| `packages/player` | Existing playback and a possible portable delivery target. |
| SVG import/export, Lottie, PNG and video export | Reuse and test fidelity, not reimplement as a first step. |

Keep upstream attribution and MIT license intact. Minimize fork-specific changes to core until a demonstrated requirement warrants one. Follow the upstream command-first rule: an operation exposed in the UI must also be available through typed commands. Preserve existing .anima compatibility or provide explicit migrations and tests where extensions prove necessary.

### Proposed boundaries (validate in the first experiments)

- **Authoritative scene:** the existing document and timeline. Do not create a second independently mutable scene graph. The current model already has stable IDs, names and groups; add only missing semantic metadata (e.g. object role or attachment relationships) when real examples justify it. Never use a display name as a unique identity.
- **Local AI adapter:** a thin integration around Ollama, model selection and capability discovery. Feed bounded scene context, selected IDs, time and optional render previews/reference images; ask for typed edits. Start with the existing CLI/MCP interfaces or an in-process adapter, whichever minimizes code. Do not assume every Ollama model supports both vision and tools.
- **Edit execution:** resolve and validate proposed commands against the current document, apply atomically with a single undoable action where possible, and report errors with actionable feedback. A rejected or cancelled operation leaves the scene unchanged. Treat model output and imported content as untrusted; do not allow arbitrary shell commands, code execution, network fetches or file access through prompts. Preserve the existing loopback bridge protections.
- **Presentation:** evaluate the same timeline for either smooth or stepped drawing cadence. Experiment with seeded, bounded contour/stroke variation at render time; do not destructively modify the original geometry. A seed, time and settings should reproduce the same result. Keep desktop, headless and export behavior aligned.
- **Reference ingestion:** separate deterministic tracing (e.g. VTracer, if useful) from semantic recognition via Ollama. A traced silhouette is not equivalent to meaningful objects. Occluded parts, ambiguous boundaries and pose changes are experiments with visible limitations and manual correction, not promised automatic successes.

RaveAnima's current path model has limits (for example compound subpaths are not morphed). Test rather than assume that complex shape morphs or camera transforms work in all exporters. New features should be justified by actual cartoons, not by an abstract architecture diagram.

## Sequential experiments and delivery

Each stage should leave a runnable, inspectable result. Keep PRs small, with reproducible examples, acceptance checks and a short record of findings. The owner reviews the result and steers the next stage; do not automatically implement all future phases. No speculative framework, large refactor or new dependency simply because a later stage might need it.

### 0 — Baseline and feasibility (done)

Closed by the owner on 2026-12-05: exit gate met, findings and recommendation in [experiments/stage0/RESULTS.md](../experiments/stage0/RESULTS.md).

- Run the upstream setup, tests and build; record environment, model availability and any baseline failures.
- Use the existing headless CLI/MCP command surface with a local Ollama model to create a simple recognizable cartoon from a prompt, using named and grouped native nodes.
- Run a second prompt to animate a part and a third to revise that motion without replacing the composition. Inspect the document and render previews/contact sheets; save, reopen and export SVG/PNG.
- Use a small scene (e.g. cat with head, body, tail and simple background) as a repeatable fixture. Record model, settings, prompts, command traces, visual results, latency, failures, manual corrections and missing engine functionality.
- If direct command generation fails, try constrained output, a limited tool subset, or a structured scene plan compiled to existing commands. Compare quality and complexity rather than choosing an elaborate agent framework in advance.

**Exit gate:** a reproducible local experiment, evidence of persistent editable objects and targeted animation edits, plus an explicit recommendation for the next small PR. A negative result is useful; do not disguise it with hardcoded output or a remote model. No desktop redesign, new scene format or new renderer in this stage.

### 1 — Minimal authoring loop (done)

Exit gate met on 2026-12-05, with open issues: [experiments/stage1/ACCEPTANCE.md](../experiments/stage1/ACCEPTANCE.md).

Introduce the smallest useful integrated prompt-to-scene flow in the existing desktop editor. Support manual drawing and selection, automatic object naming/grouping where feasible, prompt-driven edits, previews, cancellation and undo. Save/reopen the project. Test that an unrelated object's geometry is not changed by a targeted request.

**Exit gate:** create a recognizable scene using prompt and manual drawing, select its parts and revise one object without regenerating the rest. The user can correct bad AI grouping and continue editing.

### 2 — Motion and simple camera (done)

Exit gate met on 2026-12-05, with open issues: [experiments/stage2/ACCEPTANCE.md](../experiments/stage2/ACCEPTANCE.md).

Expose a minimal keyframe workflow for manual and prompted edits. Reuse existing transform tracks, easing and morphing; add missing primitives only as required. Start with pan/zoom (e.g. an animated scene transform if suitable), then evaluate whether parallax is needed.

**Exit gate:** animate a character, revise only its tail motion, scrub/play and pan or zoom while preserving object identity and unrelated tracks. Manual and AI operations share undo and command semantics.

### 3 — Rendering styles (done)

Exit gate met on 2026-12-05, with open issues: [experiments/stage3/ACCEPTANCE.md](../experiments/stage3/ACCEPTANCE.md).

Prototype smooth and flipbook modes using the same editable scene. Separate drawing cadence from motion timing and tune line variation, stroke character and tonal style. Start with procedural variation; actual hand-drawn pose quality may require later experiments. Implement the three color treatments and selected-frame export with fidelity tests.

**Exit gate:** switch the same clip between smooth and hand-drawn modes and all three tonal treatments without losing edits; reproduce a frame at a given seed/time, and compare the SVG/PNG export with the preview. Document unsupported effects rather than silently rasterizing an SVG.

### 4 — Drawing and reference recognition (done)

Exit gate met on 2026-12-06 with Ollama-only components, with open issues: [experiments/stage4/ACCEPTANCE.md](../experiments/stage4/ACCEPTANCE.md). Unlimited-SVG is an opt-in path on a user-supplied patched Ollama runtime on loopback (owner, 2026-12-06); the default stays stock Ollama, with direct reconstruction plus recognition. Setup, behaviour and the conditions for switching to stock Ollama: [UNLIMITED_SVG.md](UNLIMITED_SVG.md).

Make drawings and imported raster references usable as starting scenes, with or without text instructions. Compare vector tracing plus local visual reasoning, direct scene reconstruction and hybrid approaches using representative cartoons. Use editable segmentation/grouping and explicit correction for uncertain or occluded parts. Preserve references separately from vector artwork.

Prioritize the [Stage 4 reference-to-animatable-vector experiment](../experiments/stage4/PLAN.md) after Stage 3: compare direct Ollama reconstruction, deterministic tracing and Baidu Unlimited-SVG, using a shared semantic recognition pass for imported geometry. Separate visual fidelity from animatability; reuse native node IDs, groups, pivots, typed edits and the existing importer. Product inference stays on local Ollama on loopback, never a network fallback; Unlimited-SVG runs only on the opt-in patched runtime above.

**Exit gate:** import a simple reference, create independently editable vector objects, move one without replacing the rest, and save/reopen. Also exercise the no-prompt case and the drawn-in-editor case. Evaluate actual quality before expanding to complex references.

### 5 — Depth and advanced motion (conditional)

Investigate 2.5D, pose deformation, more expressive morphing or viewpoint-aware reconstruction only where earlier clips establish a need. Prefer the least complex technique that produces convincing results. Full 3D support is not assumed.

### 6 — Portable vector animation (bonus)

Researched on 2026-12-06, report only: no new format is warranted. Recommendation, measurements and ranked follow-ups:
[experiments/stage6/REPORT.md](../experiments/stage6/REPORT.md).

Evaluate existing .anima playback, Lottie/dotLottie, SVG-based animation and other relevant formats against vector fidelity, timeline semantics, camera, hand-drawn effects, playback portability, file size and (if needed later) audio synchronization. Distinguish an editable authoring project from a compact playback format. Existing raster video output remains useful but does not fulfill the vector-delivery goal. Only propose a new format if demonstrated shortcomings cannot reasonably be resolved with an existing format or a small extension. Do not block the cartoon editor on this research.

## Decisions intentionally open

- Product name, final desktop layout, preferred local models, hardware targets and quantitative performance targets.
- How much semantic metadata is necessary, how to store it compatibly and how to represent camera/depth.
- Which reference extraction method provides acceptable quality without another AI runtime.
- Whether the upstream renderer can produce the desired hand-drawn character without substantial changes, and which vector exports can faithfully represent it.
- Whether RaveAnima remains the best foundation after the first experiment. Reassess if the evidence points elsewhere; alternatives such as Chorono or AniCraft may be useful comparison points, and ComfyUI may be useful as an isolated research tool, not a required product dependency.

## Non-goals for the initial product

Cloud services, user accounts, collaboration, subscriptions, a general-purpose multimedia suite, text-to-raster-video generation, training custom models, a mandatory ComfyUI pipeline, feature parity with Flash/Rive, and inventing a new vector video standard before testing existing formats.

The success criterion is a simple, enjoyable, local workflow that produces editable cartoons. Feature count is not a success criterion.
