# RaveAnima

Desktop 2D vector design and animation editor that AI agents can drive. Clean-room alternative to Rive, MIT.

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): packages, modules, command registry, bridge.
- [docs/CONVENTIONS.md](docs/CONVENTIONS.md): agent-first API, UI style, `anima` internal names, attribution.
- [docs/PRODUCT_VISION.md](docs/PRODUCT_VISION.md): AI vector cartoon direction, staged experiments.
- [experiments/stage0/README.md](experiments/stage0/README.md): Stage 0 Ollama harness, baseline.
- [experiments/svg-specialists/README.md](experiments/svg-specialists/README.md): SVG-specialist probe (negative).
- [experiments/stage4/README.md](experiments/stage4/README.md): Stage 4 SVG vetting, tracing, recognition.
- Gate runs: [Stage 4](experiments/stage4/ACCEPTANCE.md) references, [Stage 3](experiments/stage3/ACCEPTANCE.md)
  styles, [Stage 2](experiments/stage2/ACCEPTANCE.md) camera, [Stage 1](experiments/stage1/ACCEPTANCE.md) prompts.
- [README.md](README.md): setup, CLI, MCP, web player. [brand/README.md](brand/README.md): brand assets.
- [RESEARCH.md](RESEARCH.md): research log. [replica/recon.md](replica/recon.md): Rive recon, feature matrix.

## Rules

- Clean-room: learn Rive from public docs and the MIT runtime only. Never decompile or copy the Rive editor.
- Commands first, UI second: agents must be able to do everything the UI does.
- Never commit SF Pro font files.
- Done = `npm run build` clean (tests, typecheck, bundles).
- This file is an index, max 3000 chars (pre-commit). Details go in `docs/`.

## Non-negotiables

- **Comments: default to none.** A new comment must justify itself; the reader is a competent developer and the code
  already states the logic, so never restate it. Same bar for JSDoc. What earns one: a non-obvious *why* the code
  cannot carry: a workaround and its cause, a trap, an invariant or unit a caller cannot infer, a `path:line` pointer
  to the doc holding the rationale. Design rationale lives in `docs/`, not in the source. Trim, don't expand, verbose
  comments in code you touch; a verbose neighbour is no licence to add another.
- **Signatures carry the contract, not prose.** Prefer types and precise, short argument names over JSDoc.
- **Tests:** before adding one, identify the durable behavior, a plausible regression, its consequence, and why this
  test is the cheapest effective way to detect it. If any part is missing, do not add the test.
- **Consolidate and parameterize.** One `it.each` table beats near-duplicate `it` blocks. Consolidation means fewer
  tests and the *same* asserted cases: every input/expectation row survives, and the suite is green before and
  after. This bar governs *adding* a test; it is never licence to delete, skip or disable one to get a green run.
- **Docs: one fact, one home.** Cross-reference instead of restating. No implementation-history narrative: git
  history holds what changed and when. Docs describe current state and the durable *why*.
