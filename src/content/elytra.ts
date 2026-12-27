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

interface FindState {
    open: boolean;
    query: string;
    matches: HTMLElement[];
    active: number;
    bar: HTMLDivElement;
    input: HTMLInputElement;
    count: HTMLSpanElement;
    index: HTMLDivElement;
    ticks: HTMLSpanElement[];
}

interface StatusBar {
    root: HTMLDivElement;
    mode: HTMLSpanElement;
    preset: HTMLSpanElement;
    title: HTMLSpanElement;
    site: HTMLSpanElement;
    findButton: HTMLSpanElement;
    info: HTMLSpanElement;
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz";
const PREFIX_TIMEOUT_MS = 1000;
const MAX_FIND_MATCHES = 1000;
const HINT_SELECTOR =
    'a[href], button, [role="link"], [role="button"], summary, [onclick], [tabindex]:not([tabindex="-1"])';
const FIND_EXCLUDED_SELECTOR =
    "#elytra-status, #elytra-find, #elytra-hint-layer, script, style, noscript, textarea, input, select, option, svg, [contenteditable]:not([contenteditable='false'])";
const FIND_LINK_SELECTOR = 'a[href], [role="link"]';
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
    let status: StatusBar | null = null;
    let lastTitle = "";
    let statusFrame = 0;
    let keymap: Readonly<KeymapPreset> = KEYMAPS[DEFAULT_KEYMAP];
    let enabled = true;
    let ignoredPatterns: string[] = [...DEFAULT_IGNORED_PATTERNS];
    let matchedPattern: string | null = null;
    let paused = false;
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

    function scrollToBottom(): void {
        window.scrollTo(0, document.documentElement.scrollHeight);
    }

    function isRawEnabled(): boolean {
        return enabled && matchedPattern === null;
    }

    function isActive(): boolean {
        return isRawEnabled() && !paused;
    }

