# elytra

Helix-inspired modal keyboard navigation for the [Ladybird browser](https://github.com/LadybirdBrowser/ladybird).

![Two-character link hints and the Helix-style status bar](docs/screenshots/hints.png)
![Integrated command prompt with inline completion hint](docs/screenshots/command.png)
![Settings: keymap, full keybind list, enable switch and ignored sites](docs/screenshots/options.png)

> [!NOTE]  
> ☕ **Buy Me A Coffee** — These are small tools, built with AI — on purpose. There isn't enough time to learn every language and dive into every rabbit hole, so AI lets me solve real problems from my daily life and homelab — and that matters more to me than clever code.
> The AI writes most of the code; the idea, the tinkering, testing, publishing and maintenance are mine.
> Issues answered, features shipped, a few stars and downloads — does that sound like AI slop? Take a look and make your own opinion.
> If this project helps you, [buy me a coffee](https://www.buymeacoffee.com/yffbptmtaa) ☕

*Vibe-coded with AI.*

## Quick start

1. Download [`elytra.zip`](https://github.com/SHU-red/elytra/releases/latest/download/elytra.zip) — or grab a versioned zip from [Releases](https://github.com/SHU-red/elytra/releases).
2. In Ladybird: **Settings → Advanced → Allow unsigned extensions**.
3. Open `about:extensions` → **Install or update from file…** → select the zip.
4. Reload a page and try `f`, `i`, `/`, `g?`.

Requires **Ladybird 2026.52+**.

## What it does

- **Hints** — `f` links, `F` background tab, `gw` Helix alias, `yf` / `yF` copy link URL / Markdown link.
- **Input & selection** — `i` / `gi` focus first field; `v` commits the pointer/viewport block selection immediately (`h` / `l` adjust by character, `j` / `k` by visual line, `i` / `o` add previous / next sibling block, `Alt-p` / `Alt-n` move selection, `Alt-a` all siblings, `Alt-o` / `Alt-i` expand / shrink block, `%` main content, `s` regex select, `S` split, `x` / `X` / `Alt-x` row / line bounds); `V` smart block hints; `y` copy, `Y` copy link, `Enter` open, `*` search selection. `x` in normal mode also starts row/line selection.
- **Clipboard & yank** — `yy` URL, `yt` title, `ym` Markdown, `ys` selection; `p` / `P` open clipboard URL.
- **Find** — `/` forward, `?` backward, `*` selection, `Enter` lock/open link, `n` / `N` matches, clickable match rail, `zz` / `zt` / `zb` align.
- **Command & URL** — `o` / `O` prompt prefilled with current URL and Helix-style completion menu over browser history/bookmarks; `:` command menu with fuzzy command list, docs box and `Tab` / `Shift-Tab` cycling; `:q` / `:tabclose` close the active tab; `gu` / `gU` path up/root, `gh` / `gH` browser start page, `:home [new]`.
- **Navigation & modes** — scroll container aware (`j/k/h/l`, `Ctrl-d/u`, `Ctrl-f/b`, `gg/ge/G`) with reserved bottom clearance so page footers stay visible above the status bar, Helix-style bottom-right info popup as the single place for modal key options (prefixes, selection, prompts, find) plus inline pending-key highlight, marks (`m{a-z}`, `'{a-z}`, `''`), tabs (`t` new, `X` reopen, `:q` / `:tabclose` close, `gt/gT`, `g0/g$`), `Shift-Esc` pause, ignore lists, markdown/path/port wildcards, clickable status bar, open shadow DOM support, cross-origin iframe banners (`F` hints inside CMP frames).

Full keybind table lives in Options; `g?` or `:help` opens the in-page reference. Preset: **Helix (`hx`, default)** / **Vim (`vim`)**.

## Develop

```sh
npm install
npm run build        # tsc + esbuild -> dist/elytra/
npm test             # pure helper tests + decoupled headless Ladybird tests
npm run screenshots  # regenerate docs/screenshots
npm run package      # dist/elytra.zip
```

Try from source: `flatpak run org.ladybird.Ladybird --temporary-profile --load-extension dist/elytra https://example.com` (native: `ladybird --load-extension dist/elytra URL`). Headless harness never opens a window or injects OS input; it stages in `~/Downloads` for Flatpak. Architecture and invariants: [AGENTS.md](AGENTS.md).

## Releases

Every `main` push updates the rolling [`edge`](https://github.com/SHU-red/elytra/releases/download/edge/elytra-edge.zip) prerelease and uploads a workflow artifact. A `vX.Y.Z` tag publishes `elytra-X.Y.Z.zip`, `elytra.zip`, and `updates.json`. The manifest carries a Mozilla-style `update_url`; Ladybird does not yet run WebExtension update checks ([#18815](https://github.com/LadybirdBrowser/ladybird/issues/18815)), so update via `about:extensions` for now — installs update in place and keep settings/data.

## Limits

- Not yet: cross-origin iframe relay, closed shadow roots, custom `:bind`/per-site config, zoom/reader/screenshot commands.
- Tab actions, new-tab activation, clipboard reads and `p`/`P` are wired but not fully exercised by the single-view headless harness. Clipboard reads depend on `navigator.clipboard`.
- Home/start-page navigation uses Ladybird's configured start page (`newTabPageURL`): `gh` / empty `o` / `:home` navigate the current tab there, while `gH` / `:home new` / empty `O` open a URL-less new tab (fallback `about:newtab`). Ladybird's start page cannot run content scripts, so elytra's status bar and keybinds are not available there.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).
