<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/readme-banner-dark.png">
    <img src="brand/readme-banner-light.png" alt="RaveAnima: a keyframe diamond with anime eyes" width="100%">
  </picture>
</p>

# RaveAnima

Desktop editor for 2D vector design and keyframe animation, built so that people and AI agents use the same tools.
An open-source, local-first alternative to Rive, with Lottie as a first-class export.

- **Draw**: rectangles, ellipses, polygons, stars, pen paths with editable points, text, images, groups, solid and gradient fills, strokes, trim paths. SVG import turns files into native editable shapes.
- **Animate**: timelines with loop / ping-pong, keyframes on any numeric or colour property, path morphing, easing presets and a cubic-bezier editor, auto-key in Animate mode, animation presets.
- **Look**: a non-destructive document style (`style.set`, top bar): drawing cadence (smooth, on twos, on threes; the
  camera keeps moving every frame) and tone (colour, mono greyscale, black-and-white ink), honoured by the preview,
  player and every export; Lottie gets hold keys and recoloured shapes, but images there keep their colours.
  Seeded line boil redraws every outline with a small wobble that changes each held drawing (not in Lottie).
- **Interact**: state machines with inputs, states, transitions and pointer listeners, played by the `<anima-player>` web component.
- **Export**: Lottie JSON (lottie-web, iOS, Android, Flutter, Skottie; one clip per file with ping-pong baked in, checked
  in Skottie, lottie-web and ThorVG, and a warning for what it cannot hold: other clips, state machines, play-once),
  dotLottie (`.lottie`: every clip and the state machines in one file, the active clip initial, checked in
  dotlottie-web; crossfades cut and listeners on nested nodes are warned), a self-contained
  interactive HTML page, MP4, GIF, WebM with alpha, MOV, SVG, PNG.
- **For agents**: every action is a typed command with undo. Agents drive the open window live, or work headless without any window, through MCP or the CLI.

Documents are plain JSON (`.anima`), easy to diff, review and generate.

## Requirements

- Node.js 22.12 or newer and npm.
- `ffmpeg` on `PATH` for video and GIF export (CLI and desktop).
- For the desktop app only: Rust (stable) and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS. The bundle config targets Linux (`.deb`, `.AppImage`).

## Quick start

```bash
git clone https://github.com/vibecoderkz/raveanima.git
cd raveanima
npm install
npm test                       # core tests
npm run build                  # tests + typecheck + player, CLI and desktop web bundles (no Rust needed)
npm run desktop                # Tauri dev window (needs Rust)
npm run desktop:build          # .deb and .AppImage
```

### Prompt panel

