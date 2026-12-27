// elytra content script: modal key handling, two-character link hints, focus-first-input,
// find-in-page highlights, ignore/pause modes, and the bottom Helix-style status bar.
// Runs in the extension wrapper world at document_start.
import { DEFAULT_KEYMAP, KEYMAPS, normalizeKeymap, type KeymapPreset } from "./keymaps";
import {
    DEFAULT_IGNORED_PATTERNS,
    matchIgnoredPattern,
    normalizeEnabled,
    normalizeIgnoredPatterns,
} from "./pattern";

interface HintItem {
    el: HTMLElement;
    label: string;
    badge: HTMLSpanElement;
    prefix: HTMLSpanElement;
    rest: HTMLSpanElement;
    dead: boolean;
}

interface HintState {
    newTab: boolean;
    items: HintItem[];
    buffer: string;
    layer: HTMLDivElement;
}

interface FindMatch {
    range: Range;
    link: HTMLElement | null;
}

interface FindState {
    open: boolean;
    query: string;
    matches: FindMatch[];
    active: number;
    bar: HTMLDivElement;
    input: HTMLInputElement;
    count: HTMLSpanElement;
    index: HTMLDivElement;
    ticks: HTMLSpanElement[];
    focus: HTMLDivElement;
    crosshair: HTMLDivElement;
    linkBadge: HTMLDivElement;
}

interface FindEditSnapshot {
    query: string;
    active: number;
}

interface StatusBar {
    root: HTMLDivElement;
    mode: HTMLSpanElement;
    preset: HTMLSpanElement;
    title: HTMLSpanElement;
    site: HTMLSpanElement;
    findButton: HTMLSpanElement;
    settingsButton: HTMLSpanElement;
    info: HTMLSpanElement;
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz";
const PREFIX_TIMEOUT_MS = 1000;
const MAX_FIND_MATCHES = 1000;
const HINT_SELECTOR =
    'a[href], button, [role="link"], [role="button"], summary, [onclick], [tabindex]:not([tabindex="-1"])';
const FIND_EXCLUDED_SELECTOR =
    "script, style, noscript, textarea, input, select, option, svg, [contenteditable]:not([contenteditable='false'])";
const FIND_LINK_SELECTOR = 'a[href], [role="link"]';
const FIND_HIGHLIGHT = "elytra-find";
const FIND_LINK_HIGHLIGHT = "elytra-find-link";
const FIND_ACTIVE_HIGHLIGHT = "elytra-find-active";
const FIND_ACTIVE_LINK_HIGHLIGHT = "elytra-find-active-link";
const FIELD_TYPES: Readonly<Record<string, true>> = {
    text: true,
    search: true,
    email: true,
    url: true,
    tel: true,
    password: true,
    number: true,
    date: true,
    "datetime-local": true,
    month: true,
    week: true,
    time: true,
};
const NON_TEXT_INPUT_TYPES: Readonly<Record<string, true>> = {
    button: true,
    submit: true,
    reset: true,
    checkbox: true,
    radio: true,
    file: true,
    image: true,
    hidden: true,
    range: true,
    color: true,
};
const MODE_LABELS = { normal: "NOR", insert: "INS", hint: "HINT", find: "FIND", off: "OFF" } as const;

type Mode = keyof typeof MODE_LABELS;

const globalState = globalThis as { __elytraInstalled?: boolean };
if (!globalState.__elytraInstalled) {
    globalState.__elytraInstalled = true;
    install();
}

function install(): void {
    let prefix: string | null = null;
    let prefixTimer = 0;
    let hintState: HintState | null = null;
    let findState: FindState | null = null;
    let findEditSnapshot: FindEditSnapshot | null = null;
    let findFocusFrame = 0;
    let findInputTimer = 0;
    let findHeavy = false;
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

    function isEditable(el: Element | null): boolean {
        if (!el) return false;
        if ((el as HTMLElement).isContentEditable) return true;
        if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
        if (el.tagName === "INPUT") {
            const type = ((el as HTMLInputElement).getAttribute("type") || "text").toLowerCase();
            return NON_TEXT_INPUT_TYPES[type] !== true;
        }
        return false;
    }

    function isVisible(el: HTMLElement): boolean {
        const rect = el.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) return false;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
        return true;
    }

    function consume(event: Event): void {
        event.preventDefault();
        event.stopImmediatePropagation();
    }

    function clearPrefix(): void {
        prefix = null;
        if (prefixTimer) {
            clearTimeout(prefixTimer);
            prefixTimer = 0;
        }
    }

    function isScrollableOnAxis(el: Element, axis: "x" | "y"): boolean {
        const style = getComputedStyle(el);
        const overflow = axis === "y" ? style.overflowY : style.overflowX;
        const root = document.scrollingElement ?? document.documentElement;
        if (el === root) {
            if (overflow === "hidden" || overflow === "clip") return false;
        } else if (overflow !== "auto" && overflow !== "scroll" && overflow !== "overlay") {
            return false;
        }
        return axis === "y"
            ? el.scrollHeight > el.clientHeight + 1
            : el.scrollWidth > el.clientWidth + 1;
    }

