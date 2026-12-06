# Stage 6 report: portable vector animation formats

Research for [Stage 6](../../docs/PRODUCT_VISION.md#6--portable-vector-animation-bonus), 2026-12-06. Harness,
scenes and reproduction: [README.md](README.md). Evidence is marked **M** (measured here), **D** (documented,
linked) or **I** (inferred). No product code was changed.

## Answer

- **No new format is warranted.** The vision's bar is a demonstrated shortcoming that an existing format or a small
  extension cannot resolve. On seven scenes from earlier stages, Lottie from the existing exporter matches
  RaveAnima's own render in three independent players for everything except line boil: camera, easing, holds on
  twos and threes, ink and mono tones. Boil can be carried as path keyframes at a measured size cost; clips, loop
  mode and state machines fit dotLottie v2. A new format would need its own player on every platform, which is what
  Lottie/dotLottie already has.
- **Authoring vs playback.** `.anima` stays the editable project and, through `<anima-player>` and the HTML embed,
  the exact web delivery (every effect and state machines, about 13 KB of brotli'd player per page). Lottie JSON is
  the portable single-clip export; dotLottie v2 should become the portable container once it carries every clip and
  the state machine. Raster video stays the fallback where no vector player exists. Animated SVG and Rive `.riv` are
  not recommended as targets ([below](#animated-svg)).

## Scenes and players

Six documents from earlier gates plus one variant ([README](README.md#scenes)): the Stage 2 cat with camera zoom
and pan; the same on twos with boil, in colour and in ink (the Stage 3 gate setting); the Stage 4 traced cat walk,
smooth and on threes; the ink-style street scene the model styled itself (on twos, ink, boil 10, camera); the
upstream interactive owl (gradients, three clips, a state machine). Each goes through the real exporters and is
rendered at 9 sampled frames, every frame of the first holds included, by:

| Player | Format | Engine |
| --- | --- | --- |
| skottie | Lottie JSON | Skia Skottie (`canvaskit-wasm` 0.42.0, Node) |
| lottie-web | Lottie JSON | lottie-web 5.13.0, SVG renderer, headless Chrome 157 |
| dotlottie | `.lottie` v2 | `@lottiefiles/dotlottie-web` 0.83.2 (ThorVG, WASM), Chrome |
| smil-flipbook | animated SVG | Chrome's SMIL on an experimental baked flipbook (`flipbook.ts`) |
| html-embed | `.anima` in HTML | `<anima-player>` (Canvas2D), Chrome |

All of them rendered every scene without errors. The reference is RaveAnima's headless PNG (Skia); the metric is
Stage 4's: mean absolute difference out of 255 / share of pixels off by more than 32.

## Fidelity (M)

| Player | cat-camera | cat-twos-boil | cat-ink-twos-boil | cat-walk-traced | cat-walk-threes | street-ink | owl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| skottie | 0.027 / 0.004 % | 1.28 / 1.63 % | 7.10 / 4.45 % | 0.003 / 0 % | 0.003 / 0 % | 6.63 / 3.37 % | 0.22 / 0.02 % |
| lottie-web | 0.32 / 0 % | 1.58 / 1.63 % | 7.10 / 4.45 % | 0.36 / 0.02 % | 0.36 / 0.02 % | 6.63 / 3.37 % | 0.45 / 0.03 % |
| dotlottie | 0.075 / 0.06 % | 1.29 / 1.61 % | 7.09 / 4.45 % | 0.091 / 0.07 % | 0.088 / 0.06 % | 6.62 / 3.37 % | 0.90 / 0.04 % |
| smil-flipbook | 0.013 / 0 % | 0.010 / 0 % | 0.022 / 0.01 % | 0.030 / 0.02 % | 0.030 / 0.02 % | 0.006 / 0 % | 0.40 / 0 % |
| html-embed | 0.006 / 0 % | 0.007 / 0 % | 0.001 / 0 % | 0.007 / 0 % | 0.007 / 0 % | 0 / 0 % | 0.38 / 0 % |

The same Lottie frames against RaveAnima rendered **without boil** (same cadence and tone), and a control: RaveAnima's
held frames against its smooth render, which is what a player that ignored the holds would score.

| Player | cat-twos-boil | cat-ink-twos-boil | cat-walk-threes | street-ink |
| --- | --- | --- | --- | --- |
| skottie | 0.027 / 0.004 % | 0.061 / 0.06 % | 0.003 / 0 % | 0.004 / 0 % |
| lottie-web | 0.32 / 0 % | 0.053 / 0.04 % | 0.36 / 0.02 % | 0.005 / 0 % |
| dotlottie | 0.075 / 0.06 % | 0.33 / 0.19 % | 0.088 / 0.06 % | 0.029 / 0.01 % |
| control: held vs smooth | 0 / 0 % | 0.008 / 0.006 % | 0.68 / 0.84 % | 0.18 / 0.11 % |

- Wherever boil is off, every Lottie player is within 1/255 of RaveAnima. On boil scenes the whole gap is the boil:
  1.3/255 in colour, 7/255 in ink, where every line is black on white. The exporter warns about it.
- Holds survive: on the walk on threes and the street scene the Lottie players match the held drawing (0.003 and
  0.004 for Skottie) where ignoring the holds would score 0.68 and 0.18. On the cat the camera moves every frame and
  the tail barely moves between frames, so the control is near zero there.
- The SMIL flipbook and the embed are exact: they are RaveAnima's own SVG and renderer. lottie-web's steady 0.3 to
  0.45 is edge antialiasing and ThorVG's 0.9 on the owl gradient banding; none is visible at 1x.

![RaveAnima, the three Lottie players, the SMIL flipbook and the embed at frame 46 of cat-ink-twos-boil](players-ink.jpg)

## Size (M)

Raw / brotli 11 (gzip -9 is in `out/results.md`); `.lottie` and video are already compressed. KB unless marked.

| Format | cat-camera | cat-twos-boil | cat-ink-twos-boil | cat-walk-traced | cat-walk-threes | street-ink | owl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `.anima` as saved | 36.9 / 1.8 | 37.0 / 1.9 | 37.0 / 1.8 | 36.4 / 1.8 | 36.4 / 1.8 | 16.6 / 1.0 | 525 / 16.6 |
| `.anima` minified | 19.7 / 1.6 | 19.7 / 1.7 | 19.7 / 1.7 | 16.6 / 1.6 | 16.6 / 1.6 | 8.5 / 0.9 | 272 / 15.4 |
| Lottie JSON | 20.4 / 1.5 | 22.6 / 1.7 | 26.6 / 1.6 | 42.2 / 3.1 | 32.6 / 2.6 | 10.0 / 1.1 | 303 / 11.4 |
| dotLottie | 2.1 | 2.6 | 2.4 | 5.6 | 4.4 | 1.7 | 21.8; all 3 clips 47.4 |
| HTML embed | 52.2 / 13.3 | 52.2 / 13.4 | 52.2 / 13.4 | 49.1 / 13.2 | 49.1 / 13.3 | 41.0 / 12.6 | 304 / 27.1 |
| SVG, one frame | 10.4 / 1.8 | 139 / 32.1 | 153 / 32.1 | 5.3 / 1.1 | 5.3 / 1.1 | 38.3 / 7.3 | 120 / 10.8 |
| SMIL flipbook (experimental) | 1.9 MB / 7.9 | 25.0 MB / 2.7 MB | 27.6 MB / 2.8 MB | 1.9 MB / 9.3 | 646 / 3.9 | 5.5 MB / 475 | 43.4 MB / 107 |
| Boil as Lottie keys (estimate) | | 9.4 MB / 1.9 MB | 9.4 MB / 1.9 MB | | | 1.7 MB / 353 | |
| MP4 (H.264 crf 18) | 331 | 627 | 1.6 MB | 650 | 485 | 598 | 1.1 MB |
| WebM (VP9 crf 30, alpha) | 276 | 490 | 2.0 MB | 752 | 477 | 541 | 820 |

- dotLottie is the smallest delivery in every scene, 1.7 to 5.6 KB for a cartoon clip: it is a deflated Lottie.
  Lottie JSON is about the size of the minified `.anima`; both compress to 1 to 3 KB for the cartoons, 11 to 15 KB
  for the owl.
- The HTML embed adds the player bundle (about 31 KB raw, 12 KB brotli) to the document.
- Boil geometry is heavy: the boiled outline is cut on a 12-unit mesh, so one boiled frame of the cat is a 139 KB
  SVG against 10 KB unboiled. Baking it into Lottie as one hold key per drawing per shape (`boil-bake.ts`, payload
  only) adds 9.4 MB raw / 1.9 MB brotli for the 6 s cat on twos and 1.7 MB / 353 KB for the street scene. A
  3-drawing boil cycle, the classic hand-drawn loop, would be 30 and 24 times smaller (I, arithmetic).
- The baked SMIL flipbook is 0.6 to 43 MB raw. Brotli finds the repetition (8 KB for the smooth cat, 107 KB for the
  owl); boil defeats it (2.7 MB), and gzip's 32 KB window mostly misses it (`out/results.md`).
- Video is the fallback, not the vector goal: 0.3 to 2 MB per 6 s clip at 1x, bound to that resolution.

## Format by criterion

| Criterion | `.anima` + player / embed | Lottie JSON | dotLottie v2 | Animated SVG | Rive `.riv` | Video / APNG / WebP |
| --- | --- | --- | --- | --- | --- | --- |
| Vector fidelity | Exact (M) | Within 1/255 without boil in 3 players (M); text not exported, images, blur, shadow and clipping top level only, all warned | Same Lottie (M, ThorVG) | Static `exportSvg` exact ([Stage 3](../stage3/ACCEPTANCE.md)); flipbook exact (M) | We cannot write it | Raster, resolution-bound |
| Easing | All eases | Every RaveAnima ease is a cubic, exported as bezier keys (M: walk 0.003/255) | Same | Flipbook bakes; SMIL `keySplines` could carry it (I) | n/a | Baked |
| Holds, on twos/threes | Yes | Hold keys (`h: 1`, [spec](https://github.com/lottie/lottie-spec/blob/main/schema/properties/base-keyframe.json)) baked per drawing, camera keys left smooth (M) | Same | Flipbook bakes; [`calcMode="discrete"`](https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/calcMode) | n/a | Baked |
| Loops | none / loop / pingpong | No loop field, the player decides ([spec](https://github.com/lottie/lottie-spec/blob/main/docs/specs/composition.md)); pingpong lost silently (I: the exporter never reads `loop`) | PlaybackState `loop`, `mode: "Bounce"` ([spec](https://dotlottie.io/spec/2.0/)) | `repeatCount` | n/a | Player loop only |
| Several clips | Yes | One per file; the others dropped without a warning (M) | Many animations per file (M: owl's 3 clips, 47 KB) | No | n/a | One |
| State machines | Yes, pointer listeners | Dropped without a warning (M) | [Spec](https://dotlottie.io/spec/2.0/): states, guards, inputs, pointer interactions by `layerName`, tweened transitions; not exported | Needs JS | Yes ([docs](https://rive.app/docs/runtimes/getting-started)) | No |
| Camera | Group transform | Nested group transforms (M: 0.027/255) | Same | Baked | n/a | Baked |
| Tone (ink, mono) | Yes | Recoloured shapes and ink bands (M: 0.05 to 0.33/255); images keep colour, warned | Same | Yes | n/a | Baked |
| Line boil | Yes, procedural | Lost, warned (M: 1.3 to 7/255); bakeable as path keys at MB scale (M, estimate) | Same | Flipbook bakes it, MB scale (M) | n/a | Baked |
| Players | Browsers only (web component, Canvas2D) | lottie-web, lottie-android, lottie-ios, Skottie, ThorVG, Windows; hold keys supported everywhere in [Airbnb's table](https://github.com/airbnb/lottie/blob/master/supported-features.md) | [dotlottie-rs](https://github.com/LottieFiles/dotlottie-rs) on ThorVG: web, Android, iOS, Flutter, React Native | Browsers, [97 % SMIL](https://caniuse.com/svg-smil), also in `<img>` ([spec](https://w3c.github.io/svgwg/specs/integration/)); no native mobile playback (I); [Gmail rasterises](https://www.caniemail.com/features/image-svg/) | Official MIT runtimes: web, mobile, C++, game engines ([docs](https://rive.app/docs/runtimes/getting-started)) | Everywhere; transparent video needs [HEVC-alpha](https://developer.apple.com/videos/play/wwdc2019/506/) plus [WebM](https://caniuse.com/webm) |
| Tooling | Our CLI, MCP, editor | [LAC schema](https://github.com/lottie/lottie-specs-js): 0 errors, only Bodymovin legacy-field warnings (`v`, `ddd`, `sr`, `st`, `bm`, `meta`) (M); large ecosystem | [`dotlottie-js`](https://github.com/dotlottie/dotlottie-js) writes it (M) | Any SVG tool; no structure left for editing | Rive editor; [RML](https://rive.app/docs/runtimes/advanced-topic/rml) compiled by the Rive CLI | Any |
| Audio (note) | None | Not in the spec; lottie-web plays audio layers [through Howler](https://github.com/airbnb/lottie-web/wiki/Audio) | Not in the spec | No | [Audio events](https://rive.app/docs/editor/events/audio-events) | Native |

### Animated SVG

No exporter exists (`exportSvg` writes one frame). The baked flipbook shows browsers play the result exactly, but it
is MB-scale and browser-only. A structural SMIL exporter (`animateTransform` per track, `keySplines`, discrete `d`
values for boil) is feasible (I) but would do Lottie's job for fewer players: SVG has no native animated playback on
Android or iOS (I), and CSS `d` morphing [does nothing in Safari](https://github.com/mdn/browser-compat-data/blob/main/css/properties/d.json).
Not recommended beyond a possible web-only niche.

### Rive

RaveAnima cannot write `.riv`, and this report does not reverse-engineer it. From public docs only: the binary
format [is documented](https://rive.app/docs/runtimes/advanced-topic/format) (major version 7; "Runtimes are
compatible with only a single major Rive export format version") and names the Rive editor as its producer; the
official runtimes are MIT; RML, a text form of a Rive file, is compiled to `.riv` by the Rive CLI, whose licence and
account terms the docs we read do not state. Writing `.riv` directly means tracking a vendor format without a
conformance suite; going through the Rive CLI adds a proprietary tool to the pipeline. Revisit only if dotLottie's
state machines prove too weak for a real cartoon.

### Others, one line each

APNG and animated WebP play in about 97 % of browsers ([caniuse](https://caniuse.com/apng)) but are raster, like GIF
and video. Spine needs [a per-user editor licence](https://en.esotericsoftware.com/spine-runtimes-license) for its
runtimes and is skeletal. Flash/SWF [ended in 2020](https://www.adobe.com/products/flashplayer/end-of-life.html).
CSS / Web Animations on inline SVG are browser-only, like SMIL.

## Exporter findings (not fixed here)

1. **Lottie silently drops clips and state machines.** `node packages/headless/dist/anima.js export
   examples/owl-interactive.anima owl.json` writes only the active clip (Idle) and returns `"warnings": []`; Alert,
   Hoot and the Owl state machine are gone. A warning per dropped clip and machine would match how other losses are
   reported.
2. **Loop mode is neither exported nor warned.** `exportLottie` never reads `Animation.loop`; Lottie has no field
   for it, so a `pingpong` clip plays forward in every player. dotLottie can carry it.
3. **`<anima-player>` has no public seek.** Tests and hosts set its `time` field; a `currentTime` or `frame` setter
   would also let pages keep it in step with something else.
4. **`createEditor(doc)` edits the object it is given.** Not a bug, but a trap: an early harness run restyled a
   shared document and exported the wrong videos. Callers pass a copy.

## Follow-up work, ranked

1. Warn about dropped clips, state machines and loop mode in `exportLottie` (findings 1 and 2). Small, no format work.
2. dotLottie export: every clip as an animation and the loop mode as PlaybackState `loop` / `mode`, zipped in core or
   headless. Small; it is the smallest delivery measured.
3. State machine to dotLottie: states to PlaybackStates, bool/number/trigger inputs to Boolean/Numeric/Event inputs
   and guards, listeners to pointer interactions. Gaps to settle first: listeners on nested nodes (the exporter emits
   only top-level nodes as layers, interactions target `layerName`), crossfade `duration` against Tweened
   transitions (the spec does not say a tween crossfades two animations), `exitTime`. Verify in dotlottie-web
   before promising it.
4. Optional boil baking for Lottie: per-shape hold path keys with a boil cycle of a few drawings and coarser cuts, to
   keep the file in the hundreds of KB. Measure against the numbers above.
5. A public seek on `<anima-player>` (finding 3).
6. Text to paths for Lottie (already warned), if text appears in real cartoons.
7. Not planned: a structural SMIL exporter, a `.riv` writer, a new format.

## Not verified

The Rive CLI's licence and account terms; whether dotLottie Tweened transitions crossfade two animations; native SVG
animation on iOS (no primary source either way); Lottie blur and shadow support beyond Airbnb's table, which marks it
unknown for the web renderers. The mobile Lottie players (Android, iOS) were not run: their support is from Airbnb's
table.
