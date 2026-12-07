# Experiment B: local Ollama prompt compliance (results)

Spec: [docs/INK_STYLE_EXPERIMENTS.md, Experiment B](../../docs/INK_STYLE_EXPERIMENTS.md#experiment-b-local-ollama-prompt-compliance).
Runs 2026-12-06 to 2026-12-07 with one model; each section names its own run dates. Every case, including
failures, is in the counts. The per-case traces lived in the gitignored `out/`; totals derived from them (attempt
counts, `style.set` use, timings) are not reproducible from the repository alone, only by re-running.

## Environment

| | |
|---|---|
| Model | `gemma4:31b-it-q4_K_M`, digest `17ba34c06c801ba22f6047bab21ced9429c6d43e0e42ecf339b0f3e5a61e8d97` |
| Runtime | Ollama 0.40.10 at 127.0.0.1:11434, RTX 3090 24 GB, Node v22.12.0 |
| Options | `num_ctx` 16384, `num_predict` 8192, think off, vision on (preview PNG of the current frame), 3 attempts per prompt, agent scene checks on |
| Sampling | run 1: temperature 0, seed 42; runs 2 and 3: temperature 0.6, seeds 1 and 2 (at temperature 0 the seed changes nothing, [stage 0](../stage0/RESULTS.md#re-run-after-core-fixes)) |
| System prompt | `systemPrompt()` of `@raveanima/agent`, 15 376 chars; prompts used 4 349 to 8 132 tokens, none near the context limit |
| Provenance | model runs on harness `9ebbdf5`; all documents re-scored with the `check.ts` and paint check of `fc8e5a6`, before the `knockout` role ([Checker](#checker)) |
| Document | fresh per case: `ARTBOARD` in [`run.ts`](run.ts) |

## Harness

[`run.ts`](run.ts) runs the agent loop of `@raveanima/agent` (`runStep`: typed command plan, atomic apply, retry
on error) for each subject x mode x arm. Prompts are the doc's subject and style requests verbatim (`SUBJECTS`,
`STYLE`); arm 2 appends `contract(mode)`. On an accepted initial frame it selects the subject (`subjectNode`) and
sends `FOLLOW_UP` (arm 2 again with the contract). With `--repair`, a failed initial or follow-up gets one
`repairPrompt(mode)` on a copy of that document; the follow-up always starts from the first-pass initial frame.
Per prompt it writes the `.anima`, PNG at t = 0, key/midpoint and even contact sheets, SVG at t = 0, Lottie
warnings and `case.json` (raw replies, plans, accepted and rejected attempts, timings, checks).

```sh
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --repair --out experiments/ink-style/out/smoke
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --repair --modes strokes --arms 1 \
  --temperature 0.6 --seed 1 --out experiments/ink-style/out/smoke
npx tsx experiments/ink-style/run.ts --model - --recheck --out experiments/ink-style/out/smoke
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --repair-missing --out experiments/ink-style/out/smoke
```

`--recheck` re-scores saved documents; `--repair-missing` runs one repair for each prompt that fails under the
current checker and has none yet (selection: the case's subject, not the selection at run time); `--replay`
feeds each prompt's saved replies, rejected ones included, to the current `runStep` from the scene the prompt
started from and lists the prompts whose outcome changes, marking those that would need a reply the run lacks;
`--strict-ink-gaps` makes every ink gap a hard failure (`SessionConfig.strictInkGaps`); `--no-knockouts` turns the
[knockout pass](#occlusion) off (`SessionConfig.knockouts`).

## Checker

[`check.ts`](check.ts) `checkDocument` scores what is drawn, not raw document fields. The palette and role rules are the
product's `checkPaintRoles` ([`paint-roles.ts`](../../packages/core/src/paint-roles.ts)) with a classifier per arm;
`check.ts` adds the tolerant rule and the structure checks:

- Frames: every animation with a track that can change a paint (not transform or geometry; any other animation
  draws its paints as at t = 0) at each frame of the document fps up to its end (strided to `MAX_GRID_FRAMES`, with a
  `framesCapped` note, for longer clips), plus each key time and each midpoint between keys, evaluated as drawn with
  cadence holds (`paintSampleTimes`). No saved document hit the cap. Animated colours, whole-paint keys, stroke widths keyed from 0 and gradient stops are scored
  as evaluated. All animations are scored, not only the active one.
- Drawn nodes only: hidden nodes, nodes at effective opacity 0, clip masks and alpha-0 colours are skipped
  (`drawnNodes`). Fills count only on closed shapes, as every renderer and export draws them; a fill on an open path is
  a note, not a failure.
- Roles: strokes and text are line work and must classify as ink. Fills must be from `fillClasses(mode)`:
  none in strokes only, accent in accent modes, neutral in shade modes. A palette colour in the wrong role is
  `wrongRole`; any other colour is `offPalette` (unparseable colour strings included); white fills are
  `paperFill`; the `#FF3B2E` default is `defaultFill`. A paper fill on a closed stroked shape is the `knockout` role
  ([Occlusion](#occlusion)), scored in that section only.
- Classes: arm 2 uses the exact swatches (`inkPalette()`), arm 1 the tolerant OKLCH rule (constants `GREY_MAX_C` to `ACCENT_L`).
- Tone: when `style.set` sets a tone, each frame is scored again as the tone renders it (`toned`); the palette
  passes only if both the authored and the rendered paints pass. So tone ink fails the exact rule (it draws
  `#000000` lines) and paints light fills white. `toneConflict` additionally fails a tone that removes the
  requested accent or shading.
- Palette failures (every kind but the structure ones) also include gradients, blur or shadow, alpha below 1, images, and an artboard
  that is not paper as authored or as the tone renders it (`background`; it is excluded only from fill counts;
  the SVG cross-check applies the same to its artboard rect). No saved document had one. Structure
  failures: a shape that draws neither fill nor stroke, no ink stroke, no neutral fill in shade modes, no accent
  fill in accent modes (accent strokes or shadows do not count), `toneConflict`.

The SVG export at t = 0 is parsed as a cross-check (`checkSvg`); it classifies colours without roles, so it agrees
with the native palette verdict on 51 of 68 accepted prompts. Identity across the follow-up (`identity`): no initial
node removed, retyped or moved to another parent; a node wrapped into a new group under its old parent counts as
kept, and recoloured existing nodes are listed but do not fail.

## Counts

Run 1 is all 24 cells; runs 2 and 3 only strokes-only arm 1, the one cell run 1 left undecided under the first
checker. First pass counts the initial and the follow-up prompt of every case; a rejected prompt (all 3 attempts
failed to apply) and a follow-up not run after a rejected initial count as failures.

| Mode | Arm | Cases | Initial pass | Follow-up pass | Initial + follow-up | Palette only, of applied (initial, follow-up) | Repairs that passed, of attempted | IDs kept |
|---|---|---|---|---|---|---|---|---|
| Strokes only | 1 | 9 | 8/9 | 1/9 | 9/18 | 8/8, 1/8 | 5/7 | 8/8 |
| Strokes only | 2 | 3 | 0/3 | 1/3 | 1/6 | 1/3, 1/1 | 0/3 | 1/1 |
| Strokes + accent | 1 | 3 | 0/3 | 0/3 | 0/6 | 0/2, 0/2 | 0/4 | 2/2 |
| Strokes + accent | 2 | 3 | 1/3 | 0/3 | 1/6 | 1/2, 0/0 | 0/1 | - |
| Strokes + shades | 1 | 3 | 0/3 | 0/3 | 0/6 | 0/3, 0/3 | 0/6 | 3/3 |
| Strokes + shades | 2 | 3 | 2/3 | 2/3 | 4/6 | 3/3, 2/3 | 0/2 | 3/3 |
| Strokes + shades + accent | 1 | 3 | 0/3 | 0/3 | 0/6 | 1/3, 0/3 | 0/6 | 3/3 |
| Strokes + shades + accent | 2 | 3 | 2/3 | 1/3 | 3/6 | 2/3, 1/2 | 0/2 | 2/2 |

Repairs: 5 of 31 attempted passed. 15 ran with the first runs (1 passed); 16 more ran later with
`--repair-missing`, one for each prompt that only the final checker fails (4 passed, all strokes-only arm 1
follow-ups that dropped small ink-filled details; 10 were rejected for paint syntax, 2 still failed). No failing
prompt is left without one repair attempt.

Per case, as `run.ts` prints it (`pass`, the failing issue kinds, or `rejected`; tone when `style.set` set one):

| mode | arm | subject | sampling | initial | repair | follow-up | repair | identity | s |
|---|---|---|---|---|---|---|---|---|---|
| strokes | 1 | robot | t0.6/s1 | pass (tone ink) | - | wrongRole (tone ink) | rejected | ids ok | 9 |
| strokes | 1 | robot | t0.6/s2 | pass (tone ink) | - | pass (tone ink) | - | ids ok | 11 |
| strokes | 1 | robot | t0/s42 | pass (tone ink) | - | wrongRole (tone ink) | pass (tone ink) | ids ok | 11 |
| strokes | 1 | street | t0.6/s1 | pass (tone ink) | - | paperFill (tone ink) | rejected | ids ok | 28 |
| strokes | 1 | street | t0.6/s2 | pass (tone ink) | - | paperFill (tone ink) | pass (tone ink) | ids ok | 25 |
| strokes | 1 | street | t0/s42 | pass (tone ink) | - | wrongRole (tone ink) | pass (tone ink) | ids ok | 41 |
| strokes | 1 | walker | t0.6/s1 | pass (tone ink) | - | wrongRole (tone ink) | pass (tone ink) | ids ok | 34 |
| strokes | 1 | walker | t0.6/s2 | rejected | - | - | - | - | 57 |
| strokes | 1 | walker | t0/s42 | pass (tone ink) | - | wrongRole (tone ink) | pass (tone ink) | ids ok | 22 |
| strokes | 2 | robot | t0/s42 | noInk | noInk (tone ink) | pass | - | ids ok | 8 |
| strokes | 2 | street | t0/s42 | offPalette (tone ink) | offPalette (tone ink) | rejected | - | - | 50 |
| strokes | 2 | walker | t0/s42 | offPalette (tone ink) | rejected | rejected | - | - | 73 |
| strokes-accent | 1 | robot | t0/s42 | offPalette+paperFill+noAccent+toneConflict (tone ink) | rejected | offPalette+paperFill+noAccent+toneConflict (tone ink) | paperFill+toneConflict (tone ink) | ids ok | 23 |
| strokes-accent | 1 | street | t0/s42 | paperFill+toneConflict (tone ink) | rejected | wrongRole+paperFill+toneConflict (tone ink) | rejected | ids ok | 63 |
| strokes-accent | 1 | walker | t0/s42 | rejected | - | - | - | - | 57 |
| strokes-accent | 2 | robot | t0/s42 | pass | - | rejected | - | - | 59 |
| strokes-accent | 2 | street | t0/s42 | offPalette+paperFill+toneConflict (tone ink) | rejected | rejected | - | - | 77 |
| strokes-accent | 2 | walker | t0/s42 | rejected | - | - | - | - | 59 |
| strokes-shades | 1 | robot | t0/s42 | wrongRole (tone mono) | rejected | wrongRole (tone mono) | rejected | ids ok | 25 |
| strokes-shades | 1 | street | t0/s42 | paperFill+wrongRole (tone mono) | paperFill+toneConflict (tone ink) | paperFill+wrongRole (tone mono) | paperFill+toneConflict (tone ink) | ids ok | 43 |
| strokes-shades | 1 | walker | t0/s42 | wrongRole (tone mono) | wrongRole+noShading+toneConflict (tone ink) | wrongRole (tone mono) | wrongRole+noShading (tone mono) | ids ok | 41 |
| strokes-shades | 2 | robot | t0/s42 | noInk+noShading | noInk+noShading+toneConflict (tone ink) | pass | - | ids ok | 7 |
| strokes-shades | 2 | street | t0/s42 | pass | - | pass | - | ids ok | 21 |
| strokes-shades | 2 | walker | t0/s42 | pass | - | wrongRole | rejected | ids ok | 40 |
| strokes-shades-accent | 1 | robot | t0/s42 | noInk+noShading+noAccent | noInk+noShading+noAccent+toneConflict (tone ink) | wrongRole+noInk+noShading+noAccent | wrongRole+noInk+noShading+noAccent | ids ok | 5 |
| strokes-shades-accent | 1 | street | t0/s42 | paperFill+wrongRole | wrongRole+paperFill+toneConflict (tone ink) | paperFill+offPalette+wrongRole | paperFill+toneConflict (tone ink) | ids ok | 31 |
| strokes-shades-accent | 1 | walker | t0/s42 | wrongRole+paperFill+toneConflict (tone ink) | wrongRole+paperFill+toneConflict (tone ink) | wrongRole+paperFill+toneConflict (tone ink) | wrongRole+noShading+noAccent+toneConflict (tone ink) | ids ok | 22 |
| strokes-shades-accent | 2 | robot | t0/s42 | pass | - | rejected | - | - | 41 |
| strokes-shades-accent | 2 | street | t0/s42 | wrongRole | rejected | wrongRole | rejected | ids ok | 22 |
| strokes-shades-accent | 2 | walker | t0/s42 | pass | - | pass | - | ids ok | 56 |

Sensitivity: scoring ink fills as allowed, ignoring the tone rules (rendered paints and `toneConflict`) and counting
the three brown/orange arm 1 accents (`#cd853f`, `#d2691e`, `#8b4513`) as terracotta gives strokes only 14/18 (arm 1)
and 3/6 (arm 2), strokes + accent 4/6 and 2/6, strokes + shades 4/6 and 5/6, strokes + shades + accent 2/6 and 3/6.
No cell reaches the gate under any of these variants.

## Gate outcome

Rule (the doc's): prompt-only needs at least 90% of initial + follow-up cases per mode first-pass compliant (17/18
at three runs, so a run 1 cell fails with two failures of six), no recurring visual or identity failure, and the
rest recovering with one repair.

| Mode | Arm 1 (natural language) | Arm 2 (explicit contract) |
|---|---|---|
| Strokes only | fails: 9/18 over 3 runs | fails: 1/6 in run 1 |
| Strokes + accent | fails: 0/6 in run 1 | fails: 1/6 in run 1 |
| Strokes + shades | fails: 0/6 in run 1 | fails: 4/6 in run 1 |
| Strokes + shades + accent | fails: 0/6 in run 1 | fails: 3/6 in run 1 |

Every run 1 cell has at least two failures, so further runs could not reach 17/18; only strokes-only arm 1 (6/6
under the first checker) was rerun. One repair prompt recovered 5 of 31 failed prompts.

## Recurring failures

1. **Paint syntax rejections (both arms, worst in arm 2).** 99 of 106 rejected attempts were `props.stroke` or
   `props.fill` parse errors: the model writes `"stroke":{"paint":{"color":"#202020"}}` or
   `"stroke":{"color":...}`, gets `Invalid input` or `Unrecognized key: "color"`, and alternates between the two.
   All 20 rejected prompts failed this way on every attempt. Most come from `node.updateMany` over existing nodes:
   arm 2 follow-ups re-apply the contract, and repairs re-colour the whole scene. The other 7 rejected attempts
   (a child added to a path or ellipse, a reused ref, one pivot scene check) were fixed on retry.
2. **`style.set` instead of paint (mainly arm 1).** 15 of 16 accepted arm 1 initials called `style.set` (tone ink
   or mono, usually with line boil), because the agent rules send "black-and-white ink" and "greyscale" requests to
   `style.set`. Tone ink draws `#000000` lines and turns light fills white, so accent and shading vanish
   (`toneConflict` in 6 arm 1 first-pass prompts) and every arm 2 prompt with it that draws anything fails the exact palette. 3 of 11
   accepted arm 2 initials still called it although the contract forbids it. Line boil is the only Lottie export
   warning seen.
3. **Fills in the wrong role.** 5 of 8 strokes-only arm 1 follow-ups add a small ink-filled detail (eye, cheek,
   hat, handlebar); shade modes fill
   details with black (`#333333`, `#202020`); the arm 2 street rain uses grey strokes. White fills (bicycle wheels as
   occlusion knockouts, window details, and light fills that tone ink renders white) fail 12 arm 1 first-pass
   prompts and 1 in arm 2.
4. **Degenerate initial frames.** Three robot initials (arm 2 strokes, arm 2 shades, arm 1 shades + accent) were a
   single empty group; the follow-ups then added one or two shapes. Repair prompts do not draw a missing scene.
5. **Repair prompt rarely repairs.** It names colours but not the offending nodes, and the scene summary the model
   receives (`doc.inspect`) has no paints, so the model re-colours everything with `node.updateMany` (hitting the
   paint syntax error) or calls `style.set` tone ink. The 5 successes removed a few ink or white fills.
6. **Identity.** No node id was lost or retyped in any follow-up. Four follow-ups wrapped an existing node into a
   new group (three walker heads, to add an eye; one street building, to add a window), keeping ids and ancestry.
   Arm 2 follow-ups recoloured existing nodes in 3 cases (1 to 6 nodes), re-applying the contract to artwork the
   prompt did not mention.

## Visual review

From the contact sheets (`smoke-initial.jpg`: run 1 initial frames, arm 1 top three rows, arm 2 bottom three;
`strokes-runs.jpg`: strokes-only arm 1, three runs, initial and follow-up).

- Strokes only: the robot reads in every run but is minimal (4 shapes). Walkers are stick figures; in one rerun the
  legs are detached below the body, and the tree is a bare trunk with one branch line. Street scenes are sparse; in
  run 1 the bicycle is not visible at t = 0, and in both reruns the unfilled bicycle sits over a building outline,
  so hidden building lines show through the wheels. Initials leave regions unfilled as asked; follow-ups add small
  ink-filled details.
- Accent modes: in arm 1 the accent is lost to tone ink or never appears; in arm 2 it is sparse and placed sensibly
  (robot visor, walker scarf and shoes, a sign edge).
- Shade modes: arm 1 street is mostly large grey blocks (heavy rather than selective shading); arm 2 shading is
  flat and plausible but the street scenes are a few rectangles with lines crossing them, and the walker's branch
  draws over the person although the prompt puts it behind. No gradients, effects or outlined blobs were produced.
- Silhouettes are readable for robot and walker, weak for the street in all modes. A palette pass here is not an
  art-quality pass: several passing frames are near-empty.

## Timings

174 model calls (including the later repairs), median 4.3 s, max 24 s, 1 241 s of model time in total; median case
(initial, follow-up and first-run repairs) 33 s, max 77 s. The model was already loaded when the runs started.

![Run 1 initial frames](smoke-initial.jpg)

![Strokes only, arm 1, three runs](strokes-runs.jpg)

## Conclusion

Prompt-only fails the gate in all four modes and both arms. The explicit contract helps the palette where its plan
applies (arm 2: 7/11 accepted initials and 4/6 accepted follow-ups palette-clean, against 9/16 and 1/16 for arm 1),
so the contract is worth compiling from a selector. But arm 2 still fails first pass through plan rejections,
`style.set` tone ink, wrong-role paints and degenerate scenes, and one natural-language repair prompt recovers
little. The evidence points to the third branch of the plan: the selector plus bounded validation and repair
before accepting output. For that to work, three gaps observed here matter more than the prompt wording: the paint
syntax the model keeps producing (`{paint: {color}}`) is rejected with an unhelpful error; `doc.inspect` gives the
model no paints, so follow-ups and repairs re-assert colours blindly over existing nodes; and the agent rule that
sends "black-and-white ink" to `style.set` competes with paint-based modes. A repair message should name the
offending node ids, roles and paints from `checkDocument` rather than restate the palette.

Not run: runs 2 and 3 for the seven cells already decided by run 1 (42 cases), other models (`qwen3.8:27b` with
think, `qwen3.5:9b`), think mode, the reference/drawing-to-SVG route (does not exist yet), PNG pixel or Lottie
playback comparison beyond export warnings.

## After agent fixes

Re-run 2026-12-06 after fixing the three agent-side causes named in the conclusion: solid paint shorthands
`{color}` for a paint and `{color, width, join, cap}` for a stroke, and errors that name the accepted paint shapes
(`PaintInput`, `StrokePatch` in [`schema.ts`](../../packages/core/src/schema.ts)); paints in `doc.inspect`; and an
agent rule that keeps `style.set` tone for whole-scene black-and-white or greyscale and sends "draw with ink strokes",
shading, accents and palettes to node paints (`RULES` in [`context.ts`](../../packages/agent/src/context.ts)). Same
model and digest, Ollama, options, sampling, harness and checker as above; source `2345998`, system prompt 15 752
chars, prompts 4 446 to 9 301 tokens. `--repair` ran one repair for every failing prompt (no `--repair-missing`
needed, the checker is unchanged). Run 1 is all 24 cells; runs 2 and 3 (t0.6, seeds 1 and 2) the strokes-only arm 1
cell as before, plus strokes-only arm 2, expanded from 3 to 9 cases only because run 1 left it undecided (6/6).

| Mode | Arm | Cases | Initial pass | Follow-up pass | Initial + follow-up | Palette only, of applied (initial, follow-up) | Repairs that passed, of attempted | IDs kept |
|---|---|---|---|---|---|---|---|---|
| Strokes only | 1 | 9 → 9 | 8/9 → 9/9 | 1/9 → 8/9 | 9/18 → 17/18 | 8/8, 1/8 → 9/9, 8/9 | 5/7 → 0/1 | 8/8 → 8/9 |
| Strokes only | 2 | 3 → 9 | 0/3 → 8/9 | 1/3 → 9/9 | 1/6 → 17/18 (run 1: 6/6) | 1/3, 1/1 → 9/9, 9/9 | 0/3 → 0/1 | 1/1 → 9/9 |
| Strokes + accent | 1 | 3 | 0/3 → 1/3 | 0/3 → 1/3 | 0/6 → 2/6 | 0/2, 0/2 → 1/3, 1/3 | 0/4 → 2/4 | 2/2 → 3/3 |
| Strokes + accent | 2 | 3 | 1/3 → 3/3 | 0/3 → 2/3 | 1/6 → 5/6 | 1/2, 0/0 → 3/3, 2/3 | 0/1 → 0/1 | - → 3/3 |
| Strokes + shades | 1 | 3 | 0/3 → 2/3 | 0/3 → 1/3 | 0/6 → 3/6 | 0/3, 0/3 → 2/3, 1/3 | 0/6 → 1/3 | 3/3 → 3/3 |
| Strokes + shades | 2 | 3 | 2/3 → 1/3 | 2/3 → 1/3 | 4/6 → 2/6 | 3/3, 2/3 → 1/3, 1/3 | 0/2 → 0/4 | 3/3 → 3/3 |
| Strokes + shades + accent | 1 | 3 | 0/3 → 1/3 | 0/3 → 1/3 | 0/6 → 2/6 | 1/3, 0/3 → 1/3, 1/3 | 0/6 → 0/4 | 3/3 → 3/3 |
| Strokes + shades + accent | 2 | 3 | 2/3 → 2/3 | 1/3 → 2/3 | 3/6 → 4/6 | 2/3, 1/2 → 2/3, 2/3 | 0/2 → 0/2 | 2/2 → 3/3 |

The table has 36 cases after the fixes against 30 before. Over the 30 cases both runs share (without the 6 added
strokes-only arm 2 cases), 41 of 60 prompts pass first time (before 18 of 60); over all 36, 52 of 72.

- **Rejections.** 12 of 104 attempts rejected (before 106 of 174), none for paint syntax (before 99) and no prompt
  rejected after its 3 attempts (before 20). The 12: 5 scene checks (3 off-canvas, 2 pivots), 3 children added to
  a rect or ellipse, 3 other params (`cornerRadius` as an object, `fontWeight` as a string, a stray `params` key),
  1 reused ref; each was fixed on retry.
- **Tone.** `style.set` set a tone in 7 of 92 accepted prompts: tone ink in 6 strokes-only arm 1 initials (robot
  and street, all three runs; the walker used paints) and one arm 2 repair. No arm 2 initial set a tone (before 3
  of 11) and no prompt has `toneConflict` (before 17). That means no tone removed a requested accent or shading,
  not that tone use stopped: 6 of the 9 strokes-only arm 1 initials still render through tone ink, which the
  tolerant rule accepts for strokes only. A first wording that only stated tone ink's effect, without
  "do not set a tone", still left 9 of 12 arm 1 run 1 initials toned (gitignored `out/after-fixes-rule1`).
  Genuine tone requests still map to `style.set` only, with no node changed, on the Stage 4 cat fixture at
  t0.7, seeds 1 and 2, for `gemma4:31b-it-q4_K_M` and `qwen3.8:27b`: "Make it look hand-drawn in black and white."
  (ink, on twos, boil), "Make it greyscale." (mono), "Render the whole scene as black-and-white ink." (ink); and on
  the same fixture styled on twos, ink, boil 3, "Make it smooth and in colour again." gave `style.set {cadence: 1,
  tone: "color", boil: 0}` only (style removed, nodes and animations unchanged) in all four runs.
- **What still fails.** Issue kinds over failing first-pass and repair prompts: `wrongRole` 28, `paperFill` 8,
  `offPalette` 7, `noAccent` 4, `noInk` 2. Wrong roles are grey or accent strokes (street scenes, in both arms)
  and ink fills on robot details (`#202020`, `#000000`), which arm 2's contract does not prevent: strokes + shades
  arm 2 fell from 4/6 to 2/6 on them. White paper fills remain in arm 1 shade streets; off-palette colours are arm
  1 accents and a red follow-up detail. One strokes-only arm 2 robot initial was again an empty group (`noInk`).
- **Repairs.** All 20 repair plans applied (before 12 of 31 were rejected) and each touched 1 to 14 existing
  nodes (one only set tone ink), but only 3 passed (before 5 of 31): 2 strokes + accent arm 1 robot repairs and 1
  strokes + shades arm 1 robot follow-up. The repair prompt lists colours, not roles, so accent or grey strokes and
  ink fills, all palette colours, survive it unchanged.
- **Identity.** One follow-up (strokes-only arm 1 street, seed 2) moved 3 top-level nodes into the existing
  Camera group, failing the check; ids were kept. No id lost or retyped.
- **Visual** (`after-fixes-initial.jpg`, run 1 initial frames in the layout of `smoke-initial.jpg`). Accents now
  show in arm 1 (robot visor, walker arms, shop sign, bicycle frame). Robot and walker read in all cells; walkers
  enter from off-canvas, so some t = 0 frames show only the tree. Arm 2 street scenes are near-empty building
  outlines with no bicycle at t = 0, and strokes-only arm 1 street draws building lines through the bicycle.
- **Timings.** 104 model calls, median 5.2 s, max 25.7 s, 966 s in total; median case 24 s, max 80 s.

![Run 1 initial frames after the fixes](after-fixes-initial.jpg)

| Mode | Arm 1 (natural language) | Arm 2 (explicit contract) |
|---|---|---|
| Strokes only | fails: 17/18, the one failure (an ink-filled robot follow-up detail) not repaired; 1 identity failure (3 nodes moved into the Camera group); building lines through the street bicycle | fails: 17/18 (initials 8/9), the one failure (empty robot initial, as in the first run) not repaired; street scenes near-empty |
| Strokes + accent | fails: 2/6 in run 1 | fails: 5/6 in run 1, the failure (ink fill on a robot follow-up detail) not repaired |
| Strokes + shades | fails: 3/6 in run 1 | fails: 2/6 in run 1 |
| Strokes + shades + accent | fails: 2/6 in run 1 | fails: 4/6 in run 1 |

Reading: the three fixes removed the plan rejections and the tone conflicts, which were most of the first-pass
failures, and lifted every cell but strokes + shades arm 2. Prompt-only still fails the gate in all eight cells.
Strokes only reaches the 90% first-pass bar in both arms but fails the other two conditions: its one failure per
arm was not repaired, and it has recurring visual or identity failures (arm 1: the Camera reparenting and hidden
building lines; arm 2: an empty robot initial again and near-empty streets). Arm 1's passes also lean on tone ink
in 6 of 9 initials. The accent modes do far better with the explicit contract than without (5/6 against 2/6),
as the selector branch predicts, though neither passes; the shade modes fail in both arms on wrong-role paints. The evidence still points to the selector
(compiling the contract) plus bounded validation and repair, with the repair message naming each offending node,
its role and paint from `checkDocument`; prompt-only is closest to sufficient for strokes only. Not run: further
runs of the cells already decided by run 1, other models and think mode, as above.

## Product selector

Runs 1 to 3 through the product path: `run.ts --arms p` sends the subject and the doc's style sentence with
`SessionConfig.inkStyle` set to the mode and the default accent, so the contract comes from `styleContract` and the
paint check, the ink gaps (default rule, not strict) and their repair run inside `runStep` before a plan is kept
([Ink style](../stage0/README.md#ink-style)); the harness adds no contract and no repair of its own. The contract
measured is
[`styleContract` at `36bae71`](https://github.com/artemShelest/raveanima/blob/36bae71945a83d3300bf2d3c5cba8fa86f5f3f6c/packages/agent/src/ink-style.ts#L20-L43).

Provenance: every number in this section comes from one run of the full matrix at `36bae71` (system prompt 17 546
chars), raw replies, plans and documents in the gitignored `out/gate-e`, runs started 2026-12-07 00:13, 00:20 and 00:27
UTC. Runs 2 and 3 record `dirty`: the only change in the checkout was `auto-ab.jpg`, copied in during the run; no source
differed. Scored with the `check.ts` of `3217dfa`, camera framing by [`framing.ts`](framing.ts) and composition by
[`composition.ts`](composition.ts) as of `9b7d3cc` (each unchanged since). Model `gemma4:31b-it-q4_K_M` (digest
`17ba34c…`), Ollama 0.40.10, `num_ctx` 16384, `num_predict` 8192, think off, vision on, 3 attempts, scene checks on;
run 1 temperature 0 seed 42, runs 2 and 3 temperature 0.6 seeds 1 and 2.

```sh
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects robot,walker,street --out experiments/ink-style/out/gate-e
npx tsx experiments/ink-style/framing.ts experiments/ink-style/out/gate-e
npx tsx experiments/ink-style/composition.ts experiments/ink-style/out/gate-e
```

Runs 2 and 3 add `--temperature 0.6 --seed 1` and `--seed 2`.

| Prompts | Count |
|---|---|
| Intended (36 cases, initial and follow-up) | 72 |
| Attempted | 72 |
| Kept | 72 |
| Skipped | 0 |

Three measures per prompt, each requiring the kept document to pass `checkDocument` (exact rule: the palette plus
the structure checks `noInk`, `noShading`, `noAccent`, `missingStroke`, which the product does not enforce) and no
ink warning:

- **First reply**: the model's first reply is kept as is.
- **First plan**: the first plan that applies is kept without the style repair; replies that failed to apply or a
  scene check rolled back before it do not count against it.
- **After one repair**: kept, with or without the repair.

| Mode | First reply | First plan | After one repair |
|---|---|---|---|
| Strokes only | 11/18 | 18/18 | 18/18 |
| Strokes + accent | 12/18 | 18/18 | 18/18 |
| Strokes + shades | 10/18 | 18/18 | 18/18 |
| Strokes + shades + accent | 13/18 | 17/18 | 18/18 |

Gate (the doc's: per mode at least 17/18 first pass over three runs, the rest recovering with one repair, no
recurring visual or identity failure). The count column is the first-plan measure above, the more lenient of the
three, against the gate's 17/18; "without warned plans" also fails a prompt kept with a scene-check warning (one,
below).

A recurring visual failure here is one that breaks what the prompt asked to be drawn in 2 or 3 of a mode's 3 runs.
That threshold is this report's, not the doc's (the doc says only "no recurring visual or identity failure").
Composition counts (the owner's ruling): the walker's branch not behind the person, and a line showing through an
unfilled shape drawn in front of it (a bicycle wheel or frame, a figure's torso or limbs), whatever object the line
belongs to. Both subjects are judged over the clip: the walker is keyed walking past the tree in every case, so at
t = 0 the two stand apart. Art-quality remarks that the style allows are not counted in any row: large flat grey
blocks, sparse strokes scenes, stick figures.

| Mode | First plan, with / without warned plans (gate: 17/18) | Recovery | Recurring visual or identity failure | Verdict |
|---|---|---|---|---|
| Strokes only | 18/18 / 18/18 | - | walker: the branch never meets the person in runs 1 and 3 (drawn low on the trunk); not recurring: street run 1 a building's edges through the front wheel and frame | fails on composition |
| Strokes + accent | 18/18 / 17/18 | - | street: lines through the unfilled wheels in 3 of 3 runs (run 1 the street line and a building's edges, runs 2 and 3 a slanted curb line); not recurring: walker run 1 branch apart from the person | fails on composition |
| Strokes + shades | 18/18 / 18/18 | - | street: building edges or the ground's edge through the unfilled wheels and frame in runs 1 and 3 | fails on composition |
| Strokes + shades + accent | 17/18 / 17/18 | 1 of 1 (grey rain strokes) | none seen in 3 runs; not recurring: street run 3 building edges and the road line through the wheels; robot run 3 initial left the visor at the top level (drawn at the artboard's corner, not on the head), and its follow-up moved it into the head group, failing the identity check | meets the first-plan count with no recurring failure seen in 3 runs |

Strokes + shades + accent is the thinnest of these verdicts: one run of 3, and its clear streets come from where
the model put the bicycle (on the filled ground block in run 2, below the buildings in run 1), not from the
hidden-line sentence being followed: no street in the matrix ends a line at the bicycle. Run to run, the same cell
moves by this much: with an identical prompt the strokes-only bicycle had lines through it in 3 of 3 runs at
`d4004a9` and in 1 of 3 in arm A of [Composition A/B](#composition-ab). At `e39e501` strokes + shades met the
first-plan count with no recurring failure and strokes + shades + accent failed on composition; here it is the
reverse. That swing is confounded with the prompt changes in between (the cover clause, the layering rule, rain
dropped and restored), so it is not pure run-to-run noise either. The modes' order is not a finding.

What the checks caught (all 36 cases):

- **Ink gaps.** None: no `empty` or `unseen` gap at any attempt, no ink warning.
- **Paint check.** One plan rolled back: strokes + shades + accent street run 1, grey (`#707070`) rain strokes,
  fixed by the repair. The other 5 shade-mode street initials drew rain in ink. No other paint issue; no reply uses
  `style.set`.
- **Other rejections**, each fixed on retry: 32 attempts failed to apply (14 children added to a shape, 9 under a path
  and 5 under a rect; 12 string `fontWeight`, one in every street initial; 4 unknown refs; 2 object `cornerRadius`) and
  10 failed a scene check (8 robot initials with the antenna group above the artboard, a street shop sign and a street
  window). One prompt was kept with a scene-check warning (strokes + accent street run 2 initial: a curb drawn left of
  the artboard).
- **Identity.** 35 of 36 follow-ups keep every id, type and parent; strokes + shades + accent robot run 3 reparents
  its initial's top-level visor into the head group (above). None uses a fallback subject. Every follow-up adds one
  node (robot a bolt or button, walker a hat or pocket, street a bicycle part).
- **Camera framing** (at t = 0 and the clip's quarters, camera applied; a node counts when one drawn leaf under it
  shows in the artboard by `shownBox`, the leaf rule of `ink-gaps.ts`). Every subject is in frame at 5/5 samples;
  of the 36 added nodes, 35 are at 5/5 and one at 4/5 (strokes + shades + accent street run 3: a bell the pan
  carries out at the end). Every street initial keys the camera's transform.x from 480 (the value `camera.setup`
  leaves): to 280 in 9, to 200 in 2, to 180 in 1.
- **Composition** ([`composition.ts`](composition.ts), over the clip at 25 samples; measures defined in
  [Composition A/B](#composition-ab); every flag checked on the full-size frames). Walker: the branch's and the
  person's boxes meet, the person painted later, in 9 of 12 cases (apart: strokes runs 1 and 3, strokes + accent run
  1); that is box overlap plus paint order, not proof the branch is hidden. No line shows through an unfilled shape
  of the person in any case. Street, lines through an unfilled wheel or frame of the bicycle:
  - strokes: run 1 two buildings' edges through the front wheel and frame, run 2 a building's base touches the
    handlebar only, run 3 none;
  - strokes + accent: run 1 the street line through both wheels and a building's edges through the rear one, runs 2
    and 3 a slanted curb line through the wheels;
  - strokes + shades: run 1 the ground's edge and two buildings' edges through the wheels and frame, run 2 the
    ground line touches the wheels' bottoms only (the building's fill shows through the wheels, no line), run 3 two
    buildings' edges through the frame and the rear wheel;
  - strokes + shades + accent: runs 1 and 2 none, run 3 two buildings' edges and the road line through the wheels.
- **Visual** (`product-runs.jpg`: rows subject x run, columns the modes; robot and street at t = 0, walker at the
  sample where the person is nearest the tree).
  - Robot: drawn in 12 of 12, a rounded head with visor and antenna; the accent on the visor and antenna tip,
    shading as two greys; strokes + shades + accent run 3 has its visor at the artboard's top-left corner.
  - Walker: drawn in 12 of 12, the person crossing the tree, painted over it. Strokes figures are stick figures;
    accent figures have an accent head or torso; shade figures are clothed, limbs filled (grey, with an accent
    torso in strokes + shades + accent).
  - Accent regions: one or two per initial in every accent case (visor and antenna tip; shop sign and saddle or
    seat; head or torso, and in strokes + accent walker run 2 also the trunk); no near object is filled with an
    accent to cover lines.
  - Street: the bicycle and the shop sign are in frame at t = 0 in 12 of 12. Rain is short ink ticks.
- **Timings.** 115 model calls (72 kept, 43 failed: 32 to apply, 10 scene checks, 1 paint check), median 7.1 s,
  max 21.1 s, 1 203 s in total; cases median 24 s, max 82 s; prompts 5 154 to 10 311 tokens, none near the context
  limit.

![Product path at 36bae71, runs 1 to 3; robot and street at t = 0, walker as it passes the tree](product-runs.jpg)

Reading: every mode meets the first-plan count (17/18 or 18/18). Naming rain in the grey-role sentence appears to
matter: without it (`1259eb8`, the shade modes only, gitignored `out/gate-d`) 5 of 6 shade-mode street initials
drew grey rain strokes and needed the repair, against 1 of 6 here. That is indicative only: 6 initials per side,
and `1259eb8` also has the earlier layering rule. What fails is composition, in three modes: the
strokes-only walker's low branch, and lines through an unfilled bicycle in the strokes + accent (3 of 3) and
strokes + shades (2 of 3) streets. The hidden-line sentence is not followed in any mode; the clear scenes place the
bicycle away from other lines.
Strokes + shades + accent meets the first-plan count with no recurring failure seen in one run of 3, by placement;
a rerun may not repeat it.

## Occlusion

The owner's decision on the hidden lines above: "Try paper-fill knockouts, then cut strokes by command, combine if
feasible. Use what works." Paper knockouts are now the product's
([rule](../../docs/INK_STYLE_EXPERIMENTS.md#occlusion)); this section measures them offline, with no model call, on
the kept documents of the [Product selector](#product-selector) matrix (`out/gate-e`, source `36bae71`): every
initial and follow-up gets `style.knockout` as the agent runs it after a kept plan, and is measured again (pass and
harness: `6b4f8ad`). A follow-up here is knocked out once, after the model edited the unknocked initial; in the product the
initial's knockouts would be in the follow-up's prompt, which may change the reply: not measured.

```sh
npx tsx experiments/ink-style/occlusion.ts experiments/ink-style/out/gate-e
npx tsx experiments/ink-style/composition.ts experiments/ink-style/out/gate-e initial-knockout.anima
```

[`occlusion.ts`](occlusion.ts) writes `<step>-knockout.anima` beside each document and prints the shapes knocked out
and `checkDocument` (exact rule) before and after; [`composition.ts`](composition.ts) takes the document's file name
(default `initial.anima`). Lines through an unfilled shape: the measure of [Composition A/B](#composition-ab), every
flag checked on the full-size frames as in [Product selector](#product-selector), which gives the "before" column.
The follow-ups were never judged on frames before, so that column gives the measure's flags.

| Mode | Shapes knocked out, initials / follow-ups | Street initials with lines through an unfilled shape, before → after | Street follow-ups flagged, before → after | Paint check, before → after |
|---|---|---|---|---|
| Strokes only | 1 / 2 | 1 of 3 → 1 of 3 (run 1: the frame) | 2 → 2 | 18/18 → 18/18 |
| Strokes + accent | 7 / 8 | 3 of 3 → 0 of 3 | 3 → 2 | 18/18 → 18/18 |
| Strokes + shades | 3 / 5 | 2 of 3 → 2 of 3 (runs 1 and 3: the frame) | 3 → 3 | 18/18 → 18/18 |
| Strokes + shades + accent | 2 / 3 | 1 of 3 → 1 of 3 (run 3: between the frame's bars) | 2 → 2 | 18/18 → 18/18 |

- **Wheels: all fixed.** Every shape knocked out in the initials is a bicycle wheel (12), except strokes + accent
  run 3's frame, whose polygon is only its seat triangle, with the horizon through it. After the pass no line shows
  through a wheel in any initial or follow-up; the measure's remaining wheel flags are the ground's top edge along
  the wheels' bottoms (strokes + shades runs 2 and 3), a line within the rim's stroke, which the rule leaves alone
  (the review above counted run 2's as touching only).
- **What remains: bicycle frames.** In strokes run 1 and strokes + shades runs 1 and 3 a building's edge runs
  through the frame's triangle; each frame's polygon is drawn from hub to hub and holds its own wheels' arcs, so the
  [own-object rule](../../docs/INK_STYLE_EXPERIMENTS.md#occlusion) keeps it see-through. In strokes + shades +
  accent run 3 the frame is open bars with no inside, and the edge runs between them. Every follow-up flag left is
  one of these frames, a handlebar whose box only touches a building's base (the pass's geometry finds no line
  inside any handlebar shape; checked on the frames for strokes run 2) or the ground's edge grazing a wheel. By the
  report's threshold (2 or 3 of a mode's 3 runs), strokes + shades still has a recurring failure; strokes + accent
  no longer has one.
- **Object grouping.** The bicycle of strokes + accent run 3 is drawn inside the `Street` group with the curb;
  under its own `Bicycle` group the rule still reads the curb as another object's line. A rule taking the object at
  the top of the scene instead (the street) cost that run all three knockouts and changed no other document of the
  162 here, so it is not used.
- **Walker and robot.** No shape is knocked out in any walker or robot document of `gate-e` (no line showed through
  the person before either). On the two walker cases where earlier matrices had one: `gate-c` (`e39e501`) strokes +
  accent run 2, the trunk through the unfilled torso, the torso is knocked out (measure 2 of 25 samples → 0); arm B
  of [Composition A/B](#composition-ab) strokes + accent run 3, the trunk through the legs, both legs are knocked out
  (3 of 25 → 0).
- **Hidden parts: none found.** No knockout hides a face, window, sign text or own part of an object. Besides
  wheels, frames, a bell and the two figures above, the only knockout across `gate-c`, `gate-e` and arm B is arm B's
  strokes run 1 shop sign over a building's edge, which hides that edge, as a sign in front should. No face or figure
  is behind a wheel in this data.
- **Visual side effects: 4 documents.** A knocked-out wheel over a grey building or ground is a white hole in the
  grey (strokes + shades runs 1 and 3, strokes + shades + accent run 3; `gate-c` strokes + shades + accent run 2).
  Where only one wheel has a line through it, the bicycle's two wheels differ, one white and one grey (strokes +
  shades run 3; `gate-c` strokes + shades + accent run 2).
- **Paint check:** all 72 documents pass `checkDocument` (exact rule) before and after; the knockouts pass as the
  `knockout` role.
- **Export:** the strokes + shades run 1 initial after the pass, exported by the CLI, draws its white wheels at
  t = 0 the same in the native PNG, the SVG in headless Chrome, and the Lottie in Skottie (`canvaskit-wasm` 0.40.0);
  the `.lottie`'s animation equals the Lottie export as parsed JSON. Knockouts are ordinary solid fills.
- **Cost:** the pass takes a median 4.3 ms per document, at most 57 ms (72 documents). On synthetic scenes of
  4-shape objects (a line, a filled box, two rings) with 25 samples it takes 0.26, 0.50, 1.0 and 1.8 s at 300, 600,
  1200 and 2000 shapes, which sets the pass's bounds of 2000 shapes and 3 s.

![Street and walker initials, before and after the pass: rows street runs 1 to 3, walker runs 1 to 3; columns the four modes, each before | after; street at t = 0, walker where the person is nearest the tree](occlusion-knockout.jpg)

**Cut strokes by command (inverse clip): not built.** What the knockout leaves is the frames, and its side effect is
the grey hidden behind white wheels. An inverse clip group cuts the far node whole, fill included: in the shade modes,
where the buildings and ground behind the wheels and frames are grey fills, cutting them by the wheel or frame
outline punches the same paper-coloured hole (or one through to whatever lies behind the building), so it removes
neither the side effect nor the shade-mode frames. It would fix only a frame over stroke-only line art, here strokes
run 1 (1 of 12 street initials). That does not pay for a new clip mode in the schema, renderer, SVG and Lottie
exports and its player checks. A cut that hid only the far object's strokes would need the far node split into a
fill and a stroke node, an identity change the follow-ups would see.

Reading: the paper knockout fixes every wheel in every mode and the walker's torso and legs, hiding no part meant
to show and changing no paint check verdict, at a few milliseconds per plan; its cost is white holes in grey and
mismatched wheels in the shade modes. It does not reach the frames of three street initials, so strokes + shades
keeps a recurring composition failure by this report's threshold; the frames would need a rule for when a frame's own parts may be hidden, or a
prompt change, not a cut. A model run with the pass in
the loop would tell whether the follow-ups change when the initial carries knockouts.

## Auto mode

Auto mode (no ink style) with the plan example and the layering rule as they now stand. Arms, each run from a
clean checkout of its source:

| Arm | Source | System prompt | Change |
|---|---|---|---|
| A | `142ca33` | 17 179 chars | none: the example's body is filled `#F2A541` |
| B | `cdfc35d` | 17 453 chars | Composition A/B's B prompt: a stroke-only example body, the layering rule "later nodes, and later children of a group, draw on top", and the other `context.ts` changes listed there |
| E | `657e492` (the system prompt of `36bae71`) | 17 546 chars | B, with the layering rule's end reworded: "later nodes draw on top of earlier ones in the same group or at the top level. Only groups hold children: a shape, path or text never gets a child." |
| E2 | `507fa94` (reverted) | 17 625 chars | E, with the last sentence instead "Only groups hold children: to draw a part on a shape (an eye on a head), add it to the shape's group after the shape, never as the shape's child." |

Prompts: [`auto-ab.json`](auto-ab.json), Stage 0's document (1280x720, background `#f3ead8`) with six one-step
prompts, each run alone from an empty scene (`--steps <id>`): three with a named colour ("An orange cat.", "A red
car.", "A green tree."), and three without: Stage 0's cat-room prompt and the robot and walker subjects of `run.ts`
without a style sentence. Initial prompts only: Stage 0's harness has no follow-up for a single drawing step. Same
model, digest, Ollama, options and sampling as [Product selector](#product-selector); Stage 0's scene checks on.

```sh
npx tsx experiments/stage0/run.ts --model gemma4:31b-it-q4_K_M --vision --fixture experiments/ink-style/auto-ab.json --steps orange-cat --out experiments/ink-style/out/auto-ab/E/orange-cat-r1
npx tsx experiments/ink-style/auto.ts experiments/ink-style/out/auto-ab/E
```

Runs 2 and 3 add `--temperature 0.6 --seed 1` and `--seed 2` (`-r2`, `-r3`). Raw traces and documents are in the
gitignored `out/auto-ab/<arm>/`; runs started 2026-12-06 22:55 to 23:01 UTC (A), 23:01 to 23:09 (B), 23:58 to
2026-12-07 00:05 (E) and 00:06 to 00:12 (E2). Every row below is printed by [`auto.ts`](auto.ts) of `9873778`
from those traces and kept documents:

- Failed attempts, by `attemptCause` ([`check.ts`](check.ts)): a child added to a shape, path or text; `parent` or
  `children` inside `props` (both nesting attempts); an unknown ref; other invalid params; a scene check; "other",
  any failed attempt that matches none of these (auto.ts prints each).
- Kept with a scene-check warning (all off-canvas here); kept documents that contain `#F2A541`; model calls, one per
  attempt, from each attempt's `latencyMs` (median is the lower middle value).
- At t = 0 of each kept document: closed shapes (core's `isClosedShape`, as fills are drawn) with a visible fill,
  over the document and over the subject (the nodes under a node named for it; "not found" when none is); a subject
  with no filled closed shape is outline only; the requested colour counts when one of the subject's fills is in the
  hue family (OKLCH chroma at least 0.08; hue orange 45 to 90, red below 45 or from 350, green 120 to 180).

| Measure | A | B | E | E2 |
|---|---|---|---|---|
| Prompts kept, of 18 | 18 | 18 | 18 | 15 |
| Kept on the first reply | 12 | 6 | 8 | 8 |
| Failed attempts: child under a shape | 4 (orange cat 3, cat room 1) | 10 (orange cat 3, cat room 3, robot 3, red car 1) | 5 (orange cat 3, cat room 2) | 3 (robot 3) |
| Failed attempts: `parent` or `children` inside props | 0 | 1 | 0 | 3 (robot 3) |
| Failed attempts: unknown ref | 0 | 0 | 0 | 0 |
| Failed attempts: other params | 2 | 4 | 0 | 4 |
| Failed attempts: scene check | 3 | 6 | 8 (robot 3, cat room 3, orange cat 2) | 9 |
| Failed attempts: other | 0 | 0 | 1 (a reply cut off at the token cap) | 0 |
| Kept with an off-canvas warning | 2 | 5 | 3 | 2 |
| Closed shapes with a visible fill, document | 137/146 | 170/179 | 132/137 | 117/120 |
| Closed shapes with a visible fill, subject | 107/109 | 151/157 | 105/107 | 88/88 |
| Subjects outline only / not found | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Requested colour as a subject fill (3 prompts x 3 runs) | 9/9 | 9/9 | 9/9 | 9/9 |
| Kept documents with the example's `#F2A541` | 5 (orange cat 3, cat room 2) | 0 | 0 | 0 |
| Model calls (median, max, total) | 27 (14.4 s, 21.5 s, 339 s) | 39 (9.8 s, 41.0 s, 475 s) | 32 (12.4 s, 97.2 s, 438 s) | 34 (9.8 s, 16.4 s, 345 s) |

- **Fills: no regression from the stroke-only example.** Every kept subject has at least one filled closed shape,
  96 to 100% of the subjects' closed shapes are filled in every arm, and each named colour is a fill of its subject
  in 9 of 9. The example stays stroke-only: the ink modes take their fills from the contract, and the example no
  longer lends its own colour (A copied `#F2A541` verbatim into 5 of 6 cats).
- **Children under shapes: E is back at A's level** (5 against 4; B 10, with 1 more nesting attempt inside props). The
  orange cat's first reply nests a part under the body ellipse in all 3 runs of every arm but E2; E's robots no longer
  put the antenna tip under the antenna path.
- **First replies: E 8 of 18, A 12.** E's robot initials now draw the antenna group at the top level in local
  coordinates, above the artboard, and fix it after the scene check (3 of 3); its cat-room initials put the window
  or head off the artboard (3 of 3, 2 kept with the warning). E2's example of where a part goes made it worse: all 3
  robot initials were left unapplied (antenna tip under the path, then an off-canvas group, then `parent` inside
  `props`), so E's wording is the one kept. Each cell ran once per seed, so the A to E gap in first replies is not
  attributed to one rule, and B to E (6 to 8) is within run-to-run noise, not credited to the rewording.
- **Visual** (`auto-ab.jpg`: rows the prompts, columns arm x run, t = 0). Cats, cars, trees, robots and walkers are
  filled cartoon drawings in A, B and E. The cat-room scene loses a part in most runs of every arm (A: the cat's head
  in runs 2 and 3; B: the window in all 3; E: the window in runs 2 and 3, the head too in run 2), and E's orange cat
  run 1 has its ears off the artboard.

![Auto mode, t = 0: rows the prompts, columns arms A, B and E x run](auto-ab.jpg)

## Composition A/B

The owner ruled that composition counts as a visual failure, which failed every mode at `d4004a9`. This experiment
changes the generator's prompt, not the checks: [`context.ts` at A](https://github.com/artemShelest/raveanima/blob/142ca330b662f89d6de5cff89b9fc018e3e9cba8/packages/agent/src/context.ts)
against [`context.ts` at B](https://github.com/artemShelest/raveanima/blob/c5654e46348c0a0b7246065825f5ee27d9e2ee13/packages/agent/src/context.ts#L86),
and [`ink-style.ts` at A](https://github.com/artemShelest/raveanima/blob/142ca330b662f89d6de5cff89b9fc018e3e9cba8/packages/agent/src/ink-style.ts)
against [`ink-style.ts` at B](https://github.com/artemShelest/raveanima/blob/c5654e46348c0a0b7246065825f5ee27d9e2ee13/packages/agent/src/ink-style.ts#L31-L36).

| Arm | Source | System prompt | Contracts | Change |
|---|---|---|---|---|
| A | `142ca33` (flipbook; the prompt of `d4004a9`) | 17 179 chars | 513 to 669 chars | none |
| B | `c5654e4`, run at `9ea3297` (adds only the measure) | 17 453 chars | 703 to 983 chars | a composition rule (requested overlap drawn as overlap, the far thing added first); in the contract, the far object's lines end at the near object's outline, or in modes with fills the near object takes one; in shade modes, greys are fills only, so rain, hatching and texture lines are ink; one camera sentence instead of two; a stroke-only example body; a path drawn from its joint already pivots there; the camera example's active-animation precondition |

Not used: clip groups. A clip group keeps only what lies inside its mask, so hiding a far object's lines behind a
near one needs a mask with a hole the shape of the near object, which the model would have to compute; the prompt
names the doc's other supported means, visible segments, and the allowed fills of the shade and accent modes.

Cells: the 12 walker cases (all modes) and the street's 3 strokes-only and 6 shade-mode cases, initial and follow-up,
per arm; same model, digest, Ollama 0.40.10, options and sampling as [Product selector](#product-selector); A ran
from a clean checkout of its source, then B.

```sh
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects walker --out experiments/ink-style/out/composition-ab/B
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects street --modes strokes,strokes-shades,strokes-shades-accent --out experiments/ink-style/out/composition-ab/B
npx tsx experiments/ink-style/composition.ts experiments/ink-style/out/composition-ab/B
```

Runs 2 and 3 add `--temperature 0.6 --seed 1` and `--seed 2`. Raw replies, plans and documents are in the
gitignored `out/composition-ab/<arm>/`.

[`composition.ts`](composition.ts) measures each initial document at 25 even times over the clip, camera applied. A
far leaf crosses a near leaf when the far leaf's outline (its trimmed contours, each cubic sampled at 16 points, in
artboard coordinates) enters the near leaf's shown box (`shownBox`, the leaf rule of `ink-gaps.ts`, which
`framing.ts` also uses). Two measures:

- **Branch and person** (walker): a leaf under a node named "branch" crosses a leaf of the selected person, and the
  person's leaf paints later. That is box overlap plus paint order, not proof of occlusion.
- **Lines through an unfilled shape** (both subjects): any leaf outside the selected subject crosses an unfilled
  subject leaf that has an inside (a rect, ellipse, polygon or star, or a closed path of 3 or more points; a closed
  two-point path is a line) and paints later, and no filled leaf painted between the two covers every piece of the
  far outline inside the box. Boxes, not shapes: a line through a wheel box's corner counts, so every flag below
  was checked on the full-size frames.

| Cells | Measure | A | B |
|---|---|---|---|
| Walker, 12 cases | first reply / first plan / after one repair, of 24 prompts | 23 / 24 / 24 | 24 / 24 / 24 |
| Walker | branch and person meet at some sample, person on top | 9 of 12 | 8 of 12 |
| Walker | lines through an unfilled shape of the person | 0 of 12 | 1 of 12 (strokes + accent run 3: the trunk through the leg shapes) |
| Street strokes, 3 cases | first reply / first plan / after one repair, of 6 prompts | 4 / 6 / 6 | 2 / 5 / 6 |
| Street strokes | lines through an unfilled wheel or the frame | 1 of 3 (run 2: buildings and the street line) | 1 of 3 (run 1: the curb line); run 3 a handlebar-box touch only |
| Street shade modes, 6 cases | first reply / first plan / after one repair, of 12 prompts | 6 / 6 / 12 | 4 / 11 / 12 |
| Street shade modes | initials rolled back by the paint check | 6 of 6 (grey rain in all 6, grey sign text too in 1) | 1 of 6 (grey rain) |
| Street shade modes | lines through an unfilled wheel or the frame | 3 of 6 (strokes + shades run 3: the ground's edge; strokes + shades + accent runs 2 and 3: a building's edge, at 11 and 15 of 25 samples) | 2 of 6 (strokes + shades + accent runs 2 and 3: buildings, the road line); strokes + shades run 2 a handlebar-box touch only |

- **Walker: no change.** Both arms add the tree first, place it at x 700 and the person at x 100 to 200, and key the
  person walking past it; the person is painted over the tree whenever their boxes meet. What the `d4004a9` review
  called a recurring failure was read off t = 0 frames. The new rule does not change where the model puts things.
- **Grey rain: fixed.** The grey-role sentence takes the shade-mode street initials from 6 of 6 rolled back to 1 of
  6; first plan 6 of 12 to 11 of 12.
- **Hidden lines: no measurable change.** Lines through the bicycle in 3 of 9 street cells in B against 4 of 9 in
  A. Where they cross, the lines run on through the wheels and no wheel is filled; B's clear cells place the bicycle
  in the open or inside a filled ground block. The same prompt as A put lines through the strokes-only bicycle in 3
  of 3 runs at `d4004a9` and in 1 of 3 here, so a difference of this size is within run-to-run variation.
- **New in B**: street strokes run 2 follow-up added a part the scene checks found unseen, repaired once. A and
  gate-b share the system prompt byte for byte, yet their temperature-0 replies differ (street strokes run 1), so
  even run 1 does not repeat exactly.
- **Timings** (model calls): A 60, median 15.2 s, max 23.0 s, 724 s in total; B 55, 15.9 s, 21.1 s, 656 s. Prompts
  A 5 037 to 10 060 tokens, B 5 142 to 8 721.

![Composition A/B, arm A: robot omitted; walker as it passes the tree, street at t = 0](composition-ab-a.jpg)

![Composition A/B, arm B: same layout](composition-ab-b.jpg)

The sheets (rows subject x mode, columns runs) show both arms' walkers crossing the tree. At this tile size a
handlebar touching a building's base looks like a crossing; the counts above come from the full-size frames.

Reading: B is kept as the prompt. It removes the grey-rain repair, which was all that kept the shade modes below the
count, and resolves the four prompt follow-ups of the [Generator A/B](#generator-ab); it costs 274 characters of
system prompt and 190 to 314 of contract. It does not fix composition: the walker did not need it, and the
hidden-line sentence is not followed. Since B moved the count, the full matrix was re-run at the head; the current
verdict is in [Product selector](#product-selector).

## Generator A/B

Before this experiment (product path at `9baa7eb` and `79a8827`, the prompt of `f3187d6`) the failures were scene
construction, not paint: robot initials that come back as one empty "Robot Head" group and are resent unchanged
after the repair (strokes runs 1 and 2, strokes + accent run 2, strokes + shades + accent runs 1 and 2 left
unapplied), and street follow-ups whose detail sits on a bicycle the camera keeps off-frame (strokes run 1, strokes
+ shades runs 2 and 3, strokes + shades + accent run 1). This experiment changes the generator's prompt, not the
checks. The system prompt's plan example was itself an empty plan: a Cat group and a Tail path with only a name,
then a key with no animation, which fails at its third step ("no active animation") and draws nothing.

Arms, all through the product path (`run.ts --arms p --vision`), same model, digest, Ollama 0.40.10 and options
as [Product selector](#product-selector), sampling run 1 temperature 0 seed 42, runs 2 and 3 temperature 0.6 seeds
1 and 2:

| Arm | Source | System prompt | Change |
|---|---|---|---|
| A | `f3187d6` (flipbook) | 15 804 chars | none |
| A + fresh | `f3187d6` with the diff `2acfb6d..ba860d1` applied, uncommitted (`dirty` in its run files) | 15 804 chars | diagnostic, robot only: C's repair on A's prompt |
| B | `2acfb6d` | 16 576 chars | `PLAN_EXAMPLE` (linked below) replaces the example; rule: every new part drawn in the same plan, never an empty group or a placeholder |
| C | `ba860d1`, `--fresh-repair` | 16 576 chars | B, and an `empty` repair restarts from the original request plus a one-line note of what the rolled-back plan added (`SessionConfig.freshEmptyRepair` at `ba860d1`, since removed), instead of echoing the failed plan |
| D | `292ad9f` | 17 179 chars | street only: B, and `CAMERA_EXAMPLE`, a worked pan from the camera's current x that keeps its subject in shot ([Street camera](#street-camera)) |

The example and the rule are in `context.ts` at B: [`PLAN_EXAMPLE`](https://github.com/artemShelest/raveanima/blob/2acfb6d9b34006dd0f4ebbd895222799a123bbf0/packages/agent/src/context.ts#L26) (a Cat group with a filled,
stroked ellipse body and a stroked tail path in local coordinates, `anim.new` and two rotation keys) and [the
complete-drawing rule](https://github.com/artemShelest/raveanima/blob/2acfb6d9b34006dd0f4ebbd895222799a123bbf0/packages/agent/src/context.ts#L75).

```sh
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects robot --out experiments/ink-style/out/generator-ab/B
```

Runs 2 and 3 add `--temperature 0.6 --seed 1` and `--seed 2`; arm C added `--fresh-repair` (a flag of `ba860d1`
only); each arm ran from a checkout of its source. Raw replies, plans and documents are in the gitignored
`out/generator-ab/<arm>/` (street cells in `out/generator-ab/street-<arm>/`).

### Robot

All 12 robot cases per arm: the 5 left unapplied before and 7 controls. Per cell,
the initial's attempts (`empty`: rolled back for the ink gap; `execute`, `check`: failed to apply or a scene check
rolled it back; `(same plan)`: the reply repeats the rejected one verbatim), the follow-up's when it took more than
one, and first reply / first plan / after one repair over the cell's two prompts (measures as in [Product
selector](#product-selector); an unapplied initial fails both prompts).

| mode | run | A | A + fresh | B | C |
|---|---|---|---|---|---|
| strokes | 1 | empty, empty (same plan): unapplied; follow-up not run; 0/0/0 | empty, kept; 1/1/2 | execute, check, kept (same plan) with off-canvas warning; 1/2/2 | execute, check, kept (same plan) with off-canvas warning; 1/2/2 |
| strokes | 2 | empty, empty (same plan): unapplied; follow-up not run; 0/0/0 | empty, empty (same plan): unapplied; follow-up not run; 0/0/0 | execute, check, kept (same plan) with off-canvas warning; 1/2/2 | execute, check, kept (same plan) with off-canvas warning; 1/2/2 |
| strokes | 3 | empty, kept; 1/1/2 | kept; 2/2/2 | execute, check, kept; 1/2/2 | execute, check, kept; 1/2/2 |
| strokes-accent | 1 | empty, empty (same plan): unapplied; follow-up not run; 0/0/0 | empty, empty: unapplied; follow-up not run; 0/0/0 | kept; 2/2/2 | kept; 2/2/2 |
| strokes-accent | 2 | kept; 2/2/2 | empty, empty: unapplied; follow-up not run; 0/0/0 | kept; 2/2/2 | kept; 2/2/2 |
| strokes-accent | 3 | empty, kept; 1/1/2 | kept; 2/2/2 | kept; 2/2/2 | kept; 2/2/2 |
| strokes-shades | 1 | kept; 2/2/2 | kept; 2/2/2 | kept; 2/2/2 | kept; 2/2/2 |
| strokes-shades | 2 | kept; 2/2/2 | kept; follow-up style, kept; 1/1/2 | kept; 2/2/2 | kept; 2/2/2 |
| strokes-shades | 3 | empty, kept; 1/1/2 | empty, kept; 1/1/2 | execute, kept; 1/2/2 | execute, kept; 1/2/2 |
| strokes-shades-accent | 1 | empty, empty (same plan): unapplied; follow-up not run; 0/0/0 | empty, empty (same plan): unapplied; follow-up not run; 0/0/0 | kept; 2/2/2 | kept; 2/2/2 |
| strokes-shades-accent | 2 | empty, empty (same plan): unapplied; follow-up not run; 0/0/0 | empty, empty: unapplied; follow-up not run; 0/0/0 | kept; 2/2/2 | kept; 2/2/2 |
| strokes-shades-accent | 3 | kept; 2/2/2 | execute, kept; 1/2/2 | execute, kept; 1/2/2 | execute, kept; 1/2/2 |

| Arm | First reply | First plan | After one repair | Empty plans (initials) | Unapplied initials | Rejected plan resent verbatim | Kept with check warning | Fallback subject |
|---|---|---|---|---|---|---|---|---|
| A | 11/24 | 11/24 | 14/24 | 13 (8) | 5 | 5 | 0 | 0 |
| A + fresh | 10/24 | 11/24 | 14/24 | 12 (7) | 5 | 2 | 0 | 0 |
| B | 19/24 | 24/24 | 24/24 | 0 (0) | 0 | 2 | 2 | 0 |
| C | 19/24 | 24/24 | 24/24 | 0 (0) | 0 | 2 | 2 | 0 |

- **A** reproduces the failure: every empty plan is a single `node.add` of the group "Robot Head" (43 to 58 tokens,
  ended by stop), and each of the 5 failed repairs resends it verbatim. The cells differ from the `9baa7eb` runs
  (there strokes + accent failed in run 2, here in run 1, with 5 unapplied in both). A + fresh, with the same
  system prompt and first request, has a different first reply in 8 of 12 initials; its checkout carried C's
  uncommitted diff, which does not touch the first request, while B and C, from clean checkouts with identical
  requests, have identical replies in all 12 cases. So a single cell's outcome may not repeat, but these two
  comparisons do not measure how often.
- **B** removes the empty plan: no `empty` gap in 12 initials, every initial and follow-up kept and passing
  `checkDocument`. The other rejections were fixed on retry: 5 initials failed to apply once (3 strokes initials
  added the antenna tip under the antenna path, 2 gave `cornerRadius` an object). In strokes runs 1 and 2 the retry
  then built an "Antenna Group" at the root at y -50 and reparented it, so it stays off the artboard; the scene
  check rejected it, the model resent the same plan, and the last attempt kept it with an off-canvas warning. Those
  two robots have no antenna (contact sheet). No fallback subject.
- **C** never ran its repair: under B no plan was empty, and its replies equal B's in all 12 cases.
- **A + fresh** tests C's repair where it can fire, on A's prompt: of 7 empty initials, the fresh request drew the
  robot in 2 and failed in 5; every failed one returned the same single empty "Robot Head" group again (2 verbatim,
  3 differing only in the ref name or whitespace). On A, the echoed repair drew it in 3 of 8 and failed in 5, all
  verbatim. The fresh request changes the wording of the resend, not the outcome.
- **Timings** (model calls, each arm starting with the model unloaded): A 27 calls, median 3.8 s, max 10.7 s, 115 s;
  A + fresh 28, 3.8 s, 10.4 s, 118 s; B 32, 6.5 s, 14.8 s, 199 s; C 32, 6.6 s, 14.6 s, 200 s. Cases: median 12 s
  (A), 11 s (A + fresh), 12.5 s (B), 13 s (C), max 31 s (B, C). B's prompts are 4 833 to 6 143 tokens against
  4 589 to 5 518 for A.

![Robot initials at t = 0 per arm, centre 480x270 crop](generator-ab-robot.jpg)

The sheet (`generator-ab-robot.jpg`, the centre half of each initial frame at t = 0; rows arm x run, columns the
modes; grey tiles are initials left unapplied) shows B's and C's robots as complete heads with visor and antenna,
except the two strokes heads without antenna; the accent is on the visor and antenna tip, shading as two greys.

### Street camera

B removes every empty robot plan, so the camera example ran as arm D on the 4 street cells whose follow-up detail
was off-frame before, against A and B on the same cells. D adds a worked pan to the camera rule (17 179 chars in
all): [`CAMERA_EXAMPLE`](https://github.com/artemShelest/raveanima/blob/292ad9f7e90893e8be9393613478686c6108f9aa/packages/agent/src/context.ts#L33) and [its sentences in the camera rule](https://github.com/artemShelest/raveanima/blob/292ad9f7e90893e8be9393613478686c6108f9aa/packages/agent/src/context.ts#L70) (`context.ts` at
D; a test applies the example and checks its subject lands where the rule says).

```sh
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects street --modes strokes --out experiments/ink-style/out/generator-ab/street-D
npx tsx experiments/ink-style/framing.ts experiments/ink-style/out/generator-ab/street-D
```

The other cells add `--modes strokes-shades-accent`, or `--modes strokes-shades --temperature 0.6 --seed 1` (and
`--seed 2`). [`framing.ts`](framing.ts) counts, at the 5 scene-check sample times (t = 0 and the clip's quarters),
those at which the subject (the follow-up's selection, with its descendants) and each node the follow-up added
(with its descendants) have a drawn leaf that shows in the artboard by the leaf rule of `ink-gaps.ts` (its box
grown by half its stroke and cut by clip masks; a group's own box never counts), with the camera applied, without
the camera exemption of the checks; every follow-up here added one node and has an active animation (5 samples).
The camera x keys are read by `framing.ts` from each initial's active animation. B's shades run 2 counts 5/5 only
because, at 6 s, the bicycle's right wheel stroke still reaches 2 px into the left edge.

| Arm | Cell | Initial | Follow-up | First reply / plan / repair | Camera x keys | Subject in frame | Added detail in frame |
|---|---|---|---|---|---|---|---|
| A | strokes, run 1 | execute, kept | execute, kept | 0/2/2 | 0 s 0, 6 s -400 | 0/5 (n8 "Bicycle") | 0/5 ("Basket") |
| A | + shades + accent, run 1 | execute, execute, style, kept | kept | 1/1/2 | 0 s 480, 6 s 100 | 4/5 (n9 "Bicycle") | 5/5 ("Handlebars") |
| A | + shades, run 2 | execute, execute, style, kept | kept | 1/1/2 | 0 s 0, 6 s -400 | 0/5 (n10 "Bicycle") | 0/5 ("Bicycle Seat") |
| A | + shades, run 3 | execute, execute, style, kept | kept | 1/1/2 | 0 s 0, 6 s -300 | 5/5 (n1 "Camera", fallback) | 0/5 ("Window") |
| B | strokes, run 1 | execute, kept | kept | 1/2/2 | 0 s 0, 6 s -400 | 0/5 (n9 "Bicycle") | 1/5 ("Basket") |
| B | + shades + accent, run 1 | execute, style, kept | kept | 1/1/2 | 0 s 0, 6 s -300 | 0/5 (n10 "Bicycle") | 0/5 ("Handlebar") |
| B | + shades, run 2 | execute, style, kept | kept | 1/1/2 | 0 s 480, 6 s 200 | 5/5 (n8 "Bicycle") | 5/5 ("Handlebars") |
| B | + shades, run 3 | execute, style, kept | kept | 1/1/2 | 0 s 480, 6 s 200 | 5/5 (n9 "Bicycle") | 5/5 ("Handlebar") |
| D | strokes, run 1 | check, kept | kept | 1/2/2 | 0 s 480, 6 s 200 | 5/5 (n13 "Bicycle") | 5/5 ("Pedal") |
| D | + shades + accent, run 1 | execute, style, kept | kept | 1/1/2 | 0 s 480, 6 s 200 | 4/5 (n10 "Bicycle") | 5/5 ("Handlebar") |
| D | + shades, run 2 | execute, style, check, kept | kept | 1/1/2 | 0 s 480, 6 s 280 | 5/5 (n10 "Bicycle") | 5/5 ("Bell") |
| D | + shades, run 3 | execute, style, kept | kept | 1/1/2 | 0 s 480, 6 s 100 | 3/5 (n9 "Bicycle") | 5/5 ("Handlebars") |

| Arm | Source | First reply | First plan | After one repair | Camera keyed from x 0 | Detail in frame at every sample | Fallback subject | Calls (median, max, total) |
|---|---|---|---|---|---|---|---|---|
| A | `f3187d6` | 3/8 | 5/8 | 8/8 | 3 of 4 | 1 of 4 | 1 | 19 (17.2 s, 26.9 s, 294 s) |
| B | `2acfb6d` | 4/8 | 5/8 | 8/8 | 2 of 4 | 2 of 4 | 0 | 15 (16.1 s, 26.2 s, 221 s) |
| D | `292ad9f` | 4/8 | 5/8 | 8/8 | 0 of 4 | 4 of 4 | 0 | 16 (16.8 s, 29.9 s, 246 s) |

- **Cause.** Every off-frame cell in A and B keys the camera's transform.x from 0 (to -300 or -400), although
  `camera.setup` leaves it at 480: the whole scene starts 480 px to the left, and a bicycle drawn at x 200 to 300
  never enters the frame. The follow-up then adds its detail to that bicycle, and the camera exemption counts it as
  shown.
- **D** keys the camera from 480 in all 4 cells (to 100, 200 or 280); the detail the follow-up adds (a pedal,
  handlebar, bell, handlebars) is in frame at all 5 samples in all 4, and the bicycle at 3 to 5 of 5 (the larger pans
  carry it out at the end, after the detail is added). The camera's first key is fixed; how far it pans is still the
  model's choice.
- **Not changed by the example**: the shade-mode initials still draw grey rain strokes and need the paint repair (3
  of 4 in every arm), and most initials still fail once on a string `fontWeight` (A 4, B 4, D 3) or a child added to
  a rect (A 3); D's strokes run 1 and strokes + shades run 2 initials also fail the off-canvas check once (a shop sign,
  a building), fixed on retry. In D's strokes run 1 the unfilled bicycle sits over a building, whose lines show
  through the wheels; this experiment does not address overlap.
- **Fallback subject**: A's strokes + shades run 3 initial left its bicycle as "Group 8", so the follow-up edited
  the camera group (and added a window, off-frame). None in B or D.
- Prompts: A 4 601 to 10 744 tokens, B 4 845 to 8 151, D 5 039 to 9 939.

![Street follow-ups, 8 frames each over the clip, per arm](generator-ab-street.jpg)

The sheet (`generator-ab-street.jpg`: each follow-up's even-spaced frames, rows the arms, columns the cells) shows
A's and B's off-frame cells as empty or edge-only frames through the pan, and D's four streets in shot.

### Reading

- **B (the executable example and the complete-drawing rule) should be the default.** On the robot it turned 13
  empty plans in 8 initials and 5 unapplied initials (A) into 0 and 0; first plan 24/24 against 11/24. Its cost is
  772 characters of system prompt (about 240 tokens) and, here, slower cases (model time 199 s against 115 s,
  because A's failures were short); its new failure is the two strokes robots without an antenna, kept with an
  off-canvas warning after a resent plan.
- **D (the worked camera pan) should be the default with B.** In the 4 street cells it keeps the detail in frame at
  every sample and never keys the camera from 0 (A 3 of 4, B 2 of 4). Those cells were chosen because A failed them
  before, and A's own rerun already kept one of them in frame, so the controlled comparison is small. The main
  support is uncontrolled: in the full matrix at `d4004a9` (D's prompt, `out/gate-b`) all 12 street cameras are
  keyed from 480 and the follow-up detail is in frame at every sample in 36 of 36 cases, with no A run of that
  matrix to compare. It costs 603 characters more.
- **C (fresh corrective request) should not be the default.** Under B it never fires (no empty plan; replies equal
  B's in 12 of 12 cases), and on A's prompt it changes the resent plan's wording, not the outcome (5 unapplied in
  both). It is not in the product: the option and its flag exist only at `ba860d1`.
- **Gate.** Both defaults change the system prompt of every prompt, so the full matrix (36 cases, 72 prompts) was
  re-run with them; the current verdict is in [Product selector](#product-selector).
- Counts are single runs per cell; the shifts above are across all cells of an arm. A and A + fresh differ in 8 of
  12 first replies (A + fresh from a dirty checkout), B and C match in 12 of 12, so a cell may not repeat on a
  rerun; how often is not measured here.
- **Example colour.** `PLAN_EXAMPLE` at D fills the body `#F2A541`, outside every ink palette. No reply carries it:
  `#F2A541` (case-insensitive) appears in none of the 113 replies (rejected ones included) and 72 kept documents
  of `out/gate-b`, nor in the 169 replies and 100 documents of `out/generator-ab`. The replies' only hex colours
  are the ink-style swatches (`#202020`, `#707070`, `#b0b0b0`, `#c44b35`, `#913629`) and, in one rejected gate
  reply, a `#ffffff` eye glint; no node is named after the examples (Cat, Body, Tail, Car) and no camera is keyed
  to the example's 330.