    function scrollTarget(axis: "x" | "y"): Element {
        const root = document.scrollingElement ?? document.documentElement;
        if (isScrollableOnAxis(root, axis)) return root;
        let best: Element | null = null;
        let bestArea = 0;
        const considerPath = (start: Element | null): void => {
            let node = start;
            while (node && node !== document.body && node !== document.documentElement) {
                if (isScrollableOnAxis(node, axis)) {
                    const rect = node.getBoundingClientRect();
                    const area = Math.max(0, rect.width * rect.height);
                    if (area > bestArea) {
                        best = node;
                        bestArea = area;
                    }
                }
                node = node.parentElement;
            }
        };
        considerPath(document.elementFromPoint(innerWidth / 2, innerHeight / 2));
        if (!best) considerPath(document.activeElement);
        return best ?? root;
    }

    function scrollByOffset(left: number, top: number): void {
        const target = scrollTarget(top !== 0 ? "y" : "x");
        if (target === (document.scrollingElement ?? document.documentElement)) {
            window.scrollBy(left, top);
            return;
        }
        target.scrollLeft += left;
        target.scrollTop += top;
    }

    function scrollToTop(): void {
        const target = scrollTarget("y");
        if (target === (document.scrollingElement ?? document.documentElement)) {
            window.scrollTo(0, 0);
            return;
        }
        target.scrollTop = 0;
    }

    function scrollToBottom(): void {
        const target = scrollTarget("y");
        if (target === (document.scrollingElement ?? document.documentElement)) {
            window.scrollTo(0, document.documentElement.scrollHeight);
            return;
        }
        target.scrollTop = target.scrollHeight;
    }

