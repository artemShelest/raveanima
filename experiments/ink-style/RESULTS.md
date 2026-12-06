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
current checker and has none yet (selection: the case's subject, not the selection at run time).

## Checker

[`check.ts`](check.ts) `checkDocument` scores what is drawn, not raw document fields:

- Frames: every animation at each frame of the document fps up to its end (strided to `MAX_GRID_FRAMES`, with a
  `framesCapped` note, for longer clips), plus each key time and each midpoint between keys, evaluated as drawn with
  cadence holds (`sampleTimes`). No saved document hit the cap. Animated colours, whole-paint keys, stroke widths keyed from 0 and gradient stops are scored
  as evaluated. All animations are scored, not only the active one.
- Drawn nodes only: hidden nodes, nodes at effective opacity 0, clip masks and alpha-0 colours are skipped
  (`drawn`). Fills count only on closed shapes, as every renderer and export draws them; a fill on an open path is
  a note, not a failure.
- Roles: strokes and text are line work and must classify as ink. Fills must be from `fillClasses(mode)`:
  none in strokes only, accent in accent modes, neutral in shade modes. A palette colour in the wrong role is
  `wrongRole`; any other colour is `offPalette` (unparseable colour strings included); white fills are
  `paperFill`; the `#FF3B2E` default is `defaultFill`.
- Classes: arm 2 uses the exact `SWATCHES`, arm 1 the tolerant OKLCH rule (constants `GREY_MAX_C` to `ACCENT_L`).
- Tone: when `style.set` sets a tone, each frame is scored again as the tone renders it (`toned`); the palette
  passes only if both the authored and the rendered paints pass. So tone ink fails the exact rule (it draws
  `#000000` lines) and paints light fills white. `toneConflict` additionally fails a tone that removes the
  requested accent or shading.
- Palette failures (`PALETTE_KINDS`) also include gradients, blur or shadow, alpha below 1, images, and an artboard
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
