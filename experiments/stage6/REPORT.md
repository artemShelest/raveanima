# Stage 6 report: portable vector animation formats

Research for [Stage 6](../../docs/PRODUCT_VISION.md#6--portable-vector-animation-bonus), 2026-12-06. Harness,
scenes and reproduction: [README.md](README.md); the run's tables and player log: [results/](results/results.md).
Evidence is marked **M** (measured here), **D** (documented, linked) or **I** (inferred). Every clip the run plays
loops or plays once, so the [loop handling](#exporter-findings) leaves its Lottie files and tables as they are;
`export.ts` now also logs a play-once warning for the `none` fixtures.

## Answer

- **No new format is warranted.** The vision's bar is a demonstrated shortcoming that an existing format or a small
  extension cannot resolve. In three independent players, Lottie from the existing exporter stays within 0.4/255 of
  RaveAnima's own render on the cartoon scenes without boil and 0.9/255 on the gradient-heavy owl (per-frame mean
  difference, both its mean over the sampled frames and its worst frame): camera, easing, tones, and holds where the run can see them (on threes clearly, on twos weakly). Line boil
  is the one effect it loses. Carrying it as path keyframes is possible at an estimated MB-scale payload; the
  dotLottie export carries every clip and the state machine, which switched clips on real pointer events in
  dotlottie-web, crossfades cut (M). A new format would need its own player on every platform, which is what
  Lottie/dotLottie already has.
- **Authoring vs playback.** `.anima` stays the editable project and, through `<anima-player>` and the HTML embed,
  the exact web delivery: every effect, and the state machine reacted to real pointer events in the run (M). The
  player costs 33.0 KB raw / 11.9 KB brotli per page. Lottie JSON is the portable single-clip export; dotLottie v2
  is the portable container: the export holds every clip and the state machines with each clip's loop mode (M,
  [finding 4](#exporter-findings)).
  Raster video stays the fallback where no vector player exists. Animated SVG and Rive `.riv` are not recommended
  as targets ([below](#animated-svg)).

## Scenes and players

Seven scenes from four documents ([README](README.md#scenes)): three fixtures from earlier gates and the upstream
owl example, four as authored and three restyled with `style.set`. They are the Stage 2 cat with camera zoom and
pan; the same on twos with boil, in colour and in ink (the Stage 3 gate setting); the Stage 4 traced cat walk,
smooth and on threes; the ink-style street scene the model styled itself (on twos, ink, boil 10, camera); the owl
(gradients, three clips, a state machine). Each goes through the real exporters and is rendered at 9 sampled
frames, every frame of the first holds included, by:

| Player | Format | Engine |
| --- | --- | --- |
| skottie | Lottie JSON | Skia Skottie (`canvaskit-wasm` 0.42.0, Node) |
| lottie-web | Lottie JSON | lottie-web 5.13.0, SVG renderer, headless Chrome 157 |
| dotlottie | `.lottie` v2 from `exportDotLottie`, its initial animation | `@lottiefiles/dotlottie-web` 0.83.2 (ThorVG, WASM), Chrome |
| smil-flipbook | animated SVG | Chrome's SMIL on an experimental baked flipbook (`flipbook.ts`) |
| html-embed | `.anima` in HTML | `<anima-player>` (Canvas2D), Chrome |

All of them rendered every scene without errors. The reference is RaveAnima's headless PNG (Skia). Metric (Stage
4's): per frame, the mean absolute channel difference out of 255 and the share of pixels off by more than 32; the
tables give the mean of those over the 9 frames, and the worst single frame.

## Fidelity (M)

Mean over the sampled frames:

| Player | cat-camera | cat-twos-boil | cat-ink-twos-boil | cat-walk-traced | cat-walk-threes | street-ink | owl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| skottie | 0.027 / 0.004 % | 1.28 / 1.63 % | 7.10 / 4.45 % | 0.003 / 0 % | 0.003 / 0 % | 6.63 / 3.37 % | 0.22 / 0.02 % |
| lottie-web | 0.32 / 0 % | 1.58 / 1.63 % | 7.10 / 4.45 % | 0.36 / 0.02 % | 0.36 / 0.02 % | 6.63 / 3.37 % | 0.45 / 0.03 % |
| dotlottie | 0.075 / 0.06 % | 1.29 / 1.61 % | 7.09 / 4.45 % | 0.091 / 0.07 % | 0.088 / 0.06 % | 6.62 / 3.37 % | 0.90 / 0.04 % |
| smil-flipbook | 0.013 / 0 % | 0.010 / 0 % | 0.022 / 0.01 % | 0.030 / 0.02 % | 0.030 / 0.02 % | 0.006 / 0 % | 0.40 / 0 % |
| html-embed | 0.006 / 0 % | 0.007 / 0 % | 0.001 / 0 % | 0.007 / 0 % | 0.007 / 0 % | 0 / 0 % | 0.38 / 0 % |

Worst sampled frame (each cell its own maximum):

| Player | cat-camera | cat-twos-boil | cat-ink-twos-boil | cat-walk-traced | cat-walk-threes | street-ink | owl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| skottie | 0.036 / 0.005 % | 1.55 / 1.98 % | 8.49 / 4.79 % | 0.004 / 0 % | 0.003 / 0 % | 7.34 / 3.80 % | 0.22 / 0.02 % |
| lottie-web | 0.35 / 0.002 % | 1.87 / 1.95 % | 8.49 / 4.79 % | 0.37 / 0.02 % | 0.37 / 0.02 % | 7.34 / 3.79 % | 0.46 / 0.03 % |
| dotlottie | 0.14 / 0.18 % | 1.55 / 1.91 % | 8.48 / 4.79 % | 0.10 / 0.08 % | 0.095 / 0.07 % | 7.33 / 3.80 % | 0.90 / 0.05 % |
| smil-flipbook | 0.017 / 0 % | 0.011 / 0 % | 0.028 / 0.02 % | 0.032 / 0.02 % | 0.032 / 0.02 % | 0.009 / 0.01 % | 0.41 / 0.01 % |
| html-embed | 0.008 / 0 % | 0.008 / 0 % | 0.001 / 0 % | 0.007 / 0 % | 0.007 / 0 % | 0 / 0 % | 0.38 / 0 % |

The same Lottie frames against RaveAnima rendered **without boil** (same cadence and tone), all sampled frames:

| Player | cat-twos-boil | cat-ink-twos-boil | street-ink |
| --- | --- | --- | --- |
| skottie | 0.027 / 0.004 % | 0.061 / 0.06 % | 0.004 / 0 % |
| lottie-web | 0.32 / 0 % | 0.053 / 0.04 % | 0.005 / 0 % |
| dotlottie | 0.075 / 0.06 % | 0.33 / 0.19 % | 0.029 / 0.01 % |

Holds: only the sampled frames inside a hold (frame not a multiple of the cadence), against the unboiled render,
next to the control, RaveAnima's smooth render at those frames, which is what a player that ignored the holds would
score:

| Player | cat-twos-boil | cat-ink-twos-boil | cat-walk-threes | street-ink |
| --- | --- | --- | --- | --- |
| skottie | 0.029 | 0.068 | 0.003 | 0.004 |
| lottie-web | 0.33 | 0.055 | 0.36 | 0.005 |
| dotlottie | 0.080 | 0.34 | 0.087 | 0.029 |
| control: smooth render | 0 | 0.008 | 0.68 | 0.18 |

- **Boil.** Without boil every Lottie player is within 0.4/255 on the cartoons and 0.9/255 on the owl, worst frame
  included. On boil scenes the gap is the boil: 1.3/255 in colour, 7/255 in ink, where every line is black on white.
  The exporter warns about it.
- **Holds.** On threes (the walk, no camera) Skottie and ThorVG match the held drawing at 0.003 and 0.087 against a
  0.68 control; lottie-web's 0.36 floor leaves it only 2x under the control. On twos the evidence is weaker:
  street-ink 0.004 to 0.029 against 0.18, and on the cat none, because its camera moves every frame by design and
  the tail barely moves within a hold (control 0). Structurally the exporter writes one hold key per drawing (M:
  the cat's 9 keyframes become 95 on twos).
- **Same renderer, different rasteriser.** The SMIL flipbook is RaveAnima's own SVG drawn by Chrome, and the embed is
  RaveAnima's renderer on Chrome's canvas; both are within 0.04/255 on the six cartoon scenes. The owl's 0.40 and
  0.38 come from Chrome rasterising its gradients and many overlapping translucent shapes differently from Skia (I,
  not isolated). Likewise lottie-web's steady 0.3 to 0.45 looks like edge antialiasing and ThorVG's 0.9 on the owl
  like gradient banding (I, from the difference images, not isolated); none is visible at 1x.
- **State machine.** In the embed, real pointer events on the owl gave Idle, then Alert on hover, Hoot on click and
  Idle again after leaving (M, `results/players.json`). For the comparisons above the harness switches the machine
  off and seeks the paused player.

![RaveAnima, the three Lottie players, the SMIL flipbook and the embed at frame 46 of cat-ink-twos-boil](players-ink.jpg)

## Size (M)

Raw / brotli 11 (gzip -9 in [results](results/results.md)); `.lottie` and video are already compressed. KB unless
marked.

| Format | cat-camera | cat-twos-boil | cat-ink-twos-boil | cat-walk-traced | cat-walk-threes | street-ink | owl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `.anima` as saved | 36.9 / 1.8 | 37.0 / 1.9 | 37.0 / 1.8 | 36.4 / 1.8 | 36.4 / 1.8 | 16.6 / 1.0 | 525 / 16.6 |
| `.anima` minified | 19.7 / 1.6 | 19.7 / 1.7 | 19.7 / 1.7 | 16.6 / 1.6 | 16.6 / 1.6 | 8.5 / 0.9 | 272 / 15.4 |
| Lottie JSON | 20.4 / 1.5 | 22.6 / 1.7 | 26.6 / 1.6 | 42.2 / 3.1 | 32.6 / 2.6 | 10.0 / 1.1 | 303 / 11.4 |
| dotLottie, every clip | 2.1 | 2.6 | 2.4 | 5.6 | 4.4 | 1.7 | 46.8 (3 clips; 47.3 with its state machine) |
| HTML embed | 53.2 / 13.7 | 53.3 / 13.6 | 53.3 / 13.7 | 50.2 / 13.6 | 50.2 / 13.6 | 42.1 / 12.8 | 305 / 27.4 |
| SVG, one frame | 10.4 / 1.8 | 139 / 32.1 | 153 / 32.1 | 5.3 / 1.1 | 5.3 / 1.1 | 38.3 / 7.3 | 120 / 10.8 |
| SMIL flipbook (experimental) | 1.9 MB / 7.9 | 25.0 MB / 2.7 MB | 27.6 MB / 2.8 MB | 1.9 MB / 9.3 | 646 / 3.9 | 5.5 MB / 475 | 43.4 MB / 107 |
| Boil as Lottie keys (estimate) | | 9.4 MB / 1.9 MB | ≥ 9.4 MB / 1.9 MB | | | ≥ 1.7 MB / 353 | |
| MP4 (H.264 crf 18) | 331 | 627 | 1.6 MB | 650 | 485 | 598 | 1.1 MB |
| WebM (VP9 crf 30, alpha) | 276 | 490 | 2.0 MB | 752 | 477 | 541 | 820 |

- **Transport compression decides the ranking.** Served with brotli, Lottie JSON (1.1 to 3.1 KB, owl 11.4) and even
  the `.anima` (0.9 to 1.9 KB, owl 15.4) are smaller than dotLottie (1.7 to 5.6 KB) in every one-clip scene; with
  gzip, Lottie JSON still is. The owl's `.lottie` holds all three clips (46.8 KB) against one in its Lottie JSON.
  dotLottie is the smallest self-contained, already-compressed file (deflate), which matters only where nothing
  compresses in transit: app bundles, downloads, some CDNs.
- Lottie JSON is near the minified `.anima` size, except where a property's x and y keys sit at different times:
  the exporter then bakes it per frame (I, `lottie.ts`), so the walk's Lottie is 2.5 times its `.anima` (420
  keyframes, M).
- The HTML embed adds the player bundle (33.0 KB raw, 11.9 KB brotli) to the document.
- **Boil is heavy geometry.** The boiled outline is cut on a 12-unit mesh, so one boiled frame of the cat is a 139 KB
  SVG against 10 KB unboiled (M). `boil-bake.ts` sizes the payload of one hold key per drawing per shape in the
  exporter's path encoding: 9.4 MB raw / 1.9 MB brotli for the 6 s cat on twos, 1.7 MB / 353 KB for the street
  scene. This is an estimate: no such Lottie was built or played, and in ink the bands would add their own copies,
  so the ink figures are lower bounds. A 3-drawing boil cycle, the classic hand-drawn loop, would be 30 and 24 times
  smaller (I, arithmetic).
- The baked SMIL flipbook is 0.6 to 43 MB raw. Brotli finds the repetition (8 KB for the smooth cat, 107 KB for the
  owl); boil defeats it (2.7 MB), and gzip's 32 KB window mostly misses it.
- Video is the fallback, not the vector goal: 0.3 to 2 MB per 6 s clip at 1x, bound to that resolution.

## Format by criterion

| Criterion | `.anima` + player / embed | Lottie JSON | dotLottie v2 | Animated SVG | Rive `.riv` | Video / APNG / WebP |
| --- | --- | --- | --- | --- | --- | --- |
| Vector fidelity | Exact renderer (M) | Within 0.4/255 (owl 0.9) without boil in 3 players (M); text not exported, images, blur, shadow and clipping top level only, all warned | Same Lottie (M, ThorVG) | Static `exportSvg` exact ([Stage 3](../stage3/ACCEPTANCE.md)); flipbook within 0.04/255 on cartoons (M) | We cannot write it | Raster, resolution-bound |
| Easing | All eases | Every RaveAnima ease is a cubic, exported as bezier keys (M: walk 0.003/255) | Same | Flipbook bakes; SMIL `keySplines` could carry it (I) | n/a | Baked |
| Holds, on twos/threes | Yes | Hold keys (`h: 1`, [spec](https://github.com/lottie/lottie-spec/blob/main/schema/properties/base-keyframe.json)) per drawing, camera keys left smooth; matched on threes, weakly on twos (M) | Same | Flipbook bakes; [`calcMode="discrete"`](https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/calcMode) | n/a | Baked |
| Loops | none / loop / pingpong | No loop field, the player decides ([spec](https://github.com/lottie/lottie-spec/blob/main/docs/specs/composition.md)); pingpong baked, play-once warned ([finding 2](#exporter-findings)) | Only in a state machine's PlaybackState `loop`, `mode: "Bounce"` ([spec](https://dotlottie.io/spec/2.0/)); exported per state as `loop`, pingpong baked; a clip no state plays is warned if play-once ([finding 4](#exporter-findings)) | `repeatCount` | n/a | Player loop only |
| Several clips | Yes | One per file; the others warned ([finding 1](#exporter-findings)) | Every clip, the active one initial (M: the owl's 3 clips, 46.8 KB, each loaded by id in dotlottie-web) | No | n/a | One |
| State machines | Yes; pointer probe passed (M) | Dropped, warned ([finding 1](#exporter-findings)) | Exported: states, inputs, guards, pointer interactions on top-level layers, exit time 1 on play-once clips; crossfades cut, nested listeners and other exit times warned; runs in dotlottie-web when the page names it (M, [finding 4](#exporter-findings)) | Needs JS | Yes ([docs](https://rive.app/docs/runtimes/getting-started)) | No |
| Camera | Group transform | Nested group transforms (M: 0.027/255) | Same | Baked | n/a | Baked |
| Tone (ink, mono) | Yes | Recoloured shapes and ink bands (M: 0.05 to 0.33/255); images keep colour, warned | Same | Yes | n/a | Baked |
| Line boil | Yes, procedural | Lost, warned (M: 1.3 to 7/255); bakeable as path keys at an estimated MB scale | Same | Flipbook bakes it, MB scale (M) | n/a | Baked |
| Players | Browsers only (web component, Canvas2D) | lottie-web, lottie-android, lottie-ios, Skottie, ThorVG, Windows; hold keys supported everywhere in [Airbnb's table](https://github.com/airbnb/lottie/blob/master/supported-features.md) | [dotlottie-rs](https://github.com/LottieFiles/dotlottie-rs) on ThorVG: web, Android, iOS, Flutter, React Native | Browsers, [97 % SMIL](https://caniuse.com/svg-smil), also in `<img>` ([spec](https://w3c.github.io/svgwg/specs/integration/)); no native mobile playback (I); [Gmail rasterises](https://www.caniemail.com/features/image-svg/) | Official MIT runtimes: web, mobile, C++, game engines ([docs](https://rive.app/docs/runtimes/getting-started)) | Everywhere; transparent video needs [HEVC-alpha](https://developer.apple.com/videos/play/wwdc2019/506/) plus [WebM](https://caniuse.com/webm) |
| Tooling | Our CLI, MCP, editor | `@lottie-animation-community/lottie-specs` 0.3.2 ([LAC schema](https://github.com/lottie/lottie-specs-js)) on each scene's active-clip `lottie.json` (not per-clip files or `.lottie`): 0 errors, only Bodymovin legacy-field warnings (`v`, `ddd`, `sr`, `st`, `bm`, `meta`) (M) | Written by `exportDotLottie`; [`dotlottie-js`](https://github.com/dotlottie/dotlottie-js) validates and reads back every scene's (M) | Any SVG tool; no structure left for editing | Rive editor; [RML](https://rive.app/docs/runtimes/advanced-topic/rml) compiled by the Rive CLI | Any |
| Audio (note) | None | Not in the spec; lottie-web plays audio layers [through Howler](https://github.com/airbnb/lottie-web/wiki/Audio) | Not in the spec | No | [Audio events](https://rive.app/docs/editor/events/audio-events) | Native |

### Animated SVG

No exporter exists (`exportSvg` writes one frame). The baked flipbook shows browsers play the result faithfully, but
it is MB-scale and browser-only. A structural SMIL exporter (`animateTransform` per track, `keySplines`, discrete `d`
values for boil) is feasible (I) but would do Lottie's job for fewer players: SVG has no native animated playback on
Android or iOS (I), and CSS `d` morphing [does nothing in Safari](https://github.com/mdn/browser-compat-data/blob/main/css/properties/d.json).
Not recommended beyond a possible web-only niche.

### Rive

RaveAnima cannot write `.riv`, and this report does not reverse-engineer it. From public docs only: the binary
format [is documented](https://rive.app/docs/runtimes/advanced-topic/format) (major version 7; "Runtimes are
compatible with only a single major Rive export format version") and names the Rive editor as its producer; the
official runtimes are MIT. RML, a text form of a Rive file, is compiled to `.riv` by the Rive CLI. Per its
[getting-started page](https://rive.app/docs/cli/getting-started) it builds locally without signing in, but
`--publish` (signing, required for scripted files on the web) and `.rev` export need an account, a publish is
watermarked unless its Workspace is on the Cadet plan or higher, and usage counts against a Workspace's monthly
allowance; the CLI's licence is not stated. Writing `.riv` directly means tracking a vendor format without a
conformance suite; going through the CLI adds a proprietary, plan-metered tool to the pipeline. Revisit only if
dotLottie's state machines prove too weak for a real cartoon.

### Others, one line each

APNG and animated WebP play in about 97 % of browsers ([caniuse](https://caniuse.com/apng)) but are raster, like GIF
and video. Spine needs [a per-user editor licence](https://en.esotericsoftware.com/spine-runtimes-license) for its
runtimes and is skeletal. Flash/SWF [ended in 2020](https://www.adobe.com/products/flashplayer/end-of-life.html).
CSS / Web Animations on inline SVG are browser-only, like SMIL.

## Exporter findings

1. **Lottie holds one clip and no state machine.** `exportLottie` writes the chosen clip and warns for the rest:
   `node packages/headless/dist/anima.js export examples/owl-interactive.anima owl.json` writes Idle and warns
   `2 other clips not exported: Alert, Hoot (Lottie holds one clip)` and `state machine "Owl" not exported`.
   The dotLottie export carries every clip and the state machines ([finding 4](#exporter-findings)).
2. **Lottie has no loop field; players loop.** `exportLottie` writes a `pingpong` clip as the clip then its mirror,
   `op` doubled: eases reversed, and a reversed hold takes its new value 0.01 frame after its segment starts, or at
   the next whole frame if sooner, since a Lottie hold switches at its key. A track keyed past the clip's end, or
   with a reversed hold too close to a whole frame for the exporter's 0.001-frame rounding, is sampled per frame
   instead: exact on whole frames, linear between them. A `none` clip is warned: players loop it unless told to play once. Each clip set to
   pingpong, forward-half mean → mirrored-half mean (mirrored worst), against RaveAnima's render; the mirrored
   frames include three subframes (M, [`pingpong.ts`](pingpong.ts); 0 schema errors on every baked file):

   | Clip | Skottie | lottie-web | dotLottie (ThorVG) | Control: unbaked loop, Skottie | Lottie KB unbaked / baked |
   | --- | --- | --- | --- | --- | --- |
   | cat-camera | 0.027 → 0.029 (0.036) | 0.32 → 0.33 (0.35) | 0.075 → 0.082 (0.14) | 19.9 (22.0) | 19.9 / 20.4 |
   | cat on twos | 0.027 → 0.029 (0.036) | 0.32 → 0.33 (0.35) | 0.075 → 0.082 (0.14) | 19.9 (22.0) | 22.1 / 25.0 |
   | cat on twos, cut to 2.51 s = 75.3 frames (per frame) | 0.031 → 0.068 (0.45) | 0.31 → 0.35 (0.76) | 0.074 → 0.12 (0.49) | 13.7 (15.9) | 20.7 / 45.5 |
   | cat-walk-traced | 0.003 → 0.006 (0.017) | 0.36 → 0.36 (0.37) | 0.091 → 0.087 (0.10) | 25.5 (28.5) | 41.2 / 71.4 |
   | cat-walk-threes | 0.003 → 0.003 (0.003) | 0.36 → 0.36 (0.37) | 0.088 → 0.083 (0.095) | 25.6 (28.5) | 31.8 / 54.9 |
   | owl Idle | 0.215 → 0.215 (0.220) | 0.45 → 0.45 (0.46) | 0.90 → 0.90 (0.90) | 1.45 (5.05) | 296 / 377 |

   The cut clip's worst frame is the subframe at its turn, which falls between frames 75 and 76; its whole frames
   stay within 0.05 in Skottie.

3. **`createEditor(doc)` edits the object it is given** rather than a copy; callers that reuse the document must pass
   a clone.
4. **dotLottie holds every clip and the state machines.** `exportDotLottie` (`.lottie` in the CLI, MCP and desktop
   export, `export.dotlottie` as a command) targets [dotLottie v2](https://dotlottie.io/spec/2.0/): `manifest.json` with
   `version: "2"`, one `a/<clip id>.json` per clip from the Lottie exporter, `initial.animation` set to the active clip,
   one `s/<machine id>.json` per state machine listed in `stateMachines`, the first as `initial.stateMachine`, deflated.
   A clip or machine id unsafe as a file name, or repeated ignoring case, is written as `clip-<n>` or `sm-<n>` with a
   warning. Each embedded image is written once under `i/` and referenced from every clip (`u: "/i/"`); in a one-off
   probe (two clips, two image nodes sharing one PNG) dotlottie-web drew both clips identically to their own Lottie JSON
   with the image embedded (mean difference 0 at three frames), and dotlottie-js validated it and inlined the image on
   reading back (M). In every scene dotlottie-js's `validateDotLottie` passes and reads each animation back, and
   dotlottie-web opens the initial animation, which the dotlottie rows above play; each of the owl's three clips loads
   by id and renders identically to its own Lottie JSON (mean difference 0 at 0, the quarter points and the last frame;
   M, [results](results/results.md)). The size matches dotlottie-js's packing to 0.1 KB for one clip and is 0.6 KB
   smaller for the owl's three. In a one-off probe with the owl's active clip set to Alert, dotlottie-web opened Alert
   (M). v2 has no per-animation playback settings in the manifest: `loop` and `mode` live only in a state machine's
   PlaybackState (D), so a `none` clip that no state plays is warned and the player's `loop` option decides, which in
   dotlottie-web defaults to playing once.

   State machines, measured by [`sm-probe.mjs`](sm-probe.mjs) ([results](results/sm-probe.json)): dotlottie-web 0.83.2
   in Chrome, real pointer events, a hand-written owl machine and variants, then the product's own export.

   - **The owl plays.** Driven by the embed probe's hover, a click, a second click once the first hoot ended, and
     leave, the exported owl went Idle, Alert, Hoot, Alert, Hoot again (played through), Alert, Idle, the same states
     as the embed at each step. Paused at each step, its frame was within 0.87/255 (0.04 % of pixels off) of the
     embed's render of the same clip at the same time, except mid-hoot: 1.57 / 1.1 % at frame 20, 0.95 / 0.18 % at
     21. The same clip loaded without a machine and set to the same frame gives the same figure at every step, so the
     gap is ThorVG against Canvas2D on that clip, not the machine (M).
   - **Mapping.** Each state is a PlaybackState on its clip's file with `loop` from the clip's loop mode (pingpong stays
     baked, so no `mode`; Bounce and Reverse also play as specified, M) and its `speed`; a state on the rest pose gets
     a `rest` clip. Transitions are nested in their source state in document order, as dotLottie checks them in order
     (D); an `any` transition is copied into every other state. Conditions become Boolean (`==`, `!=`), Numeric and
     Event guards, inputs Boolean, Numeric and Event inputs (all three, and Numeric comparisons, switched states as
     guarded, M). Listeners on a top-level node become Click, PointerDown, PointerUp, PointerEnter and PointerExit
     interactions on the layer of its name, those sharing an event and node as one interaction. `exitTime` 1 on a
     play-once clip becomes a Boolean `<state> done` that an OnComplete interaction sets and the state's entry resets
     (M: each hoot, the second included, played through and returned to Alert or Idle by hover; a Hoot → Hoot
     transition on it replayed the clip each time it ended, as the runtime does). `exitTime` 0 with no conditions is a
     guardless transition: a chain of two ran through in one step on start, as in the runtime (M); a guardless cycle,
     which the runtime cuts after 8 hops, was not tried.
   - **Warned, not exported.** Crossfade durations play as cuts: a 2 s Tweened transition switched to the target clip
     at once, its frame the target clip's own (M), and the spec defines no blend (D). Listeners on nested nodes: only
     top-level layers took pointer events, nested group names never did (M). Any other `exitTime`, conditions with no
     guard (an order comparison on a bool, a trigger compared instead of fired) and listener actions with no
     equivalent (toggling a number). Repeated layer names are warned: of two layers named "Pine" clicked, one took
     pointer events (M).
   - **Hit testing.** dotlottie-web hit-tests a layer's bounding box: a point on the sky inside the owl's box made it
     Alert, where the embed, hit-testing shapes, stayed Idle (M); not warned. It also gives an event to every layer
     whose box holds the point, not only the topmost: a click on the owl counted for the Owl, Sky and Background
     layers (M), where the runtime takes the topmost shape and its ancestors. A listener's layer with an exported layer
     above it whose box overlaps its own, at the rest pose, is warned.
   - **Starting it.** dotlottie-web ignores `initial.stateMachine`: with no `stateMachineId` the machine did not start
     and hover did nothing (M). The spec defines the field (D) and other players may honour it, so the export writes
     it and warns with the id the page must pass. dotlottie-js validates every file the probe built (M).

## Follow-up work, ranked

1. dotLottie state machine gaps: listeners on nested nodes would need the exporter to emit those groups as layers of
   their own; shape-accurate hit areas and crossfades depend on the players ([finding 4](#exporter-findings)). Play
   the export in the native dotLottie runtimes.
2. Optional boil baking for Lottie: per-shape hold path keys with a boil cycle of a few drawings and coarser cuts, to
   keep the file in the hundreds of KB. Build it and measure it in the players; the numbers above are estimates.
3. Text to paths for Lottie (already warned), if text appears in real cartoons.
4. Not planned: a structural SMIL exporter, a `.riv` writer, a new format.

## Not verified

The Rive CLI's licence; dotLottie state machines outside dotlottie-web; native SVG animation on iOS
(no primary source either way); Lottie blur and shadow support beyond Airbnb's table, which marks it unknown for the
web renderers. The mobile Lottie players (Android, iOS) were not run: their support is from Airbnb's table, and the
`.lottie` was played only in dotlottie-web, not in the native dotLottie runtimes.