The desktop Prompt panel (right column) runs the Stage 0 prompt loop against the open document with a model from a
local [Ollama](https://ollama.com) at `127.0.0.1:11434` (`ollama serve`, then `ollama pull qwen3.8:27b`). Each
applied prompt is one undo step; editing the scene while the model is answering stops the run. With layers
selected, a prompt may change only those layers and their contents (it may still add new ones); a plan that changes
anything else is not applied.

Ink drawing styles (strokes only, strokes + accent, strokes + shades, strokes + shades + accent) are a prompt loop
option: the model gets a paint contract, and a plan that paints outside it gets one repair or is not applied, listing
the paints that broke it. Pick one in the panel's Style select under the model (Style: auto, the default, adds
nothing); the accent modes add an accent colour swatch. The choice is remembered per file path on this machine and
carries to later prompts: an unsaved document passes its choice to the file it is saved as, and a file opened without
one (moved, renamed or never styled) is Auto. Check lists the scene's paints that are off the style. Nothing is
recoloured, except that a kept plan's unfilled outlines in front of other lines get the paper colour as a fill
(knockouts, in the plan's undo step). A Mono or Ink tone repaints every colour, so with one set the panel offers Set
tone to colour (one undo step) before a run. The [Stage 0 CLI](experiments/stage0/README.md#ink-style) takes `--style` and `--accent`; any
agent can check a document with `npx raveanima run file.anima style.checkPaints '{"mode":"strokes"}'`.

Reference-to-SVG with Unlimited-SVG is an opt-in, experimental path on a patched Ollama runtime: the panel's settings
button enables Vectorize for image layers ([docs/UNLIMITED_SVG.md](docs/UNLIMITED_SVG.md#desktop)).

## CLI

```bash
npx raveanima new hello.anima --width 1080 --height 1080
npx raveanima run hello.anima node.add '{"type":"rect","props":{"width":200,"height":200,"fill":"#FF3B2E"}}'
npx raveanima export hello.anima hello.png
npx raveanima export hello.anima hello.json     # Lottie, the active clip
npx raveanima export hello.anima hello.lottie   # dotLottie, every clip and state machine
npx raveanima commands                          # every command with its description
npx raveanima --help
```

Commands: `new | inspect | run | batch | export | sheet | vectorize | commands | guide | mcp`. The CLI bundle is
committed at `packages/headless/dist/anima.js`, so it works right after `npm install`; `npm run build` regenerates it.
`vectorize` (opt-in, needs a patched local Ollama) turns a reference image, or an image layer with `--node`, into
editable paths: see [docs/UNLIMITED_SVG.md](docs/UNLIMITED_SVG.md#cli-and-mcp).

## Agents (MCP)

```bash
# Drive the open window (you watch every step, Ctrl+Z undoes it)
claude mcp add raveanima -- node /path/to/raveanima/packages/headless/dist/anima.js mcp --live

# No window: in-memory document, render previews as images
claude mcp add raveanima-headless -- node /path/to/raveanima/packages/headless/dist/anima.js mcp
```

MCP tools: `anima_guide`, `command_list`, `command_run`, `command_batch`, `doc_inspect`, `doc_open`, `doc_import`,
`export`, `render_preview`, `render_contact_sheet`; with `--vectorize-ollama <url>` also `reference_vectorize` and
`reference_vectorize_check` ([docs/UNLIMITED_SVG.md](docs/UNLIMITED_SVG.md#cli-and-mcp)).

The live bridge listens on `127.0.0.1:47900` only, needs the bearer token the app writes to
`~/.config/anima/bridge.token` (mode 600) on launch, and refuses any request that carries a browser `Origin`.

## Web player

`raveanima export file.anima page.html` writes one self-contained page with the player inside. To embed it yourself,
build the player (`npm run build -w @raveanima/player`) and load `packages/player/dist/anima-player.iife.js`:

```html
<script src="anima-player.iife.js"></script>
<anima-player src="owl-interactive.anima" state-machine="Owl"></anima-player>
```

Attributes: `src`, `state-machine`, `animation`, `fit` (`contain` or `cover`), `paused`.

Script API, named after `<video>`: `play()`, `pause()`, `paused`, `duration` (seconds, `NaN` without a clip) and
`currentTime`, the position in the playing clip after its loop mode (0 to `duration`). Setting `currentTime` works
while paused and draws on the next animation frame; the value is clamped (`none`), wrapped (`loop`) or folded into
the clip with the current direction kept (`pingpong`). `play()` at the end of a `none` clip restarts it. Loading a
document or changing `animation` or `state-machine` restarts at 0, dropping an earlier seek. With a state machine
running, time belongs to the machine: `currentTime` and `duration` read the current state's clip and
setting `currentTime` throws `InvalidStateError` (set `state-machine="none"` to scrub clips). State machines:
`setInput(name, value)`, `fire(name)`, `state`, and a `statechange` event; `load(doc)` plays a document object.

## Examples

`examples/` holds scripts that build documents only through commands, the same way an agent does over MCP:

```bash
npx tsx examples/owl.ts               # writes examples/owl.anima
npx tsx examples/owl-interactive.ts   # adds hover and click states
```

## Layout

| Path | What |
| --- | --- |
| `packages/core` | Document model, command registry with undo, animation evaluation, state machines, renderer (Canvas2D API), SVG import, SVG, Lottie and dotLottie export. Pure TypeScript, no DOM needed. |
| `packages/headless` | Skia rendering (`@napi-rs/canvas`), ffmpeg video, the `raveanima` CLI and the MCP server. |
| `packages/player` | `<anima-player>` web component for any web page. |
| `apps/desktop` | Tauri 2 app: React UI in the webview, Rust shell for files, video export and the agent bridge. |
| `replica/` | Clean-room recon of Rive (public docs and the MIT runtime only) and the feature matrix. |

## Names kept for compatibility

The project was called Anima during development. These identifiers keep that name so existing files, scripts and
agent setups keep working: the `anima` CLI command (an alias of `raveanima`), the `.anima` file extension and its
`"format": "anima"` field, MCP tool names such as `anima_guide`, the `<anima-player>` element, the bundle path
`packages/headless/dist/anima.js`, and the bridge token path above.

## Fonts

The UI is designed for SF Pro. Apple's font license does not allow redistribution, so this repository ships no font
files. If SF Pro is installed on your system it is used automatically; you can also place `SF-Pro-Text-Regular.otf`,
`SF-Pro-Text-Semibold.otf`, `SF-Pro-Display-Semibold.otf` and `SF-Pro-Display-Bold.otf` from
[developer.apple.com/fonts](https://developer.apple.com/fonts/) into `apps/desktop/public/fonts/`. Without them the
UI falls back to the system sans-serif.

## Clean room

RaveAnima is an independent implementation. Rive was studied only through its public documentation and its
MIT-licensed runtime sources; no Rive editor binary, code, assets or file was used. Rive is a trademark of its owner,
and this project is not affiliated with it.

## License

[MIT](LICENSE). Copyright (c) 2026 Dias Zhumagaliyev.

---

Developed by Dias Zhumagaliyev: https://dias.now · hello@dias.now
