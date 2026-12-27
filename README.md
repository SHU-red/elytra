# elytra

Helix-inspired modal keyboard navigation for the [Ladybird browser](https://github.com/LadybirdBrowser/ladybird).

![Two-character link hints and the Helix-style status bar](docs/screenshots/hints.png)
![First hint character typed: filtered and highlighted leftovers](docs/screenshots/typed.png)
![Settings: keymap, full keybind list, enable switch and ignored sites](docs/screenshots/options.png)

> [!NOTE]  
> ☕ **Buy Me A Coffee** — These are small tools, built with AI — on purpose. There isn't enough time to learn every language and dive into every rabbit hole, so AI lets me solve real problems from my daily life and homelab — and that matters more to me than clever code.
> The AI writes most of the code; the idea, the tinkering, testing, publishing and maintenance are mine.
> Issues answered, features shipped, a few stars and downloads — does that sound like AI slop? Take a look and make your own opinion.
> If this project helps you, [buy me a coffee](https://www.buymeacoffee.com/yffbptmtaa) ☕

*Vibe-coded with AI.*

## Features (v0.4.1)

- **Two-character link hints** — `f` current tab, `F` background-tab mode, `gw` Helix alias. Labels spread across the alphabet (`aa`, `ba`, `ca`, …) so the first key filters; typed prefix, leftover highlights and hidden non-matches; `Backspace` steps back, `Esc` cancels, second char activates; up to 676 visible clickables. Dark-purple badges with light text.
- **Focus first input** — `i` / `gi` focuses the first visible, enabled, text-like input (skips hidden/disabled/readonly/checkbox/etc.). Typing passes through; `Esc` blurs.
- **Scroll aware** — `j`/`k`/`h`/`l`, half/full page, `gg`/`ge`/`G` and the status position drive the primary scroll container, including inner overflow panels in dashboards.
- **Find in page** — `/` opens the Helix-style find bar (`FIND` in the status bar) and highlights every visible literal smart-case match (up to 1000) as white ink on dark purple using the CSS Custom Highlight API — no DOM wrapping, so text length, wrapping and layout never change. Hidden text (`display:none`, `visibility:hidden`, `opacity:0`, zero-size/sr-only boxes) is skipped. The active match uses a darker surface with honey ink and a 1px honey focus frame. `Enter` locks the search (`LOCK` badge, bar closes): the thin full-page crosshair rays appear only now, stopping 14px before the active frame, and no link is clicked. After locking, `n` / `N` wrap forward/back; `Enter` opens the active match only when it is inside a link. `Esc` while editing cancels and restores the previous locked search; `Esc` while locked clears. `/` reopens with the last query. Link matches are underlined and the active link match gets a fixed honey `↗` badge (overlay, no layout impact); a lean right-edge index rail shows where matches sit in the page. Typing on large pages is debounced so heavy sites stay responsive. Skips extension UI, scripts, form fields, SVG and contenteditable.
- **Pause & ignore** — `Shift-Esc` pauses keybinds on the current tab until reload; click the `NOR` badge or press `Shift-Esc` again to resume. Ignored pages enter in `OFF`, but `Shift-Esc` or clicking the `OFF` badge toggles a per-tab override to use keybinds there anyway; press again to return `OFF`. Options has a global **Enable elytra** switch and a wildcard **Ignored sites** list matching hostname + pathname (`example.com`, `*.example.com`, `example.com/admin/*`, `example.com:8080/*`, `*`); add `:port` to restrict a pattern to that port. Disabled pages show `OFF` and leave every key native; ignored pages highlight the matching pattern.
- **Clickable status bar** — one fixed bottom line: `[NOR|INS|HINT|FIND|LOCK|OFF] elytra <preset> │ host/path  ignore-site  find  settings  info`. Every control has a mouse action: mode badge pauses/resumes (or opens settings when off), `elytra` / `settings` open settings, preset switches Helix/Vim, host/path copies the URL, `ignore site` toggles the exact hostname, `find` opens search, right-side info opens search or jumps to the next match.
- **Keymap presets & full reference** — **Helix (default)** and **Vim (Neovim)** on the Options page or by clicking `helix`/`vim`, stored in `storage.local` and applied live. Options includes a structured **All keybinds** table with separate Helix and Vim columns covering every key and status-bar mouse action.
- **Helix palette UI** — dark purple surfaces, light lilac/white text, honey/mint accents; no white text on bright backgrounds.

## Keybinds

| Action | Helix (default) | Vim (Neovim) |
| --- | --- | --- |
| Link hints | `f` / `F` / `gw` | `f` / `F` |
| Focus first input | `i`, `gi` | `i`, `gi` |
| Find in page | `/`, `Enter` (lock, then open link), `n` / `N`, `Esc` | `/`, `Enter` (lock, then open link), `n` / `N`, `Esc` |
| Scroll line / horizontal | `j` `k` / `h` `l` | `j` `k` / `h` `l` |
| Half / full page | `Ctrl-d` `Ctrl-u` / `Ctrl-f` `Ctrl-b` | `Ctrl-d` `Ctrl-u` / `Ctrl-f` `Ctrl-b` |
| Page top / bottom | `gg` / `ge` | `gg` / `G` |
| History / reload | `H` `L` / `r` | `H` `L` / `r` |
| Pause tab | `Shift-Esc` | `Shift-Esc` |
| Leave input / cancel hints / clear search | `Esc` | `Esc` |

Browser-reserved shortcuts (`Ctrl-W/T/N/L`, `Ctrl-Tab`, `Ctrl-1…9`, …) stay native. Full architecture, invariants and test notes: [AGENTS.md](AGENTS.md).

## Install & develop

Requires [Ladybird](https://ladybird.org/download/) **2026.52+** (Flatpak or native build) and Node 20+.

```sh
npm install
npm run build        # strict tsc check + esbuild bundle -> dist/elytra/
npm run package      # -> dist/elytra.zip
npm test             # pattern unit checks + decoupled headless Ladybird tests (no GUI, no input injection)
npm run screenshots  # regenerate docs/screenshots via headless Ladybird
```

- **Try it from source:** copy `dist/elytra` into a folder the Flatpak can see, e.g. `~/Downloads/elytra`, then run `flatpak run org.ladybird.Ladybird --temporary-profile --load-extension ~/Downloads/elytra https://example.com`. (Native build: `ladybird --load-extension dist/elytra URL`.)
- **Install as extension:** enable *Settings → Advanced → Allow unsigned extensions*, then `about:extensions` → *Install or update from file…* → `dist/elytra.zip`, and confirm the prompt.
- **Ready-to-use builds:** every push to `main` builds a zip and updates the rolling prerelease at [`releases/download/edge/elytra-edge.zip`](https://github.com/SHU-red/elytra/releases/download/edge/elytra-edge.zip). Stable releases expose [`releases/latest/download/elytra.zip`](https://github.com/SHU-red/elytra/releases/latest/download/elytra.zip).
- **Settings:** `about:extensions` → *Options* on elytra (presets, global enable switch, ignored sites). Clicking `elytra` or `settings` in the status bar opens the same page.

## Releases

- **Every `main` push:** GitHub Actions runs the pattern checks, builds the extension, uploads an `elytra-<sha>` workflow artifact, and refreshes the rolling `edge` prerelease asset.
- **Version tag `vX.Y.Z`:** bump `version` in `package.json`, `package-lock.json`, `src/manifest.json`, the options footer and README; push commit + tag. Actions verifies the versions match and publishes `elytra-X.Y.Z.zip`, `elytra.zip` and `updates.json`.
- **Automatic extension updates:** the manifest sets `browser_specific_settings.gecko.update_url` to `releases/latest/download/updates.json`, in Mozilla's `addons.<id>.updates` format with a `sha256` hash. Ladybird does not yet run WebExtension update checks ([LadybirdBrowser/ladybird#18815](https://github.com/LadybirdBrowser/ladybird/issues/18815)); until that lands, install the new zip from `about:extensions` — it updates in place and keeps extension data/settings.

## Layout

```
src/
  manifest.json         MV2 manifest (Ladybird 2026.52+)
  background.ts         background-tab relay + open options message
  content/elytra.ts     content script: key handling, hints, focus input, find, off/ignore, status bar
  content/keymaps.ts    Helix (default) and Vim (Neovim) preset definitions
  content/pattern.ts    wildcard ignore-pattern matcher (hostname + pathname)
  content/elytra.css    Helix palette status bar, hints, find bar and match styles
  options/              Helix-styled settings page (presets, enable switch, ignored sites)
scripts/                build, package, release manifest, headless tests, screenshots, Ladybird helper
.github/workflows/      main-push edge build + tag release publishing
tests/pattern.test.mjs  wildcard matcher unit checks
tests/headless/         self-driving PASS/FAIL pages (helix, internal scroll, vim, ignored wildcard, global off)
docs/screenshots/       generated README images
```

The test harness is **headless and desktop-safe**: it strips `DISPLAY`/`WAYLAND_DISPLAY`, starts Ladybird with `--headless=text` (or `--headless --screenshot-path`), stages the extension in `~/Downloads` for the Flatpak sandbox, seeds `storage.local` for Vim/ignore/disabled profiles, and prints `SUMMARY: ALL PASS`. No windows, no focus changes, no synthetic OS input.

## Limits / roadmap

- Content scripts don't run on `about:newtab`; browser chrome only gets single modifier chords via extension `commands`. New-tab override and `commands` chords are planned.
- Find highlights visible DOM text only (not input/textarea values) via CSS `::highlight()` ranges; it skips hidden/zero-size text, never mutates page text/layout, and caps at 1000 matches. The right-edge rail is mapped through the primary scroll container (including inner overflow panels) and is a visual distribution map (not clickable). Active focus frame stays visible while typing; crosshair rays appear only after locking, and both stay hidden when the match is offscreen. On documents with more than 1500 elements, typing is debounced by 70 ms; `Enter` flushes the pending query. `Enter` in the bar locks the search without activating links; `n` / `N` move while locked, and a second `Enter` activates the active match when it is inside a link (`a[href]` / `role="link"`). `Esc` cancels editing and restores the previous locked search; `Esc` while locked clears. Focus leaving the bar cancels editing.
- Ignore patterns match hostname + pathname (no scheme/query/hash); `*` is the only wildcard. Port is ignored unless the pattern includes `:port`.
- Scrolling chooses the root or the largest visible inner overflow container under the viewport center; pages that scroll via JavaScript transforms or nested shadow DOM scrollers may still need explicit handling.
- Cross-origin iframe hint relay, shadow DOM traversal, in-page omnibar (`o`/`O`), full tab/zoom keys are next slices (see [AGENTS.md](AGENTS.md)).
- `F` background-tab activation and the `elytra` brand → Options tab are wired but not exercised by the single-view headless harness; verify in a decoupled compositor/WebDriver run or manually.
- Headless synthetic-key tests cover key handling/DOM logic; real-OS key routing was verified manually during the initial spike.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).
