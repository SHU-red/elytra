---
title: "CMP cookie banners need all_frames content scripts, with UI scoped to the top frame"
author: Shured
date: 2026-12-29
branch: main
id: l-b7d95e98
scope: repo
status: active
src: agent
touches:
  - AGENTS.md
  - README.md
  - package-lock.json
  - package.json
  - scripts/test-headless.mjs
  - src/content/elytra.css
  - src/content/elytra.ts
  - src/manifest.json
  - src/options/options.html
---

## Decided
- Run the content script in every frame (`all_frames: true`) so keybindings still work when focus is trapped inside a cross-origin CMP iframe (Guardian uses Sourcepoint), but keep the status bar and footer-clearance CSS top-frame-only (`window === window.top`, `html.elytra-top`), because every ad iframe would otherwise render a status bar and lose 30px to clearance.
- Child frames run key dispatch, hints, selection and find locally; no frame-to-frame relay yet.
## Tried and ruled out
- Targeting the iframe element with hints from the top frame: clicking it only focuses the frame, never its Accept button, and a focused cross-origin iframe never delivers keydown to the top document anyway.
- Injecting the CSS in all frames unchanged: `html body { border-bottom: 30px }` shrank ad iframes and the CMP iframe layout.
## Watch out
- `tests/headless/iframe-test.html` must use a second localhost port (cross-origin) and create the iframe dynamically after load, because Sourcepoint injects its iframe at runtime; the child self-tests and reports via `postMessage`. Ladybird 2026.52 does inject content script + CSS into dynamic cross-origin iframes.
