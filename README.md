# elytra

Helix-inspired modal keyboard navigation for the [Ladybird browser](https://github.com/LadybirdBrowser/ladybird).

![Two-character link hints and the Helix-style status bar](docs/screenshots/hints.png)
![First hint character typed: filtered and highlighted leftovers](docs/screenshots/typed.png)
![Integrated command prompt with inline completion hint](docs/screenshots/command.png)
![Settings: keymap, full keybind list, enable switch and ignored sites](docs/screenshots/options.png)

> [!NOTE]  
> ☕ **Buy Me A Coffee** — These are small tools, built with AI — on purpose. There isn't enough time to learn every language and dive into every rabbit hole, so AI lets me solve real problems from my daily life and homelab — and that matters more to me than clever code.
> The AI writes most of the code; the idea, the tinkering, testing, publishing and maintenance are mine.
> Issues answered, features shipped, a few stars and downloads — does that sound like AI slop? Take a look and make your own opinion.
> If this project helps you, [buy me a coffee](https://www.buymeacoffee.com/yffbptmtaa) ☕

*Vibe-coded with AI.*

## Features (v0.7.0)

- **Two-character link hints** — `f` current tab, `F` background-tab mode, `gw` Helix alias. Labels spread across the alphabet (`aa`, `ba`, `ca`, …) so the first key filters; typed prefix, leftover highlights and hidden non-matches; `Backspace` steps back, `Esc` cancels, second char activates; up to 676 visible clickables. Dark-purple badges with light text.
- **Focus first input** — `i` / `gi` focuses the first visible, enabled, text-like input (skips hidden/disabled/readonly/checkbox/etc.). Typing passes through; `Esc` blurs.
- **Scroll aware** — `j`/`k`/`h`/`l`, half/full page, `gg`/`ge`/`G` and the status position drive the primary scroll container, including inner overflow panels in dashboards.
- **Find in page** — `/` forward and `?` backward search highlight every visible literal smart-case match (up to 1000) with CSS Custom Highlight API ranges — no DOM wrapping, so layout never changes. `FIND` is typing; `Enter` locks (`LOCK`) without activating links; `n` / `N` follow the search direction and wrap; locked `Enter` opens the active link when present. `*` searches the current selection. Active match gets a honey frame; locked search adds a thin viewport crosshair whose rays stop 14px from the match; the right-edge rail is clickable and `zz` / `zt` / `zb` align the active match. Hidden text and sr-only boxes are skipped. `g?` or `:help` opens the in-page keybind overlay.
- **Block selection & clipboard** — `v` labels visible text blocks (headings, paragraphs, list items, code, cells) with two-character hints. Type a label to select the block; `y` copies the selection, `Y` copies a link URL when the block contains one, `Enter` opens that link, `*` searches the selected text. The `y` prefix yanks page data: `yy` URL, `yt` title, `ym` Markdown link, `ys` current selection, `yf` link URL via hints, `yF` Markdown link via hints. `p` / `P` open a clipboard URL in the current / new tab.
- **Command & URL layer** — `o` opens a URL/search prompt prefilled with the current URL (edit/change it in place); `O` opens the same prompt targeting a new tab. `:` opens the command line with `open`, `tabnew [url]`, `tabclose`, `tabnext`, `tabprevious`, `back`, `forward`, `reload`, `find`, `yank url|title|selection|markdown`, `ignore [pattern]`, `set keymap|enabled`, `home [new]`, and `help`. Find, command and URL prompts live inline in the status bar center — the address section is temporarily replaced while typing and restored on exit. Command typing shows inline completion (`Tab` / `Shift-Tab` cycle command names and fixed arguments like `yank url|title|selection|markdown`, `set keymap`, `set enabled`). `gu` / `gU` go up one path / to the site root. Start page: `gh` navigates the current tab directly to `about:newtab`, `gH` opens a new tab without a URL (configured new-tab/start page or extension override), `:home` / `:home new`, or clear the URL prompt and press `Enter`. Ladybird's tabs API rejects explicit `about:newtab` URLs, so new-tab home uses `tabs.create({active:true})`. Plain input becomes a URL for hosts/localhost/IPs or a DuckDuckGo search otherwise; `javascript:` and non-web schemes are never navigated.
- **Marks, tabs & shadow DOM** — `m{a-z}` sets a page mark, `'{a-z}` jumps to it, `''` returns to the previous jump. `t` / `x` / `X` create / close / reopen a tab; `gt` / `gT` / `g0` / `g$` switch next / previous / first / last (background tab relay). Hints, find, focus-first-input, block selection and scroll detection traverse open shadow roots.
- **Pause & ignore** — `Shift-Esc` pauses keybinds on the current tab until reload; click the `NOR` badge or press `Shift-Esc` again to resume. Ignored pages enter in `OFF`, but `Shift-Esc` or clicking the `OFF` badge toggles a per-tab override to use keybinds there anyway; press again to return `OFF`. Options has a global **Enable elytra** switch and a wildcard **Ignored sites** list matching hostname + pathname (`example.com`, `*.example.com`, `example.com/admin/*`, `example.com:8080/*`, `*`); add `:port` to restrict a pattern to that port. Disabled pages show `OFF` and leave every key native; ignored pages highlight the matching pattern.
- **Clickable status bar** — one fixed bottom line: `[NOR|INS|HINT|FIND|LOCK|SEL|CMD|HELP|OFF] host/path  ignore-site  find  info  elytra  hx|vim`. While `/`, `?`, `o`, `O` or `:` is active, the host/path slot becomes the prompt input (dark field, honey focus ring, inline count/completion); `Esc` restores the clickable address. Every control has a mouse action: mode badge pauses/resumes (or opens settings when off), `elytra` opens settings, `hx`/`vim` switches preset, host/path copies the URL, `ignore site` toggles the exact hostname, `find` opens search, info opens search or jumps to the next match. Brand and preset sit at the right end; the redundant `settings` button is gone.
- **Keymap presets & full reference** — **Helix (default)** and **Vim (Neovim)** on the Options page or by clicking `hx`/`vim` on the right of the status bar, stored in `storage.local` and applied live. Options includes a structured **All keybinds** table with separate Helix and Vim columns covering every key and status-bar mouse action.
- **Helix palette UI** — dark purple surfaces, light lilac/white text, honey/mint accents; the full-height 64px left mode segment uses a distinct bright fill with dark bold ink for every mode (`NOR`, `INS`, `HINT`, `FIND`, `LOCK`, `SEL`, `CMD`, `HELP`, `OFF`) so it stays readable and the status bar never shifts widths; no white text on bright backgrounds.

## Keybinds

| Action | Helix (default) | Vim (Neovim) |
| --- | --- | --- |
| Link hints | `f` / `F` / `gw`, `yf` / `yF` | `f` / `F`, `yf` / `yF` |
| Block select / copy | `v` → label, `y`, `Y`, `Enter`, `*` | `v` → label, `y`, `Y`, `Enter`, `*` |
| Yank | `yy` URL, `yt` title, `ym` Markdown, `ys` selection | `yy`, `yt`, `ym`, `ys` |
| Clipboard URL | `p` current tab, `P` new tab | `p`, `P` |
| Focus first input | `i`, `gi` | `i`, `gi` |
| URL / command | `o`, `O`, `:` commands, `Tab` completion, `gu` / `gU`, `gh` / `gH` home | `o`, `O`, `:` commands, `Tab` completion, `gu` / `gU`, `gh` / `gH` home |
| Find in page | `/` / `?`, `*`, `Enter`, `n` / `N`, `zz` / `zt` / `zb`, `Esc` | same |
| Marks / tabs | `m{a-z}`, `'{a-z}`, `''`; `t` `x` `X`, `gt/gT/g0/g$` | same |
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
npm test             # command/pattern unit checks + decoupled headless Ladybird tests (no GUI, no input injection)
npm run screenshots  # regenerate docs/screenshots via headless Ladybird
```

- **Try it from source:** copy `dist/elytra` into a folder the Flatpak can see, e.g. `~/Downloads/elytra`, then run `flatpak run org.ladybird.Ladybird --temporary-profile --load-extension ~/Downloads/elytra https://example.com`. (Native build: `ladybird --load-extension dist/elytra URL`.)
- **Install as extension:** enable *Settings → Advanced → Allow unsigned extensions*, then `about:extensions` → *Install or update from file…* → `dist/elytra.zip`, and confirm the prompt.
- **Ready-to-use builds:** every push to `main` builds a zip and updates the rolling prerelease at [`releases/download/edge/elytra-edge.zip`](https://github.com/SHU-red/elytra/releases/download/edge/elytra-edge.zip). Stable releases expose [`releases/latest/download/elytra.zip`](https://github.com/SHU-red/elytra/releases/latest/download/elytra.zip).
- **Settings:** `about:extensions` → *Options* on elytra (presets, global enable switch, ignored sites). Clicking `elytra` in the status bar opens the same page.

## Releases

- **Every `main` push:** GitHub Actions runs the pattern checks, builds the extension, uploads an `elytra-<sha>` workflow artifact, and refreshes the rolling `edge` prerelease asset.
- **Version tag `vX.Y.Z`:** bump `version` in `package.json`, `package-lock.json`, `src/manifest.json`, the options footer and README; push commit + tag. Actions verifies the versions match and publishes `elytra-X.Y.Z.zip`, `elytra.zip` and `updates.json`.
- **Automatic extension updates:** the manifest sets `browser_specific_settings.gecko.update_url` to `releases/latest/download/updates.json`, in Mozilla's `addons.<id>.updates` format with a `sha256` hash. Ladybird does not yet run WebExtension update checks ([LadybirdBrowser/ladybird#18815](https://github.com/LadybirdBrowser/ladybird/issues/18815)); until that lands, install the new zip from `about:extensions` — it updates in place and keeps extension data/settings.

## Layout

```
src/
  manifest.json         MV2 manifest (Ladybird 2026.52+)
  background.ts         tab open/action relay + open options message
  content/elytra.ts     content script: modal key handling, hints, selection, find, command bar, marks, status bar
  content/commands.ts   pure URL resolution, path-up/root, Markdown and command parser helpers
  content/keymaps.ts    Helix (default) and Vim (Neovim) preset definitions
  content/pattern.ts    wildcard ignore-pattern matcher (hostname + pathname)
  content/elytra.css    Helix palette status bar prompt, hints, find overlays and match styles
  options/              Helix-styled settings page (presets, enable switch, ignored sites)
scripts/                build, package, release manifest, headless tests, screenshots, Ladybird helper
.github/workflows/      main-push edge build + tag release publishing
tests/commands.test.mjs URL/command helper unit checks
tests/pattern.test.mjs  wildcard matcher unit checks
tests/headless/         self-driving PASS/FAIL pages (helix, actions, internal scroll, vim, ignored wildcard, global off, screenshots)
docs/screenshots/       generated README images
```

The test harness is **headless and desktop-safe**: it strips `DISPLAY`/`WAYLAND_DISPLAY`, starts Ladybird with `--headless=text` (or `--headless --screenshot-path`), stages the extension in `~/Downloads` for the Flatpak sandbox, seeds `storage.local` for Vim/ignore/disabled profiles, and prints `SUMMARY: ALL PASS`. No windows, no focus changes, no synthetic OS input.

## Limits / roadmap

- Content scripts don't run on `about:newtab`; browser chrome only gets single modifier chords via extension `commands`. New-tab override and `commands` chords are planned.
- Find highlights visible DOM text only (not input/textarea values) via CSS `::highlight()` ranges; it skips hidden/zero-size text, never mutates page text/layout, and caps at 1000 matches. The right-edge rail is mapped through the primary scroll container (including inner overflow panels) and ticks are clickable. Active focus frame stays visible while typing; crosshair rays appear only after locking, and both stay hidden when the match is offscreen. On documents with more than 1500 elements, typing is debounced by 70 ms; `Enter` flushes the pending query. `Enter` in the bar locks the search without activating links; `n` / `N` move while locked, and a second `Enter` activates the active match when it is inside a link (`a[href]` / `role="link"`). `Esc` cancels editing and restores the previous locked search; `Esc` while locked clears. Focus leaving the bar cancels editing. Open shadow roots are searched too.
- Find/command/URL prompts are integrated into the status bar center; command completion currently suggests command names and fixed argument enums, not arbitrary URL history (needs a verified browser history API).
- Ignore patterns match hostname + pathname (no scheme/query/hash); `*` is the only wildcard. Port is ignored unless the pattern includes `:port`.
- Scrolling chooses the root or the largest visible inner overflow container under the viewport center; pages that scroll via JavaScript transforms or nested shadow DOM scrollers may still need explicit handling.
- Open shadow roots are supported (hints, find, focus-first-input, block selection, scroll detection); cross-origin iframe relay, closed shadow roots, custom `:bind`, zoom/reader/screenshot commands are next slices (see [AGENTS.md](AGENTS.md)).
- `F` background-tab activation, `o`/`O` new-tab navigation, tab actions (`t/x/X/gt/gT/g0/g$`), start-page navigation (`gh`/`gH`/`:home` via no-URL new-tab creation and current-tab replacement), `p`/`P` clipboard reads and the `elytra` brand → Options tab are wired but not fully exercised by the single-view headless harness; verify manually or in a decoupled compositor/WebDriver run. Clipboard reads depend on Ladybird's `navigator.clipboard` support.
- Headless synthetic-key tests cover key handling/DOM logic; real-OS key routing was verified manually during the initial spike.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE).
