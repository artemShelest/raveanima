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

PR #4 added items 1, 3 and 5 and the pivot setter of item 2: see [Re-run after core fixes](#re-run-after-core-fixes).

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

Done in PR #4 and harness `e8f4240`; the updated recommendation is in [Re-run after core fixes](#re-run-after-core-fixes).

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

## Re-run after core fixes

Measured 2026-12-04, harness at `e8f4240`, same environment and unchanged fixture. Since the runs above:

- Core ([PR #4](https://github.com/artemShelest/raveanima/pull/4)): `anim.update` takes `scaleKeys`, `node.setPivot`
  moves a pivot without moving the node, `doc.inspect` adds each node's local `transform` and each track's key
  `values`, and `anim.new` says a document plays only its active clip.
- Harness: `node.setPivot` is allowlisted; the rules send joints to `node.setPivot`, speed changes to `anim.update`
  with `scaleKeys:true`, and new motion into the active clip; the plan schema has `minItems: 1`; each step also
  writes `<step>-even.png` over the whole clip. System prompt 9 547 chars, stored once as
  [`results/system-prompt-rerun.txt`](results/system-prompt-rerun.txt).

`qwen3.8:27b`, plain, default options, seeds 42, 43 and 44 (`results/rerun-qwen3.8-27b-s4{2,3,4}/`). The three runs
are byte-identical (replies, documents, renders): at temperature 0 the seed changes nothing, so they are one sample,
listed once below as `t0`. For variation, three more runs used `--temperature 0.7` with the same seeds
(`results/rerun-qwen3.8-27b-t0.7-s4{2,3,4}/`). All 24 steps were accepted on the first attempt (no empty
plan), model time was 30-52 s per run, the largest prompt + output 7 047 tokens, and every run ended with
`final.reopenedEqual: true`. No step after step 1 called `anim.new`: each final document has one clip, it is active,
and it holds the tail and head tracks. Step 2 touched only the tail (and in `t0.7-s44` the clip duration) and step 4 only the head (`steps[].diff`).

| Run | Step 1: cat in room | Step 2: tail only | Step 3: slower | Step 4: head toward window |
| --- | --- | --- | --- | --- |
| `t0` (s42 = s43 = s44) | yes, window, no rug; plus an unrequested idle clip (tail sway 0-18° over 4 s, head bob, breathing) | no: only `node.setPivot` on the tail, moving its pivot 60 px off the base; the step-1 sway is unchanged | yes: `scaleKeys` 4 → 6 s | partly: neck pivot (set in step 1), +14° toward the window, wag still plays; the idle head key (-4° at 3 s) stays, so the head swings back past neutral mid-hold |
| `t0.7-s42` | yes, best: rug, plant, lamp, window with sun; plus idle clip with blink and float | no: only `node.setPivot`, to the tail's joint (correct); the step-1 sway is unchanged | yes: 4 → 6 s | partly: `setPivot` at the neck, +14° toward the window; leftover idle key (4° at 3 s) dips it mid-hold |
| `t0.7-s43` | partly: the window is a blank pale rect and the tail hides behind the body; plus idle clip | yes: ±25° over 4 s, replacing the idle keys | yes: 4 → 8 s | partly: `setPivot` at the neck, -18° toward the window (left); leftover idle key (4° at 4 s) reverses it mid-hold |
| `t0.7-s44` | no room: `Room` group at (640, 360) with absolute-coordinate children puts floor, window and plant off-canvas; plus idle clip | partly: ±10° every 0.4 s, merged with the idle keys (18° at 1.5 s, 0° at 3 s), last key at 3.2 s past the 3 s clip | yes: 3.2 → 4.8 s | partly: `setPivot` at the neck, +16° toward the off-canvas window; merged idle keys snap it 6° → 16° in 0.15 s |

The `-even.png` sheets show no hold after the last key in any run: scaled keys end at the clip end.

### Against the plain `qwen3.8-27b` Stage 0 runs

- **Slower: fixed.** 0 of 2 before, 4 of 4 samples now; every step 3 was `anim.update {duration, scaleKeys:true}`.
- **Clip: fixed.** `qwen3.8-27b` answered step 4 with a new clip that stopped the wag; now the wag plays in every final.
- **Head pivot: better, not done.** 1 of 2 usable head transforms before; now all 4 samples turn the head toward the
  window about a neck pivot set with `node.setPivot`, but none turns and holds cleanly (next section).
- **Format: better.** Both Stage 0 runs sent an empty plan at step 2; none did now. The prompt changed too, so this
  does not isolate `minItems`.
- **Step 2: worse.** Both Stage 0 runs keyed a wag; now 2 of 4 samples only moved the tail pivot.
- **Unrequested idle clip at step 1:** 1 of 2 before, 4 of 4 now.
- **Reproducibility:** `qwen3.8-27b` and `-repeat` differed at the same settings; the three temperature-0 runs here
  did not.

### Still failing and why

- **The step-1 idle clip drives the other failures.** The rule "Create an animation with anim.new only when none
  exists" reads as permission at step 1, when none exists. With the tail already swaying, two samples treated
  "wag" as done and only re-pivoted (`results/rerun-qwen3.8-27b-s42/trace.json`,
  `results/rerun-qwen3.8-27b-t0.7-s42/trace.json`, step 2).
- **New keys merge into old tracks.** `keyframe.set` adds or replaces one key and keeps the rest. No sample deleted
  the idle keys before keying a new motion on the same property, although `doc.inspect` now lists their times and
  values; every step 4 left a stray head key (all four `trace.json`, step 4; `results/rerun-qwen3.8-27b-t0.7-s44`
  steps 2 and 4 also merge the wag). The `-sheet.png` frames show the mid-hold reversal.
- **Path pivots are misdescribed.** The guide and the rules say local `(0,0)` is the shape centre; for a path it is
  the origin of its points, here the tail base. The `t0` sample moved the tail pivot to `(-45, 40)`, the base
  measured from the bounding-box centre, which is 60 px off; the body hides it.
- **Group placement** (Stage 0, unchanged): a group placed away from `(0,0)` with absolute-coordinate children
  (`results/rerun-qwen3.8-27b-t0.7-s44/1.png`).

### Updated recommendation

Items 1-3 done in `e48c818`; results and the next recommendation are in
[Re-run after wording fixes](#re-run-after-wording-fixes).

The PR #4 fixes worked where they applied: retime and clip handling are now right in every sample, and the head turns
about a sensible pivot. The next small PR is again rules and guide text, then a re-run at temperature 0.7 with three
or more seeds:

1. Rules: create an animation only when the request asks for motion.
2. Rules: to replace a motion, clear the property's old keys (`track.delete`) before keying the new one. If samples
   still merge, add a core command that sets a track's keys in one call.
3. Guide and rules: a path's local `(0,0)` is the origin of its points, not its centre.

Group pivots defaulting to their content (item 2 of the Stage 0 list) stay open. Not tested: other models, vision
and thinking with the new commands, more than three distinct samples, and which change (core or rules) caused each
improvement.

## Re-run after wording fixes

Measured 2026-12-04, commit `e48c818`, same environment and unchanged fixture. Changes since
[Re-run after core fixes](#re-run-after-core-fixes), text only (no new commands):

- Rules: animate only what the request asks to move, no idle or ambient motion; `keyframe.set` keeps a track's
  other keys, so to replace or redo motion on a property `track.delete` its track first.
- Rules and guide: local `(0,0)` is the centre of a rect, ellipse, polygon, star, text or image, the origin of a
  path's point coordinates, and the origin of a group's children's coordinates (checked against `localMatrix`,
  `shapeContour`, `textLayout` and image drawing in `packages/core/src`). System prompt 10 123 chars,
  [`results/system-prompt-wording.txt`](results/system-prompt-wording.txt).

`qwen3.8:27b`, plain, `--temperature 0.7`, seeds 42-45 (`results/wording-qwen3.8-27b-t0.7-s4{2,3,4,5}/`). The prompt
changed, so equal seeds do not pair these with the earlier `t0.7` samples. All 16 steps were accepted on the first
attempt, model time was 16-52 s per run, the largest prompt + output 6 877 tokens, and every run ended with
`final.reopenedEqual: true`. Every final has one active clip, created by `anim.new` at step 2, holding the tail and
head tracks. Step 2 touched only the tail, step 3 only the clip duration, step 4 only the head (`steps[].diff`).

| Run | Step 1: cat in room | Step 2: tail only | Step 3: slower | Step 4: head toward window |
| --- | --- | --- | --- | --- |
| `s42` | yes: window, rug, plant, picture; no animation | yes: `setPivot` at the path's first point (the base), ±18° | yes: `scaleKeys` 1.2 → 2.4 s | partly: +24° toward the window by 0.8 s, held to the clip end, then snaps to 0 at the loop restart; no pivot set, so it turns about the face centre |
| `s43` | partly: window with curtain, floor, no furniture; no animation | yes: ±12°, but `setPivot (0, 62)` puts the pivot 62 px below the tail's base (its first point is `(0,0)`) | yes: 1 → 2 s | partly: `setPivot` at the chin in the head group's (absolute) child coords, +15° toward the window, held, snaps back at the loop restart |
| `s44` | no: blank frame, `Room` and `Cat` groups placed away from `(0,0)` with absolute-coordinate children push everything off-canvas; no animation | yes: ±18° about the base (pivot set at step 1) | yes: 2 → 4 s | partly: `track.delete` (no head track existed), +12° toward the off-canvas window, holds 1.5-3 s, turns back by 4 s; turns about the face centre |
| `s45` | no: a cat only, no room or window; no animation | yes: ±25° about the base (pivot set at step 1) | yes: 2 → 4 s | no window to turn toward: +25°, held, snaps back at the loop restart; turns about the head centre |

### Against the previous `t0.7` samples

| Criterion | Before (3) | Now (4) |
| --- | --- | --- |
| Step 1 room with a window | 1 yes, 1 partly | 1 yes, 1 partly |
| Step 1 without animation | 0 | 4 |
| Step 2 tail-only wag that plays | 1 (+1 partly) | 4 |
| Step 3 `scaleKeys` | 3 | 4 |
| Step 4 toward the window | 3 | 3 |
| Step 4 about a neck pivot (`setPivot`) | 3 | 1 |
| Step 4 without a mid-hold reversal | 0 | 4 |
| Step 4 wag still plays, nothing else moved | 3 | 4 |
| `track.delete` used | 0 | 1 (no-op) |
| `reopenedEqual` | 3 | 4 |

- **Idle clip: fixed.** No sample animated at step 1, so step 2 always keyed a real wag and no head track existed
  for step 4 to merge into; the stray-key reversal is gone for that reason.
- **`track.delete`: not exercised.** Only `s44` used it, on a property with no track. The fixture never asks to
  replace existing motion, so the new rule is untested where it matters.
- **Path pivots: 3 of 4 tails** pivot at their first point, the base; `s43` is 62 px off
  (`results/wording-qwen3.8-27b-t0.7-s43/trace.json`, step 2).
- **Head pivot: worse.** 3 of 3 before set a neck pivot at step 4; now only `s43` did. The others rotate the head
  group about its origin, which here is the face centre (`s42`, `s44`, `s45` `trace.json`, step 4). The wording that
  changed was the local-coordinates text; whether it, the absence of the idle clip, or sampling caused this is not
  isolated.

### Still failing and why

- **Step 1 layout** (unchanged since Stage 0): `s44` renders blank because its groups sit at `(640, 360)` and
  `(500, 540)` with children in artboard coordinates (`results/wording-qwen3.8-27b-t0.7-s44/1.png`); `s45` draws no
  room at all (`results/wording-qwen3.8-27b-t0.7-s45/1.png`). Nothing tells the model its scene is off-canvas.
- **Turn-and-hold inside a looping clip.** The head turn lives in the wag clip, which loops, so it snaps back to
  rest at every loop restart (`-even.png` last frame of `s42`, `s43`, `s45`); `s44` hides the snap by turning back.
  One active clip cannot hold a one-shot pose while another track loops.
- **Head pivot not set** in 3 of 4 samples (above).

### Recommendation

Item 3 decided: a cartoon is a linear shot (`track.repeat` in `abf0721`); results and the next recommendation are in
[Re-run as a linear shot](#re-run-as-a-linear-shot).

The wording fixed what it targeted: no idle clip, a tail-only wag in every sample, and no stray keys. Next:

1. Harness: after applying a plan, report nodes whose bounds lie entirely outside the artboard back to the model as
   a correction, the cheapest check for the most damaging remaining failure.
2. Fixture: add a step that redoes existing motion (for example "wag the tail wider") so `track.delete` is tested,
   and a rule or `doc.inspect` hint that shows a rotated part's pivot relative to its bounds.
3. Owner decision before any engine work: how a held pose coexists with a looping motion (non-looping tracks, a hold
   at the clip end, or layered clips via the state machine).

Not tested: other models, vision and thinking, temperature 0, more than four samples, a fixture that replaces
existing motion, and which wording line caused each change.

## Re-run as a linear shot

Measured 2026-12-04, harness commit `c222abf`, same environment and unchanged fixture. Owner decision: a cartoon is
a linear shot, a clip with `loop: "none"` and a shot length, in which one-off poses hold their last value and
ongoing motion is keyed for one cycle and continued with `track.repeat`. Changes since
[Re-run after wording fixes](#re-run-after-wording-fixes):

- Core (`abf0721`): `track.repeat {nodeId, prop, animation?, until?, mode?}` copies a track's keys end to end up to
  `until` (default and at most the clip duration). `anim.new` still defaults to `loop: "loop"`.
- Harness: `track.repeat` is allowlisted. Rules: the first animation is `anim.new {"loop":"none","duration":6}`
  (`anim.preset` would create a looping clip); ongoing motion is one cycle whose last value equals its first, then
  `track.repeat` to the shot end; one-off motion is keyed once and holds; to retime one ongoing motion,
  `track.delete` it, key a longer or shorter cycle and repeat it, with `anim.update scaleKeys` only for the whole
  shot; a group is placed with x/y and its children drawn around `(0,0)`, or left at `(0,0)` with children in
  artboard coordinates, never both. System prompt 11 714 chars,
  [`results/system-prompt-shot.txt`](results/system-prompt-shot.txt).

`qwen3.8:27b`, plain, `--temperature 0.7`, seeds 42-45 (`results/shot-qwen3.8-27b-t0.7-s4{2,3,4,5}/`). The prompt
changed, so equal seeds do not pair these with earlier samples. 15 of 16 steps were accepted on the first attempt
(`s43` step 3 on the third), model time was 25-50 s per run, the largest prompt + output 7 647 tokens, and every
run ended with `final.reopenedEqual: true`. Every final has one clip, active, `loop: "none"`, created by `anim.new`
at step 2 with duration 6. Step 2 touched only the tail, step 3 only the tail track (and in `s45` the clip
duration), step 4 only the head (`steps[].diff`).

| Run | Step 1: cat in room | Step 2: tail wag to the shot end | Step 3: slower | Step 4: head toward window, holds |
| --- | --- | --- | --- | --- |
| `s42` | yes: wall, floor, rug, plant, window with sun; groups at `(0,0)`, children in artboard coords | yes: 0.8 s cycle (-20° to -5°), `track.repeat` to 6 s, pivot near the ellipse's base end | yes: `track.delete`, 2 s cycle, `track.repeat` to 6 s | no: head group sits at `(0,0)` with artboard-coordinate children and no pivot set, so -18° (plus x -12) swings it about the artboard's top-left; the head leaves the body by 0.9 s and holds there to 6 s |
| `s43` | yes: wall, floor, rug, window; groups at `(0,0)` | yes: 1 s cycle ±10°, `track.repeat` to 6 s; `setPivot` 90 px above the tail's base | yes, after two rejections: keyed one 6 s cycle, then `track.repeat` failed ("until 6 must be after the last key"); the accepted plan keys 0, 2, 4 and 5.9 s by hand (4 s cycle) and the repeat adds nothing | yes: `setPivot` at the neck, +22° toward the window from 1.2 to 2.6 s, held to 6 s |
| `s44` | yes: wall, floor, rug, window with sun; groups placed with x/y, children around `(0,0)` | yes: 1 s cycle 0-18°, `track.repeat` to 6 s; `setPivot` 40 px below the base | yes: `track.delete`, 2 s cycle, `track.repeat` to 6 s | partly: -12° about the face centre plus 10 px toward the window by 1.5 s, held to 6 s; reads as a tilt, not a clear turn |
| `s45` | partly: window, floor and trim only; groups placed with x/y | yes: 1.5 s cycle 0-22°, `track.repeat` to 6 s; `setPivot` at `(37, 61)`, off the base at `(0,0)` | partly: `anim.update {duration:12, scaleKeys:true}`: the wag is half speed, but the shot doubles to 12 s | yes: +12° about the face centre toward the window by 1.2 s, held to 12 s |

### Against the previous four samples

| Criterion | Wording (4) | Linear shot (4) |
| --- | --- | --- |
| Step 1 room with a window | 1 yes, 1 partly | 3 yes, 1 partly |
| Step 1 on canvas | 3 | 4 |
| Step 1 without animation | 4 | 4 |
| Clip `loop: "none"` | 0 | 4 |
| Step 2 tail-only wag that plays to the shot end | 4 (looping) | 4, all with `track.repeat` |
| Step 2 tail pivot at the base | 3 | 1 |
| Step 3 slower, only the tail retimed | 4 (`scaleKeys`; only the tail existed) | 3 by rebuilding the track; 1 `scaleKeys` |
| Step 4 toward the window | 3 | 2 yes, 1 partly, 1 detached |
| Step 4 about a neck pivot (`setPivot`) | 1 | 1 |
| Step 4 head stays on the body | 4 | 3 |
| Step 4 holds to the end of the shot | 0 | 4 |
| Step 4 wag still plays, nothing else moved | 4 | 4 |
| `track.delete` used on an existing track | 0 | 3 |
| Steps needing a retry | 0 | 1 |
| `reopenedEqual` | 4 | 4 |

- **Turn-and-hold: fixed.** Every step 4 key ends before the shot end and the `-even.png` last frame shows the
  turned head; no snap-back, because nothing loops.
- **Ongoing motion across the shot: works.** All four step 2 plans keyed one cycle and called `track.repeat`
  with `until: 6`; keys reach 6 s in every sample.
- **Retiming one track: mostly works.** Three of four step 3 plans used `track.delete`, a longer cycle and
  `track.repeat`, the first real use of `track.delete`. `s45` used `scaleKeys`, against the rule; with only the
  tail animated it changed nothing else, but the shot became 12 s.
- **Step 1 layout: better.** No sample placed a group away from `(0,0)` with artboard-coordinate children; two
  used each convention. Whether the new sentence caused this is not isolated (four samples).

### Still failing and why

- **Group pivot at the artboard origin.** The rule's second option (group at `(0,0)`, children in artboard
  coordinates) leaves the group's pivot at the artboard's top-left. `s42` rotated such a head without
  `node.setPivot` and the head flew off the body (`results/shot-qwen3.8-27b-t0.7-s42/4-even.png`, trace step 4).
  The existing pivot rule says to set one; the model skipped it.
- **Pivots: worse.** Head: only `s43` set a neck pivot (1 of 4, as before). Tail: 3 of 4 pivots are 40-90 px off
  the base (`s43`, `s44`, `s45` trace step 2), against 1 of 4 in the previous samples; the body mostly hides it.
  Nothing in the plan or the scene summary shows where a pivot lands on the drawing.
- **A cycle that fills the shot.** `track.repeat` errors when the keys already reach `until`. `s43` step 3 keyed a
  6 s cycle, got that error twice, and worked around it with a key at 5.9 s
  (`results/shot-qwen3.8-27b-t0.7-s43/trace.json`, step 3 attempts).
- **`scaleKeys` for one motion** in `s45` (trace step 3) despite the rule.

### Recommendation

The linear shot fixed what it targeted: every head turn holds while the wag continues to the shot end. What
fails now is mostly pivots. Next:

1. Harness: after applying a plan, report back as a correction any node that is off-canvas, and any node whose
   animated rotation or scale has its pivot outside the node's own bounds (`s42` head). Cheaper and more reliable
   than more rule text, which the model already ignores for pivots.
2. Core: `track.repeat` with keys already at or past `until` should be a no-op returning the key count, or its
   error should say the motion already fills the shot and the call can be dropped.
3. Then re-run with the same fixture and seeds; if tail and neck pivots stay wrong, add the pivot position relative
   to the node's bounds to `doc.inspect`.

Not tested: other models, vision and thinking, temperature 0, more than four samples, a fixture with several
one-off moves at different times, and which rule line caused each change.

Items 1 to 3 are done; see [Re-run with scene checks](#re-run-with-scene-checks).

## Re-run with scene checks

Measured 2026-12-04, harness commit `da3b6de`, same environment and unchanged fixture. Changes since
[Re-run as a linear shot](#re-run-as-a-linear-shot):

- Core (`f1c997e`): `track.repeat` adds nothing (`added: 0`) when the keys already reach `until`, instead of
  failing.
- Harness: scene checks after each applied plan, with rollback and a correction message on failure
  ([README.md#apply-and-retry](README.md#apply-and-retry)). Thresholds as implemented: off-canvas means world
  bounds entirely outside the artboard at t = 0 or, once a clip exists, its quarter points (1.5, 3, 4.5, 6 s
  here); a pivot fails when a varying
  rotation or scale track's pivot is outside the node's world bounds grown by max(8 px, 10% of the larger side).
  Rules unchanged; the system prompt differs from the previous one only in the `track.repeat` description
  (11 777 chars, [`results/system-prompt-checks.txt`](results/system-prompt-checks.txt)).

Before the live runs, the checks were replayed on the accepted plans of the previous four samples. As revised after
review (every shown node checked, only issues a plan introduces reported; pivot measured in the part's
untransformed local coords; off-canvas only when a node is off the artboard at every sampled time), they flag the `s42` head (pivot at the artboard corner, more than 600 px away) and the `s44`
and `s45` tails, and nothing else in the 16 steps; the `s43` tail pivot, about 16 px off, now falls within the
margin. The live runs below used the first version of the checks; their accepted plans also pass the revised
checks. The 44-91 px figures below are the live first-attempt pivots.

`qwen3.8:27b`, plain, `--temperature 0.7`, seeds 42-45 (`results/checks-qwen3.8-27b-t0.7-s4{2,3,4,5}/`). Every
step was accepted, 12 of 16 on the first attempt; model time was 36-52 s per run, the largest prompt + output
7 304 tokens, and every run ended with `final.reopenedEqual: true`, one `loop: "none"` 6 s clip created at step 2.
Step 2 changed only the tail, step 3 only the tail track, step 4 only the head (`steps[].diff`); no clip
setting changed after step 2.

| Run | Step 1: cat in room | Step 2: tail wag to the shot end | Step 3: slower | Step 4: head toward window, holds |
| --- | --- | --- | --- | --- |
| `s42` | yes: wall, floor, rug, window with curtains; the tail path lies entirely inside the body and is drawn before it, so it is hidden | partly: check rejected a pivot 90 px below the tail; the retry's pivot passes but sits 30 px from the tip, not at the base (body centre). 1 s cycle ±12°, `track.repeat` to 6 s, invisible | yes: `track.delete`, 4 s cycle, repeat to 6 s | yes: +35° by 1 s about a neck pivot set in step 1, held to 6 s |
| `s43` | yes: wall, floor, window (first attempt failed on an unknown `rotation` prop) | yes: check rejected a pivot 44 px below the tail; retry puts it at the base. 1.75 s damped cycle, repeat to 6 s | yes: `track.delete`, 3.5 s cycle, repeat to 6 s | yes: `setPivot` at the neck, +20° by 1 s, held |
| `s44` | yes: wall, floor, rug, plant, window with a cloud | yes: pivot at the base (set in step 1), 1 s cycle ±18°, repeat to 6 s; no check fired | yes: `track.delete`, 2 s cycle, repeat to 6 s | no: -12° by 1.2 s, -8° at 2 s about the head's centre: tilts away from the window (on the right), held |
| `s45` | partly: wall, floor, baseboard, rug, plant; the window group is drawn before the wall and hidden by it | yes: check rejected a pivot 91 px right of the tail; retry puts it where the tail meets the body. 1 s cycle 0-12°, repeat to 6 s | yes: `track.delete`, 2 s cycle, repeat to 6 s | partly: +25° by 1.5 s about the head's centre, toward the (hidden) window, held |

### Against the linear-shot samples

| Criterion | Linear shot (4) | Scene checks (4) |
| --- | --- | --- |
| Step 1 room with a visible window | 3 yes, 1 partly | 3 yes, 1 partly |
| Step 1 on canvas, without animation | 4, 4 | 4, 4 |
| Clip `loop: "none"` | 4 | 4 |
| Step 2 tail-only wag that plays to the shot end | 4 | 4 (`s42` hidden behind the body) |
| Step 2 tail pivot at the base | 1 | 3 |
| Step 3 slower, only the tail retimed | 3 rebuild, 1 `scaleKeys` | 4 rebuild |
| Step 4 toward the window | 2 yes, 1 partly, 1 detached | 3 yes, 1 away |
| Step 4 about a neck pivot | 1 | 2 |
| Step 4 head stays on the body | 3 | 4 |
| Step 4 holds while the wag continues | 4 | 4 |
| Steps needing a retry | 1 | 4 (3 by checks, 1 execute error) |
| `reopenedEqual` | 4 | 4 |

### Checks

- **Fired** on 3 of 16 steps, all at step 2 on the first attempt, all pivot-outside on the tail (`s42`, `s43`,
  `s45`); off-canvas never fired. Each was a real fault (pivot 44-91 px outside the tail), so no false positives.
- **Corrected**: all three retries passed the checks on the next attempt; no `checkWarnings`. Two put the pivot at
  the base; `s42` put it inside the tail but near the tip, which the check cannot tell from the base.
- **Cost**: one extra model call per fire, 2.8-3.6 s each (9.8 s over the four runs); the checks themselves are
  negligible.
- **Head check not exercised live**: no step 4 plan put the head's pivot outside the head; the two centre pivots
  (`s44`, `s45`) pass by design.

### Still failing and why

- **Hidden parts.** The `s42` tail lies inside the body and is drawn before it; the `s45` window is drawn before
  the wall. Both are on canvas, so no check sees them; the wag in `s42` is keyed but invisible.
- **Pivot at the wrong end.** A pivot anywhere inside the part passes, so the `s42` retry swapped a pivot below
  the tail for one near its tip.
- **Head turns about its centre** when the head group's own origin already lies inside it (`s44`, `s45`); it
  reads as a tilt, not a neck turn.
- **Direction.** `s44` tilted away from the window, although the scene summary gives both positions.

### Recommendation

The checks did what they targeted: every pivot they flagged was wrong and the model fixed it on the next attempt
at about 3 s each, tail pivots at the base went from 1 to 3 of 4, and no head left the body.

Stage 0's [exit gate](../../docs/PRODUCT_VISION.md#0--baseline-and-feasibility-next-implementation-task) is met:
the experiment runs locally from a committed fixture, commit and options in every trace; each final document has
named groups and parts that reopen equal; steps 3 and 4 changed only the tail track and the head; and this
section closes with a recommendation. Not met is quality on every sample: one of four still has a hidden part,
one turns away from the window.

Next, close Stage 0 and start Stage 1 with the harness's plan, apply, check and correct loop as the prompt path.
If another Stage 0 round is wanted first, the cheapest follow-up is a hidden-part check in `checks.ts` (a touched
node whose bounds lie inside an opaque shape drawn after it), on the same correction path.

Not tested: other models, vision and thinking, temperature 0, more than four samples, repeating a seed to
confirm identical output at temperature 0.7, and a head pivot outside the head in a live run.
