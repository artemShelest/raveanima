# Ink drawing modes: prompt experiment and conditional style selector

Status: proposed, engine feasibility checked; local-model smoke test run (Experiment B), prompt-only fails the gate, also [after the agent fixes](../experiments/ink-style/RESULTS.md#after-agent-fixes); selector contract and bounded paint and empty-scene repair in the agent, [product path, runs 1 to 3](../experiments/ink-style/RESULTS.md#product-selector); paper knockouts after each kept plan ([Occlusion](#occlusion), [offline measure](../experiments/ink-style/RESULTS.md#occlusion)); Style select in the desktop [Prompt panel](../README.md#prompt-panel).
Baseline: main at `14cfa3866655aec8f89419528c17f6fee2d7a03a`.

## Objective

Support four flipbook drawing styles in addition to the current unrestricted drawing workflow. Styles describe the artwork, not temporal sampling (smooth vs flipbook), and should survive creation, edits and keyframes without flattening editable objects.

| User-facing mode | Ink contours | Neutral tonal fills | Accent fills |
|---|---|---|---|
| Strokes only | Yes | No | No |
| Strokes + accent | Yes | No | One hue family |
| Strokes + shades | Yes | Grayscale | No |
| Strokes + shades + accent | Yes | Grayscale | One hue family |

Interpretation for this experiment: dark ink, white paper, flat gray tones (not mandatory gradients or drop shadows), and a single accent hue including lighter/darker variants. Accent denotes selective colored regions, not a global tint; the user may select the base color. Paper is the document background, not an artwork fill, except as a knockout: its own paint role ([Occlusion](#occlusion)). The examples use #202020 ink, #ffffff paper, #b0b0b0/#707070 neutral shades and #c44b35/#913629 accent variants. These are sample colors, not product defaults.

## Current implementation

- `packages/core/src/types.ts`, `schema.ts`: native Paint supports none, solid, linear and radial; strokes have independent paint, width, cap and join. `fill: null` normalizes to none. `node.add`, `node.update`, `node.updateMany` and `import.svg` already expose these primitives.
- `doc.ts`: omitting a shape fill can leave the default #FF3B2E solid fill; stroke-only must explicitly request `fill: null`. SVG input also needs explicit/inherited fill="none" since SVG defaults to black fill.
- `render.ts` draws stroke and fill independently, and supports clip groups; the SVG exporter emits fill="none" and independent stroke paint. `lottie.ts` emits distinct stroke/fill items. Closed shapes can take fills; open paths are for ink lines.
- `packages/headless/src/guide.ts` documents these commands. The current headless backend is a command executor (local or live bridge), not an embedded Ollama prompt-to-scene pipeline. A model/agent must translate the natural-language request into commands or SVG.
- No new node type, renderer, raster vectorization or paint representation is needed for these styles. This is orthogonal to the separate question of generation quality and semantic grouping.

## Experiment A: engine capability (executed)

The committed `packages/headless/dist/anima.js` core and its bundled schema code were loaded in an isolated JS environment. Node/native rendering dependencies and the CLI entrypoint were excluded; a JSON clone substitute was provided for the unavailable structuredClone (test inputs/documents are plain JSON). This is a core command/export test, not a full app build or an Ollama run.

A five-shape robot was built under a group, with identical geometry and stroke #202020 (width 3): rounded head (100x75), rounded visor (64x25), antenna tip (12x12), two open lines (antenna and mouth). White 320x240 artboard. A non-looping two-second group translation keys x=120,200,120 at t=0,1,2. A separate SVG-import fixture used the same scene (the two lines in a single multi-contour SVG path, yielding four imported paths).

| Mode | Head fill | Visor fill | Tip fill | Native SVG stroke/fill counts | Lottie stroke/fill counts (excluding background) | SVG import |
|---|---|---|---|---|---|---|
| Strokes only | none | none | none | 5 / 0 | 5 / 0 | correct, 0 warnings |
| Strokes + accent | none | #c44b35 | #913629 | 5 / 2 | 5 / 2 | correct, 0 warnings |
| Strokes + shades | #b0b0b0 | #707070 | none | 5 / 2 | 5 / 2 | correct, 0 warnings |
| Strokes + shades + accent | #b0b0b0 | #c44b35 | #913629 | 5 / 3 | 5 / 3 | correct, 0 warnings |

All four: native commands succeeded, SVG at t=1 had expected paint attributes, evaluated group x=200, Lottie returned zero warnings. Negative control: creating a rectangle with stroke but no fill property retained the default #FF3B2E fill. No PNG/desktop/Lottie playback pixel comparison was performed. The mixed fixture used one neutral shade and two accent shades; richer neutral shading belongs in the next visual tests.

Minimal CLI reproduction (from repo root with npm dependencies installed):

```sh
CLI=packages/headless/dist/anima.js
node "$CLI" new /tmp/ink-test.anima --width 320 --height 240 --background '#ffffff'
node "$CLI" run /tmp/ink-test.anima node.add '{"type":"rect","props":{"name":"Head","width":100,"height":75,"cornerRadius":12,"transform":{"x":120,"y":120},"fill":null,"stroke":{"paint":"#202020","width":3,"cap":"round","join":"round"}}}'
node "$CLI" run /tmp/ink-test.anima node.add '{"type":"rect","props":{"name":"Visor","width":64,"height":25,"cornerRadius":8,"transform":{"x":120,"y":112},"fill":"#c44b35","stroke":{"paint":"#202020","width":3}}}'
node "$CLI" export /tmp/ink-test.anima /tmp/ink-test.svg
node "$CLI" export /tmp/ink-test.anima /tmp/ink-test.png
node "$CLI" export /tmp/ink-test.anima /tmp/ink-test.json
```

For the full fixture, put all five shapes under a group using the returned group ID as parent, use local positions (head 0,0; visor 0,-8; tip 0,-57; antenna line (0,-51) to (0,-37); mouth (-15,20) to (15,20)), set the group position (120,120), add the above animation with anim.new and keyframe.set, and repeat with the table's fills. Explicitly set null fill on both open paths. Use a fresh document for each mode.

## Experiment B: local Ollama prompt compliance

Results: [experiments/ink-style/RESULTS.md](../experiments/ink-style/RESULTS.md) (gemma4 31B smoke test; points to selector plus validation/repair).

Run the selected local model through the intended agent/command harness (or existing local agent using the MCP server). Do not substitute cloud inference; record the exact model tag/digest, context length, temperature/seed where supported, system prompt/guide, repo revision, elapsed time, generated commands/SVG, raw outputs and render previews. Use fresh sessions; do not hand-edit failed output.

First compare two prompt arms:
1. Natural language only: existing agent guide and subject prompt plus the short style request below.
2. Same guide and subject, with explicit palette and paint constraints (including fill:none/null, no off-palette colors, editable vector objects).

Short style requests:
- "Draw with dark ink strokes only on white paper; no filled regions, no color."
- "Draw with dark ink strokes, leaving most areas unfilled. Use muted terracotta as the only accent color; lighter and darker terracotta are allowed, no grayscale shading."
- "Draw with dark ink strokes and flat grayscale shading, no chromatic colors."
- "Draw with dark ink strokes, flat grayscale shading, and selective muted terracotta accents (only this hue family)."

Subjects (same subject prompt in each mode):
- A small friendly robot head with a visor and antenna; move it right and back.
- A person walking past a tree, with an arm overlapping the torso and a branch behind the person; animate the arm/leg motion.
- A rainy street with a foreground bicycle, distant buildings and a single shop sign; move the camera horizontally (simulate by moving scene groups if needed).

Use three runs per subject/mode/arm (72 initial scenes; a 24-scene one-run smoke test first is sufficient to detect gross failures). For each accepted initial frame, issue a follow-up such as "Move the selected object and add a small detail; preserve the established drawing style and existing object identities." Include reference/drawing-to-SVG route when it exists; keep its results separate from direct prompt-to-command route.

Inspect native document, actual SVG export and PNG/contact sheet at initial and later frames; sample keyframes and midpoints. Check:
- Palette: only allowed ink/neutral/accent colors, including gradient stops, stroke paints, alpha blending, effects and animated color tracks. Ignore the artboard in artwork-fill counts. No unintended default fill.
- Actual style: appropriate use of unfilled regions, sparse accent placement, grayscale shading present when requested, no chromatic leakage. Raster and off-palette effects fail the constrained style test.
- Visibility: no unintended hidden lines showing through unfilled shapes; editable groups and object IDs remain stable across edits.
- Quality: readable silhouette, plausible shading, no unintended extra borders around shading-only patches, no overcomplicated geometry; no requirement that every shade patch have a stroke.
- Reproducibility: record each first-pass result and whether one targeted repair prompt resolves it. Keep failures and timings, do not report only the best render.

Decision gate (proposed): prefer prompt-only if at least 90% of initial + follow-up cases per mode are first-pass palette/structure compliant, no recurring visual or identity failure, and remaining cases recover with one repair. With only 9 cases per mode/arm, report exact counts (9/9 required to meet 90%); do not claim statistical certainty. Expand failing cases and compare models if needed. If natural prompts fail but explicit contracts pass, implement the thin selector below; if explicit prompts fail, add bounded validation/repair before accepting output. A palette pass is not an art-quality pass.

## Conditional UI switch (if prompt-only is unreliable)

One optional Style selector in the generation UI, separate from playback/flipbook controls:

- Auto / prompt (default; existing behavior)
- Strokes only
- Strokes + accent
- Strokes + shades
- Strokes + shades + accent

Show a simple accent color picker only for the two accent modes. No shade editor, style graph, per-object material system, new rendering backend, or raster filter in the first iteration. Paper fills only as knockouts ([Occlusion](#occlusion)); any other white fill fails the check (`paperFill`). Keep a project-scoped generation preference so subsequent prompts inherit the chosen mode and accent; old documents default to Auto. Use the existing generation request/settings surface when introduced; avoid speculative document-format changes until a persistence need exists. Manual vector editing remains unrestricted, and existing artwork is not silently recolored when a preset changes.

Implementation order:
1. Compile each preset to an explicit generation instruction/palette contract. Keep semantic choice (where to shade, what to accent, which lines are visible) with the model.
2. If the experiment warrants it, validate candidate scene/commands against allowed paint roles before committing, including color keyframes and imported SVG normalized paint. For the first implementation use explicit finite swatches (neutral grays and derived accent variants) and ink; do not infer paint roles from arbitrary imported colors. Preserve transparent/no-paint distinctions. Reject or ask the agent to repair unexpected paint, rather than silently recoloring existing objects. A bounded repair then clear failure is sufficient.
3. Where the generation harness exists, share the setting and constraints across direct commands, SVG import, initial frame and follow-up edits. If a core command is necessary, add it to the common command registry first (see CLAUDE.md), then expose it to UI/CLI/MCP.
4. Add unit tests for allowed palette/no-fill, defaults, unsupported effects, keyframe color leakage, and regression fixtures; render real previews/contact sheets and check SVG/Lottie outputs. Preserve undo, IDs, groups, animation tracks and legacy full-color behavior.

Do not implement strokes-only by stripping all fills from a finished colored scene. It makes hidden lines visible, removes silhouettes that were originally fill-only, and can destroy shading geometry. Instead generate visible contour segments, or keep occlusion with paper knockouts on opaque paper ([Occlusion](#occlusion)). No automatic universal style conversion in this scope. Flat gray/accent fill-only patches are legitimate; true line-art objects should retain editable strokes, not become outlined blobs.

## Occlusion

The model does not follow the hidden-line sentence of the contract
([results](../experiments/ink-style/RESULTS.md#product-selector)), so unfilled shapes in front show the lines behind
them. `style.knockout` (`packages/core/src/knockout.ts`) fills such shapes with the paper colour (the artboard
background, which must be opaque); in an ink style the agent runs it after every kept plan, inside the plan's
atomic apply and undo step, over the whole scene, or with a selection scope over the scope and the plan's new nodes
only, so no other existing node changes (`SessionConfig.knockouts`, default on; [Ink
style](../experiments/stage0/README.md#ink-style)). Without a scope the pass also fills older shapes the plan did not
touch, which can surprise a user who drew them see-through on purpose; it is kept because the follow-ups that most
need it are edits that move other shapes in front of old ones. The model is not asked to make knockouts and is not
allowed the command.

Selection, at 25 even samples of the active clip from t = 0 to its end (t = 0 alone without one), in world
coordinates:

- Candidates: drawn leaves with an inside (a rect, ellipse, polygon or star, or a path with a closed contour of 3 or
  more points; a closed two-point path is a line), a visible stroke, no visible fill and no trim. Skipped: a locked
  shape or one in a locked group, a track on the shape's fill, stroke, trim, opacity or visibility, or an opacity or
  visibility track on any group above it.
- Lines: a leaf's visible stroke, or the edge of its visible fill on a closed shape when the fill is not paper. A
  leaf that paints neither, a text and an image have no lines.
- A candidate is knocked out when, at some sample where it draws at full opacity, a line of another object painted
  earlier shows through its inside: a point of that line (trim applied, sampled every world unit) lies inside the
  candidate's fill region (its fill rule), farther from the candidate's outline than the two strokes' half widths
  together (so a line grazing the rim under its stroke does not count), inside both leaves' clip masks, and not
  under an opaque, non-paper fill painted between the two.
- Its own object: the group the candidate is in, with that group's nested groups. A candidate through which a line
  of its own object shows at any sample is never knocked out: it is a frame around its own parts (a bicycle frame
  around its wheels' arcs, a head outline drawn after its eyes, a window frame after its panes), which a paper fill
  would erase. A shape at the top level or directly in the camera group is an object alone.
- Bounds: over 2000 shapes, or past 3 s, the pass fills nothing and says why (`skipped`); the agent then keeps the
  plan unfilled.
- Not removed: a knockout stays when a later edit moves things apart; it then draws paper over paper, or over a fill.

Paint role: a solid fill of exactly the paper swatch on a shape with an inside and a visible stroke is a `knockout`
(`checkPaintRoles`), allowed in every ink style. The role does not check who wrote the fill or whether it hides
anything, so a paper fill the model writes on a closed stroked shape passes too, although the contract still says
no white fills: a stroked white rect the size of the artboard, drawn late, passes the paint check and hides
everything drawn before it. Paper on any other shape (no stroke, a line, a text), or a near-paper colour, still fails
(`paperFill`, `offPalette`). Knockouts are ordinary fills, so every renderer and export draws them.

A knockout hides everything inside its shape, fills included: in the shade and accent modes a wheel over a grey
building or ground is drawn white, not see-through to the grey.

Limits: two wheels of one bicycle can differ when only one has a line through it; a frame whose polygon holds its
own wheels' arcs keeps showing other objects' lines. The own object is only as good as the model's grouping:

- A wheel nested in its own subgroup of the bicycle (`Bicycle > Wheels > Wheel`) has only the subgroup as its
  object, so the bicycle's frame behind it counts as another object's lines and is knocked out with the rest.
- A scene the model wraps in one group (all its shapes in `Scene`, outside the camera group) is one object, so no
  shape directly in that group is ever knocked out. Treating such a wrapper like the camera group changed no
  result on the measured data and would erase parts where the wrapper is the one object drawn (the robot cases
  wrap everything in `Robot Head`), so it is not done.
- An arm drawn directly in the same group as the torso it overlaps is the same object, so it never hides the
  torso's lines (in a nested arm group it does).

## Completion

A local agent should run experiment B before committing production UI behavior and append the actual results to this document or a linked report. The initial PR is documentation only; do not add a new dependency or change the renderer on the basis of this proposal.
