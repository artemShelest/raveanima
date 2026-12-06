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
`styleContract` and the paint check, the ink gaps and their repair run inside `runStep` before a plan is kept
([Ink style](../stage0/README.md#ink-style)); the harness adds no contract and no repair of its own. The product
contract is arm 2's with three changes: "terracotta accents" is "accents", strokes and text are both ink and "ink is
never a fill", and "do not repaint existing nodes the request does not mention". Same model, digest, Ollama and
options as above; sampling as in the first runs (run 1 temperature 0, seed 42; runs 2 and 3 temperature 0.6, seeds
1 and 2); system prompt 15 804 chars, prompts 4 589 to 11 174 tokens.

Sources, all scored with the `check.ts` of `3217dfa` (unchanged since):

| Cases | Commit | Ink gaps |
|---|---|---|
| Robot, 12 | `9baa7eb` | every gap hard after one repair |
| Walker, 12 | `d497344` | as `9baa7eb` (the commits differ only in the gap message; the walker's kept documents have no gap under either) |
| Street, 6: strokes runs 1 and 2, strokes + shades runs 1 to 3, strokes + shades + accent run 1 | `79a8827` (the final check), `out/product-rerun` | final rule, not strict |
| Street, the other 6 | `9baa7eb` | every gap hard after one repair |

The 6 street cases are rerun because their outcomes depend on the final rule ([Under the final
check](#under-the-final-check)); between `9baa7eb` and `79a8827` the package sources change only in `ink-gaps.ts` and
`session.ts`, so the prompts are the same.

| Prompts | Count |
|---|---|
| Intended (36 cases, initial and follow-up) | 72 |
| Attempted | 67 |
| Kept | 62 (31 initials, 31 follow-ups) |
| Left unapplied | 5 (robot initials, `empty`) |
| Skipped (follow-up not run, its initial unapplied) | 5 |

```sh
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects robot,street --out experiments/ink-style/out/product
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects robot,street --temperature 0.6 --seed 1 --out experiments/ink-style/out/product
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects street --modes strokes,strokes-shades,strokes-shades-accent --out experiments/ink-style/out/product-rerun
```

Run 3 is the second command with `--seed 2`; the walker ran the same commands with `--subjects walker`. The rerun's
runs 2 and 3 are the third command with `--temperature 0.6 --seed 1 --modes strokes,strokes-shades` and
`--temperature 0.6 --seed 2 --modes strokes-shades`.

Three measures per prompt, each requiring the kept document to pass `checkDocument` (exact rule: the palette plus
the structure checks `noInk`, `noShading`, `noAccent`, `missingStroke`, which the product does not enforce):

- **First reply**: the model's first reply is kept as is.
- **First plan**: the first plan that applies is kept without the style repair; replies that failed to apply or a
  scene check rejected before it do not count against it. This is the measure the earlier tables call first pass.
- **After one repair**: kept with or without the repair.

A prompt the product leaves unapplied, and a follow-up not run because its initial was, fails all three. All 62 kept
prompts pass `checkDocument`; none was kept with an ink warning. Every entry in the last column is a prompt the
product did not apply or a repair. The 6 street cases at `9baa7eb` have their failed attempts as a total only (at most
18, the total over all 12 street cases then), so their first reply is a bound: at most first plan, at least first
plan less their prompts that pass first plan. Robot and walker prompts had no failed attempt but the gaps.

| Mode | First reply | First plan | After one repair | Not first plan (run: prompt, cause) |
|---|---|---|---|---|
| Strokes only | 10 to 12/18 | 14/18 | 14/18 | runs 1, 2: robot initial unapplied (`empty`), follow-up not run |
| Strokes + accent | 9 to 15/18 | 15/18 | 16/18 | run 2: robot initial unapplied (`empty`), follow-up not run; run 3: robot initial repaired (`empty`) |
| Strokes + shades | 14/18 | 14/18 | 18/18 | run 3: robot initial repaired (`empty`); runs 1 to 3: street initial repaired (grey rain strokes) |
| Strokes + shades + accent | 8 to 10/18 | 11/18 | 14/18 | runs 1, 2: robot initial unapplied (`empty`), follow-up not run; runs 1 to 3: street initial repaired (grey rain strokes) |

Gate (the doc's: per mode at least 17/18 first pass over three runs, the rest recovering with one repair, no
recurring visual or identity failure), measured on first plan, the more lenient measure. **All four modes fail.**

| Mode | Verdict |
|---|---|
| Strokes only | **fails**: 14/18 first plan, 0 of 4 failures recovered; empty robot initial in 2 of 3 runs |
| Strokes + accent | **fails**: 15/18 first plan, 1 of 3 recovered; empty robot initial in 2 of 3 runs |
| Strokes + shades | **fails**: 14/18 first plan, 4 of 4 recovered; grey rain strokes in all 3 street initials; street follow-up detail out of frame in runs 2 and 3; fallback subject in run 1 |
| Strokes + shades + accent | **fails**: 11/18 first plan, 3 of 7 recovered; empty robot initial in 2 of 3 runs; grey rain strokes in all 3 street initials |

What the checks caught:

- **Ink gaps.** `empty` rejected 12 plans in 7 robot initials (`9baa7eb`), each a single `node.add` of an empty group
  "Robot Head" (42 to 58 tokens, ended by stop). In 5 the repair returned the identical plan, at temperature 0 and 0.6
  alike, and the step ended unapplied; in 2 (strokes + accent and strokes + shades, run 3) it drew the robot (9 and 10
  steps). Kept, each would be an empty frame failing `checkDocument` (`noInk`). In the 6 rerun street cases no gap
  fired: no gap repair and no ink warning. In 4 of their follow-ups (strokes run 1, strokes + shades runs 2 and 3,
  strokes + shades + accent run 1) the detail (a basket, handlebar or seat) is added under the bicycle, which the
  camera group's move keeps out of frame at every sample; the camera exemption counts it as shown, so the plan is
  kept, `checkDocument` passes it, and the detail cannot be seen. Without the exemption each is `unseen`.
- **Paint check.** 6 plans rejected, all shade-mode street initials (runs 1 to 3 of strokes + shades and of strokes +
  shades + accent), each for grey rain-drop strokes (`wrongRole`); in each the plan after the one named repair had
  no paint issue (in strokes + shades run 3 it then failed the off-canvas scene check once before a plan was kept).
  No plan had both paint issues and a gap.
- **Other rejections**, each fixed on retry. Rerun street cases: 10 attempts failed to apply (5 string `fontWeight`,
  3 children added to a rect, 2 unknown refs) and 1 plan failed the off-canvas scene check. Street cases at
  `9baa7eb`: at most 18 failed to apply. No `style.set` tone in any kept document.
- **Identity.** None of the 31 kept follow-ups removed, retyped, reparented, wrapped or repainted a node; each added
  one node. The follow-up edits the subject `subjectNode` selects: the first node whose name matches the subject,
  else (fallback) the largest top-level node. In the strokes + shades run 1 street follow-up the fallback picked n1
  "Camera" (the plan added a street lamp to it), which does not count as identity success. The 25 follow-ups not
  rerun have no record of how their subject was chosen.
- **Visual** (`product-runs.jpg`: initial frames at t = 0, rows subject x run, columns the modes; grey tiles are
  initials left unapplied; tiles marked rerun are from `79a8827`, of which strokes run 2 and strokes + shades runs 1
  to 3 differ visibly from the `9baa7eb` frames they replace). The robot is drawn in 7 of 12 initials and reads in
  each: a rounded head, visor and antenna, the accent on the visor and antenna tip, shading as two greys. Walkers are
  drawn in all 12, but the figure stands at the left edge and the tree at the right, so the branch is never behind
  the person; strokes-only and accent figures are stick figures (in accent runs 1 and 2 an accent head on a single
  line), shade-mode figures are clothed, with the arms across the torso. The street is weak in every mode: the
  bicycle is in frame at t = 0 in 6 of 12 initials (none in strokes + shades) and the shop sign in 4; the shade modes
  are a few large grey blocks; in strokes + accent runs 2 and 3 the unfilled bicycle sits over a building, whose lines
  show through the wheels.
- **Timings.** Cases at `9baa7eb` and `d497344` (all 36, including the 6 since rerun): 103 model calls, median 7.3 s,
  max 28.5 s, 1 112 s in total; median case 23 s, max 84 s. Rerun: 27 calls, median 17.2 s, max 69.4 s (47 s of it
  loading the model), 431 s in total; cases 33 to 96 s.

![Product path, runs 1 to 3, initial frames](product-runs.jpg)

### Under the final check

The final check makes `unseen` an estimate kept with a warning after its repair, keeps `empty` on a blank scene and
paint issues hard, and counts a node the camera group frames out as shown ([Ink style](../stage0/README.md#ink-style)).
`run.ts --replay` feeds each prompt's saved replies, rejected ones included, to the current `runStep` from the scene
the prompt started from and lists every prompt whose outcome changes, marking those that would need a reply the run
does not have. On the traces of [After agent fixes](#after-agent-fixes) (arms 1 and 2, no ink check, gitignored
`out/after-fixes`), `run.ts --model - --replay --out experiments/ink-style/out/after-fixes` at `698e426` replays all 72
prompts to their recorded outcome.

The raw replies of the `9baa7eb` and `d497344` cases cannot be replayed: they were in the gitignored `out/product` of
a worktree since removed. From their plans as described above:

- The 7 robot initials with `empty` are unchanged: a lone empty group on a blank scene is still a hard failure.
- The 6 street follow-ups `unseen` then depend on the camera exemption and the soft `unseen`; those 6 cases are the
  ones rerun.
- Every other prompt had no gap at any attempt. A gap could appear only if every added node is one the final check
  newly finds empty (a lone point, blank text, a zero scale) or newly clipped; that is not checkable without the
  documents.

Reading: the selector holds the palette (every kept prompt is clean, every paint repair succeeded). The `empty` gap
turns the empty robot into a named failure, but the empty robot plan is repeated verbatim in 5 of 7. What keeps
every mode below the gate is scene structure the paint roles cannot see, the empty robot plan and street scenes whose
camera move frames the subject out, not the paint contract.

## Generator A/B

The [product selector](#product-selector) failures are scene construction, not paint: robot initials that come
back as one empty "Robot Head" group and are resent unchanged after the repair, and street follow-ups whose detail
sits on a bicycle the camera keeps off-frame. This experiment changes the generator's prompt, not the checks. The
system prompt's plan example was itself an empty plan: a Cat group and a Tail path with only a name, then a key
with no animation, which fails at its third step ("no active animation") and draws nothing.

Arms, all through the product path (`run.ts --arms p --vision`), same model, digest, Ollama 0.40.10 and options
as [Product selector](#product-selector), sampling run 1 temperature 0 seed 42, runs 2 and 3 temperature 0.6 seeds
1 and 2:

| Arm | Source | System prompt | Change |
|---|---|---|---|
| A | `f3187d6` (flipbook) | 15 804 chars | none |
| A + fresh | `f3187d6` with the diff `2acfb6d..ba860d1` applied, uncommitted (`dirty` in its run files) | 15 804 chars | diagnostic, robot only: C's repair on A's prompt |
| B | `2acfb6d` | 16 576 chars | `PLAN_EXAMPLE` (below) replaces the example; rule: every new part drawn in the same plan, never an empty group or a placeholder |
| C | `ba860d1`, `--fresh-repair` | 16 576 chars | B, and an `empty` repair restarts from the original request plus a one-line note of what the rolled-back plan added (`SessionConfig.freshEmptyRepair` at `ba860d1`, since removed), instead of echoing the failed plan |
| D | `292ad9f` | 17 179 chars | street only: B, and `CAMERA_EXAMPLE`, a worked pan from the camera's current x that keeps its subject in shot ([Street camera](#street-camera)) |

```json
{"steps":[{"command":"node.add","ref":"cat","params":{"type":"group","props":{"name":"Cat","transform":{"x":480,"y":300}}}},
 {"command":"node.add","ref":"","params":{"type":"ellipse","parent":"$cat","props":{"name":"Body","width":160,"height":90,"fill":"#F2A541","stroke":{"color":"#202020","width":4}}}},
 {"command":"node.add","ref":"tail","params":{"type":"path","parent":"$cat","props":{"name":"Tail","transform":{"x":75,"y":0},"points":[{"x":0,"y":0},{"x":50,"y":-50}],"fill":null,"stroke":{"color":"#202020","width":4}}}},
 {"command":"anim.new","ref":"","params":{"loop":"none","duration":6}},
 {"command":"keyframe.set","ref":"","params":{"nodeId":"$tail","prop":"transform.rotation","time":0,"value":0}},
 {"command":"keyframe.set","ref":"","params":{"nodeId":"$tail","prop":"transform.rotation","time":1,"value":-30}}]}
```

```sh
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects robot --out experiments/ink-style/out/generator-ab/B
```

Runs 2 and 3 add `--temperature 0.6 --seed 1` and `--seed 2`; arm C added `--fresh-repair` (a flag of `ba860d1` only); each arm ran from a
checkout of its source. Raw replies, plans and documents are in the gitignored `out/generator-ab/<arm>/` (street cells in
`out/generator-ab/street-<arm>/`).

### Robot

All 12 robot cases per arm: the 6 that failed in [Product selector](#product-selector) and the 6 controls. Per cell,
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
  ended by stop), and each of the 5 failed repairs resends it verbatim. The cells differ from
  [Product selector](#product-selector) (there strokes + accent failed in run 2, here in run 1, with 5 unapplied
  in both), and A + fresh, with the same first request, has a different first reply in 8 of 12 initials, so a single
  cell is not reproducible across runs here; B and C, with identical requests, have identical replies in all 12
  cases.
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
was off-frame in [Product selector](#product-selector) (strokes run 1, strokes + shades runs 2 and 3, strokes +
shades + accent run 1), against A and B on the same cells. D adds to the camera rule (17 179 chars in all):

```json
{"steps":[{"command":"camera.setup","ref":"cam","params":{}},
 {"command":"keyframe.set","ref":"","params":{"nodeId":"$cam","prop":"transform.x","time":0,"value":480}},
 {"command":"keyframe.set","ref":"","params":{"nodeId":"$cam","prop":"transform.x","time":6,"value":330}}]}
```

with the text: key the first value at the camera's current x/y and keep the requested subject in shot; lowering x
by d moves everything d to the left on screen; the example is a car drawn at x 600..760 on a 960x540 artboard,
panned right with the car in shot to the end (x 450..610 at 6 s). A test applies it and checks the car lands there.

```sh
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --arms p --subjects street --modes strokes --out experiments/ink-style/out/generator-ab/street-D
npx tsx experiments/ink-style/framing.ts experiments/ink-style/out/generator-ab/street-D
```

The other cells add `--modes strokes-shades-accent`, or `--modes strokes-shades --temperature 0.6 --seed 1` (and
`--seed 2`). [`framing.ts`](framing.ts) counts, at the 5 scene-check sample times (t = 0 and the clip's quarters),
those at which the subject (the follow-up's selection, with its descendants) and the follow-up's added nodes have a
drawn node whose box overlaps the artboard with the camera applied, without the camera exemption of the checks.

| Arm | Cell | Initial | Follow-up | First reply / plan / repair | Camera x keys | Subject in frame | Added detail in frame |
|---|---|---|---|---|---|---|---|
| A | strokes, run 1 | execute, kept | execute, kept | 0/2/2 | 0 s 0, 6 s -400 | 0/5 (n8 "Bicycle") | 0/5 ("Basket") |
| A | + shades + accent, run 1 | execute, execute, style, kept | kept | 1/1/2 | 0 s 480, 6 s 100 | 4/5 (n9 "Bicycle") | 5/5 ("Handlebars") |
| A | + shades, run 2 | execute, execute, style, kept | kept | 1/1/2 | 0 s 0, 6 s -400 | 0/5 (n10 "Bicycle") | 0/5 ("Bicycle Seat") |
| A | + shades, run 3 | execute, execute, style, kept | kept | 1/1/2 | 0 s 0, 6 s -300 | 5/5 (n1 "Camera", fallback) | 0/5 ("Window") |
| B | strokes, run 1 | execute, kept | kept | 1/2/2 | 0 s 0, 6 s -400 | 0/5 (n9 "Bicycle") | 1/5 ("Basket") |
| B | + shades + accent, run 1 | execute, style, kept | kept | 1/1/2 | 0 s 0, 6 s -300 | 0/5 (n10 "Bicycle") | 0/5 ("Handlebar") |
| B | + shades, run 2 | execute, style, kept | kept | 1/1/2 | 0 s 480, 6 s 200 | 4/5 (n8 "Bicycle") | 5/5 ("Handlebars") |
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
- **D (the worked camera pan) should be the default with B.** All 4 street cells that put the detail off-frame keep
  it in frame at every sample, and none keys the camera from 0 (A 3 of 4, B 2 of 4). It costs 603 characters more.
- **C (fresh corrective request) should not be the default.** Under B it never fires (no empty plan; replies equal
  B's in 12 of 12 cases), and on A's prompt it changes the resent plan's wording, not the outcome (5 unapplied in
  both). It is not in the product: the option and its flag exist only at `ba860d1`.
- **Gate.** No gate cell is re-measured here; the [Product selector](#product-selector) verdict stands: all four
  modes fail. Both defaults change the system prompt of every prompt, so every gate cell would need re-running at
  the final head `292ad9f`: the 36 product cases (12 robot, 12 walker, 12 street; 72 prompts) over runs 1 to 3. None
  of them has been measured at that head: the robot cells here ran at B (`2acfb6d`), 4 street cells at D, the
  walker not at all.
- Counts are single runs per cell. Identical requests gave a different first reply in 8 of 12 robot initials between
  A and A + fresh (B and C matched in 12 of 12), so a single cell's outcome can change on a rerun; the shifts above
  are across all cells of an arm.
