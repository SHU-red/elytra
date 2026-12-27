# AGENTS.md — elytra

Read this before changing code. It is the working agreement for agents and contributors on this repo.

## What this is

elytra is a **Ladybird WebExtension (MV2)** for Helix-inspired modal keyboard navigation. Source is strictly typed TypeScript in `src/`; `tsc --noEmit` typechecks and esbuild bundles into `dist/elytra/`. No runtime dependencies, no frameworks. Target: **Ladybird 2026.52+**.

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | installs dev deps (esbuild, typescript) |
| `npm run build` | `tsc --noEmit` + bundles `dist/elytra/` and copies static assets |
| `npm test` | pattern unit test + build + decoupled headless Ladybird tests (**helix**, **vim**, **ignore**, **disabled**) |
| `npm run screenshots` | build + regenerate `docs/screenshots/{hints,typed,options}.png` headlessly |
| `npm run package` | build + `dist/elytra.zip` for `about:extensions` |
| `LADYBIRD=/path/to/ladybird npm test` | use a native Ladybird binary instead of the Flatpak |

## Hard rules

- **Never test on the user's desktop.** No visible Ladybird window, no `wtype`/`xdotool`/niri focus or key injection. The user is using this PC. Use `npm test` / `npm run screenshots` only: they strip `DISPLAY`/`WAYLAND_DISPLAY` and run `--headless=text` / `--headless --screenshot-path`.
- **Never `pkill ladybird` or `flatpak kill org.ladybird.Ladybird`** — that kills the user's browser session. Scripts only stop their own headless children.
- **Flatpak sees `~/Downloads` only** (plus GTK config). `scripts/lib/ladybird.mjs` stages `dist/elytra` and temporary profiles in `.elytra-*` dirs under `~/Downloads` and cleans them up. Override the scratch root with `ELYTRA_STAGE_DIR` if needed (still inside `~/Downloads` for Flatpak). Never touch the user's default profile; always pass `--profile-path` (or `--temporary-profile` for manual runs).
- **Headless limits:** single view, no browser chrome. `tabs.create`/background-tab opening, tab switching/windows, and OS key routing are **not** covered; say so instead of claiming they pass.
- **Content-script API is limited to `extension`, `i18n`, `runtime`, `storage`.** For tabs/windows, send a message via `browser.runtime.sendMessage` to `src/background.ts`. Ladybird 2026.52 rejects MV3 service-worker-only backgrounds: keep the MV2 persistent background page (`background.scripts`).
- **Key normalization:** Ladybird may report a shifted letter as lowercase `event.key` with `shiftKey: true`. Normalize both forms (`event.shiftKey && event.key.length === 1 ? event.key.toUpperCase() : event.key`). Do not regress this.
- **Reserved browser keys stay native:** `Ctrl-W/N/Q/T/L`, `Ctrl-Tab`, `Ctrl-PageUp/Down`, `Ctrl-1…9`, `Alt-1…9`, `Ctrl-F4`, `F6`, `Ctrl-Shift-S` and Alt menu mnemonics. `commands` shortcuts are single modifier chords only; page-focused content scripts get first chance at other keys. Don't try to override reserved keys.
- **No `eval` / `innerHTML`** in extension code; build DOM with `textContent`/`createElement`. Least permissions; no telemetry.
- **No new runtime dependencies.** Dev dependencies only (esbuild, typescript).
- **TypeScript strict**; `npm run build` must pass `tsc --noEmit`.
- **Do not hand-edit** `dist/`, `docs/screenshots/`, or `node_modules/`.
- **Preset invariant:** Helix is the default; Vim (Neovim) is the alternative. Storage key `storage.local.keymap` is `"helix" | "vim"`; unknown values normalize to `"helix"`. Options page and the clickable status-bar preset label (`elytra-status-preset`, `pointer-events: auto`) both write it; content script reads on init and listens to `storage.onChanged` for live switching. Clicking the label toggles immediately and reverts if the storage write rejects. Presets live in `src/content/keymaps.ts`; keep options descriptions, README table and tests in sync.
- **UI invariant (Helix look):** every page gets the fixed bottom one-line status bar (`#elytra-status`: `[NOR|INS|HINT|FIND|OFF] elytra <preset> │ host/path … ignore-site find info`). It stays visible even in OFF/ignored/disabled states. Hints are Helix-palette badges above targets. New overlays/settings must use Helix default-theme tokens: `--hx-bg #3b224c`, `--hx-bg-alt #281733`, `--hx-bg-elev #452859`, `--hx-fg #a4a0e8`, `--hx-lilac #dbbfef`, `--hx-muted #5a5977`, `--hx-honey #efba5d`, `--hx-mint #9ff28f`, `--hx-silver #cccccc`, `--hx-white #ffffff`, accent `#6f44f0`. **Readability rule:** hints, find matches, status badges and site chips use dark purple surfaces (`#452859`/`#281733`) with light text (lilac/lavender/white); bright accents (honey/mint) are text, borders or rings only — never a background behind white text. Mode-badge text colors: normal lilac, insert mint, hint honey, find lavender, off silver; backgrounds stay dark (`#452859`, or `#281733` for off). Scope injected CSS with `elytra-` IDs/classes and `!important` where page CSS can clobber.
- **Hint invariant:** two-char labels `a-z` × `a-z`, DOM order, visible viewport only (rect intersects viewport, ≥2×2, computed visible, not disabled/`aria-disabled`), up to 676 targets. Label = `alphabet[i % 26] + alphabet[floor(i / 26)]` (spread: `aa`, `ba`, `ca`, …) so the first key filters. Each badge has `.elytra-hint-prefix` (typed chars, dim lavender on `#281733`) + `.elytra-hint-rest` (remaining chars, white on `#452859`); matching leftovers get `.elytra-hint--active` (honey border/ring) and non-matches `.elytra-hint--hidden` — toggle classes, never inline `display` (base class uses `display: inline-flex !important`). Status info shows `hints remaining/total · typed <buffer>`. Prefix filter; `Backspace` pops; `Esc` cancels; second matching char activates; handled keys `preventDefault` + `stopImmediatePropagation` so the page doesn't see them. `f` current tab, `F` background-tab mode (`tabs.create({active:false})` via background), Helix-only `gw` alias. Tests must assert computed visibility (not inline style).
- **Focus-input invariant:** `i` / `gi` pick the first visible enabled text-like input / textarea / contenteditable (skip hidden/disabled/readonly/checkbox/radio/button/file/range/color), focus, scroll into view, cursor at end. While an editable is focused, keys pass through (no `preventDefault`) except `Esc`, which blurs. Status shows `INS` + placeholder/id (or `editable`).
- **Off / ignore invariant:** `storage.local.enabled` (boolean, default true) and `storage.local.ignoredPatterns` (string array, default `[]`) live beside `keymap`. Pattern matching is pure in `src/content/pattern.ts`: match `hostname + pathname` only (scheme, port, query, hash ignored), host case-insensitive, path case-sensitive, only `*` wildcard; exact `example.com`, `*.example.com` (subdomains only, not apex), `example.com/admin/*`, `*`. `Shift-Esc` toggles a per-tab in-memory pause (resets on reload); while paused only `Shift-Esc` is intercepted; while globally disabled or pattern-ignored **no** key is intercepted (Shift-Esc included). Paused/ignored/disabled pages keep the status bar visible with `OFF` mode; site chip shows `ignore site` (ready to add exact hostname), `ignored: <matched pattern>` (honey `.is-ignored`), or `off`. Clicking the chip adds/removes the exact hostname; wildcard/global-off clicks open Options. Options page has `#enabled-toggle` and `#ignored-patterns` (textarea, one per line, auto-save debounced). Status-bar mouse controls: mode badge = pause/resume (or settings when off), brand = open Options (`elytra:openOptions`), preset = switch preset, title = copy URL, site chip = ignore toggle, find button = open search, info = next match or open search (settings when off). All have `role="button"`, `pointer-events:auto`, and tooltips (`title`). Tests: `tests/pattern.test.mjs`, `tests/headless/ignored-site.html` (seeded path wildcard), `tests/headless/off-test.html` (seeded `enabled:false`), plus helix/vim assertions.
- **Search invariant:** `/` opens `#elytra-find` (hint search bar above the status bar) and focuses `#elytra-find-input`; mode is `FIND`; status info is `find <pos>/<total> · /<query>`. Literal smart-case match (case-sensitive if query has uppercase), capped at 1000; wraps matches in `.elytra-find-match` spans on dark `#452859` with white text, active match `.elytra-find-match--active` on `#281733` with honey ring; excludes `#elytra-status`, `#elytra-find`, `#elytra-hint-layer`, script/style/noscript, form fields, svg, and contenteditable. `Enter` commits and jumps next, `Shift-Enter` previous; after commit bar hides and `n`/`N` jump forward/back and wrap; `/` reopens with existing query; `Esc` in bar cancels & clears, `Esc` with active highlights clears them. Focus leaving the bar hides it but keeps highlights. Search state clears when page becomes paused/ignored/disabled. Tests assert in both presets.
- **Adding keys:** logic in `src/content/elytra.ts`; preset-specific bits in `keymaps.ts`. Add assertions to **both** `tests/headless/helix-test.html` and `tests/headless/vim-test.html`. Tests must be deterministic and self-driving: dispatch synthetic `KeyboardEvent`s, print `PASS`/`FAIL` into `#results`, end with `SUMMARY: ALL PASS`.
- **Seeded headless tests:** `scripts/test-headless.mjs` warms a profile on `blank.html`, then seeds `data/Extensions/Storage/<uuid>/local.json` via `seedStorage` and runs: vim (`{keymap:"vim"}` → `vim-test.html`), ignore (`{ignoredPatterns:["*.example.com","127.0.0.1/ignored-*"]}` → `ignored-site.html`), disabled (`{enabled:false}` → `off-test.html`). Seeded pages include `<img src="/slow.png">` and poll for async storage read before asserting. Keep `/slow.png` out of helix tests. `tests/pattern.test.mjs` runs pure matcher assertions via esbuild before headless tests.
- **Screenshots:** `npm run screenshots` generates `docs/screenshots/hints.png` (from `tests/headless/shot-hints.html`), `typed.png` (from `tests/headless/shot-typed.html`, after typing the first hint char) and `options.png` (via `moz-extension://<uuid>/options.html` in a warmed profile). README embeds all three.
- **README:** keep short and dense. Keep the Buy Me A Coffee / vibe note block near the top (matches SHU-red's other repos) and the `*Vibe-coded with AI.*` line. Link this file.
- **License:** GPL-3.0-or-later.
- **Done means:** `npm run build` and `npm test` pass after your last edit; UI changes verified with `npm run screenshots` (view the PNGs); list what was not verified (headless limits). No leftover stage dirs in `~/Downloads` or headless processes.

## Where things run

- **Content script** (`src/content/elytra.ts`): injected at `document_start` into every `<all_urls>` page in the wrapper world. Owns modal keys, hints, focus-input, find, off/ignore state, status-bar actions and the status bar. UI mounts on `document.documentElement`; CSS comes from manifest `content_scripts.css`.
- **Background page** (`src/background.ts`): persistent MV2 page. Handles `elytra:openBackgroundTab` → `tabs.create({active:false})` and `elytra:openOptions` → `runtime.openOptionsPage()` (fallback `tabs.create` with `runtime.getURL("options.html")`). Add new messages with runtime type guards.
- **Options page** (`src/options/`): standalone extension page, talks to `browser.storage.local` only; owns preset radios, `#enabled-toggle`, `#ignored-patterns`, and live `storage.onChanged` updates.
- **Keymaps** (`src/content/keymaps.ts`) and **patterns** (`src/content/pattern.ts`): pure data/normalizers + matching imported by content script and options page.

## Roadmap (one slice at a time; headless tests first)

1. **Full Helix/Vim tables:** tabs (`gn/gp` vs `gt/gT`, `t`, `x`, `X`), zoom (`zi/zo/zr`), `Space` leader/palette, `o`/`O` in-page omnibar, history picker, downloads.
2. **Frames & shadow DOM:** walk open shadow roots; cross-origin iframe hint relay with `all_frames: true` + `runtime.sendMessage` / `tabs.sendMessage(tabId, msg, {frameId})`.
3. **Verify background-tab activation & tab switching:** needs a decoupled compositor/WebDriver harness or a documented manual test plan — not single-view headless.
4. **Browser chrome:** extension `commands` single chords for a few global actions; optional `chrome_url_overrides.newtab` page (content scripts never run on `about:newtab`).
5. **More settings:** hint alphabet/length, scroll step, custom bindings — Helix-styled, persisted in `storage.local`.

## Environment notes (reference machine)

- Flatpak `org.ladybird.Ladybird` **2026.52.0** is installed. `ladybird --help` supports `--load-extension <dir|xpi>`, `--headless[=text|screenshot|layout-tree|manual|terminal]`, `--screenshot-path`, `--screenshot-delay`, `--window-width/height`, `--profile-path`, `--temporary-profile`.
- The user's live browser runs on the default profile — never touch it.
- Headless text mode dumps the page's visible text at load finish; screenshot mode writes to `--screenshot-path` after `--screenshot-delay` seconds. Use these for automation rather than any GUI/keyboard tool.
- `src/manifest.json` version and `package.json` version are kept in sync manually.
