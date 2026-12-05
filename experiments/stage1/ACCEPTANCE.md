# Stage 1 acceptance run

Run on 2026-12-05 against the [Stage 1 exit gate](../../docs/PRODUCT_VISION.md#1--minimal-authoring-loop-done), at
commit `ddc18ac` (selection-scoped prompts).

## Environment

- Desktop UI in the browser dev server (`npm run dev -w @raveanima/desktop`, Chrome), Node 22.12, Ryzen 5 7600X,
  62 GB RAM.
- Ollama 0.40.10, `qwen3.8:27b`, Prompt panel defaults (`apps/desktop/src/prompt.ts`): think off, 3 attempts, scene
  checks on, temperature 0.7, a fresh seed per prompt, `num_ctx` 16384, `num_predict` 8192.
- The screen was locked, so the UI was driven with DOM events in the page (canvas pointer drag, Layers rename,
  drag-and-drop and Ctrl+G, Inspector fields, the Prompt panel's Run button). Diffs use `diffScenes` and
  `scopeViolations` from `@raveanima/agent`.

## Steps

| Step | Action | Latency, attempts | Outcome |
| --- | --- | --- | --- |
| 1 | Ellipse tool drag, renamed "Sun" in Layers, fill set in the Inspector | manual | ok |
| 2 | No selection: "A cartoon cat sitting on the floor of a cosy room next to a window." | 18.9 s incl. model load, 1 | Recognizable cat (head group, ears, eyes, legs, tail) and room with window, 21 commands, one undo step. Sun byte-identical, but the new Room covers it. |
| 3 | Layers: Sun dragged into the Window group above Sky and resized; LegL + LegR grouped (Ctrl+G) and renamed "Legs" | manual | ok, only the touched nodes changed |
| 4 | Tail selected; panel shows `Only the selected layer "Tail" can change`. "Make it longer and curl it up." | 0.7 to 3.7 s, 1 to 2 | 4 samples, undone between them; in each only the Tail changed. One curled it (replaced the ellipse with a curled path, kept); one made it longer; one hid it behind the body; one added an unrequested animation. |
| 5 | Tail selected: "Make the cat bigger and move it next to the window." | 21.2 s, 3 | Attempt 1 scaled the Cat group: rejected and corrected, naming `n11 "Cat"`. Attempt 3 drew a second cat as new nodes, which the rule allows. No existing node changed. Undone. |
| 5 | Same prompt, no selection | 2.0 s, 2 | The Cat group was scaled 1.5x (one off-canvas check retry); not moved next to the window. |
| 5 | Tail selected: "Move the whole cat to the left side of the room and make the window bigger." | 21.4 s, 3 | Attempts 1 and 2 rejected for the scope (Cat; five Window parts). Attempt 3 drew a whole new room and cat on top. No existing node changed. Undone. |
| 6 | Autosave, page reload, then the cat dragged on the canvas | manual | Restored document identical to the one before the reload; the drag changed only Cat x/y as one undo step |

The Save button was not used: in the browser it downloads a file. Autosave and reload covered reopening.

![Sequence](sequence.jpg)

![Scope line in the Prompt panel](panel-scope.jpg)

## What fails or is weak

- **Add-only regeneration.** When a scoped request asks for out-of-scope changes, the model gets around the
  rejection by drawing a duplicate (a second cat, or the whole scene) as new nodes, which the rule allows. Existing
  nodes stay byte-identical and one Undo removes it, but to the user it looks like regeneration. In both live
  cases attempt 3 found this route, so a scope rejection on the last attempt never happened live (the unit test
  covers that path). The owner kept this rule on 2026-12-05: new nodes stay allowed anywhere, and Undo removes a
  duplicate in one step.

![Scoped requests that asked for out-of-scope changes](scoped-duplicates.jpg)

- Replacing a selected node (delete and add) moves it to the top of its group: the curled tail now draws over the
  body.
- After a prompt, the last node the plan created is selected, so the next prompt is scoped to it unless the user
  presses Escape. The panel shows the scope, but this is easy to miss. The owner kept this behaviour on 2026-12-05.
- New prompt nodes go on top, so the room covered the hand-drawn Sun until it was moved by hand.
- The scope rule allows new nodes and clips, so a scoped prompt can still change how other layers look without
  editing them: a new node at the bottom of a clipping group becomes its mask, and a new active clip stops the
  other layers' motion (only the active clip plays).
- Model quality: 1 of 4 tail samples matched "curl it up"; "next to the window" was not followed without a
  selection either.

## Verdict

The Stage 1 exit gate is met. A recognizable scene was made from a prompt plus a hand-drawn shape. Selecting only
the tail revised it, and all other nodes stayed byte-identical in every sample. AI grouping was corrected in Layers,
and editing continued after a reload. The add-only regeneration above is an accepted limitation of the scope rule.
