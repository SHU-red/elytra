# elytra

Helix-inspired modal keyboard navigation for the [Ladybird browser](https://github.com/LadybirdBrowser/ladybird).

![Two-character link hints and the Helix-style status bar](docs/screenshots/hints.png)
![First hint character typed: filtered and highlighted leftovers](docs/screenshots/typed.png)
![Settings: presets, enable switch and ignored sites](docs/screenshots/options.png)

> [!NOTE]  
> ☕ **Buy Me A Coffee** — These are small tools, built with AI — on purpose. There isn't enough time to learn every language and dive into every rabbit hole, so AI lets me solve real problems from my daily life and homelab — and that matters more to me than clever code.
> The AI writes most of the code; the idea, the tinkering, testing, publishing and maintenance are mine.
> Issues answered, features shipped, a few stars and downloads — does that sound like AI slop? Take a look and make your own opinion.
> If this project helps you, [buy me a coffee](https://www.buymeacoffee.com/yffbptmtaa) ☕

*Vibe-coded with AI.*

## Features (v0.3.0)

- **Two-character link hints** — `f` current tab, `F` background-tab mode, `gw` Helix alias. Labels spread across the alphabet (`aa`, `ba`, `ca`, …) so the first key filters; typed prefix, leftover highlights and hidden non-matches; `Backspace` steps back, `Esc` cancels, second char activates; up to 676 visible clickables. Dark-purple badges with light text.
- **Focus first input** — `i` / `gi` focuses the first visible, enabled, text-like input (skips hidden/disabled/readonly/checkbox/etc.). Typing passes through; `Esc` blurs.
- **Find in page** — `/` opens the Helix-style find bar and highlights every literal smart-case match (up to 1000) in bright lilac with dark plum ink; the active match is honey. A lean right-edge index rail shows where matches sit in the page. `Enter` opens the active match when it is a link, otherwise jumps to the next match and hides the bar; `Shift-Enter` jumps back; `Esc` closes the bar keeping highlights, and `Esc` again clears; `n` / `N` wrap after the bar hides; `/` reopens with the last query. Skips extension UI, scripts, form fields, SVG and contenteditable.
- **Pause & ignore** — `Shift-Esc` pauses keybinds on the current tab until reload; click the `NOR` badge or press `Shift-Esc` again to resume. Options has a global **Enable elytra** switch and a wildcard **Ignored sites** list matching hostname + pathname (`example.com`, `*.example.com`, `example.com/admin/*`, `*`). Ignored/disabled/paused pages show the status bar in `OFF` mode and leave every key native; ignored pages highlight the matching pattern.
- **Clickable status bar** — one fixed bottom line: `[NOR|INS|HINT|FIND|OFF] elytra <preset> │ host/path  ignore-site  find  info`. Every control has a mouse action: mode badge pauses/resumes (or opens settings when off), `elytra` opens settings, preset switches Helix/Vim, host/path copies the URL, `ignore site` toggles the exact hostname, `find` opens search, right-side info opens search or jumps to the next match.
- **Keymap presets** — **Helix (default)** and **Vim (Neovim)**, on the Options page or by clicking `helix`/`vim`, stored in `storage.local` and applied live.
- **Helix palette UI** — dark purple surfaces, light lilac/white text, honey/mint accents; no white text on bright backgrounds.

## Keybinds

| Action | Helix (default) | Vim (Neovim) |
| --- | --- | --- |
| Link hints | `f` / `F` / `gw` | `f` / `F` |
| Focus first input | `i`, `gi` | `i`, `gi` |
| Find in page | `/`, `Enter` (open link / next), `n` / `N`, `Esc` | `/`, `Enter` (open link / next), `n` / `N`, `Esc` |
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
- **Settings:** `about:extensions` → *Options* on elytra (presets, global enable switch, ignored sites). Clicking the `elytra` brand in the status bar opens the same page.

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
scripts/                build, package, headless tests, headless screenshots, Ladybird helper
tests/pattern.test.mjs  wildcard matcher unit checks
tests/headless/         self-driving PASS/FAIL pages (helix, vim, ignored wildcard, global off)
docs/screenshots/       generated README images
```

The test harness is **headless and desktop-safe**: it strips `DISPLAY`/`WAYLAND_DISPLAY`, starts Ladybird with `--headless=text` (or `--headless --screenshot-path`), stages the extension in `~/Downloads` for the Flatpak sandbox, seeds `storage.local` for Vim/ignore/disabled profiles, and prints `SUMMARY: ALL PASS`. No windows, no focus changes, no synthetic OS input.

## Limits / roadmap

- Content scripts don't run on `about:newtab`; browser chrome only gets single modifier chords via extension `commands`. New-tab override and `commands` chords are planned.
- Find highlights visible DOM text only (not input/textarea values); it wraps text nodes in spans, capped at 1000 matches. The right-edge rail is a visual distribution map (not clickable). The bar hides when focus leaves or `Esc` is pressed, but highlights/`n`/`N` stay until `Esc` clears them. `Enter` activates the active match when it is inside a link (`a[href]` / `role="link"`), or opens the active search link after `n`/`N` navigation.
- Ignore patterns match hostname + pathname only (no scheme/port/query/hash); `*` is the only wildcard.
- Cross-origin iframe hint relay, shadow DOM traversal, in-page omnibar (`o`/`O`), full tab/zoom keys are next slices (see [AGENTS.md](AGENTS.md)).
- `F` background-tab activation and the `elytra` brand → Options tab are wired but not exercised by the single-view headless harness; verify in a decoupled compositor/WebDriver run or manually.
- Headless synthetic-key tests cover key handling/DOM logic; real-OS key routing was verified manually during the initial spike.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).
