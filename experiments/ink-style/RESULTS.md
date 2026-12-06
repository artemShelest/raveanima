# Experiment B: local Ollama prompt compliance (results)

Spec: [docs/INK_STYLE_EXPERIMENTS.md, Experiment B](../../docs/INK_STYLE_EXPERIMENTS.md#experiment-b-local-ollama-prompt-compliance).
Run 2026-12-06 with one model. Every case, including failures, is in the counts. The per-case traces lived in the
gitignored `out/`; totals derived from them (attempt counts, `style.set` use, timings) are not reproducible from the
repository alone, only by re-running.

## Environment

| | |
|---|---|
| Model | `gemma4:31b-it-q4_K_M`, digest `17ba34c06c801ba22f6047bab21ced9429c6d43e0e42ecf339b0f3e5a61e8d97` |
| Runtime | Ollama 0.40.10 at 127.0.0.1:11434, RTX 3090 24 GB, Node v22.12.0 |
| Options | `num_ctx` 16384, `num_predict` 8192, think off, vision on (preview PNG of the current frame), 3 attempts per prompt, agent scene checks on |
| Sampling | run 1: temperature 0, seed 42; runs 2 and 3: temperature 0.6, seeds 1 and 2 (at temperature 0 the seed changes nothing, [stage 0](../stage0/RESULTS.md#re-run-after-core-fixes)) |
| System prompt | `systemPrompt()` of `@raveanima/agent`, 15 376 chars; prompts used 4 349 to 8 132 tokens, none near the context limit |
| Provenance | model runs on harness `9ebbdf5`; all documents re-scored with the `check.ts` of the commit that last changed this report |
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
re-runs the saved replies through the current agent checks ([Under the final check](#under-the-final-check));
`--strict-ink-gaps` makes every ink gap a hard failure (`SessionConfig.strictInkGaps`).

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
  `paperFill`; the `#FF3B2E` default is `defaultFill`.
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

Runs 1 to 3 through the product path: `run.ts --arms p` sends the same prompts (subject plus the doc's style
sentence) with `SessionConfig.inkStyle` set to the mode and the default accent, so the contract comes from
`styleContract` and the paint check, the ink gaps and their single shared repair run inside `runStep` before a plan
is kept ([Ink style](../stage0/README.md#ink-style)); the harness adds no contract and no repair of its own. The
product contract is arm 2's with three changes: "terracotta accents" is "accents", strokes and text are both ink and
"ink is never a fill", and "do not repaint existing nodes the request does not mention". Same model, digest, Ollama
and options as above; sampling as in the first runs (run 1 temperature 0, seed 42; runs 2 and 3 temperature 0.6,
seeds 1 and 2). Source of every number in this section: robot and street cases ran on `9baa7eb`, walker cases on
`d497344` (the commits differ only in the ink gaps and their message; the walker's kept documents have no gap under
either), all scored with the `check.ts` of `3217dfa`. At both commits every ink gap was a hard failure after one
repair; between `9baa7eb` and the final check (`4917d1f`) the package sources change only in `ink-gaps.ts` and `session.ts`, so the system
prompt (15 804 chars) and the prompts (4 589 to 9 715 tokens) are unchanged, and [Under the final
check](#under-the-final-check) says what it changes.

| Prompts | Count |
|---|---|
| Intended (36 cases, initial and follow-up) | 72 |
| Attempted | 67 |
| Kept | 60 (31 initials, 29 follow-ups) |
| Left unapplied | 7 (5 robot initials, `empty`; 2 street follow-ups, `unseen`) |
| Skipped (follow-up not run, its initial unapplied) | 5 |

Recounted from the per-prompt outcomes in the table below; they agree with the totals reported for these runs.

```sh
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects robot,street --out experiments/ink-style/out/product
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects robot,street --temperature 0.6 --seed 1 --out experiments/ink-style/out/product
```

Run 3 is the second command with `--seed 2`; the walker ran the same commands with `--subjects walker`.

Three measures per prompt, each requiring the kept document to pass `checkDocument` (exact rule: the palette plus
the structure checks `noInk`, `noShading`, `noAccent`, `missingStroke`, which the product does not enforce):

- **First reply**: the model's first reply is kept as is.
- **First plan**: the first plan that applies is kept without the style repair; replies that failed to apply before
  it (18 attempts in these runs: 10 string `fontWeight`, 7 children added to a rect, 1 unknown ref, all in street
  prompts) do not count against it. This is the measure the earlier tables call first pass.
- **After one repair**: kept with or without the repair.

A prompt the product leaves unapplied, and a follow-up not run because its initial was, fails all three. All 60 kept
prompts pass `checkDocument`; every entry below is a prompt the product did not apply or a repair. The report of
these runs kept the 18 failed attempts as totals only, not per prompt, and their traces are gone (see [Under the
final check](#under-the-final-check)), so first reply has bounds: at most the first plan count, and at least that
count less the mode's street prompts that pass first plan, since every failed attempt was in a street prompt.
`run.ts` now prints all three per mode.

| Mode | First reply | First plan | After one repair | Not first plan (run: prompt, cause) |
|---|---|---|---|---|
| Strokes only | 8 to 12/18 | 12/18 | 14/18 | runs 1, 2: robot initial unapplied (`empty`), follow-up not run; runs 1, 2: street follow-up repaired (`unseen`) |
| Strokes + accent | 9 to 15/18 | 15/18 | 16/18 | run 2: robot initial unapplied (`empty`), follow-up not run; run 3: robot initial repaired (`empty`) |
| Strokes + shades | 11 to 12/18 | 12/18 | 16/18 | run 3: robot initial repaired (`empty`); runs 2, 3: street initial repaired (grey rain strokes); run 1: street follow-up repaired, runs 2, 3: unapplied (`unseen`) |
| Strokes + shades + accent | 8 to 10/18 | 10/18 | 14/18 | runs 1, 2: robot initial unapplied (`empty`), follow-up not run; runs 1 to 3: street initial repaired (grey rain strokes); run 1: street follow-up repaired (`unseen`) |

Gate (the doc's: per mode at least 17/18 first pass over three runs, the rest recovering with one repair, no
recurring visual or identity failure), measured on first plan, the more lenient measure. **All four modes fail.**

| Mode | Verdict |
|---|---|
| Strokes only | **fails**: 12/18 first plan, 2 of 6 failures recovered; empty robot initial in 2 of 3 runs |
| Strokes + accent | **fails**: 15/18 first plan, 1 of 3 recovered; empty robot initial in 2 of 3 runs |
| Strokes + shades | **fails**: 12/18 first plan, 4 of 6 recovered; unseen street detail in all 3 runs |
| Strokes + shades + accent | **fails**: 10/18 first plan, 4 of 8 recovered; empty robot initial in 2 of 3 runs |

All four modes also share the recurring street failure below.

- **Ink gaps** (every gap hard after one repair, as at these commits). `empty` rejected 12 plans in 7 robot
  initials, each a single `node.add` of an empty group "Robot Head" (42 to 58 tokens, ended by stop). In 5 the repair
  returned the identical plan, at temperature 0 and 0.6 alike, and the step ended unapplied; in 2 (strokes + accent
  and strokes + shades, run 3) it drew the robot (9 and 10 steps). Kept, each would be an empty frame failing
  `checkDocument` (`noInk`). `unseen` rejected 8 plans in 6 street follow-ups that added the small detail (a basket,
  handlebar or seat) under the bicycle while the bicycle stayed out of frame. In 5 the message named the bicycle as
  carried off-frame by the camera group, in 1 the bicycle as on the artboard with the new seat outside it. 4 repairs
  re-keyed the bicycle's x into frame and passed; strokes + shades run 2 moved the bicycle into another group, still
  off-frame, and run 3 repeated the plan. `checkDocument` would pass every `unseen` plan, but the detail cannot be
  seen.
- **Paint check.** 5 plans rejected, the street initials of the shade modes, each for grey rain-drop strokes
  (`wrongRole`). Each was repaired at the first try by the one named repair, as a fourth attempt after the
  3-attempt budget, as intended. No plan had both paint issues and a gap.
- **Other rejections.** 18 attempts failed to apply: 10 string `fontWeight`, 7 children added to a rect, 1 unknown
  ref, all in street prompts and fixed on retry. No `style.set` tone in any kept document.
- **Identity.** None of the 29 kept follow-ups removed, retyped, reparented, wrapped or repainted a node; each added
  one node. The follow-up edits the subject `subjectNode` selects: the first node whose name matches the subject,
  else (fallback) the largest top-level node, which may be another object. These runs did not record which way each
  subject was chosen, so identity success here does not rule out an edit of the wrong object; the 6 street `unseen`
  follow-ups did add under the bicycle. `run.ts` now marks a fallback subject in the identity column and counts it.
- **Visual** (`product-runs.jpg`: initial frames at t = 0, rows subject x run, columns the modes; grey tiles are
  initials left unapplied). The robot is drawn in 7 of 12 initials and reads in each: a rounded head, visor and
  antenna, the accent on the visor and antenna tip, shading as two greys. Walkers are drawn in all 12, but the figure
  stands at the left edge and the tree at the right, so the branch is never behind the person; strokes-only and
  accent figures are stick figures (in accent runs 1 and 2 an accent head on a single line), shade-mode figures are
  clothed, with the arms across the torso. The street is weak in every mode: the bicycle is in frame at t = 0 in 5
  of 12 initials (none in strokes + shades) and the shop sign in 4; strokes-only run 2 is a ground line and one rain
  drop; the shade modes are a few large grey blocks; in strokes + accent runs 2 and 3 the unfilled bicycle sits over
  a building, whose lines show through the wheels.
- **Timings.** 103 model calls, median 7.3 s, max 28.5 s, 1 112 s in total; median case 23 s, max 84 s.

![Product path, runs 1 to 3, initial frames](product-runs.jpg)

### Under the final check

The final check makes `unseen` an estimate kept with a warning after its repair, keeps `empty` on a blank scene and
paint issues hard, and counts a node the camera group frames out as shown ([Ink style](../stage0/README.md#ink-style)).
`run.ts --replay` feeds each prompt's saved replies, rejected ones included, to the current `runStep` from the scene
the prompt started from and lists every prompt whose outcome changes, marking those that would need a reply the run
does not have. On the traces of [After agent fixes](#after-agent-fixes) (arms 1 and 2, no ink check, gitignored
`out/after-fixes`), `run.ts --model - --replay --out experiments/ink-style/out/after-fixes` at `698e426` replays all 72
prompts to their recorded outcome.

These runs' raw replies cannot be replayed: they were in the gitignored `out/product` of a worktree since removed,
and only the per-case summary rows survive. From the plans described above:

| Prompts | Recorded | Under the final check | Rerun needed |
|---|---|---|---|
| 7 robot initials with `empty` | 5 unapplied, 2 repaired | unchanged: a lone empty group on a blank scene is still a hard failure, and the same replies give the same outcomes | no |
| 5 street follow-ups whose bicycle the camera group carried off-frame | repaired or unapplied | the detail counts as shown with the camera reset, so the first plan is kept without the repair, unless the detail is outside the frame there too | yes |
| 1 street follow-up with the seat outside an on-frame bicycle | repaired or unapplied | the repaired plan is kept (with an ink warning if still unseen), or, if it leaves the seat off-canvas, the off-canvas scene check rejects it and asks for a third reply the run does not have | yes |
| all other prompts | no gap at any attempt | a gap could appear only if every added node is one the final check newly finds empty (a lone point, blank text, a zero scale) or newly clipped; not checkable without the documents | no |

No street follow-up would end unapplied. The 6 cases to rerun, initial and follow-up with the same seeds: strokes
runs 1 and 2, strokes + shades runs 1 to 3, strokes + shades + accent run 1 (all street). They were not rerun. The gate
does not depend on them: even if all 6 became first-plan passes, strokes only would reach 14/18, strokes + shades
15/18 and strokes + shades + accent 11/18, all below 17/18, and strokes + accent stays 15/18.

Reading: the selector holds the palette (every kept prompt is clean, every paint repair succeeded). The ink gaps turn
the empty robot and the invisible street details into named failures; a repair that names the off-frame parent
recovers 4 of 6 unseen details, but the empty robot plan is repeated verbatim in 5 of 7. What keeps every mode below
the gate is scene structure the paint roles cannot see, the empty robot plan and street scenes whose camera move
frames the subject out, not the paint contract.
