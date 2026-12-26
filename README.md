# elytra

Helix-inspired modal keyboard navigation for the [Ladybird browser](https://github.com/LadybirdBrowser/ladybird).

![Two-character link hints and the Helix-style status bar](docs/screenshots/hints.png)
![First hint character typed: filtered and highlighted leftovers](docs/screenshots/typed.png)
![Keybind preset settings page](docs/screenshots/options.png)

> [!NOTE]  
> ☕ **Buy Me A Coffee** — These are small tools, built with AI — on purpose. There isn't enough time to learn every language and dive into every rabbit hole, so AI lets me solve real problems from my daily life and homelab — and that matters more to me than clever code.
> The AI writes most of the code; the idea, the tinkering, testing, publishing and maintenance are mine.
> Issues answered, features shipped, a few stars and downloads — does that sound like AI slop? Take a look and make your own opinion.
> If this project helps you, [buy me a coffee](https://www.buymeacoffee.com/yffbptmtaa) ☕

*Vibe-coded with AI.*

## Features (v0.1.2)

- **Two-character link hints** — `f` current tab, `F` background-tab mode, `gw` Helix alias. Labels spread across the alphabet in DOM order (`aa`, `ba`, `ca`, …) so the first keypress already filters; typing shows the typed prefix, highlights the leftover hints and hides the rest; `Backspace` steps back, `Esc` cancels, second character activates; up to 676 visible clickables. Dark-purple badges with light text, readable on any page.
- **Focus first input** — `i` / `gi` focuses the first visible, enabled, text-like input (skips hidden/disabled/readonly/checkbox/etc.). Typing passes straight through; `Esc` blurs.
- **Helix-style status bar** — one fixed bottom line: dark-purple `NOR` / `INS` / `HINT` badge (lilac/mint/honey text), clickable preset label, host/path, live context (scroll, focused field, hint count + typed prefix, `new tab bg`). Click the `helix` / `vim` label to toggle presets.
- **Keymap presets** — **Helix (default)** and **Vim (Neovim)** on the options page or via a status-bar click, stored in `storage.local.keymap`, applied to open pages immediately.
- **Helix palette UI** — dark purple surfaces, light lilac/white text, honey/mint accents; no white text on bright backgrounds.

## Keybinds

| Action | Helix (default) | Vim (Neovim) |
| --- | --- | --- |
| Link hints | `f` / `F` / `gw` | `f` / `F` |
| Focus first input | `i`, `gi` | `i`, `gi` |
| Scroll line / horizontal | `j` `k` / `h` `l` | `j` `k` / `h` `l` |
| Half / full page | `Ctrl-d` `Ctrl-u` / `Ctrl-f` `Ctrl-b` | `Ctrl-d` `Ctrl-u` / `Ctrl-f` `Ctrl-b` |
| Page top / bottom | `gg` / `ge` | `gg` / `G` |
| History / reload | `H` `L` / `r` | `H` `L` / `r` |
| Leave input / cancel hints | `Esc` | `Esc` |

Browser-reserved shortcuts (`Ctrl-W/T/N/L`, `Ctrl-Tab`, `Ctrl-1…9`, …) stay native. Full keymap/architecture notes: [AGENTS.md](AGENTS.md).

## Install & develop

Requires [Ladybird](https://ladybird.org/download/) **2026.52+** (Flatpak or native build) and Node 20+.

```sh
npm install
npm run build        # strict tsc check + esbuild bundle -> dist/elytra/
npm run package      # -> dist/elytra.zip
npm test             # decoupled headless Ladybird tests (no GUI, no input injection)
npm run screenshots  # regenerate docs/screenshots via headless Ladybird
```

- **Try it from source:** copy `dist/elytra` into a folder the Flatpak can see, e.g. `~/Downloads/elytra`, then run `flatpak run org.ladybird.Ladybird --temporary-profile --load-extension ~/Downloads/elytra https://example.com`. (Native build: `ladybird --load-extension dist/elytra URL`.)
- **Install as extension:** enable *Settings → Advanced → Allow unsigned extensions*, then `about:extensions` → *Install or update from file…* → `dist/elytra.zip`, and confirm the prompt.
- **Change keybind preset:** `about:extensions` → *Options* on elytra (Helix is the default).

## Layout

```
src/
  manifest.json         MV2 manifest (Ladybird 2026.52+)
  background.ts         background-tab relay (tabs.create active:false)
  content/elytra.ts     content script: key handling, hints, focus input, status bar
  content/keymaps.ts    Helix (default) and Vim (Neovim) preset definitions
  content/elytra.css    Helix palette status bar + hint styles
  options/              Helix-styled settings page (HTML/CSS/TS)
scripts/                build, package, headless tests, headless screenshots, Ladybird helper
tests/headless/         self-driving PASS/FAIL pages (synthetic KeyboardEvents)
docs/screenshots/       generated README images
```

The test harness is **headless and desktop-safe**: it strips `DISPLAY`/`WAYLAND_DISPLAY`, starts Ladybird with `--headless=text` (or `--headless --screenshot-path`), stages the extension in `~/Downloads` for the Flatpak sandbox, and prints `SUMMARY: ALL PASS`. No windows, no focus changes, no synthetic OS input.

## Limits / roadmap

- Content scripts don't run on `about:newtab`; browser chrome only gets single modifier chords via extension `commands`. New-tab override and `commands` chords are planned.
- Cross-origin iframe hint relay, shadow DOM traversal, in-page omnibar (`o`/`O`), find bar, full tab/zoom keys are next slices (see [AGENTS.md](AGENTS.md)).
- `F` background-tab activation is wired but not exercised by the single-view headless harness; verify in a decoupled compositor/WebDriver run.
- Headless synthetic-key tests cover key handling/DOM logic; real-OS key routing was verified manually during the initial spike.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).
