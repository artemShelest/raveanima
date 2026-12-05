# Stage 2 acceptance run

Run on 2026-12-05 against the [Stage 2 exit gate](../../docs/PRODUCT_VISION.md#2--motion-and-simple-camera-done),
at commit `8560cd8` (camera group for pan and zoom).

## Environment

- Desktop UI in the browser dev server (`npm run dev -w @raveanima/desktop`, Chrome), Node 22.12, Ryzen 5 7600X,
  62 GB RAM.
- Ollama 0.40.10, `qwen3.8:27b`, Prompt panel defaults (`apps/desktop/src/prompt.ts`): think off, 3 attempts, scene
  checks on, temperature 0.7, a fresh seed per prompt, `num_ctx` 16384, `num_predict` 8192.
- Driven with DOM events and keys in the page (Prompt panel Run button, Layers clicks, Escape, Animate mode, timeline
  click, Inspector field, Ctrl+Z / Ctrl+Shift+Z, Play). Diffs use `diffScenes` and `scopeViolations` from
  `@raveanima/agent` on the document after each step.

## Camera approach

The owner's decision: no camera primitive. The scene lives in one top-level group, and pan and zoom are that group's
`transform.x/y` and `scaleX/scaleY` tracks in the active clip, so they share keyframes, easing, undo and export with
every other track. `camera.setup` (core command, allowlisted for the prompt agent) creates the group around every
top-level node with its pivot at the artboard centre, marks it with `doc.camera` (rename-proof; it counts only while
it names a top-level group), and on repeat moves top-level nodes added since into it. Two rules in
`packages/agent/src/context.ts` send camera requests to it and new nodes into it. These rules change the system prompt, so Stage 0's
recorded `system-prompt-checks.txt` is no longer byte-identical with the current one.

Why a command and not rules alone: in a Node probe with the same model, rules plus `node.group` / `node.setPivot`
zoomed right 7 of 7 times but panned right 1 of 5 (it offset the new group by hand, keyed the wrong way or gave up).
With `camera.setup` it set up 2 of 2, zoomed 8 of 8 and panned right 6 of 6, after one rule line saying the camera's
x/y rest at its pivot, not 0 (without it 3 of 3 keyed from 0 and the scene jumped 640 px).

## Steps

| Step | Action | Latency, attempts | Outcome |
| --- | --- | --- | --- |
| 1 | Empty 1280x720 doc, no selection: "A cartoon cat sitting on the floor of a cosy room next to a window." | 33.0 s incl. model load, 1 | Cat and room, 46 commands, top level Room and Cat |
| 1 | "Set up the camera." | 3.9 s, 1 | `camera.setup`: Camera wraps Room and Cat, pivot at (640, 360); only their parent changed |
| 2 | "Make the cat wag its tail." | 9.9 s, 2 | Attempt 1 failed the pivot check; attempt 2 set the tail pivot at its base, made the 6 s shot and a 0.8 s wag repeated to the end |
| 3 | Tail selected in Layers: "Make the wag slower." | 6.0 s, 1 | Wag cycle 0.8 s to 3 s. Only the tail's rotation track changed; every other node, track, root and `doc.camera` identical; no scope violation |
| 4 | Escape, then "Slowly zoom in on the cat over the whole shot." | 2.4 s, 1 | Camera pivot set on the cat, scale 1 to 1.6 over 0 to 6 s. Only the Camera's pivot and two new Camera tracks; tail node and tracks identical; node ids unchanged |
| 5 | Animate mode, Camera selected, playhead at 3 s, Inspector X 430 to 330 | manual | Auto-key adds a Camera x track (one undo step). Ctrl+Z undid only it, redo restored it; two Ctrl+Z undid it and then the AI zoom, in order; redo restored both |
| 6 | Scrub to 0, 1.5, 3, 4.5, 6 s; Play | manual | Wag, zoom and pan play together; `raveanima sheet` on the final document below |
| 7 | Export SVG at 3 s from the editor; CLI PNG at 3 s | | SVG camera matrix equals the editor's evaluated one; editor canvas and CLI PNG differ by 0.26/255 on average (antialiased edges only) |

![Contact sheet of the final shot: wag, zoom and hand-keyed pan](sheet.jpg)

![Animate mode: Camera scale and x tracks above the tail's rotation](camera-timeline.jpg)

![Editor canvas (left) and CLI export (right) at 3 s](editor-vs-cli.jpg)

The run log, the document after every step and the frames are kept outside the repo
(`stage2-gate/RUN-LOG.txt` in the session scratchpad).

## What fails or is weak

- **Pan to a named target.** "Pan from the window to the cat" put the points' own x into the camera keys, so the
  view moved the wrong way: 0 of 2 in the probe, 1 of 3 with a centring formula in the rules (not kept). The model
  reads camera x as "where the camera looks"; the group's x is where the scene goes. Pan by a direction and zoom
  on a point work.
- Hand-drawn shapes land at the top level, outside the Camera group, so a pan or zoom leaves them in place until
  `camera.setup` runs again ("Set up the camera."; the rules ask a camera prompt to run it first, but the live zoom
  skipped it because the camera existed). The desktop has no automatic placement into the camera.
- Re-running `camera.setup` while the camera is moved or zoomed at the playhead refuses to sweep in a top-level node
  that has its own transform tracks (it could not keep its place); the error names the node and the fix.
- With parts selected, a camera request fails the selection scope (setting up or keying the camera changes layers
  outside it); select the Camera, or nothing, to pan or zoom.
- Panning past the scene's edge shows the empty background; no check notices a partial reveal.
- Selecting the Camera outlines every node in the scene, which is busy on the canvas.
- A prompt's undo entry is labelled with its first command ("Set pivot"), not the request.
- Parallax was not evaluated; with this approach it would be nested groups with their own pan tracks.

## Camera primitive

Not needed for the gate: one group, its tracks and one setup command did everything above, and export and the
player render it with no camera code. A primitive would earn its place for look-at framing ("pan to the window",
"follow the cat"), where the camera's own position is the natural value to key, and possibly for parallax depth.

## Verdict

The Stage 2 exit gate is met. A character was animated by prompt; selecting only the tail revised its motion and
nothing else changed; a prompted zoom and a hand-keyed pan changed only the Camera group's tracks with every object
id and the tail tracks intact; scrub and play showed both; manual and AI edits undid and redid in order from one
history through the same commands. Pan to a named target is weak and is the case for a later camera primitive.