    function isActive(): boolean {
        if (!enabled || paused) return false;
        return matchedPattern === null || ignoredOverride;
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
            if (hintState) removeHints();
            if (findState) removeFind();
        }
    }

    function currentMode(): Mode {
        if (!isActive()) return "off";
        if (hintState) return "hint";
        if (findState && (findState.open || document.activeElement === findState.input)) return "find";
        if (isEditable(document.activeElement)) return "insert";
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

    function copyPageUrl(): void {
        const finish = (ok: boolean): void => flashStatusNote(ok ? "copied url" : "copy failed");
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
            navigator.clipboard.writeText(location.href).then(
                () => finish(true),
                () => finish(false)
            );
            return;
        }
        finish(false);
    }

    function setPaused(next: boolean): void {
        paused = next;
        clearPrefix();
        if (hintState) removeHints();
        if (findState) removeFind();
        refreshStatus();
    }

    function setIgnoredOverride(next: boolean): void {
        ignoredOverride = next;
        clearPrefix();
        if (hintState) removeHints();
        if (findState) removeFind();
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
        if (status) return;
        const rootElement = document.documentElement;
        if (!rootElement) return;
        const root = document.createElement("div");
        root.id = "elytra-status";
        root.setAttribute("aria-hidden", "true");
        const mode = document.createElement("span");
        mode.className = "elytra-status-mode elytra-status-action";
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
        const separator = document.createElement("span");
        separator.className = "elytra-status-sep";
        separator.textContent = "│";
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
            else openFind();
        });
        const settingsButton = document.createElement("span");
        settingsButton.className = "elytra-status-settings elytra-status-action";
        settingsButton.textContent = "settings";
        settingsButton.title = "Open elytra settings";
        bindStatusClick(settingsButton, openOptions);
        const info = document.createElement("span");
        info.className = "elytra-status-info elytra-status-action";
        info.title = "Search page (/)";
        bindStatusClick(info, () => {
            refreshAccessState();
            if (!isActive()) {
                openOptions();
                return;
            }
            if (findState && findState.matches.length > 0) {
                jumpFind(1);
                return;
            }
            openFind();
        });
        root.append(mode, brand, preset, separator, title, spacer, site, findButton, settingsButton, info);
        rootElement.appendChild(root);
        status = { root, mode, preset, title, site, findButton, settingsButton, info };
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
        const lockedFind = mode === "find" && Boolean(findState && !findState.open);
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
            const state = hintState;
            if (state) {
                const total = state.items.length;
                const remaining = state.items.filter(
                    item => !item.dead && (!state.buffer || item.label.startsWith(state.buffer))
                ).length;
                const parts: string[] = [];
                if (state.newTab) parts.push("new tab bg");
                parts.push(`hints ${remaining}/${total}`);
                if (state.buffer) parts.push(`typed ${state.buffer}`);
                info = parts.join(" · ");
            } else {
                info = scrollLabel();
            }
        } else if (mode === "find" && findState) {
            const state = findState;
            const total = state.matches.length;
            const position = total === 0 ? "0/0" : `${state.active >= 0 ? state.active + 1 : 0}/${total}`;
            info = `find ${position}`;
            if (state.query) info += ` · /${state.query}`;
            if (!state.open && activeFindLink()) info += " · Enter open";
        } else if (mode === "insert") {
            const el = document.activeElement as HTMLElement | null;
            info = el?.getAttribute("placeholder") || el?.id || "editable";
        } else if (mode === "off") {
            if (!enabled) info = "disabled in options";
            else if (matchedPattern) info = scrollLabel();
            else info = `paused · ${scrollLabel()}`;
        } else {
            info = scrollLabel();
        }
        if (flashNote) info = flashNote;
        status.info.textContent = info;
        status.findButton.title = isActive() ? "Search page (/)" : "Open elytra settings";
        status.info.title = !isActive()
            ? "Open elytra settings"
            : findState && findState.matches.length > 0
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
        if (status) {
            status.preset.textContent = keymap.label;
            status.preset.title = presetTitle();
            refreshStatus();
        }
    }

    function findFirstField(): HTMLElement | null {
        for (const el of document.querySelectorAll<HTMLElement>("input, textarea, [contenteditable]")) {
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

    function collectHintTargets(): HTMLElement[] {
        const visible: HTMLElement[] = [];
        for (const el of document.querySelectorAll<HTMLElement>(HINT_SELECTOR)) {
            if (el.closest("#elytra-hint-layer, #elytra-status, #elytra-find")) continue;
            if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") continue;
            if (!isVisible(el)) continue;
            const rect = el.getBoundingClientRect();
            if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) continue;
            if (visible.some(other => other !== el && other.contains(el))) continue;
            visible.push(el);
        }
        return visible;
    }

    function repositionHints(): void {
        const state = hintState;
        if (!state) return;
        const maxX = Math.max(0, innerWidth - 30);
        const maxY = Math.max(0, innerHeight - 20);
        for (const item of state.items) {
            const rect = item.el.getBoundingClientRect();
            item.dead = !item.el.isConnected || rect.width === 0 || rect.height === 0;
            if (item.dead) {
                item.badge.classList.add("elytra-hint--hidden");
                continue;
            }
            const x = Math.min(Math.max(rect.left + 2, 0), maxX);
            let y = rect.top - 17;
            if (y < 2) y = rect.top + 2;
            item.badge.style.left = `${x}px`;
            item.badge.style.top = `${Math.min(Math.max(y, 0), maxY)}px`;
        }
        applyHintFilter();
    }

    function applyHintFilter(): void {
        const state = hintState;
        if (!state) return;
        const buffer = state.buffer;
        for (const item of state.items) {
            const matches = !item.dead && (!buffer || item.label.startsWith(buffer));
            item.badge.classList.toggle("elytra-hint--hidden", !matches);
            item.badge.classList.toggle("elytra-hint--active", Boolean(buffer) && matches);
            item.prefix.textContent = matches ? buffer : "";
            item.rest.textContent = matches ? item.label.slice(buffer.length) : item.label;
        }
        refreshStatus();
    }

    function removeHints(): void {
        const state = hintState;
        if (!state) return;
        window.removeEventListener("scroll", repositionHints, true);
        window.removeEventListener("resize", repositionHints);
        state.layer.remove();
        hintState = null;
    }

    function exitHints(): void {
        if (!hintState) return;
        removeHints();
        refreshStatus();
    }

    function enterHints(newTab: boolean): boolean {
        exitHints();
        const targets = collectHintTargets();
        if (targets.length === 0) return false;
        const limited = targets.slice(0, ALPHABET.length * ALPHABET.length);
        const layer = document.createElement("div");
        layer.id = "elytra-hint-layer";
        layer.setAttribute("aria-hidden", "true");
        const items: HintItem[] = limited.map((el, index) => {
            // Spread first characters across the alphabet so the first keypress already filters (aa, ba, ca, ...).
            const label = ALPHABET[index % ALPHABET.length] + ALPHABET[Math.floor(index / ALPHABET.length)];
            const badge = document.createElement("span");
            badge.className = "elytra-hint";
            const prefix = document.createElement("span");
            prefix.className = "elytra-hint-prefix";
            const rest = document.createElement("span");
            rest.className = "elytra-hint-rest";
            rest.textContent = label;
            badge.append(prefix, rest);
            layer.appendChild(badge);
            return { el, label, badge, prefix, rest, dead: false };
        });
        document.documentElement.appendChild(layer);
        hintState = { newTab, items, buffer: "", layer };
        window.addEventListener("scroll", repositionHints, true);
        window.addEventListener("resize", repositionHints);
        repositionHints();
        return true;
    }

    function activateHint(item: HintItem, newTab: boolean): void {
        const el = item.el;
        exitHints();
        if (newTab) {
            const anchor = el.closest("a[href]") as HTMLAnchorElement | null;
            const href = anchor ? anchor.href : null;
            if (href && /^(https?|file|ftp):/i.test(href)) {
                browser.runtime.sendMessage({ type: "elytra:openBackgroundTab", url: href }).then(
                    response => {
                        const result = response as { ok?: boolean } | undefined;
                        if (!result?.ok) console.error("elytra: openBackgroundTab failed", response);
                    },
                    (error: unknown) => console.error("elytra: openBackgroundTab failed", error)
                );
                return;
            }
        }
        try {
            el.click();
        } catch (error) {
            console.error("elytra: click failed", error);
        }
    }

    function handleHintKey(event: KeyboardEvent): void {
        const state = hintState;
        if (!state) return;
        consume(event);
        if (event.key === "Escape") {
            exitHints();
            return;
        }
        if (event.key === "Backspace") {
            state.buffer = state.buffer.slice(0, -1);
            applyHintFilter();
            return;
        }
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        const lower = event.key.length === 1 ? event.key.toLowerCase() : "";
        if (!lower || !ALPHABET.includes(lower)) return;
        state.buffer += lower;
        if (!state.items.some(item => !item.dead && item.label.startsWith(state.buffer))) {
            state.buffer = "";
            applyHintFilter();
            return;
        }
        if (state.buffer.length === 2) {
            const item = state.items.find(candidate => !candidate.dead && candidate.label === state.buffer);
            if (item) {
                activateHint(item, state.newTab);
                return;
            }
            state.buffer = "";
        }
        applyHintFilter();
    }

    function setFindHighlight(name: string, ranges: Range[]): void {
        if (ranges.length === 0) CSS.highlights.delete(name);
        else CSS.highlights.set(name, new Highlight(...ranges));
    }

    function clearFindHighlights(): void {
        CSS.highlights.delete(FIND_HIGHLIGHT);
        CSS.highlights.delete(FIND_LINK_HIGHLIGHT);
        CSS.highlights.delete(FIND_ACTIVE_HIGHLIGHT);
        CSS.highlights.delete(FIND_ACTIVE_LINK_HIGHLIGHT);
    }

    function applyFindHighlights(state: FindState): void {
        const normal: Range[] = [];
        const links: Range[] = [];
        const activeMatch = state.active >= 0 ? state.matches[state.active] : null;
        for (let i = 0; i < state.matches.length; i++) {
            if (i === state.active) continue;
            const match = state.matches[i];
            if (match.link) links.push(match.range);
            else normal.push(match.range);
        }
        setFindHighlight(FIND_HIGHLIGHT, normal);
        setFindHighlight(FIND_LINK_HIGHLIGHT, links);
        setFindHighlight(FIND_ACTIVE_HIGHLIGHT, activeMatch && !activeMatch.link ? [activeMatch.range] : []);
        setFindHighlight(FIND_ACTIVE_LINK_HIGHLIGHT, activeMatch?.link ? [activeMatch.range] : []);
    }

    function clearFindMarks(state: FindState): void {
        clearFindHighlights();
        if (state.active >= 0) state.ticks[state.active]?.classList.remove("elytra-find-tick--active");
        state.matches = [];
        state.active = -1;
        state.linkBadge.classList.add("elytra-find-link-badge--hidden");
    }

    function updateFindCount(state: FindState): void {
        const total = state.matches.length;
        state.count.textContent = `${state.active >= 0 ? state.active + 1 : 0}/${total}`;
    }

    function updateFindIndex(state: FindState): void {
        const matches = state.matches;
        const root = document.scrollingElement ?? document.documentElement;
        const target = scrollTarget("y");
        const isRoot = target === root;
        const scrollHeight = isRoot ? root.scrollHeight : target.scrollHeight;
        const clientHeight = isRoot ? innerHeight : target.clientHeight;
        if (matches.length === 0 || scrollHeight <= clientHeight + 1) {
            state.index.classList.add("elytra-find-index--hidden");
            state.index.replaceChildren();
            state.ticks = [];
            return;
        }
        state.index.classList.remove("elytra-find-index--hidden");
        const targetRect = isRoot ? { top: 0, bottom: innerHeight } : target.getBoundingClientRect();
        const railRect = state.index.getBoundingClientRect();
        const railTop = railRect.top;
        const railHeight = Math.max(1, railRect.height);
        const railBottom = railTop + railHeight;
        const visibleTop = isRoot ? railTop : Math.max(railTop, Math.min(railBottom, targetRect.top));
        const visibleBottom = isRoot
            ? railBottom
            : Math.max(visibleTop, Math.min(railBottom, targetRect.bottom));
        const visibleSpan = Math.max(0, visibleBottom - visibleTop);
        const contentTop = isRoot ? 0 : targetRect.top + target.clientTop;
        const scrollTop = isRoot ? window.scrollY : target.scrollTop;
        const positions = new Array<number>(matches.length);
        for (let i = 0; i < matches.length; i++) {
            const rect = matches[i].range.getBoundingClientRect();
            const contentY = rect.top - contentTop + scrollTop;
            const fraction = Math.min(1, Math.max(0, contentY / scrollHeight));
            const railY = visibleTop + fraction * visibleSpan;
            positions[i] = Math.min(100, Math.max(0, ((railY - railTop) / railHeight) * 100));
        }
        while (state.ticks.length < matches.length) {
            const tick = document.createElement("span");
            tick.className = "elytra-find-tick";
            state.index.appendChild(tick);
            state.ticks.push(tick);
        }
        while (state.ticks.length > matches.length) state.ticks.pop()?.remove();
        for (let i = 0; i < matches.length; i++) {
            state.ticks[i].style.top = `${positions[i]}%`;
        }
    }

    function updateFindFocus(state: FindState): void {
        const match = state.active >= 0 ? state.matches[state.active] : null;
        if (!match) {
            state.focus.classList.add("elytra-find-focus--hidden");
            state.crosshair.classList.add("elytra-find-crosshair--hidden");
            state.linkBadge.classList.add("elytra-find-link-badge--hidden");
            return;
        }
        const rect = match.range.getBoundingClientRect();
        if (
            rect.width < 1 ||
            rect.height < 1 ||
            rect.bottom < 0 ||
            rect.top > innerHeight ||
            rect.right < 0 ||
            rect.left > innerWidth
        ) {
            state.focus.classList.add("elytra-find-focus--hidden");
            state.crosshair.classList.add("elytra-find-crosshair--hidden");
            state.linkBadge.classList.add("elytra-find-link-badge--hidden");
            return;
        }
        const pad = 5;
        const left = rect.left - pad;
        const top = rect.top - pad;
        const width = rect.width + pad * 2;
        const height = rect.height + pad * 2;
        state.focus.style.left = `${left}px`;
        state.focus.style.top = `${top}px`;
        state.focus.style.width = `${width}px`;
        state.focus.style.height = `${height}px`;
        state.focus.classList.remove("elytra-find-focus--hidden");
        if (match.link) {
            const badgeLeft = Math.max(0, Math.min(innerWidth - 24, Math.round(left + width - 4)));
            const badgeTop = top >= 16 ? Math.round(top - 14) : Math.round(top + height + 2);
            state.linkBadge.style.left = `${badgeLeft}px`;
            state.linkBadge.style.top = `${badgeTop}px`;
            state.linkBadge.classList.remove("elytra-find-link-badge--hidden");
        } else {
            state.linkBadge.classList.add("elytra-find-link-badge--hidden");
        }
        if (state.open) {
            state.crosshair.classList.add("elytra-find-crosshair--hidden");
            return;
        }

        const crosshair = state.crosshair;
        const gap = 14;
        const cx = Math.round(left + width / 2);
        const cy = Math.round(top + height / 2);
        const topLen = Math.max(0, Math.round(top - gap));
        const bottomStart = Math.round(top + height + gap);
        const bottomLen = Math.max(0, Math.round(innerHeight - bottomStart));
        const leftLen = Math.max(0, Math.round(left - gap));
        const rightStart = Math.round(left + width + gap);
        const rightLen = Math.max(0, Math.round(innerWidth - rightStart));

        const topRay = crosshair.children[0] as HTMLElement;
        topRay.style.left = `${cx}px`;
        topRay.style.top = "0px";
        topRay.style.width = "1px";
        topRay.style.height = `${topLen}px`;
        topRay.classList.toggle("elytra-find-ray--hidden", topLen <= 0);

        const bottomRay = crosshair.children[1] as HTMLElement;
        bottomRay.style.left = `${cx}px`;
        bottomRay.style.top = `${bottomStart}px`;
        bottomRay.style.width = "1px";
        bottomRay.style.height = `${bottomLen}px`;
        bottomRay.classList.toggle("elytra-find-ray--hidden", bottomLen <= 0);

        const leftRay = crosshair.children[2] as HTMLElement;
        leftRay.style.left = "0px";
        leftRay.style.top = `${cy}px`;
        leftRay.style.width = `${leftLen}px`;
        leftRay.style.height = "1px";
        leftRay.classList.toggle("elytra-find-ray--hidden", leftLen <= 0);

        const rightRay = crosshair.children[3] as HTMLElement;
        rightRay.style.left = `${rightStart}px`;
        rightRay.style.top = `${cy}px`;
        rightRay.style.width = `${rightLen}px`;
        rightRay.style.height = "1px";
        rightRay.classList.toggle("elytra-find-ray--hidden", rightLen <= 0);

        crosshair.classList.remove("elytra-find-crosshair--hidden");
    }

    function activeFindLink(): HTMLElement | null {
        const state = findState;
        if (!state || state.active < 0 || state.active >= state.matches.length) return null;
        return state.matches[state.active]?.link ?? null;
    }

    function activateFindLink(link: HTMLElement): void {
        closeFindBar();
        refreshStatus();
        try {
            link.click();
        } catch (error) {
            console.error("elytra: click failed", error);
        }
    }

    function setActiveFind(state: FindState, index: number): void {
        const previous = state.active;
        if (previous >= 0 && previous !== index) {
            state.ticks[previous]?.classList.remove("elytra-find-tick--active");
        }
        state.active = index;
        if (index >= 0 && index !== previous) {
            state.ticks[index]?.classList.add("elytra-find-tick--active");
        }
        applyFindHighlights(state);
        updateFindCount(state);
        const match = index >= 0 ? state.matches[index] : null;
        if (!match) {
            updateFindFocus(state);
            return;
        }
        const rect = match.range.getBoundingClientRect();
        const viewBottom = innerHeight - 44;
        const root = document.scrollingElement ?? document.documentElement;
        if (rect.top < 0 || rect.bottom > viewBottom) {
            const target = scrollTarget("y");
            const viewport = target === root ? innerHeight : target.clientHeight;
            scrollByOffset(0, rect.top + rect.height / 2 - viewport / 2);
        }
        if (rect.left < 0 || rect.right > innerWidth) {
            const target = scrollTarget("x");
            const viewport = target === root ? innerWidth : target.clientWidth;
            scrollByOffset(rect.left + rect.width / 2 - viewport / 2, 0);
        }
        updateFindFocus(state);
    }

    function isHiddenElement(el: Element, cache: WeakMap<Element, boolean>): boolean {
        const cached = cache.get(el);
        if (cached !== undefined) return cached;
        let hidden = false;
        if (el !== document.body && el !== document.documentElement) {
            const style = getComputedStyle(el);
            hidden =
                style.display === "none" ||
                Number(style.opacity) === 0 ||
                style.getPropertyValue("content-visibility") === "hidden";
            if (
                !hidden &&
                (style.overflowX === "hidden" ||
                    style.overflowX === "clip" ||
                    style.overflowY === "hidden" ||
                    style.overflowY === "clip")
            ) {
                const rect = el.getBoundingClientRect();
                hidden = rect.width <= 1 || rect.height <= 1;
            }
            if (!hidden && el.parentElement) hidden = isHiddenElement(el.parentElement, cache);
        }
        cache.set(el, hidden);
        return hidden;
    }

    function isTextNodeVisible(node: Text, hiddenCache: WeakMap<Element, boolean>): boolean {
        const parent = node.parentElement;
        if (!parent) return false;
        const style = getComputedStyle(parent);
        if (style.visibility === "hidden" || style.visibility === "collapse") return false;
        if (isHiddenElement(parent, hiddenCache)) return false;
        for (const rect of parent.getClientRects()) {
            if (rect.width > 1 && rect.height > 1) return true;
        }
        if (style.display === "contents") {
            const range = document.createRange();
            range.selectNodeContents(node);
            for (const rect of range.getClientRects()) {
                if (rect.width > 1 && rect.height > 1) return true;
            }
        }
        return false;
    }

    function wrapFindMatches(state: FindState, query: string): void {
        const caseSensitive = /[A-Z]/.test(query);
        const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(escaped, caseSensitive ? "g" : "gi");
        const root = document.body ?? document.documentElement;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
                const parent = node.parentElement;
                if (!parent) return NodeFilter.FILTER_REJECT;
                if (parent.closest(FIND_EXCLUDED_SELECTOR)) return NodeFilter.FILTER_REJECT;
                const text = node.nodeValue;
                if (!text || text.length < query.length) return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            },
        });
        const limit = Math.max(0, MAX_FIND_MATCHES - state.matches.length);
        const hiddenCache = new WeakMap<Element, boolean>();
        let candidateMatches = 0;
        let currentNode = walker.nextNode() as Text | null;
        while (currentNode && candidateMatches < limit) {
            const node = currentNode;
            currentNode = walker.nextNode() as Text | null;
            const text = node.nodeValue ?? "";
            const found: Array<{ index: number; length: number }> = [];
            regex.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = regex.exec(text)) !== null) {
                if (match[0].length === 0) break;
                found.push({ index: match.index, length: match[0].length });
                if (found.length + candidateMatches >= limit) break;
            }
            if (found.length === 0) continue;
            if (!isTextNodeVisible(node, hiddenCache)) continue;
            const link = (node.parentElement?.closest(FIND_LINK_SELECTOR) as HTMLElement | null) ?? null;
            for (const { index, length } of found) {
                const range = document.createRange();
                range.setStart(node, index);
                range.setEnd(node, index + length);
                state.matches.push({ range, link });
            }
            candidateMatches += found.length;
        }
    }

    function updateFindQuery(query: string): void {
        const state = findState;
        if (!state) return;
        state.query = query;
        clearFindMarks(state);
        if (query.length > 0) wrapFindMatches(state, query);
        updateFindIndex(state);
        if (state.matches.length > 0) setActiveFind(state, 0);
        else {
            updateFindCount(state);
            updateFindFocus(state);
        }
        refreshStatus();
    }

    function ensureFindBar(): FindState {
        if (findState) return findState;
        const bar = document.createElement("div");
        bar.id = "elytra-find";
        bar.className = "elytra-find--hidden";
        bar.setAttribute("role", "search");
        const prefix = document.createElement("span");
        prefix.className = "elytra-find-prefix";
        prefix.textContent = "/";
        const input = document.createElement("input");
        input.id = "elytra-find-input";
        input.type = "text";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.placeholder = "Search page…";
        input.setAttribute("aria-label", "Search page");
        const count = document.createElement("span");
        count.className = "elytra-find-count";
        count.textContent = "0/0";
        const hint = document.createElement("span");
        hint.className = "elytra-find-hint";
        hint.textContent = "Enter lock · Esc cancel";
        bar.append(prefix, input, count, hint);
        bar.addEventListener("click", event => event.stopPropagation());
        // Keep typed query keys out of site keydown shortcuts while leaving text input untouched.
        bar.addEventListener("keydown", event => event.stopPropagation());
        input.addEventListener("input", () => {
            clearFindInputTimer();
            if (findHeavy) {
                findInputTimer = window.setTimeout(() => {
                    findInputTimer = 0;
                    if (findState && findState.input === input) updateFindQuery(input.value);
                }, 70);
                return;
            }
            updateFindQuery(input.value);
        });
        const index = document.createElement("div");
        index.id = "elytra-find-index";
        index.className = "elytra-find-index--hidden";
        index.setAttribute("aria-hidden", "true");
        const focus = document.createElement("div");
        focus.id = "elytra-find-focus";
        focus.className = "elytra-find-focus--hidden";
        focus.setAttribute("aria-hidden", "true");
        const crosshair = document.createElement("div");
        crosshair.id = "elytra-find-crosshair";
        crosshair.className = "elytra-find-crosshair--hidden";
        crosshair.setAttribute("aria-hidden", "true");
        for (const side of ["top", "bottom", "left", "right"]) {
            const ray = document.createElement("span");
            ray.className = `elytra-find-ray elytra-find-ray--${side}`;
            crosshair.appendChild(ray);
        }
        const linkBadge = document.createElement("div");
        linkBadge.id = "elytra-find-link-badge";
        linkBadge.className = "elytra-find-link-badge--hidden";
        linkBadge.setAttribute("aria-hidden", "true");
        linkBadge.textContent = "↗";
        document.documentElement.append(bar, index, focus, crosshair, linkBadge);
        findState = {
            open: false,
            query: "",
            matches: [],
            active: -1,
            bar,
            input,
            count,
            index,
            ticks: [],
            focus,
            crosshair,
            linkBadge,
        };
        return findState;
    }

    function openFind(): void {
        refreshAccessState();
        if (!isActive()) return;
        clearFindInputTimer();
        findHeavy = (document.body?.getElementsByTagName("*").length ?? 0) > 1500;
        if (!findState) findEditSnapshot = null;
        else if (!findState.open && findState.matches.length > 0)
            findEditSnapshot = { query: findState.query, active: findState.active };
        const state = ensureFindBar();
        state.open = true;
        state.bar.classList.remove("elytra-find--hidden");
        const value = state.input.value;
        state.input.focus();
        state.input.select();
        updateFindQuery(value);
    }

    function closeFindBar(): void {
        const state = findState;
        if (!state || !state.open) return;
        state.open = false;
        state.bar.classList.add("elytra-find--hidden");
        state.input.blur();
    }

    function commitFind(): void {
        const state = findState;
        if (!state || state.matches.length === 0) return;
        findEditSnapshot = null;
        closeFindBar();
        updateFindFocus(state);
        refreshStatus();
    }

    function restoreFindSnapshot(snapshot: FindEditSnapshot): void {
        const state = findState;
        if (!state) return;
        closeFindBar();
        clearFindMarks(state);
        state.query = snapshot.query;
        state.input.value = snapshot.query;
        if (snapshot.query.length > 0) wrapFindMatches(state, snapshot.query);
        updateFindIndex(state);
        if (state.matches.length === 0) {
            clearFind();
            return;
        }
        setActiveFind(state, Math.min(Math.max(snapshot.active, 0), state.matches.length - 1));
        refreshStatus();
    }

    function cancelFindEdit(): void {
        clearFindInputTimer();
        const snapshot = findEditSnapshot;
        findEditSnapshot = null;
        if (snapshot) {
            restoreFindSnapshot(snapshot);
            return;
        }
        clearFind();
    }

    function removeFind(): void {
        const state = findState;
        if (!state) return;
        clearFindInputTimer();
        clearFindMarks(state);
        state.index.remove();
        state.focus.remove();
        state.crosshair.remove();
        state.linkBadge.remove();
        state.bar.remove();
        findState = null;
        findEditSnapshot = null;
    }

    function clearFind(): void {
        if (!findState) return;
        removeFind();
        refreshStatus();
    }

    function jumpFind(delta: number): void {
        const state = findState;
        if (!state || state.matches.length === 0) return;
        const current = state.active >= 0 ? state.active : delta > 0 ? -1 : 0;
        const next = (current + delta + state.matches.length) % state.matches.length;
        setActiveFind(state, next);
        refreshStatus();
    }

    function clearFindInputTimer(): void {
        clearTimeout(findInputTimer);
        findInputTimer = 0;
    }

    function flushDeferredFindInput(): void {
        if (!findInputTimer) return;
        clearFindInputTimer();
        if (findState) updateFindQuery(findState.input.value);
    }

    function handleFindKey(event: KeyboardEvent): void {
        const state = findState;
        if (!state || document.activeElement !== state.input) return;
        if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            consume(event);
            cancelFindEdit();
            return;
        }
        if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            consume(event);
            flushDeferredFindInput();
            if (state.matches.length > 0) commitFind();
        }
    }

    function onKeyDown(event: KeyboardEvent): void {
        if (event.isComposing || event.key === "Dead" || event.key === "Process") return;

        refreshAccessState();

        if (
            event.key === "Escape" &&
            event.shiftKey &&
            !event.ctrlKey &&
            !event.altKey &&
            !event.metaKey &&
            enabled
        ) {
            consume(event);
            if (matchedPattern !== null) setIgnoredOverride(!ignoredOverride);
            else setPaused(!paused);
            return;
        }

        if (!isActive()) return;

        if (findState && findState.open && document.activeElement === findState.input) {
            handleFindKey(event);
            return;
        }

        if (hintState) {
            handleHintKey(event);
            return;
        }

        const active = document.activeElement;
        if (isEditable(active)) {
            if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey) {
                consume(event);
                (active as HTMLElement).blur();
                refreshStatus();
            }
            return;
        }

        // Ladybird may report a shifted letter as its lowercase key with shiftKey set, so normalize both forms.
        const key = event.shiftKey && event.key.length === 1 ? event.key.toUpperCase() : event.key;

        if (event.ctrlKey && !event.altKey && !event.metaKey) {
            const lower = key.toLowerCase();
            if (lower === "d") {
                consume(event);
                scrollByOffset(0, innerHeight * 0.5);
                refreshStatusSoon();
                return;
            }
            if (lower === "u") {
                consume(event);
                scrollByOffset(0, -innerHeight * 0.5);
                refreshStatusSoon();
                return;
            }
            if (lower === "f") {
                consume(event);
                scrollByOffset(0, innerHeight * 0.9);
                refreshStatusSoon();
                return;
            }
            if (lower === "b") {
                consume(event);
                scrollByOffset(0, -innerHeight * 0.9);
                refreshStatusSoon();
                return;
            }
            return;
        }
        if (event.altKey || event.metaKey) return;

        if (key === "Escape" && findState) {
            consume(event);
            if (findState.open) cancelFindEdit();
            else clearFind();
            return;
        }
        if (key === "/" && !event.shiftKey) {
            consume(event);
            openFind();
            return;
        }
        if (findState && !findState.open && findState.matches.length > 0) {
            if (key === "n" && !event.shiftKey) {
                consume(event);
                jumpFind(1);
                return;
            }
            if (key === "N") {
                consume(event);
                jumpFind(-1);
                return;
            }
        }

        if (prefix === "g") {
            clearPrefix();
            consume(event);
            if (key === "g") {
                scrollToTop();
                refreshStatusSoon();
                return;
            }
            if (key === "e" && keymap.bottom === "ge") {
                scrollToBottom();
                refreshStatusSoon();
                return;
            }
            if (key === "i") {
                focusFirstField();
                return;
            }
            if (key === "w" && keymap.hintAlias === "gw") {
                enterHints(false);
                return;
            }
            return;
        }

        if (findState && !findState.open && findState.matches.length > 0 && key === "Enter") {
            consume(event);
            const link = activeFindLink();
            if (link) activateFindLink(link);
            return;
        }

        if (key === "g" && !event.shiftKey) {
            consume(event);
            prefix = "g";
            prefixTimer = setTimeout(() => {
                prefix = null;
                prefixTimer = 0;
            }, PREFIX_TIMEOUT_MS);
            return;
        }

        switch (key) {
            case "j":
                consume(event);
                scrollByOffset(0, 70);
                refreshStatusSoon();
                break;
            case "k":
                consume(event);
                scrollByOffset(0, -70);
                refreshStatusSoon();
                break;
            case "h":
                consume(event);
                scrollByOffset(-70, 0);
                break;
            case "l":
                consume(event);
                scrollByOffset(70, 0);
                break;
            case "G":
                if (keymap.bottom === "G") {
                    consume(event);
                    scrollToBottom();
                    refreshStatusSoon();
                }
                break;
            case "f":
                consume(event);
                enterHints(false);
                break;
            case "F":
                consume(event);
                enterHints(true);
                break;
            case "i":
                consume(event);
                focusFirstField();
                break;
            case "r":
                consume(event);
                location.reload();
                break;
            case "H":
                consume(event);
                history.back();
                break;
            case "L":
                consume(event);
                history.forward();
                break;
        }
    }

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener(
        "scroll",
        () => {
            if (findState && !findFocusFrame) {
                findFocusFrame = requestAnimationFrame(() => {
                    findFocusFrame = 0;
                    if (findState) updateFindFocus(findState);
                });
            }
            refreshStatusSoon();
        },
        true
    );
    window.addEventListener("resize", refreshStatusSoon);
    window.addEventListener("resize", () => {
        if (findState) {
            updateFindIndex(findState);
            updateFindFocus(findState);
        }
    });
    window.addEventListener("popstate", refreshStatusSoon);
    window.addEventListener("hashchange", refreshStatusSoon);
    window.addEventListener(
        "focusin",
        event => {
            const target = event.target;
            if (hintState && target instanceof Element && isEditable(target)) exitHints();
            if (findState && findState.open && target !== findState.input) cancelFindEdit();
            refreshStatus();
        },
        true
    );
    window.addEventListener("focusout", () => refreshStatusSoon(), true);
    window.addEventListener("blur", () => {
        clearPrefix();
        if (hintState) removeHints();
        if (findState && findState.open) cancelFindEdit();
        refreshStatus();
    });
    ensureStatusBar();
    if (!status) window.addEventListener("DOMContentLoaded", ensureStatusBar, { once: true });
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
