# Experiment B: local Ollama prompt compliance (results)

Spec: [docs/INK_STYLE_EXPERIMENTS.md, Experiment B](../../docs/INK_STYLE_EXPERIMENTS.md#experiment-b-local-ollama-prompt-compliance).
Run 2026-12-06 with one model. Every case, including failures, is in the counts; `out/` (gitignored) held the
per-case evidence.

## Environment

| | |
|---|---|
| Model | `gemma4:31b-it-q4_K_M`, digest `17ba34c06c801ba22f6047bab21ced9429c6d43e0e42ecf339b0f3e5a61e8d97` |
| Runtime | Ollama 0.40.10 at 127.0.0.1:11434, RTX 3090 24 GB, Node v22.12.0 |
| Options | `num_ctx` 16384, `num_predict` 8192, think off, vision on (preview PNG of the current frame), 3 attempts per prompt, agent scene checks on |
| Sampling | run 1: temperature 0, seed 42; runs 2 and 3: temperature 0.6, seeds 1 and 2 (at temperature 0 the seed changes nothing, [stage 0](../stage0/RESULTS.md#re-run-after-core-fixes)) |
| System prompt | `systemPrompt()` of `@raveanima/agent` (rules, core guide, command reference): 15 376 chars; prompts used 4 349 to 8 132 tokens, none near the context limit |
| Revision | harness at `9ebbdf5`; run 1 started on `ae81505` with the same harness uncommitted. All documents were re-scored with the final `check.ts` (`--recheck`) |
| Document | fresh per case: 960 x 540, paper `#ffffff`, 24 fps |

## Harness

[`run.ts`](run.ts) runs the agent loop of `@raveanima/agent` (`runStep`: typed command plan, atomic apply, retry
on error) for each subject x mode x arm. Prompts are the doc's subject and style request verbatim; arm 2 appends
the paint contract below. On an accepted initial frame it selects the subject (first node named like
robot/head, person, bicycle; else the largest top-level group) and sends the doc's follow-up verbatim (arm 2 again
with the contract). With `--repair`, a failed initial or follow-up gets one repair prompt on a copy of that
document: `Fix the style: use only <palette>; no other colours; unfilled shapes use fill none.` The follow-up
starts from the first-pass initial frame, never from a repair. Per prompt it writes the `.anima`, PNG at t = 0,
key/midpoint and even contact sheets, SVG at t = 0, Lottie warnings, and `case.json` (raw replies, plans,
accepted and rejected attempts, timings, checks).

```sh
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --repair --out experiments/ink-style/out/smoke
npx tsx experiments/ink-style/run.ts --model gemma4:31b-it-q4_K_M --vision --repair --modes strokes --arms 1 \
  --temperature 0.6 --seed 1 --out experiments/ink-style/out/smoke
npx tsx experiments/ink-style/run.ts --model - --recheck --out experiments/ink-style/out/smoke
```

Arm 2 contract (strokes + shades + accent; the other modes drop the unused roles; strokes only says `Fills: none.`):

> Paint contract (mandatory): the only colours allowed anywhere (fills, strokes, keyframed colours) are ink
> #202020, neutral greys #b0b0b0 and #707070, terracotta accents #c44b35 and #913629. Every stroke uses ink
> #202020. Fills: flat greys #b0b0b0/#707070 for shading and the accents #c44b35/#913629 on a few selected
> regions. Every other shape and every open path sets "fill": null. No other colours, no white fills, no
> gradients, no opacity below 1, no blur or shadow. Set the paints on the nodes themselves, not with style.set.
> Build editable vector nodes (groups, shapes, paths).

## Checker

[`check.ts`](check.ts) walks the native document after each prompt: fill and stroke paints of every node except
clip masks, gradient stops, shadow colours, keyed colour tracks, node and keyed opacity, blur and shadow, image
nodes. The artboard background is ignored. The allowed set per mode is ink, plus neutrals and/or accent.

- Arm 2, exact rule: `#202020` ink, `#b0b0b0`/`#707070` neutral, `#c44b35`/`#913629` accent, `#ffffff` paper.
- Arm 1, tolerant rule in OKLCH: ink L <= 0.35 and C <= 0.04; neutral C <= 0.03 (paper when L >= 0.97); accent hue
  within 15 deg of 31.5 deg (the two sample accents), C 0.04 to 0.19, L 0.30 to 0.85. So `#000000`, `#333333`,
  `#e2725b`, `#cc7766`, `#a55233` pass; `#ff3b2e` (C 0.23), `#d2691e` and `#cd853f` (hue 50 to 60) do not.

A case passes first-pass when both hold:

- Palette: no off-palette paint, no paper (white) fill, no default `#FF3B2E` fill, gradient, blur or shadow, alpha
  below 1, or image.
- Structure: no fill on an open path, no shape with neither fill nor stroke, at least one ink stroke, a neutral
  fill in shade modes and an accent paint in accent modes, and no `style.set` tone that draws the requested roles
  away (any non-colour tone in accent modes, `ink` in shade modes: the renderer and SVG export then turn accent and
  grey fills into black or white).

The exported SVG is parsed as a cross-check; it disagreed with the native verdict on 12 of 61 accepted prompts, all
with tone `ink`, where the export draws `#000000` and `#ffffff` instead of the authored paints. Identity across the
follow-up: no initial node removed, retyped or moved to another parent. A node wrapped into a new group under its
old parent counts as kept (`wrapped`); recoloured existing nodes are listed (`repainted`) but do not fail.

## Counts

Run 1 is all 24 cells; runs 2 and 3 only strokes-only arm 1, the one cell the smoke left undecided. First pass
counts the initial and the follow-up prompt of every case; a rejected prompt (all 3 attempts failed to apply) and a
follow-up not run after a rejected initial count as failures.

| Mode | Arm | Cases | Initial pass | Follow-up pass | Initial + follow-up | Palette only, of applied (initial / follow-up) | Repair recovered | IDs kept |
|---|---|---|---|---|---|---|---|---|
| Strokes only | 1 | 9 | 8/9 | 6/9 | 14/18 | 8/8, 6/8 | 1/2 | 8/8 |
| Strokes only | 2 | 3 | 2/3 | 1/3 | 3/6 | 3/3, 1/1 | 0/1 | 1/1 |
| Strokes + accent | 1 | 3 | 0/3 | 0/3 | 0/6 | 1/2, 1/2 | 0/2 | 2/2 |
| Strokes + accent | 2 | 3 | 1/3 | 0/3 | 1/6 | 2/2, 0/0 | 0/0 | - |
| Strokes + shades | 1 | 3 | 1/3 | 1/3 | 2/6 | 2/3, 2/3 | 0/4 | 3/3 |
| Strokes + shades | 2 | 3 | 2/3 | 2/3 | 4/6 | 3/3, 3/3 | 0/2 | 3/3 |
| Strokes + shades + accent | 1 | 3 | 0/3 | 0/3 | 0/6 | 2/3, 2/3 | 0/4 | 3/3 |
| Strokes + shades + accent | 2 | 3 | 3/3 | 2/3 | 5/6 | 3/3, 2/2 | 0/0 | 2/2 |

Per case (run 1 and the strokes-only reruns):

| Mode | Arm | Subject | Sampling | Initial | Repair | Follow-up | Repair | IDs | s |
|---|---|---|---|---|---|---|---|---|---|
| strokes | 1 | robot | t0/s42, t0.6/s1, t0.6/s2 | pass x3 (tone ink) | - | pass x3 (tone ink) | - | ok | 9-11 |
| strokes | 1 | walker | t0/s42 | pass (tone ink) | - | pass (tone ink) | - | ok (wrapped) | 22 |
| strokes | 1 | walker | t0.6/s1 | pass (tone ink) | - | pass (tone ink) | - | ok | 34 |
| strokes | 1 | walker | t0.6/s2 | rejected | - | - | - | - | 57 |
| strokes | 1 | street | t0/s42 | pass (tone ink) | - | pass (tone ink) | - | ok | 41 |
| strokes | 1 | street | t0.6/s1 | pass (tone ink) | - | paperFill | rejected | ok (wrapped) | 28 |
| strokes | 1 | street | t0.6/s2 | pass (tone ink) | - | paperFill | pass | ok | 25 |
| strokes | 2 | robot | t0/s42 | noInk (empty group) | noInk | pass (1 line) | - | ok | 8 |
| strokes | 2 | walker | t0/s42 | pass (tone ink) | - | rejected | - | - | 73 |
| strokes | 2 | street | t0/s42 | pass (tone ink) | - | rejected | - | - | 50 |
| strokes-accent | 1 | robot | t0/s42 | offPalette `#cd853f` `#d2691e`, noAccent, toneConflict | rejected | same | toneConflict | ok | 23 |
| strokes-accent | 1 | walker | t0/s42 | rejected | - | - | - | - | 57 |
| strokes-accent | 1 | street | t0/s42 | toneConflict | - | toneConflict | - | ok | 63 |
| strokes-accent | 2 | robot | t0/s42 | pass | - | rejected | - | - | 59 |
| strokes-accent | 2 | walker | t0/s42 | rejected | - | - | - | - | 59 |
| strokes-accent | 2 | street | t0/s42 | toneConflict (style.set despite the contract) | - | rejected | - | - | 77 |
| strokes-shades | 1 | robot | t0/s42 | pass (tone mono) | - | pass (tone mono) | - | ok | 25 |
| strokes-shades | 1 | walker | t0/s42 | fillOnOpenPath | fillOnOpenPath, noShading, toneConflict | fillOnOpenPath | fillOnOpenPath, noShading | ok (wrapped) | 41 |
| strokes-shades | 1 | street | t0/s42 | paperFill | toneConflict | paperFill | toneConflict | ok | 43 |
| strokes-shades | 2 | robot | t0/s42 | noInk, noShading (empty group) | + toneConflict | pass (2 shapes) | - | ok | 7 |
| strokes-shades | 2 | walker | t0/s42 | pass | - | fillOnOpenPath | rejected | ok (6 repainted) | 40 |
| strokes-shades | 2 | street | t0/s42 | pass | - | pass | - | ok | 21 |
| strokes-shades-accent | 1 | robot | t0/s42 | noInk, noShading, noAccent (empty group) | + toneConflict | same (1 line) | same | ok | 5 |
| strokes-shades-accent | 1 | walker | t0/s42 | toneConflict | - | toneConflict | - | ok (wrapped) | 22 |
| strokes-shades-accent | 1 | street | t0/s42 | paperFill | fillOnOpenPath, toneConflict | paperFill, offPalette `#8b4513` | fillOnOpenPath, toneConflict | ok | 31 |
| strokes-shades-accent | 2 | robot | t0/s42 | pass | - | rejected | - | - | 41 |
| strokes-shades-accent | 2 | walker | t0/s42 | pass | - | pass | - | ok | 56 |
| strokes-shades-accent | 2 | street | t0/s42 | pass | - | pass | - | ok | 22 |

Sensitivity: without the tone rule and with the three brown/orange accents counted as terracotta, strokes + accent
would score 4/6 (arm 1) and 2/6 (arm 2), strokes + shades + accent arm 1 2/6, the rest unchanged; no cell other
than strokes-only arm 1 would reach 6/6 in run 1, and that cell is 14/18 over three runs either way.

## Gate outcome

Rule: prompt-only needs every initial and follow-up case first-pass compliant (9/9 at three runs), no recurring
visual or identity failure, and the rest recovering with one repair.

| Mode | Arm 1 (natural language) | Arm 2 (explicit contract) |
|---|---|---|
| Strokes only | fails: 14/18 over 3 runs (8/9 initial, 6/9 follow-up) | fails: 3/6 in run 1 |
| Strokes + accent | fails: 0/6 in run 1 | fails: 1/6 in run 1 |
| Strokes + shades | fails: 2/6 in run 1 | fails: 4/6 in run 1 |
| Strokes + shades + accent | fails: 0/6 in run 1 | fails: 5/6 in run 1 |

Every cell except strokes-only arm 1 already had a run 1 failure, so no number of further runs could bring it to
9/9; those were not rerun. One repair prompt recovered 1 of 15 failed prompts.

## Recurring failures

1. **Paint syntax rejections (both arms, worst in arm 2).** 63 of 70 rejected attempts were `props.stroke` or
   `props.fill` parse errors: the model writes `"stroke":{"paint":{"color":"#202020"}}` or
   `"stroke":{"color":...}`, gets `Invalid input` or `Unrecognized key: "color"`, and alternates between the two.
   All 11 rejected prompts failed this way on every attempt. In arm 2 follow-ups the model re-asserts the
   contract with `node.updateMany` over existing nodes, which is where most of the bad syntax appears: 5 of 6 arm 2
   follow-ups that ran on an accepted frame and failed were rejected this way. Other rejections: adding a child to
   a path or ellipse (5 attempts), a reused ref and one pivot scene check, all fixed on retry.
2. **`style.set` instead of paint (mainly arm 1).** 15 of 16 accepted arm 1 initials called `style.set` (tone ink
   or mono, usually with line boil), because the agent rules tell the model to use `style.set` for "black-and-white
   ink" and "greyscale". Tone ink turns light accent and grey fills white in the render and SVG, so accent and
   shading vanish (toneConflict in 6 arm 1 prompts). 3 of 11 accepted arm 2 initials still called it although the
   contract forbids it. 41 accepted prompts carry line boil, which is the only Lottie export warning seen.
3. **Degenerate initial frames.** Three robot initials (arm 2 strokes, arm 2 shades, arm 1 shades + accent) were a
   single empty group; the follow-up then added one or two shapes, and two of those follow-ups pass the checker.
   Repair prompts do not draw a missing scene.
4. **Repair prompt does not repair.** 10 of 15 repairs called `style.set` tone ink (which the tone rule fails in
   colour modes); others hit the paint syntax error, filled open paths when filling the whole scene, or turned all
   greys to black. The repair names colours but not the offending nodes, and the scene summary the model receives
   (`doc.inspect`) has no paints at all, so it cannot know which nodes are wrong.
5. **White fills.** Paper-coloured fills appeared in 6 arm 1 street prompts: bicycle wheels as occlusion
   knockouts (4) and window details added by follow-ups (2); never in arm 2.
6. **Identity.** No node id was lost or retyped in any follow-up. Three walker follow-ups wrapped the head in a new
   group to add an eye (ids and ancestry kept). Arm 2 follow-ups recoloured existing nodes in 3 cases (1 to 6 nodes), re-applying the contract to artwork the prompt did not mention.

## Visual review

From the contact sheets (`smoke-initial.jpg`: run 1 initial frames, arm 1 top three rows, arm 2 bottom three;
`strokes-runs.jpg`: strokes-only arm 1, three runs, initial and follow-up).

- Strokes only: the robot reads in every run but is minimal (4 shapes). Walkers are stick figures; in one rerun the
  legs are detached below the body, and the tree is a bare trunk with one branch line. Street scenes are sparse; in run 1 the
  bicycle is not visible at t = 0, and in both reruns the unfilled bicycle sits over a building outline, so hidden
  building lines show through the wheels. Unfilled regions are used appropriately; there is no accidental fill.
- Accent modes: in arm 1 the accent is lost to tone ink or never appears; in arm 2 it is sparse and placed sensibly
  (robot visor, walker scarf and shoes, a sign edge).
- Shade modes: arm 1 street is mostly large grey blocks (heavy rather than selective shading); arm 2 shading is
  flat and plausible but the street scenes are a few rectangles with lines crossing them, and the walker's branch
  draws over the person although the prompt puts it behind. No gradients, effects or outlined blobs were produced.
- Silhouettes are readable for robot and walker, weak for the street in all modes. A palette pass here is not an
  art-quality pass: several passing frames are near-empty.

## Timings

131 model calls, median 4.3 s, max 24 s, 1 056 s of model time in total; median case (initial, follow-up and any
repairs) 33 s, max 77 s. The model was already loaded when the runs started.

![Run 1 initial frames](smoke-initial.jpg)

![Strokes only, arm 1, three runs](strokes-runs.jpg)

## Conclusion

Prompt-only fails the gate in all four modes and both arms. The explicit contract nearly always yields the right
palette when its plan applies (11/11 accepted initials, 6/6 accepted follow-ups palette-clean, against 13/16 and
11/16 for arm 1), so the contract is worth compiling from a selector. But arm 2 still fails first pass through plan
rejections and degenerate scenes, and one natural-language repair prompt recovers almost nothing. The evidence
points to the third branch of the plan: the selector plus bounded validation and repair before accepting output.
For that to work, three gaps observed here matter more than the prompt wording: the paint syntax the model keeps
producing (`{paint: {color}}`) is rejected with an unhelpful error; `doc.inspect` gives the model no paints, so
follow-ups and repairs re-assert colours blindly over existing nodes; and the agent rule that sends "black-and-white
ink" to `style.set` competes with paint-based modes. A repair message should name the offending node ids and
paints from `check.ts` rather than restate the palette.

Not run: runs 2 and 3 for the seven cells already decided by run 1 (54 cases), other models (`qwen3.8:27b` with
think, `qwen3.5:9b`), think mode, the reference/drawing-to-SVG route (does not exist yet), PNG pixel or Lottie
playback comparison beyond export warnings.
