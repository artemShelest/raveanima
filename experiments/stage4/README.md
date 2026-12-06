# Stage 4: geometry extraction harness

First slice of the [Stage 4 plan](PLAN.md): reference image -> SVG -> vetted SVG -> `import.svg`, with every
artifact kept so fidelity loss can be attributed to the tracer/model or to the importer. Only the deterministic
`vtracer` pipeline exists so far. Python tooling lives in a local venv here, not in any package, as in the
[SVG-specialist probe](../svg-specialists/README.md).

## Setup

```sh
python3 -m venv experiments/stage4/.venv
experiments/stage4/.venv/bin/pip install -r experiments/stage4/requirements.txt
```

[`requirements.txt`](requirements.txt) pins `vtracer` (tracer) and `resvg-py` (independent SVG renderer, resvg
bindings). The harness calls them through [`tools.py`](tools.py) with `python -I`.

## Fixture

[`make-cat.ts`](make-cat.ts) builds `fixtures/cat.anima` with `node.add` commands and renders `fixtures/cat.png`
(1024 x 683, opaque). It models a drawing made in the editor: flat paths, rects and ellipses with default names
(`Path 1`, `Rect 2`, ...), no groups. Rerun it with `npx tsx experiments/stage4/make-cat.ts`.

## Run

```sh
npx tsx experiments/stage4/geometry.ts --pipeline vtracer
npx tsx experiments/stage4/geometry.ts --vtracer '{"hierarchical":"cutout"}'
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--pipeline` | `vtracer` | Only `vtracer` for now. |
| `--fixture` | `fixtures/cat.png` | Reference raster. |
| `--out` | `out/<pipeline>-<fixture>-<timestamp>` | Output directory (`out/` is gitignored). |
| `--vtracer` | `{}` | JSON object merged over the default `vtracer.Config` settings in `geometry.ts`. |

Each stage runs in order; if `raw.svg` fails `vetSvg` (core, limits in `SVG_VET_LIMITS`), the errors go to
`metrics.json` and the run stops before any render or import.

## Output

| File | Content |
| --- | --- |
| `prep.json` | Source size and the transform to the image the pipeline saw (scale, padX/padY, alpha flatten). Identity for vtracer; `cropViewBox` in [`sanitize.ts`](sanitize.ts) maps a padded result back. |
| `settings.json` | Pipeline settings and tool versions. |
| `raw.svg` | Tracer/model output, untouched. |
| `sanitized.svg` | Vetted, re-serialized without declaration, comments, metadata or editor namespaces; viewBox cropped to the source, width/height = source size. |
| `svg-render.png` | `sanitized.svg` rendered by resvg at the source size on white. |
| `imported.anima`, `import-render.png` | `import.svg` into an artboard of the source size (fitted and centred), rendered by RaveAnima. |
| `compare.png` | Reference, svg render, import render side by side. |
| `metrics.json` | Wall-clock ms per stage (`tool`: the tracer alone, without Python start-up), tool versions, vet result and stats (bytes, elements, depth, paths, points) for raw and sanitized SVG, import node count and warnings, fidelity. |

Fidelity is per pixel at the source size after compositing on white: `meanAbsDiff` (mean absolute RGB difference,
0-255) and `pctDiffering` (pixels whose largest channel difference exceeds 32).

## Results: vtracer on the cat

Measured 2026-12-06 on the [Stage 0 machine](../stage0/README.md#baseline), vtracer 1.0.0 with defaults (`stacked`,
`spline`, `color_precision` 6, `filter_speckle` 4), resvg-py 0.5.0.

![reference | resvg render | RaveAnima import render](vtracer-cat.jpg)

| Settings | SVG bytes | Paths | Points | Ref -> SVG render | SVG render -> import | Import warnings |
| --- | --- | --- | --- | --- | --- | --- |
| defaults (stacked) | 13 454 | 15 | 453 | 1.96 / 1.14 % | 0.09 / 0.04 % | none |
| `hierarchical: cutout` | 59 202 | 15 | 2 288 | 1.61 / 0.80 % | 0.07 / 0.02 % | none |

Values are `meanAbsDiff / pctDiffering`. Trace about 50 ms, whole run under 0.3 s.

- Visually faithful. The remaining difference is a 1 px band along the outlines (curve fit and antialiasing) and a
  slightly thicker back edge on the tail: tracer loss. The importer is close to lossless (0.04 % of pixels).
- Fills are clustered averages, within a few levels of the originals (`#f1993e` for `#f29a3f`).
- Geometry is not part-shaped: every outline, both whiskers included, is one dark silhouette path (one 11-contour
  compound path with `cutout`) under separate fills for torso, head, tail, each leg, ears, eye, highlight and nose.
  Moving the tail fill would leave its outline behind. This is for the semantic pass (and possibly targeted
  re-splitting) to handle, not a fidelity problem.
- vtracer emits no ids, so every imported node is named `path`.
