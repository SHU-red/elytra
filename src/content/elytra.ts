// elytra content script: modal key handling, two-character link hints, focus-first-input,
// find-in-page highlights, ignore/pause modes, and the bottom Helix-style status bar.
// Runs in the extension wrapper world at document_start.
import {
    DEFAULT_KEYMAP,
    KEYMAPS,
    normalizeKeymap,
    type KeymapPreset,
    type PrefixKey,
} from "./keymaps";
import {
    goRootUrl,
    goUpUrl,
    markdownLink,
    parseCommand,
    resolveInput,
    START_PAGE_URL,
    type NavigationTarget,
} from "./commands";
import {
    DEFAULT_IGNORED_PATTERNS,
    matchIgnoredPattern,
    normalizeEnabled,
    normalizeIgnoredPatterns,
} from "./pattern";
import { FIELD_TYPES, deepActiveElement, isEditable, isVisible, queryAllDeep } from "./dom";
import { STATUS_BAR_HEIGHT, createPageController, scrollTarget } from "./page";
import {
    cycleCommandCompletion,
    hideCompletionMenu,
    renderCompletionMenu,
    resetCommandCompletion,
    updateCommandCompletionHint,
    type CompletionView,
} from "./prompts";
import { createHintController } from "./hints";
import { createSelectionController } from "./selection";
import { handleKeyDown, type KeyDispatchContext } from "./keys";
import { createFindController, type FindController } from "./find";

import { modalInfoFor, renderInfoPopup } from "./status";
import {
    MODE_LABELS,
    type CommandPrompt,
    type HelpOverlay,
    type MarkPosition,
    type Mode,
    type PlaceResult,
    type StatusBar,
} from "./types";

const globalState = globalThis as { __elytraInstalled?: boolean };
if (!globalState.__elytraInstalled) {
    globalState.__elytraInstalled = true;
    install();
}