    function refreshAccessState(): void {
        const nextMatch = matchIgnoredPattern(location.href, ignoredPatterns);
        matchedPattern = nextMatch;
        if (!isRawEnabled() && paused) paused = false;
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
        const max = Math.max(1, document.documentElement.scrollHeight - innerHeight);
        const position = Math.min(Math.max(scrollY, 0), max);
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
            if (!isRawEnabled()) openOptions();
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
        root.append(mode, brand, preset, separator, title, spacer, site, findButton, info);
        rootElement.appendChild(root);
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
            site.title =
                matchedPattern.toLowerCase() === location.hostname.toLowerCase()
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
        status.mode.textContent = MODE_LABELS[mode];
        status.mode.dataset.mode = mode;
        status.mode.title =
            mode === "off"
                ? isRawEnabled()
                    ? "Paused — click or Shift-Esc to resume"
                    : "Click to open settings"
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

    function clearFindMarks(state: FindState): void {
        const parents: Set<Node> = new Set();
        for (const mark of state.matches) {
            const parent = mark.parentNode;
            if (!parent) continue;
            parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
            parents.add(parent);
        }
        for (const parent of parents) parent.normalize();
        state.matches = [];
        state.active = -1;
    }

    function updateFindCount(state: FindState): void {
        const total = state.matches.length;
        state.count.textContent = `${state.active >= 0 ? state.active + 1 : 0}/${total}`;
    }

    function updateFindIndex(state: FindState): void {
        const matches = state.matches;
        const docHeight = document.documentElement.scrollHeight;
        if (matches.length === 0 || docHeight <= innerHeight + 1) {
            state.index.classList.add("elytra-find-index--hidden");
            state.index.replaceChildren();
            state.ticks = [];
            return;
        }
        state.index.classList.remove("elytra-find-index--hidden");
        if (state.ticks.length !== matches.length) {
            const ticks: HTMLSpanElement[] = [];
            const fragment = document.createDocumentFragment();
            for (let i = 0; i < matches.length; i++) {
                const tick = document.createElement("span");
                tick.className = "elytra-find-tick";
                fragment.appendChild(tick);
                ticks.push(tick);
            }
            state.index.replaceChildren(fragment);
            state.ticks = ticks;
        }
        const scrollTop = window.scrollY;
        for (let i = 0; i < matches.length; i++) {
            const rect = matches[i].getBoundingClientRect();
            const top = Math.min(100, Math.max(0, ((rect.top + scrollTop) / docHeight) * 100));
            state.ticks[i].style.top = `${top}%`;
        }
    }

    function activeFindLink(): HTMLElement | null {
        const state = findState;
        if (!state || state.active < 0 || state.active >= state.matches.length) return null;
        const match = state.matches[state.active];
        return (match?.closest(FIND_LINK_SELECTOR) as HTMLElement | null) ?? null;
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
        state.active = index;
        for (let i = 0; i < state.matches.length; i++) {
            state.matches[i].classList.toggle("elytra-find-match--active", i === index);
        }
        for (let i = 0; i < state.ticks.length; i++) {
            state.ticks[i].classList.toggle("elytra-find-tick--active", i === index);
        }
        updateFindCount(state);
        const match = index >= 0 ? state.matches[index] : null;
        if (!match) return;
        try {
            match.scrollIntoView({ block: "center", inline: "nearest" });
        } catch {
            match.scrollIntoView();
        }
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
                if (!text || !text.trim()) return NodeFilter.FILTER_REJECT;
                return NodeFilter.FILTER_ACCEPT;
            },
        });
        const textNodes: Text[] = [];
        while (walker.nextNode()) textNodes.push(walker.currentNode as Text);
        for (const node of textNodes) {
            if (state.matches.length >= MAX_FIND_MATCHES) break;
            const text = node.nodeValue ?? "";
            const found: Array<{ index: number; length: number }> = [];
            regex.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = regex.exec(text)) !== null) {
                if (match[0].length === 0) break;
                found.push({ index: match.index, length: match[0].length });
                if (found.length + state.matches.length >= MAX_FIND_MATCHES) break;
            }
            if (found.length === 0) continue;
            let working: Text = node;
            const local: HTMLElement[] = [];
            for (let i = found.length - 1; i >= 0; i--) {
                const { index, length } = found[i];
                const matchNode = working.splitText(index);
                if ((matchNode.nodeValue?.length ?? 0) > length) matchNode.splitText(length);
                const mark = document.createElement("span");
                mark.className = "elytra-find-match";
                mark.setAttribute("data-elytra-find", "");
                matchNode.parentNode?.replaceChild(mark, matchNode);
                mark.appendChild(matchNode);
                local.push(mark);
            }
            local.reverse();
            state.matches.push(...local);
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
        else updateFindCount(state);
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
        hint.textContent = "Enter open/next · Shift-Enter prev · Esc close";
        bar.append(prefix, input, count, hint);
        bar.addEventListener("click", event => event.stopPropagation());
        // Keep typed query keys out of site keydown shortcuts while leaving text input untouched.
        bar.addEventListener("keydown", event => event.stopPropagation());
        input.addEventListener("input", () => updateFindQuery(input.value));
        const index = document.createElement("div");
        index.id = "elytra-find-index";
        index.className = "elytra-find-index--hidden";
        index.setAttribute("aria-hidden", "true");
        document.documentElement.append(bar, index);
        findState = { open: false, query: "", matches: [], active: -1, bar, input, count, index, ticks: [] };
        return findState;
    }

    function openFind(): void {
        refreshAccessState();
        if (!isActive()) return;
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

    function removeFind(): void {
        const state = findState;
        if (!state) return;
        clearFindMarks(state);
        state.index.remove();
        state.bar.remove();
        findState = null;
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

    function handleFindKey(event: KeyboardEvent): void {
        const state = findState;
        if (!state || document.activeElement !== state.input) return;
        if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            consume(event);
            if (state.matches.length === 0) clearFind();
            else {
                closeFindBar();
                refreshStatus();
            }
            return;
        }
        if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            consume(event);
            if (state.matches.length === 0) return;
            if (!event.shiftKey) {
                const link = activeFindLink();
                if (link) {
                    activateFindLink(link);
                    return;
                }
            }
            closeFindBar();
            const delta = event.shiftKey ? -1 : 1;
            const next =
                state.active >= 0
                    ? (state.active + delta + state.matches.length) % state.matches.length
                    : delta > 0
                      ? 0
                      : state.matches.length - 1;
            setActiveFind(state, next);
            refreshStatus();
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
            isRawEnabled()
        ) {
            consume(event);
            setPaused(!paused);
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
                window.scrollBy(0, innerHeight * 0.5);
                refreshStatusSoon();
                return;
            }
            if (lower === "u") {
                consume(event);
                window.scrollBy(0, -innerHeight * 0.5);
                refreshStatusSoon();
                return;
            }
            if (lower === "f") {
                consume(event);
                window.scrollBy(0, innerHeight * 0.9);
                refreshStatusSoon();
                return;
            }
            if (lower === "b") {
                consume(event);
                window.scrollBy(0, -innerHeight * 0.9);
                refreshStatusSoon();
                return;
            }
            return;
        }
        if (event.altKey || event.metaKey) return;

        if (key === "Escape" && findState) {
            consume(event);
            clearFind();
            return;
        }
        if (key === "/" && !event.shiftKey) {
            consume(event);
            openFind();
            return;
        }
        if (findState && findState.matches.length > 0) {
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
                window.scrollTo(0, 0);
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

        if (findState && findState.matches.length > 0 && key === "Enter" && !event.shiftKey) {
            const link = activeFindLink();
            if (link) {
                consume(event);
                activateFindLink(link);
                return;
            }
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
                window.scrollBy(0, 70);
                refreshStatusSoon();
                break;
            case "k":
                consume(event);
                window.scrollBy(0, -70);
                refreshStatusSoon();
                break;
            case "h":
                consume(event);
                window.scrollBy(-70, 0);
                break;
            case "l":
                consume(event);
                window.scrollBy(70, 0);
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
    window.addEventListener("scroll", refreshStatusSoon, true);
    window.addEventListener("resize", refreshStatusSoon);
    window.addEventListener("resize", () => {
        if (findState) updateFindIndex(findState);
    });
    window.addEventListener("popstate", refreshStatusSoon);
    window.addEventListener("hashchange", refreshStatusSoon);
    window.addEventListener(
        "focusin",
        event => {
            const target = event.target;
            if (hintState && target instanceof Element && isEditable(target)) exitHints();
            if (findState && findState.open && target !== findState.input) closeFindBar();
            refreshStatus();
        },
        true
    );
    window.addEventListener("focusout", () => refreshStatusSoon(), true);
    window.addEventListener("blur", () => {
        clearPrefix();
        if (hintState) removeHints();
        if (findState && findState.open) closeFindBar();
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
