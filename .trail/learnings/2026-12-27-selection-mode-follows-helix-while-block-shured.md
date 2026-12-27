---
title: Selection mode follows Helix while block hints live on V
author: Shured
date: 2026-12-27
branch: main
id: l-0924e2a9
scope: repo
status: active
src: agent
touches:
  - AGENTS.md
  - README.md
  - docs/screenshots/hints.png
  - docs/screenshots/options.png
  - docs/screenshots/typed.png
  - package-lock.json
  - package.json
  - scripts/test-headless.mjs
  - src/content/elytra.css
  - src/content/elytra.ts
---

## Decided
- Lowercase `v` toggles Helix-style selection mode; uppercase `V` keeps smart block hints because Helix leaves `V` unbound.
- Selection mode supports `%`, `s`, `S`, `o`/`i` over a semantic block tree instead of parsing every leaf element.
- Modal prefixes show Helix-style `Info` popup plus pending-key strip below the status bar; the status bar itself stays a 30px one-liner.
## Tried and ruled out
- Keeping block hints on `v` while assigning selection mode to `V` contradicted Helix defaults.
- Putting pending keys inside the status bar lost the one-line status bar constraint.
## Watch out
- Prefix modes have no timeout; next key, Esc or blur clears both popup and pending strip.
In the code: src/content/keymaps.ts, src/content/elytra.ts, src/content/elytra.css, tests/headless/selection-test.html