function install(): void {
    let prefix: PrefixKey | null = null;
    let modalInfoSignature = "";
    let lastPointer: { x: number; y: number } | null = null;
    let commandPrompt: CommandPrompt | null = null;
    let helpOverlay: HelpOverlay | null = null;
    const marks = new Map<string, MarkPosition>();
    let lastPosition: MarkPosition | null = null;
    let status: StatusBar | null = null;
    let lastTitle = "";
    let statusFrame = 0;
    let keymap: Readonly<KeymapPreset> = KEYMAPS[DEFAULT_KEYMAP];
    let enabled = true;
    let ignoredPatterns: string[] = [...DEFAULT_IGNORED_PATTERNS];
    let matchedPattern: string | null = null;
    let paused = false;
    let ignoredOverride = false;
    let flashNote = "";
    let flashTimer = 0;
    let pendingKeysEl: HTMLSpanElement | null = null;
    let keyInfoEl: HTMLDivElement | null = null;
    let placeSearchTimer = 0;
    let placeSearchSeq = 0;
    const completionView: CompletionView = { root: null, menu: null, doc: null };
    const page = createPageController(
        () => (status ? status.root.getBoundingClientRect().top : innerHeight - STATUS_BAR_HEIGHT),
        () => lastPointer
    );
    const { ensureScrollClearance, refreshScrollClearance, scrollByOffset, scrollToTop, scrollToBottom } = page;

    function consume(event: Event): void {
        event.preventDefault();
        event.stopImmediatePropagation();
    }

    function hidePrefixUi(): void {
        if (pendingKeysEl) {
            pendingKeysEl.textContent = "";
            pendingKeysEl.classList.add("elytra-pending--hidden");
        }
        hideModalInfo();
    }

    function hideModalInfo(): void {
        modalInfoSignature = "";
        if (keyInfoEl) keyInfoEl.classList.add("elytra-info--hidden");
    }

    function syncModalInfo(mode: Mode): void {
        if (!keyInfoEl) return;
        const spec = modalInfoFor({
            mode,
            prefix,
            keymap,
            selectionActive: Boolean(selection.getState()),
            commandPrompt,
            findState: find.getState(),
            activeFindLink: Boolean(find.activeLink()),
        });
        if (!spec) {
            if (modalInfoSignature) hideModalInfo();
            return;
        }
        if (spec.signature === modalInfoSignature && !keyInfoEl.classList.contains("elytra-info--hidden")) return;
        modalInfoSignature = spec.signature;
        renderInfoPopup(keyInfoEl, spec.title, spec.rows);
    }

    function showPrefixUi(next: PrefixKey): void {
        if (pendingKeysEl) {
            pendingKeysEl.textContent = next;
            pendingKeysEl.classList.remove("elytra-pending--hidden");
        }
    }

    function clearPrefix(): void {
        prefix = null;
        hidePrefixUi();
    }

    function startPrefix(next: PrefixKey): void {
        clearPrefix();
        clearFlashNote();
        prefix = next;
        showPrefixUi(next);
        refreshStatus();
    }

    function isActive(): boolean {
        if (!enabled || paused) return false;
        return matchedPattern === null || ignoredOverride;
    }

    function setStatusEditing(editing: boolean): void {
        if (status) status.root.classList.toggle("is-editing", editing);
    }

    function closeCommandPrompt(): void {
        const prompt = commandPrompt;
        if (!prompt) return;
        clearTimeout(placeSearchTimer);
        placeSearchTimer = 0;
        placeSearchSeq += 1;
        prompt.input.blur();
        prompt.bar.remove();
        commandPrompt = null;
        hideCompletionMenu(completionView);
        setStatusEditing(false);
    }

    function closeHelp(): void {
        const overlay = helpOverlay;
        if (!overlay) return;
        overlay.root.remove();
        helpOverlay = null;
    }

    function refreshAccessState(): void {
        const nextMatch = matchIgnoredPattern(location.href, ignoredPatterns);
        if (nextMatch !== matchedPattern) ignoredOverride = false;
        matchedPattern = nextMatch;
        if (!enabled) {
            paused = false;
            ignoredOverride = false;
        } else if (matchedPattern !== null && paused) {
            paused = false;
        }
        if (!isActive()) {
            clearPrefix();
            hints.remove();
            find.remove();
            selection.clear();
            closeCommandPrompt();
            closeHelp();
        }
    }

    function currentMode(): Mode {
        if (!isActive()) return "off";
        if (helpOverlay) return "help";
        if (commandPrompt) return "command";
        if (hints.getState()) return "hint";
        if (selection.getState()) return "select";
        const findState = find.getState();
        if (findState && (findState.open || document.activeElement === findState.input)) return "find";
        if (isEditable(deepActiveElement())) return "insert";
        if (findState && findState.matches.length > 0) return "find";
        return "normal";
    }

    function scrollLabel(): string {
        const target = scrollTarget("y");
        const max = Math.max(1, target.scrollHeight - target.clientHeight);
        const position = Math.min(Math.max(target.scrollTop, 0), max);
        if (position <= 0) return "top";
        if (position >= max - 1) return "bot";
        return `${Math.round((position / max) * 100)}%`;
    }

    function presetTitle(): string {
        const next = keymap.id === "helix" ? KEYMAPS.vim : KEYMAPS.helix;
        return `Keymap: ${keymap.title} — click to switch to ${next.title}`;
    }

    function bindStatusClick(el: HTMLElement, handler: () => void): void {
        el.setAttribute("role", "button");
        el.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            handler();
        });
    }

    function openOptions(): void {
        browser.runtime.sendMessage({ type: "elytra:openOptions" }).catch((error: unknown) => {
            console.error("elytra: could not open options", error);
        });
    }

    function clearFlashNote(): void {
        flashNote = "";
        if (flashTimer) {
            clearTimeout(flashTimer);
            flashTimer = 0;
        }
    }

    function flashStatusNote(note: string): void {
        flashNote = note;
        if (flashTimer) clearTimeout(flashTimer);
        flashTimer = window.setTimeout(() => {
            flashTimer = 0;
            flashNote = "";
            refreshStatus();
        }, 1400);
        refreshStatus();
    }

    function copyWithFallback(text: string): boolean {
        const selection = window.getSelection();
        const saved = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        area.style.pointerEvents = "none";
        document.documentElement.appendChild(area);
        area.focus();
        area.select();
        let ok = false;
        try {
            ok = document.execCommand("copy");
        } catch {}
        area.remove();
        if (saved && selection) {
            selection.removeAllRanges();
            selection.addRange(saved);
        }
        return ok;
    }

    function copyText(text: string, note: string): void {
        if (!text) {
            flashStatusNote("nothing to copy");
            return;
        }
        const finish = (ok: boolean): void => flashStatusNote(ok ? note : "copy failed");
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            navigator.clipboard.writeText(text).then(
                () => finish(true),
                () => finish(copyWithFallback(text))
            );
            return;
        }
        finish(copyWithFallback(text));
    }

    function copyPageUrl(): void {
        copyText(location.href, "copied url");
    }

    function copyPageTitle(): void {
        copyText(document.title, "copied title");
    }

    function copyPageMarkdown(): void {
        copyText(markdownLink(document.title || location.href, location.href), "copied markdown link");
    }

    function copyCurrentSelection(): void {
        const text = selection.getState()?.text ?? window.getSelection()?.toString() ?? "";
        copyText(text, "copied selection");
    }

    function navigateUrl(url: string, newTab: boolean): void {
        if (!newTab) {
            location.assign(url);
            return;
        }
        browser.runtime
            .sendMessage({ type: "elytra:openTab", url })
            .then(
                response => {
                    const result = response as { ok?: boolean } | undefined;
                    if (!result?.ok) flashStatusNote("open failed");
                },
                error => {
                    console.error("elytra: openTab failed", error);
                    flashStatusNote("open failed");
                }
            )
            .catch(() => flashStatusNote("open failed"));
    }

    function goHome(newTab: boolean): void {
        browser.runtime
            .sendMessage({ type: "elytra:goHome", newTab })
            .then(
                response => {
                    const result = response as { ok?: boolean; url?: string; error?: string } | undefined;
                    if (!result?.ok) {
                        flashStatusNote(result?.error ? `home: ${result.error}` : "home failed");
                        return;
                    }
                    if (newTab) return;
                    try {
                        location.assign(result.url || START_PAGE_URL);
                    } catch (error) {
                        console.error("elytra: goHome failed", error);
                        flashStatusNote("home failed");
                    }
                },
                error => {
                    console.error("elytra: goHome failed", error);
                    flashStatusNote("home failed");
                }
            )
            .catch(() => flashStatusNote("home failed"));
    }

    function navigateTarget(target: NavigationTarget, newTab: boolean): void {
        navigateUrl(target.url, newTab);
    }

    function navigateFromInput(raw: string, newTab: boolean): void {
        const target = resolveInput(raw, location.href);
        if (!target) {
            flashStatusNote("nothing to open");
            return;
        }
        navigateTarget(target, newTab);
    }

    function openClipboardUrl(newTab: boolean): void {
        if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
            flashStatusNote("clipboard read unsupported");
            return;
        }
        navigator.clipboard.readText().then(
            text => {
                const target = resolveInput(text, location.href);
                if (!target || target.kind !== "url") {
                    flashStatusNote("clipboard is not a url");
                    return;
                }
                navigateTarget(target, newTab);
            },
            () => flashStatusNote("clipboard unavailable")
        );
    }

    function goRelative(direction: "up" | "root"): void {
        const next = direction === "up" ? goUpUrl(location.href) : goRootUrl(location.href);
        if (direction === "up" && !next) {
            flashStatusNote("already at site root");
            return;
        }
        if (next && next !== location.href) location.assign(next);
    }

    function captureMark(): MarkPosition {
        const target = scrollTarget("y");
        const root = document.scrollingElement ?? document.documentElement;
        return {
            scrollTop: target === root ? window.scrollY : target.scrollTop,
            scrollLeft: target === root ? window.scrollX : target.scrollLeft,
            url: location.href,
        };
    }

    function applyMark(position: MarkPosition): boolean {
        if (position.url !== location.href) {
            flashStatusNote("mark is on another page");
            return false;
        }
        const target = scrollTarget("y");
        const root = document.scrollingElement ?? document.documentElement;
        if (target === root) {
            window.scrollTo(position.scrollLeft, position.scrollTop);
        } else {
            target.scrollLeft = position.scrollLeft;
            target.scrollTop = position.scrollTop;
        }
        refreshStatus();
        return true;
    }

    function jumpToMark(position: MarkPosition): void {
        clearFlashNote();
        lastPosition = captureMark();
        applyMark(position);
    }

    function setPaused(next: boolean): void {
        paused = next;
        clearPrefix();
        hints.remove();
        find.remove();
        selection.clear();
        closeCommandPrompt();
        closeHelp();
        refreshStatus();
    }

    function setIgnoredOverride(next: boolean): void {
        ignoredOverride = next;
        clearPrefix();
        hints.remove();
        find.remove();
        selection.clear();
        closeCommandPrompt();
        closeHelp();
        refreshStatus();
    }

    function saveIgnoredPatterns(next: string[]): void {
        const previous = ignoredPatterns;
        ignoredPatterns = normalizeIgnoredPatterns(next);
        refreshAccessState();
        refreshStatus();
        browser.storage.local.set({ ignoredPatterns: ignoredPatterns }).catch((error: unknown) => {
            ignoredPatterns = previous;
            refreshAccessState();
            refreshStatus();
            console.error("elytra: could not save ignored sites", error);
        });
    }

    function toggleIgnoredSite(): void {
        refreshAccessState();
        if (!enabled) {
            openOptions();
            return;
        }
        const host = location.hostname.toLowerCase();
        if (matchedPattern) {
            if (matchedPattern.toLowerCase() === host) {
                saveIgnoredPatterns(ignoredPatterns.filter(pattern => pattern.toLowerCase() !== host));
            } else {
                openOptions();
            }
            return;
        }
        saveIgnoredPatterns([...ignoredPatterns, host]);
    }

    function ensureStatusBar(): void {
        if (status || window !== window.top) return;
        const rootElement = document.documentElement;
        if (!rootElement) return;
        rootElement.classList.add("elytra-top");
        const root = document.createElement("div");
        root.id = "elytra-status";
        const mode = document.createElement("span");
        mode.className = "elytra-status-mode";
        mode.dataset.mode = "normal";
        mode.textContent = MODE_LABELS.normal;
        mode.title = "Pause keybinds (Shift-Esc)";
        bindStatusClick(mode, () => {
            refreshAccessState();
            if (!enabled) openOptions();
            else if (matchedPattern !== null) setIgnoredOverride(!ignoredOverride);
            else setPaused(!paused);
        });
        const brand = document.createElement("span");
        brand.className = "elytra-status-brand elytra-status-action";
        brand.textContent = "elytra";
        brand.title = "Open elytra settings";
        bindStatusClick(brand, openOptions);
        const preset = document.createElement("span");
        preset.className = "elytra-status-preset elytra-status-action";
        preset.textContent = keymap.label;
        preset.title = presetTitle();
        bindStatusClick(preset, () => {
            const previous = keymap.id;
            const next = previous === "helix" ? "vim" : "helix";
            applyKeymap(next);
            browser.storage.local.set({ keymap: next }).catch((error: unknown) => {
                applyKeymap(previous);
                console.error("elytra: could not save keymap", error);
            });
        });
        const title = document.createElement("span");
        title.className = "elytra-status-title elytra-status-action";
        title.title = "Copy page URL";
        bindStatusClick(title, copyPageUrl);
        const spacer = document.createElement("span");
        spacer.className = "elytra-status-spacer";
        const site = document.createElement("span");
        site.className = "elytra-status-site elytra-status-action";
        site.title = "Ignore this site";
        bindStatusClick(site, toggleIgnoredSite);
        const findButton = document.createElement("span");
        findButton.className = "elytra-status-find elytra-status-action";
        findButton.textContent = "find";
        findButton.title = "Search page (/)";
        bindStatusClick(findButton, () => {
            refreshAccessState();
            if (!isActive()) openOptions();
            else find.open();
        });
        const pending = document.createElement("span");
        pending.id = "elytra-pending";
        pending.className = "elytra-pending elytra-pending--hidden";
        pending.setAttribute("aria-hidden", "true");
        const info = document.createElement("span");
        info.className = "elytra-status-info elytra-status-action";
        info.title = "Search page (/)";
        bindStatusClick(info, () => {
            refreshAccessState();
            if (!isActive()) {
                openOptions();
                return;
            }
            const state = find.getState();
            if (state && state.matches.length > 0) {
                find.jump(1);
                return;
            }
            find.open();
        });
        root.append(mode, title, spacer, site, findButton, info, pending, brand, preset);
        rootElement.appendChild(root);
        pendingKeysEl = pending;
        const infoBox = document.createElement("div");
        infoBox.id = "elytra-info";
        infoBox.className = "elytra-info elytra-info--hidden";
        infoBox.setAttribute("role", "status");
        rootElement.appendChild(infoBox);
        keyInfoEl = infoBox;
        status = { root, mode, preset, title, site, findButton, info };
        refreshStatus();
    }

    function refreshSiteControl(): void {
        if (!status) return;
        const site = status.site;
        if (!enabled) {
            site.textContent = "off";
            site.title = "elytra is disabled — click to open settings";
            site.classList.add("is-ignored");
            return;
        }
        if (matchedPattern) {
            site.textContent = `ignored: ${matchedPattern}`;
            site.title = ignoredOverride
                ? "Ignored site override active — Shift-Esc or click mode to return OFF"
                : matchedPattern.toLowerCase() === location.hostname.toLowerCase()
                  ? "Ignored — click to re-enable this site"
                  : `Ignored by wildcard ${matchedPattern} — click to open settings`;
            site.classList.add("is-ignored");
            return;
        }
        site.textContent = "ignore site";
        site.title = "Ignore this site (adds hostname to ignored sites)";
        site.classList.remove("is-ignored");
    }

    function refreshStatus(): void {
        refreshAccessState();
        if (!status) return;
        const mode = currentMode();
        const state = find.getState();
        const lockedFind = mode === "find" && Boolean(state && !state.open);
        status.mode.textContent = lockedFind ? "LOCK" : MODE_LABELS[mode];
        status.mode.dataset.mode = mode;
        status.mode.classList.toggle("is-locked", lockedFind);
        status.mode.title =
            mode === "off"
                ? !enabled
                    ? "Click to open settings"
                    : matchedPattern !== null
                      ? "Ignored — click or Shift-Esc to resume"
                      : "Paused — click or Shift-Esc to resume"
                : lockedFind
                  ? "Search locked — click to pause"
                  : "Pause keybinds (Shift-Esc)";
        status.preset.textContent = keymap.label;
        status.preset.title = presetTitle();
        refreshSiteControl();
        const title = `${location.host}${location.pathname}`;
        if (title !== lastTitle) {
            lastTitle = title;
            status.title.textContent = title;
        }
        let info: string;
        if (mode === "hint") {
            const state = hints.getState();
            if (state) {
                const total = state.items.length;
                const remaining = state.items.filter(
                    item => !item.dead && (!state.buffer || item.label.startsWith(state.buffer))
                ).length;
                const parts: string[] = [];
                const actionLabel =
                    state.action === "background"
                        ? "new tab bg"
                        : state.action === "select"
                          ? "select blocks"
                          : state.action === "yank-url"
                            ? "yank link"
                            : state.action === "yank-markdown"
                              ? "yank markdown link"
                              : "";
                if (actionLabel) parts.push(actionLabel);
                parts.push(`hints ${remaining}/${total}`);
                if (state.buffer) parts.push(`typed ${state.buffer}`);
                info = parts.join(" · ");
            } else {
                info = scrollLabel();
            }
        } else if (mode === "find" && state) {
            const total = state.matches.length;
            const position = total === 0 ? "0/0" : `${state.active >= 0 ? state.active + 1 : 0}/${total}`;
            info = `find ${position}`;
            if (!state.open) {
                const prefix = state.direction < 0 ? "?" : "/";
                if (state.query) info += ` · ${prefix}${state.query}`;
            }
        } else if (mode === "select" && selection.getState()) {
            const state = selection.getState()!;
            const rangeLabel = state.ranges.length > 1 ? `${state.ranges.length} ranges · ` : "";
            info = `selected ${rangeLabel}${state.text.length} chars`;
        } else if (mode === "command" && commandPrompt) {
            info = "";
        } else if (mode === "help") {
            info = "keybinds";
        } else if (mode === "insert") {
            const el = deepActiveElement() as HTMLElement | null;
            info = el?.getAttribute("placeholder") || el?.id || "editable";
        } else if (mode === "off") {
            if (!enabled) info = "disabled in options";
            else if (matchedPattern) info = scrollLabel();
            else info = `paused · ${scrollLabel()}`;
        } else {
            info = scrollLabel();
        }
        if (flashNote) info = flashNote;
        syncModalInfo(mode);
        status.info.textContent = info;
        status.findButton.title = isActive() ? "Search page (/)" : "Open elytra settings";
        status.info.title = !isActive()
            ? "Open elytra settings"
            : state && state.matches.length > 0
              ? "Jump to next match"
              : "Search page (/)";
    }

    function refreshStatusSoon(): void {
        if (statusFrame) return;
        statusFrame = requestAnimationFrame(() => {
            statusFrame = 0;
            refreshStatus();
        });
    }

    function applyKeymap(value: unknown): void {
        keymap = KEYMAPS[normalizeKeymap(value)];
        if (prefix) showPrefixUi(prefix);
        if (status) {
            status.preset.textContent = keymap.label;
            status.preset.title = presetTitle();
            refreshStatus();
        }
    }

    function findFirstField(): HTMLElement | null {
        for (const el of queryAllDeep<HTMLElement>("input, textarea, [contenteditable]")) {
            const input = el as HTMLInputElement;
            if (input.disabled || input.readOnly) continue;
            if (el.tagName === "INPUT") {
                const type = (el.getAttribute("type") || "text").toLowerCase();
                if (FIELD_TYPES[type] !== true) continue;
            } else if (el.tagName !== "TEXTAREA") {
                if (el.getAttribute("contenteditable") === "false") continue;
            }
            if (!isVisible(el)) continue;
            return el;
        }
        return null;
    }

    function focusFirstField(): boolean {
        const el = findFirstField();
        if (!el) return false;
        try {
            el.focus({ preventScroll: true });
        } catch {
            el.focus();
        }
        try {
            el.scrollIntoView({ block: "center", inline: "nearest" });
        } catch {
            el.scrollIntoView();
        }
        const input = el as HTMLInputElement;
        if ((el.tagName === "INPUT" || el.tagName === "TEXTAREA") && typeof input.setSelectionRange === "function") {
            try {
                input.setSelectionRange(input.value.length, input.value.length);
            } catch {}
        }
        refreshStatus();
        return true;
    }

    function schedulePlaceSearch(prompt: CommandPrompt): void {
        clearTimeout(placeSearchTimer);
        placeSearchTimer = 0;
        const seq = ++placeSearchSeq;
        const text = prompt.input.value.trim();
        placeSearchTimer = window.setTimeout(() => {
            placeSearchTimer = 0;
            browser.runtime
                .sendMessage({ type: "elytra:searchPlaces", text, limit: 40 })
                .then(
                    response => {
                        if (placeSearchSeq !== seq || commandPrompt !== prompt || prompt.kind !== "url") return;
                        if (prompt.input.value.trim() !== text) return;
                        const result = response as { ok?: boolean; results?: PlaceResult[] } | undefined;
                        const results = Array.isArray(result?.results) ? result.results : [];
                        prompt.completion =
                            results.length === 0
                                ? null
                                : {
                                      start: 0,
                                      end: prompt.input.value.length,
                                      candidates: results.slice(0, 40).map(item => ({
                                          value: item.url,
                                          display: item.title || item.url,
                                          label: item.title || item.url,
                                          detail: `${item.source === "bookmark" ? "bookmark" : "history"} · ${item.url}`,
                                      })),
                                      index: -1,
                                  };
                        updateCommandCompletionHint(prompt);
                        renderCompletionMenu(completionView, prompt);
                        refreshStatus();
                    },
                    () => {}
                )
                .catch(() => {});
        }, 110);
    }

    function openCommandPrompt(
        kind: "url" | "command" | "regex",
        newTab = false,
        regexMode: "select" | "split" = "select"
    ): void {
        refreshAccessState();
        if (!isActive()) return;
        clearFlashNote();
        clearPrefix();
        hints.remove();
        find.remove();
        closeHelp();
        if (kind !== "regex") selection.clear();
        closeCommandPrompt();
        const bar = document.createElement("div");
        bar.id = "elytra-command";
        bar.className = "elytra-command";
        bar.setAttribute("role", "dialog");
        const prefix = document.createElement("span");
        prefix.className = "elytra-command-prefix";
        const input = document.createElement("input");
        input.id = "elytra-command-input";
        input.type = "text";
        input.autocomplete = "off";
        input.spellcheck = false;
        const hint = document.createElement("span");
        hint.className = "elytra-command-hint";
        if (kind === "command") {
            prefix.textContent = ":";
            input.placeholder = "Command…";
            input.setAttribute("aria-label", "Elytra command");
        } else if (kind === "regex") {
            prefix.textContent = regexMode === "split" ? "S" : "s";
            input.placeholder = "Regex…";
            input.setAttribute("aria-label", "Selection regex");
        } else {
            prefix.textContent = newTab ? "O" : "o";
            input.placeholder = "URL or search";
            input.setAttribute("aria-label", "Open URL or search");
            input.value = location.href;
        }
        bar.append(prefix, input, hint);
        bar.addEventListener("click", event => event.stopPropagation());
        bar.addEventListener("keydown", event => event.stopPropagation());
        input.addEventListener("input", () => {
            const prompt = commandPrompt;
            if (!prompt) return;
            resetCommandCompletion(prompt);
            if (prompt.kind === "url") {
                hideCompletionMenu(completionView);
                schedulePlaceSearch(prompt);
            } else {
                renderCompletionMenu(completionView, prompt);
            }
            updateCommandCompletionHint(prompt);
            refreshStatus();
        });
        ensureStatusBar();
        if (status) status.root.insertBefore(bar, status.title);
        else document.documentElement.appendChild(bar);
        setStatusEditing(true);
        commandPrompt = {
            kind,
            regexMode: kind === "regex" ? regexMode : null,
            bar,
            input,
            prefix,
            hint,
            newTab,
            completion: null,
        };
        resetCommandCompletion(commandPrompt);
        if (commandPrompt.kind === "url" && !commandPrompt.input.value.trim()) schedulePlaceSearch(commandPrompt);
        updateCommandCompletionHint(commandPrompt);
        renderCompletionMenu(completionView, commandPrompt);
        input.focus();
        input.select();
        refreshStatus();
    }

    function executeCommandLine(raw: string): void {
        const parsed = parseCommand(raw);
        if (!parsed) {
            flashStatusNote("empty command");
            return;
        }
        const { name, args } = parsed;
        switch (name) {
            case "open":
                navigateFromInput(args, false);
                break;
            case "tabnew":
                if (args) navigateFromInput(args, true);
                else sendTabAction("new");
                break;
            case "q":
            case "tabclose":
                sendTabAction("close");
                break;
            case "tabnext":
                sendTabAction("next");
                break;
            case "tabprevious":
            case "tabprev":
                sendTabAction("prev");
                break;
            case "back":
                history.back();
                break;
            case "forward":
                history.forward();
                break;
            case "reload":
                location.reload();
                break;
            case "find":
                find.openWithQuery(args);
                break;
            case "yank": {
                const target = args.toLowerCase();
                if (target === "url" || target === "") copyPageUrl();
                else if (target === "title") copyPageTitle();
                else if (target === "selection") copyCurrentSelection();
                else if (target === "markdown") copyPageMarkdown();
                else flashStatusNote(`unknown yank target: ${target}`);
                break;
            }
            case "ignore":
                if (!args) {
                    openOptions();
                    break;
                }
                saveIgnoredPatterns([...ignoredPatterns, args]);
                flashStatusNote("ignored pattern added");
                break;
            case "home": {
                const target = args.toLowerCase();
                goHome(target === "new" || target === "tab");
                break;
            }
            case "help":
                openHelp();
                break;
            case "set":
                applySetting(args);
                break;
            default:
                flashStatusNote(`unknown command: ${name}`);
                break;
        }
    }

    function applySetting(raw: string): void {
        const [key, ...rest] = raw.split(/\s+/);
        const value = rest.join(" ");
        if (!key) {
            flashStatusNote("set needs key and value");
            return;
        }
        if (key === "keymap") {
            const next = normalizeKeymap(value);
            applyKeymap(next);
            browser.storage.local.set({ keymap: next }).catch((error: unknown) =>
                console.error("elytra: could not save keymap", error)
            );
            flashStatusNote(`keymap ${next}`);
            return;
        }
        if (key === "enabled") {
            const next = normalizeEnabled(value === "true" || value === "on" || value === "1");
            enabled = next;
            browser.storage.local.set({ enabled: next }).catch((error: unknown) =>
                console.error("elytra: could not save enabled", error)
            );
            refreshAccessState();
            flashStatusNote(next ? "enabled" : "disabled");
            return;
        }
        flashStatusNote(`unknown setting: ${key}`);
    }

    function handleCommandKey(event: KeyboardEvent): void {
        const prompt = commandPrompt;
        if (!prompt || document.activeElement !== prompt.input) return;
        if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            consume(event);
            closeCommandPrompt();
            refreshStatus();
            return;
        }
        if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            consume(event);
            cycleCommandCompletion(completionView, prompt, event.shiftKey ? -1 : 1, refreshStatus);
            return;
        }
        if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            consume(event);
            const raw = prompt.input.value;
            const kind = prompt.kind;
            const newTab = prompt.newTab;
            const regexMode = prompt.regexMode;
            closeCommandPrompt();
            if (kind === "regex") selection.applyRegex(raw, regexMode ?? "select");
            else if (kind === "url" && !raw.trim()) goHome(newTab);
            else if (raw.trim().startsWith(":") || kind === "command") executeCommandLine(raw);
            else navigateFromInput(raw, newTab);
            refreshStatus();
        }
    }

    function sendTabAction(action: "new" | "close" | "reopen" | "next" | "prev" | "first" | "last"): void {
        browser.runtime
            .sendMessage({ type: "elytra:tabAction", action })
            .then(
                response => {
                    const result = response as { ok?: boolean; error?: string } | undefined;
                    if (!result?.ok) flashStatusNote(result?.error ? `tab: ${result.error}` : "tab action failed");
                },
                error => {
                    console.error("elytra: tabAction failed", error);
                    flashStatusNote("tab action failed");
                }
            )
            .catch(() => flashStatusNote("tab action failed"));
    }

    function openHelp(): void {
        if (!isActive()) return;
        clearFlashNote();
        clearPrefix();
        hints.remove();
        find.remove();
        closeCommandPrompt();
        selection.clear();
        closeHelp();
        const root = document.createElement("div");
        root.id = "elytra-help";
        root.setAttribute("role", "dialog");
        const heading = document.createElement("div");
        heading.className = "elytra-help-heading";
        heading.textContent = "elytra keybinds";
        root.appendChild(heading);
        const rows: Array<[string, string]> = [
            ["selection", "v select block · V block hints · h/l/j/k adjust · i/o add sibling · Alt-p/n move · Alt-a all · Alt-o/i block · x/X rows · % whole · s regex · S split · y copy · Y link · Enter open · * search"],
            ["command", "o URL · O new tab · : command · Tab / Shift-Tab completion menu · :help · gu / gU up / root · gh home"],
            ["key info", "g / y / m / ' / z opens key popup and highlights the pending key in the status bar · Esc cancel"],
            ["yank", "yy url · yt title · ym markdown · ys selection · yf link · yF markdown link"],
            ["clipboard", "p open clipboard URL · P open in new tab · Esc cancel"],
            ["search", "/ forward · ? backward · n / N matches · zz / zt / zb align active match"],
            ["marks", "m{a-z} set mark · '{a-z} jump to mark · '' last jump"],
            ["tabs", "t new · :q / :tabclose close · X reopen · gt / gT next / prev · g0 / g$ first / last"],
            ["scroll", "j k h l · Ctrl-d / Ctrl-u · Ctrl-f / Ctrl-b · gg / ge / G"],
        ];
        for (const [label, keys] of rows) {
            const row = document.createElement("div");
            row.className = "elytra-help-row";
            const name = document.createElement("span");
            name.className = "elytra-help-label";
            name.textContent = label;
            const detail = document.createElement("span");
            detail.className = "elytra-help-keys";
            detail.textContent = keys;
            row.append(name, detail);
            root.appendChild(row);
        }
        const foot = document.createElement("div");
        foot.className = "elytra-help-foot";
        foot.textContent = "Esc close · g? or :help";
        root.appendChild(foot);
        document.documentElement.appendChild(root);
        helpOverlay = { root };
        refreshStatus();
    }

    const hints = createHintController({
        refreshStatus,
        flashStatusNote,
        clearFlashNote,
        clearSelectionState: () => selection.clear(),
        selectBlock: el => selection.selectBlock(el),
        copyText,
    });
    const selection = createSelectionController({
        clearFlashNote,
        clearPrefix,
        removeHints: () => hints.remove(),
        removeFind: () => find.remove(),
        closeCommandPrompt,
        closeHelp,
        hideModalInfo,
        flashStatusNote,
        refreshStatus,
        refreshAccessState,
        isActive,
        scrollByOffset,
        getLastPointer: () => lastPointer,
    });
    const find: FindController = createFindController({
        ensureStatusBar,
        getStatus: () => status,
        setStatusEditing,
        refreshStatus,
        refreshStatusSoon,
        flashStatusNote,
        clearFlashNote,
        refreshAccessState,
        isActive,
        closeCommandPrompt,
        hasCommandPrompt: () => Boolean(commandPrompt),
        clearSelection: () => selection.clear(),
        getSelectionText: () => selection.getState()?.text ?? window.getSelection()?.toString() ?? "",
        scrollByOffset,
    });
    const keyContext: KeyDispatchContext = {
        getEnabled: () => enabled,
        getPaused: () => paused,
        getIgnoredOverride: () => ignoredOverride,
        getMatchedPattern: () => matchedPattern,
        getPrefix: () => prefix,
        getKeymap: () => keymap,
        getLastPosition: () => lastPosition,
        setLastPosition: position => {
            lastPosition = position;
        },
        getMarks: () => marks,
        getCommandPrompt: () => commandPrompt,
        getFindState: () => find.getState(),
        getHintState: () => hints.getState(),
        getHelpOverlay: () => helpOverlay,
        getSelectState: () => selection.getState(),
        consume,
        refreshAccessState,
        isActive,
        setPaused,
        setIgnoredOverride,
        handleCommandKey,
        handleFindKey: event => find.handleKey(event),
        handleHintKey: event => hints.handleKey(event),
        closeHelp,
        refreshStatus,
        refreshStatusSoon,
        clearSelectionState: () => selection.clear(),
        moveSelectionSibling: direction => selection.moveSibling(direction),
        selectAllSiblings: () => selection.selectAllSiblings(),
        expandSelection: () => selection.expand(),
        shrinkSelection: () => selection.shrink(),
        shrinkToLineBounds: () => selection.shrinkToLineBounds(),
        copyCurrentSelection,
        copyText,
        flashStatusNote,
        searchSelectedText: () => find.searchSelected(),
        moveSelectionEnd: direction => selection.moveEnd(direction),
        selectWholePage: () => selection.selectWholePage(),
        openCommandPrompt,
        growSelectionSibling: direction => selection.growSibling(direction),
        selectCurrentLine: () => selection.selectCurrentLine(),
        extendToLineBounds: () => selection.extendToLineBounds(),
        scrollByOffset,
        cancelFindEdit: () => find.cancelEdit(),
        clearFind: () => find.clear(),
        openFind: direction => find.open(direction),
        jumpFind: delta => find.jump(delta),
        clearPrefix,
        captureMark,
        scrollToTop,
        scrollToBottom,
        focusFirstField,
        goHome,
        enterHints: action => hints.enter(action),
        sendTabAction,
        goRelative,
        openHelp,
        copyPageUrl,
        copyPageTitle,
        copyPageMarkdown,
        jumpToMark,
        alignActiveFind: where => find.align(where),
        activeFindLink: () => find.activeLink(),
        activateFindLink: link => find.activateLink(link),
        startPrefix,
        enterSelectionMode: () => selection.enter(),
        openClipboardUrl,
        startLineSelection: () => selection.startLineSelection(),
    };

    window.addEventListener("keydown", event => handleKeyDown(event, keyContext), true);
    window.addEventListener(
        "scroll",
        event => {
            const target = event.composedPath?.()[0] ?? event.target;
            if (target instanceof Element) ensureScrollClearance(target);
            find.scheduleFocusUpdate();
            refreshStatusSoon();
        },
        true
    );
    window.addEventListener("resize", refreshStatusSoon);
    window.addEventListener("resize", () => {
        refreshScrollClearance();
        find.updateIndex();
        find.updateFocus();
    });
    window.addEventListener(
        "mousemove",
        event => {
            lastPointer = { x: event.clientX, y: event.clientY };
        },
        true
    );
    window.addEventListener("popstate", refreshStatusSoon);
    window.addEventListener("hashchange", refreshStatusSoon);
    document.addEventListener("selectionchange", () => {
        if (!selection.getState()) return;
        const nativeSelection = window.getSelection();
        if (!nativeSelection || nativeSelection.rangeCount === 0 || nativeSelection.isCollapsed) {
            selection.clear(false);
            refreshStatus();
        }
    });
    window.addEventListener(
        "focusin",
        event => {
            const target = event.target;
            if (hints.getState() && target instanceof Element && isEditable(target)) hints.exit();
            const findState = find.getState();
            if (findState && findState.open && target !== findState.input) find.cancelEdit();
            if (commandPrompt && target !== commandPrompt.input) closeCommandPrompt();
            refreshStatus();
        },
        true
    );
    window.addEventListener("focusout", () => refreshStatusSoon(), true);
    window.addEventListener("blur", () => {
        clearPrefix();
        hints.remove();
        const findState = find.getState();
        if (findState && findState.open) find.cancelEdit();
        if (commandPrompt) closeCommandPrompt();
        refreshStatus();
    });
    ensureStatusBar();
    if (!status) window.addEventListener("DOMContentLoaded", ensureStatusBar, { once: true });
    if (document.readyState === "loading") {
        window.addEventListener("DOMContentLoaded", refreshScrollClearance, { once: true });
    } else {
        refreshScrollClearance();
    }
    window.addEventListener("load", refreshScrollClearance, { once: true });
    try {
        browser.storage.local
            .get({ keymap: DEFAULT_KEYMAP, enabled: true, ignoredPatterns: [] })
            .then(
                items => {
                    keymap = KEYMAPS[normalizeKeymap(items.keymap)];
                    enabled = normalizeEnabled(items.enabled);
                    ignoredPatterns = normalizeIgnoredPatterns(items.ignoredPatterns);
                    refreshStatus();
                },
                () => {}
            );
        browser.storage.onChanged.addListener((changes, area) => {
            if (area !== "local") return;
            let changed = false;
            if (changes.keymap) {
                keymap = KEYMAPS[normalizeKeymap(changes.keymap.newValue)];
                changed = true;
            }
            if (changes.enabled) {
                enabled = normalizeEnabled(changes.enabled.newValue);
                changed = true;
            }
            if (changes.ignoredPatterns) {
                ignoredPatterns = normalizeIgnoredPatterns(changes.ignoredPatterns.newValue);
                changed = true;
            }
            if (changed) refreshStatus();
        });
    } catch {}
}
