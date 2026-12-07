# Stage 0: local Ollama scene harness

Harness for [Stage 0 — Baseline and feasibility](../../docs/PRODUCT_VISION.md#0--baseline-and-feasibility-done):
natural-language prompts go to a local Ollama model, which answers with a plan of typed RaveAnima commands. The
plan is applied atomically to one in-process editor document, and every step leaves a trace and visual evidence.
The loop itself lives in [`packages/agent`](../../packages/agent/src) (`@raveanima/agent`); this directory keeps the
CLI (`run.ts`), the Node-only evidence rendering (`evidence.ts`) and the fixtures.

## Run

```sh
npx tsx experiments/stage0/run.ts --model qwen3.5:9b
npx tsx experiments/stage0/run.ts --model gemma4:31b-it-q4_K_M --vision --steps 1,2
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--model` | required | Installed Ollama model. |
| `--fixture` | `fixtures/cat.json` | `{ name, document: {width, height, background, fps}, steps: [{id, prompt}] }`. |
| `--out` | `out/<model>-<timestamp>` | Output directory (`out/` is gitignored). |
| `--steps` | all | Comma-separated step ids. Steps build on each other, so a later step alone starts from an empty scene. |
| `--vision` | off | Attach a PNG preview of the current frame to the request. Fails if the model lacks `vision`. |
| `--think` | off | Ollama `think`. Fails if the model lacks `thinking`. Off by default because it is slow. |
| `--temperature`, `--seed` | `0`, `42` | Sampling. At temperature 0 the seed changes nothing ([RESULTS.md](RESULTS.md#re-run-after-core-fixes)); to sample, use a temperature above 0. |
| `--num-ctx` | `16384` | Context window. Ollama's default is small and truncates silently; the system prompt alone is about 8 kB (`trace.json` records its size). |
| `--num-predict` | `8192` | Output token cap, so a runaway reply ends as a rejected attempt. |
| `--attempts` | `3` | Model calls per step. |
| `--no-checks` | checks on | Skip the scene checks (below); reproduces runs made before they existed. |
| `--ollama` | `http://127.0.0.1:11434` | Must be a loopback URL. |
| `--style`, `--accent` | `auto`, `#c44b35` | Ink drawing style and its accent base colour ([below](#ink-style)). |

## Plan format

Requested with Ollama structured outputs (`format` is a JSON schema): `{"steps":[{"command","ref","params"}]}`. The
system prompt shows one complete example, `PLAN_EXAMPLE` in `packages/agent/src/context.ts`: a group with drawn,
painted children, an animation and keys. A test applies it to a blank 960x540 scene and requires no apply error, ink gap
or scene issue, so the canonical example never teaches an empty or failing plan. The camera rule
has its own worked pan, `CAMERA_EXAMPLE`, tested to leave its subject where the rule says.

`ref` binds the `id` a command returns; `""` binds nothing. A string param `"$name"`, at any depth, is replaced by
the bound id. An unbound ref, a reused ref, or a command outside the allowlist rejects the plan.

The system prompt (written to `system-prompt.txt` per run) is the rules in `context.ts`, the agent primer
`packages/core/src/guide.ts`, and the allowlisted commands with params and descriptions taken from the registry.
The user message is the `doc.inspect` summary, selection, active animation, playhead and the prompt.

## Apply and retry

Each attempt runs its plan with one `historyKey`, so an accepted plan is one undo step. If any step fails, the
editor restores the pre-plan document, selection, undo and redo stacks, and the harness checks they equal the
pre-plan state (it aborts the run if not). The error (failing step index, command, message) goes back to the model
in the same conversation with a request for a corrected full plan, up to `--attempts`. A reply cut off by the token cap is
not echoed back, so retries do not overflow the context window. A step that exhausts its attempts leaves the
scene unchanged and the run continues.

After a plan applies, scene checks (`checks.ts`, off with `--no-checks`) look for issues the plan introduced
(present after it, not before): a node shown (it and its ancestors visible) and off-canvas at t = 0 and at every
quarter point of the clip (so entrances and exits pass; inside the camera group of `camera.setup` a node must
also be off with the camera's transform reset, so a held close-up passes but the camera carrying the scene off does not), or a rotation or scale track in the active clip whose pivot
lies outside the part, measured in its own untransformed local coords and grown
by max(8 px, 10%). A failure is rolled back and sent back like a failed step with
each node, its bounds, pivot and a `node.setPivot` hint; the last attempt's plan is kept with `checkWarnings`
instead, so a step is not lost over a check.

## Ink style

`--style` (`SessionConfig.inkStyle`) picks an ink drawing style of
[INK_STYLE_EXPERIMENTS.md](../../docs/INK_STYLE_EXPERIMENTS.md#conditional-ui-switch-if-prompt-only-is-unreliable):
`auto` (default, no change), `strokes`, `strokes-accent`, `strokes-shades` or `strokes-shades-accent`; `--accent`
(`accent`) is the accent base colour. The user message ends with the style's paint contract, per mode
([`styleContract`](../../packages/agent/src/ink-style.ts)). A document with a `style.set` tone other than color is
refused before the model is called, since the tone repaints every colour. Before a plan is kept, `checkPaintRoles`
(`packages/core/src/paint-roles.ts`) checks the scene as drawn; an issue the document did not already have at the same
sample times (so existing artwork, even off-style, is never the plan's fault) rolls the plan back and is sent like a
failed step, naming each node (id, name, the plan's ref), role, paint, frame and the paints allowed for that role, on
the attempt's `paintIssues`. The same check looks for ink gaps (`inkGaps`, `ink-gaps.ts`, on the attempt's `inkGaps`): a
plan that adds nodes of which none can be seen. A plan that adds no node (moves, edits, deletes) never has one.

- `empty` is definite: at every sample time no added node (or a node inside an added group) has a visible fill or
  stroke on geometry that draws. Drawing nothing means: no visible paint, blank text, a trim window that leaves no
  segment (`trimContours`), a contour with no segment (a single point; a valid subpath or a closed contour with
  handles draws), an empty group, or a singular world matrix (a zero scale on the node or an ancestor). Visibility
  and placement are not part of it.
- `unseen` is an estimate: the additions can draw, but none is shown inside the artboard at a sample time. Shown means
  drawn (`drawnNodes`: visible, opacity above 0, not a clip mask) with its world box, grown by half the stroke width
  along each transformed axis, overlapping the artboard and every ancestor clip mask's box. A node inside the camera
  group of `camera.setup` also counts as shown when it is with the camera's transform reset, as in the scene checks,
  so a part the camera frames out on purpose (for a later shot) is no gap.

What `unseen` cannot see, by design: samples are the scene check times only (t = 0 and the active clip's
quarters), so a node shown only between them counts as unseen; bounds are boxes, so a node inside a mask's box but
outside its shape, or covered by another node (occlusion), counts as shown; blur, shadow and stroke miters are
ignored. The check is a heuristic for the repair, not a renderer.

An `empty` addition on a scene that drew nothing before (`blankScene`, the first drawing) rolls the plan back; so do
paint issues. Any other gap rolls the plan back until the model has had one message naming a gap, and is kept
after that, on the step's `inkWarnings`, like a scene check on the last attempt. `SessionConfig.strictInkGaps` (the ink-style harness's
`--strict-ink-gaps`) treats every gap as a rollback. The repair names, per parent the new nodes went under, what is
known: why they draw nothing, that they or their parent are hidden, that a clip mask box cuts them, or that they lie
outside the artboard with their world box at t = 0. It keeps the parent: under a parent that is itself off the
artboard it says so, and under one on it, it gives the artboard's span in the parent's local coordinates (all four
corners; omitted for a singular matrix). It never suggests moving them to another group or changing the camera.
Gaps and paint issues go in one message (`inkIssuesMessage`). Once per step, that repair gets its own attempt and one
retry, even past `--attempts`; a second failure that is not kept ends the step with the scene unchanged, except that
a first gap after a paint-only repair still gets its own named repair. A check that
throws is a `check` error, not a style failure. A plan that passes every check ends with `style.knockout` over the
scene (with a scope, over the scope and the plan's new nodes) in the same atomic apply and undo step: unfilled stroked shapes that another object's lines show through get
a paper fill ([Occlusion](../../docs/INK_STYLE_EXPERIMENTS.md#occlusion)), listed on the attempt's `knockouts`; a pass that skips the scene or fails keeps the
plan unfilled and gives the reason as `knockoutsSkipped`. `SessionConfig.knockouts: false` (the ink-style harness's `--no-knockouts`) turns it off. Nothing else is ever
recoloured automatically.

## Output

| File | Content |
| --- | --- |
| `trace.json` | Run metadata (commit, model, Ollama version and capabilities, options, allowlist). Per step: prompt, user message, attempts (raw reply, thinking, parsed plan, error, wall-clock latency plus Ollama load, prompt-eval and eval ms, prompt and eval token counts, `nearContextLimit`, done reason, applied commands with resolved params and ids, on a failed attempt rolled back; `checks`, the scene check issues, `[]` when they passed), `checkWarnings` when the last attempt was kept despite them, `inkWarnings` when a plan was kept with an ink gap, scene diff, undo stack, files. Written after every step and on abort, with `error` set if Ollama or rendering failed mid-run. |
| `<step>.anima`, `<step>.png` | Document after the step and its frame at t = 0. |
| `<step>-sheet.png`, `<step>-even.png` | Contact sheets of the active animation when one exists: at key times and their midpoints (ends at the last key), and evenly spaced over the full duration (shows a hold after the keys). |
| `final.anima`, `final.svg`, `final.png` | Final document, reopened and compared with the editor's (`final.reopenedEqual`), plus SVG and PNG at t = 0. |
| `system-prompt.txt` | Exact system prompt sent. |

The scene diff lists nodes added and removed, changed property paths per kept node, animation settings changes
and tracks added, removed or changed, keyed `animationId:nodeId:prop`.

## Safety

Model output is untrusted data. It can only name commands from the allowlist in `context.ts` (mutating node and
animation commands, including `node.setPivot` and `camera.setup`), whose params are validated by the registry. It cannot reach files, shell, network or
`doc.load`. Image nodes and any `src` are rejected at the plan boundary, because the headless renderer loads image
sources from files and URLs; rendering also refuses any non-`data:` image source. Inference is local Ollama only: an unreachable server, a missing model or a missing capability stops
the run with an error, and there is no fallback.

## Baseline

Measured 2026-12-04.

- Node v22.12.0. `npm run build` green: 4 test files, 60 tests, typecheck, player/headless/desktop bundles. The
  only warnings are SF Pro font-not-found, expected because the fonts are not shipped.
- ffmpeg present. GPU: NVIDIA RTX 3090, 24 GB.
- Ollama 0.40.10 with:

| Model | Capabilities | Parameters |
| --- | --- | --- |
| `gemma4:31b-it-q4_K_M` | vision, tools, thinking | 30.7B |
| `qwen3.8:27b` | vision, tools, thinking | 27.3B |
| `qwen3-coder:30b-a3b-q4_K_M` | tools | 30.5B |
| `qwen3.5:9b` | vision, tools, thinking | 9.0B |
| `huihui_ai/qwen3.5-abliterated:9b` | excluded | |

## Results

[RESULTS.md](RESULTS.md): run matrix across the four models, failure analysis and the recommendation for the
next PR. Committed evidence is in [`results/`](results/).
