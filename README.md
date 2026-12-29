# elytra

Helix-inspired modal keyboard navigation for the [Ladybird browser](https://github.com/LadybirdBrowser/ladybird).

![Link hints and status bar](docs/screenshots/hints.png)
![Command prompt with completion](docs/screenshots/command.png)
![Options page](docs/screenshots/options.png)

> [!NOTE]
> ☕ **Buy Me A Coffee** — These are small tools, built with AI — on purpose. There isn't enough time to learn every language and dive into every rabbit hole, so AI lets me solve real problems from my daily life and homelab — and that matters more to me than clever code.
> The AI writes most of the code; the idea, the tinkering, testing, publishing and maintenance are mine.
> Issues answered, features shipped, a few stars and downloads — does that sound like AI slop? Take a look and make your own opinion.
> If this project helps you, [buy me a coffee](https://www.buymeacoffee.com/yffbptmtaa) ☕

*Vibe-coded with AI.*

## Install (Ladybird 2026.52+)

1. Download [`elytra.zip`](https://github.com/SHU-red/elytra/releases/latest/download/elytra.zip) (or a versioned zip from [Releases](https://github.com/SHU-red/elytra/releases)).
2. Settings → Advanced → **Allow unsigned extensions**.
3. `about:extensions` → **Install or update from file…** → select the zip.
4. Reload a page, try `f`, `i`, `/`, `g?`.

## Features

- **Hints** — `f` open, `F` new background tab, `gw` Helix alias, `yf` / `yF` copy URL / Markdown link; two-char labels, works in cross-origin iframe cookie banners.
- **Selection** — `v` block select (`h/j/k/l`, siblings `i/o`, `Alt-p/n`, `Alt-a`, `Alt-o/i`, `%`, `s` regex, `S` split, `x`/`X`/`Alt-x` line bounds), `V` smart block hints.
- **Command & URL** — `o` / `O` URL prompt with history/bookmark completion, `:` fuzzy command menu with docs, `gh` / `gH` start page, `gu` / `gU` path up/root.
- **Find** — `/` forward, `?` backward, `*` selection, `Enter` lock/open link, `n` / `N`, clickable match rail, `zz` / `zt` / `zb` align.
- **Clipboard & yank** — `yy` URL, `yt` title, `ym` Markdown, `ys` selection; `p` / `P` open clipboard URL.
- **Navigation** — `j/k/h/l`, `Ctrl-d/u`, `Ctrl-f/b`, `gg/ge/G` on document or inner scroll container; marks `m{a-z}`, `'{a-z}`, `''`; `Shift-Esc` pause; ignore patterns (`*`, `:port`, path globs).
- **Tabs** — `t`, `X` reopen, `:q` / `:tabclose`, `gt` / `gT`, `g0` / `g$`.
- **UI** — Helix status bar (clickable: ignore, find, preset toggle), bottom-right modal key info popup, open shadow DOM support.
- **Presets** — Helix (`hx`, default) and Vim (`vim`); full keybind table in Options, `g?` / `:help` opens it in-page.

## Develop

```sh
npm install
npm run build        # tsc + esbuild -> dist/elytra/
npm test             # pure helper + headless Ladybird tests
npm run package      # dist/elytra.zip
```

Architecture and invariants: [AGENTS.md](AGENTS.md). Not yet: closed shadow roots, `:bind` / per-site config, zoom/reader commands; Ladybird's start page cannot run content scripts.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).
