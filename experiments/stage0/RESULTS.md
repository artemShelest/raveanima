# Stage 0 results: local models on the cat fixture

Measured 2026-12-04 on the environment in [README.md#baseline](README.md#baseline), harness at commit `d5cca39`,
fixture [`fixtures/cat.json`](fixtures/cat.json) unchanged, [default options](README.md#run) unless the mode says
otherwise. Evidence per run is in [`results/<run>/`](results/): `trace.json`, per-step `.anima`, `.png` and
`-sheet.png`, and `final.*`. The system prompt had the same size (8 284 chars) in every run and is stored once as
[`results/system-prompt.txt`](results/system-prompt.txt).

## Run matrix

Cell: outcome, attempts, rejected-attempt error stage. Model time is the sum of request latencies, including the
one-off model load (in brackets). No attempt came near the context limit (largest prompt + output: 11 100 tokens).

| Run | Model | Mode | Step 1 scene | Step 2 wag | Step 3 slower | Step 4 head | Model time | Tokens out |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `gemma4-31b` | gemma4:31b-it-q4_K_M | plain | ok 1 | ok 1 | ok 1 | ok 1 | 77 s (47 s) | 1 312 |
| `qwen3.8-27b` | qwen3.8:27b | plain | ok 1 | ok 2 (validate) | ok 1 | ok 1 | 73 s (41 s) | 2 758 |
| `qwen3.8-27b-repeat` | qwen3.8:27b | plain, same settings again | ok 1 | ok 2 (validate) | ok 1 | ok 1 | 40 s (0 s) | 3 725 |
| `qwen3-coder-30b` | qwen3-coder:30b-a3b-q4_K_M | plain | ok 1 | ok 2 (execute) | ok 1 | ok 1 | 68 s (43 s) | 4 290 |
| `qwen3.5-9b` | qwen3.5:9b | plain | **failed 3** (execute ×3) | ok 1 | ok 1 | ok 1 | 130 s (17 s) | 12 474 |
| `qwen3.8-27b-vision` | qwen3.8:27b | `--vision` | ok 1 | ok 1 | ok 1 | ok 1 | 31 s (5 s) | 2 260 |
| `gemma4-31b-vision` | gemma4:31b-it-q4_K_M | `--vision` | ok 1 | ok 1 | ok 1 | ok 1 | 69 s (49 s) | 1 162 |
| `qwen3.8-27b-think` | qwen3.8:27b | `--think` | ok 2 (parse: cut off) | ok 1 | ok 1 | ok 1 | 170 s (24 s) | 12 944 |

"ok" means the plan executed; it says nothing about whether the result matches the request. Judged against the
request from the renders, contact sheets and `.anima` key values:

| Run | Step 1: cat in room | Step 2: tail only | Step 3: slower | Step 4: head toward window |
| --- | --- | --- | --- | --- |
| `gemma4-31b` | yes, minimal (no legs); ears/eyes not in a head group | yes | no | no: origin only, head jumps 45 px |
| `qwen3.8-27b` | yes, best with repeat; head group, legs, rug | yes | no | partly: 18° head tilt, but `anim.new` made it the active clip, so the wag no longer plays |
| `qwen3.8-27b-repeat` | yes, best; adds plant, whiskers | yes | no | no: rest-pose edit hidden by the track |
| `qwen3-coder-30b` | partly: red window, floating legs, not sitting | yes, duplicate track in a second clip | no | no: parts rotate/slide apart; new clip active |
| `qwen3.5-9b` | no scene | rebuilt a red blob, tail off-canvas | no: 360° spin | no: constant tilt |
| `qwen3.8-27b-vision` | yes, no legs | yes | no | no: head swings about canvas origin |
| `gemma4-31b-vision` | yes, as plain | jittery merged keys | no | no: same as plain |
| `qwen3.8-27b-think` | yes, but tail off-canvas | invisible tail | no | no: head flies off-canvas; new clip active |

Every run ended with `final.reopenedEqual: true`, and `final.svg` rasterized with ffmpeg's librsvg decoder matches
`final.png` (PSNR 58-65 dB, antialiasing only; `rsvg-convert` and ImageMagick are not installed).

## What worked

- **Direct command generation builds a recognizable scene.** Every run with a model of 27B or more produced a recognizable cat in
  a room with a window (7 of 7, first attempt in 6), from 15-35 named native nodes in one atomic plan, in 16-33 s
  of inference once loaded (109 s with `--think`). Best: `results/qwen3.8-27b/1.png`, `results/qwen3.8-27b-repeat/1.png`.
- **Persistent, editable objects.** Across the 21 later steps that had a scene to edit, no node was removed or recreated (`steps[].diff.nodes.removed`
  is empty everywhere); edits referenced existing ids, and step 2 touched only tail tracks in every run with a scene.
- **The plan boundary and retries do their job.** Rejected plans rolled back cleanly; error feedback fixed an unbound
  `$n15` ref (`results/qwen3-coder-30b/trace.json`, step 2) and an empty plan (`results/qwen3.8-27b/trace.json`,
  step 2) on the next attempt.
- **Pivots on paths are understood.** Tails drawn from local `(0,0)` with the default origin rotate about their base
  (`results/qwen3.8-27b/3-sheet.png`).

## What failed and why

- **"Slower" never made the wag slower (0 of 8).** Six runs only raised `anim.update` duration; the keys stayed put,
  so the wag plays at the old speed and then holds. The thinking trace states the intent: "increase the duration ...
  making it half as fast" (`results/qwen3.8-27b-think/trace.json`, step 3). The model's plan was sensible; the engine
  has no retime operation and `anim.update`'s description does not say keys keep their times. `keyframe.move` was
  available and the key times were in `doc.inspect`, so the missing key values were not the binding limit here.
  `gemma4-31b` also added a key; `qwen3.5-9b` deleted every key and keyed a 360° spin.
- **Pivots on groups and origin edits break the composition (step 4: head transform right in 1 of 8, and that run
  lost the wag).** `doc.inspect` gives world
  bounds only, never local transform or origin, and origin semantics move the shape: setting `originY` without
  changing `y` moved Gemma's head up 45 px (`results/gemma4-31b/final.png`). Groups created at `(0,0)` with
  absolute-coordinate children pivot at the canvas corner, so rotating the head group swings it off the body
  (`results/qwen3.8-27b-vision/4-sheet.png`, `results/qwen3.8-27b-think/4-sheet.png`). `qwen3-coder-30b` keyed eye
  `transform.x` from world bounds, so parts jump at t = 0.
- **Silent no-ops.** `node.update` rotation on a property that already has a track changes nothing on playback
  (`results/qwen3.8-27b-repeat`, step 4; `4.png` is byte-identical to `3.png`).
- **Engine defaults surprise the model.** A rect given only a stroke gets the default red fill and hides the glass
  behind it; shapes are centred on `x/y`, so a full-size rect at `(0,0)` covers a quarter of the canvas
  (`results/qwen3-coder-30b/1.png`). Paths with absolute points plus a transform, or with no transform, land
  off-canvas (`results/qwen3.5-9b`, `results/qwen3.8-27b-think`).
- **A new clip hides the old one.** `anim.new` makes the new animation active, and a document plays only its active
  animation. Three runs answered step 4 with a new `HeadTurn` clip, so the tail wag stopped playing although its
  clip is still saved (`results/qwen3.8-27b/final.anima`: `activeAnimation` `a30`, `TailWag` `a29` idle;
  `4-sheet.png` shows a still tail). Nothing in the command descriptions says a document plays only its active clip.
- **Unrequested animation.** 5 of 7 step-1 plans also created an idle animation, so step 2 edited or duplicated it
  (`qwen3-coder-30b` ends with two animations keying the same tail).
- **`qwen3.5:9b` cannot do step 1.** It fixed its first error, then used `node.add` with animation params, and
  attempt 3 failed at the same step with the same error as attempt 2 (temperature 0). The scene stays empty, so step 2 drew a new crude cat.
- **Not reproducible bit for bit.** The same settings gave a different plan from step 1 on
  (`qwen3.8-27b` vs `qwen3.8-27b-repeat`: 28 vs 35 nodes, different step-4 strategy). The failure patterns repeated
  (empty plan on step 2 attempt 1, duration-only step 3). Single runs are samples, not measurements.

## Modes

- **Vision** (`--vision`): no visible gain. At step 1 the preview is the empty artboard; later previews show the
  state before the plan, never its result, so the model did not see the broken head pivot it was about to animate.
- **Thinking** (`--think`): 146 s of inference against 32-40 s for plain `qwen3.8:27b` (load excluded); step 1 attempt 1 hit the 8 192-token cap (thinking plus a long plan) and was cut off. No
  quality gain: the best scene but an off-canvas tail and the same pivot and retime failures. Not recommended.
- **Model choice**: `qwen3.8:27b` drew the best scenes and the only usable head transform (in one of its two plain
  runs; single runs are samples).
  `gemma4:31b-it-q4_K_M` had the cleanest format record (8 of 8 first attempts) but the weakest structure.

## Manual corrections a user would need

Per run, to reach the four requests: re-time the wag keys (all runs); set the head pivot at the neck without moving
it, or group head parts with a pivot (all but `qwen3.8-27b`); merge the head turn into the wag clip or re-select it
(`qwen3.8-27b`, `qwen3-coder-30b`, `qwen3.8-27b-think`); remove the unrequested idle animation or merge duplicate
tracks (5 runs); move the tail on-canvas (`qwen3.8-27b-think`); fix the window fill (`qwen3-coder-30b`).

## Missing engine functionality hit

1. A retime: scale key times with the animation duration (`anim.update` option or a separate command).
2. A pivot setter that keeps the world position, and groups whose pivot defaults to their content, not `(0,0)`.
3. `doc.inspect` without local transform, origin or key values; `node.get` exists but is outside the allowlist and
   a one-shot plan cannot read anyway.
4. No warning when a rest-pose edit targets an animated property.
5. No signal that `anim.new` stops the current clip from playing. `doc.inspect` flags the active clip, but nothing
   says a document plays only one.

## Not tested

Other fixtures; more than one sample per configuration (except the qwen3.8 repeat); `--vision` for `qwen3.5:9b`;
`--think` for Gemma; a post-apply visual self-check; a structured scene-plan compiler; MCP or CLI `command_batch`
instead of the harness plan; the desktop app.

## Recommendation for the next small PR

Fix the engine semantics that caused most wrong-but-valid results, then re-run this fixture unchanged with
`qwen3.8:27b` as the default model (best in this sample; confirm with the re-run), three samples, no vision or
thinking:

1. **Retime**: `anim.update` gets a way to scale key times with the new duration, and its description says what
   happens to keys either way.
2. **Pivot without jump**: a command (or `node.update` option) that sets `originX/Y` while compensating `x/y`, and
   `doc.inspect` reporting each node's local `x, y, rotation, originX, originY`, plus key values per track.
3. **Clip awareness**: `doc.inspect` already marks the active animation; `anim.new`'s description and the harness
   rules should say that a new clip replaces the playing one, so added motion goes into the active clip.

Direct command generation with constrained JSON, the allowlist and `$ref` plans was not shown to need a structured
scene-plan compiler for scene creation in this sample, but the two were not compared. A core `batch` with refs and
a visual self-check loop stay candidates once the semantics above no longer produce wrong-but-valid plans.
RaveAnima is a viable foundation: ids, rollback of rejected plans, save/reopen and SVG/PNG export held in every run;
the failures sit in a few command semantics an agent cannot see.
