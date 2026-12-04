# Conventions

## Agent-first API

- A feature is a command in `packages/core` first, UI second. Agents must be able to do everything the UI does.
- Error messages are part of the agent UX: name the field and the fix.

## UI style

dialektai style: SF Pro, accent `#FF3B2E`, ink `#0a0a0b`, paper `#f6f6f4`; heroicons outline; no emoji and no em-dash
in UI copy. The product brand (sign, colours, files) is in [brand/README.md](../brand/README.md).

SF Pro files are gitignored because Apple's license forbids redistribution; never commit them. Local setup:
[README.md#fonts](../README.md#fonts).

## Names

The user-facing name is RaveAnima (`PRODUCT_NAME` in `packages/core/src/index.ts`). Internal ids keep "anima" on
purpose so existing files, scripts and agent setups keep working: the `anima` CLI alias, `.anima` files and
`"format": "anima"`, MCP tool names, `<anima-player>`, `packages/headless/dist/anima.js`,
`~/.config/anima/bridge.token`, port 47900, the Tauri identifier and the Cargo crate name. Do not rename them.

## Attribution

"Developed by Dias Zhumagaliyev: https://dias.now · hello@dias.now" appears in the About dialog, `raveanima --version`,
`RaveAnima --version` and the README footer. LICENSE is MIT.

## Pre-commit

`pre-commit install` once per clone. Hooks are in [.pre-commit-config.yaml](../.pre-commit-config.yaml); the
CLAUDE.md size limit keeps that file an index, with details here in `docs/`.
