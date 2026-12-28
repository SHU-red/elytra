// elytra content script: modal key handling, two-character link hints, focus-first-input,
// find-in-page highlights, ignore/pause modes, and the bottom Helix-style status bar.
// Runs in the extension wrapper world at document_start.
import {
    DEFAULT_KEYMAP,
    KEYMAPS,
    normalizeKeymap,
    prefixInfo,
    type KeymapPreset,
    type PrefixKey,
} from "./keymaps";
import {
    commandCompletion,
    goRootUrl,
    goUpUrl,
    markdownLink,
    parseCommand,
    resolveInput,
    START_PAGE_URL,
    type CommandCandidate,
    type NavigationTarget,
} from "./commands";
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

type HintAction = "open" | "background" | "select" | "yank-url" | "yank-markdown";

interface HintState {
    action: HintAction;
    items: HintItem[];
    buffer: string;
    layer: HTMLDivElement;
}

interface SelectionRange {
    range: Range;
    text: string;
    link: HTMLElement | null;
}

interface SelectionState {
    ranges: SelectionRange[];
    active: number;
    el: HTMLElement;
    range: Range;
    text: string;
    link: HTMLElement | null;
}

interface CommandCompletionState {
    start: number;
    end: number;
    candidates: CommandCandidate[];
    index: number;
}

interface PlaceResult {
    url: string;
    title: string;
    source: "history" | "bookmark";
}

interface CommandPrompt {
    kind: "url" | "command" | "regex";
    regexMode: "select" | "split" | null;
    bar: HTMLDivElement;
    input: HTMLInputElement;
    prefix: HTMLSpanElement;
    hint: HTMLSpanElement;
    newTab: boolean;
    completion: CommandCompletionState | null;
}

interface HelpOverlay {
    root: HTMLDivElement;
}

interface MarkPosition {
    scrollTop: number;
    scrollLeft: number;
    url: string;
}

interface FindMatch {
    range: Range;
    link: HTMLElement | null;
}

interface FindState {
    open: boolean;
    query: string;
    direction: 1 | -1;
    matches: FindMatch[];
    active: number;
    bar: HTMLDivElement;
    prefix: HTMLSpanElement;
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
    direction: 1 | -1;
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
const MAX_FIND_MATCHES = 1000;
const HINT_SELECTOR =
    'a[href], button, [role="link"], [role="button"], summary, [onclick], [tabindex]:not([tabindex="-1"])';
const LINK_SELECTOR = 'a[href], [role="link"]';
const BLOCK_SELECTOR =
    "p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th, dt, dd, figcaption";
const SEMANTIC_CONTAINER_SELECTOR =
    "article, section, main, [role='article'], [role='region'], [role='main']";
const CHROME_SELECTOR =
    "nav, header, footer, aside, [role='navigation'], [role='banner'], [role='contentinfo'], [role='complementary'], #elytra-status, #elytra-hint-layer, #elytra-find, #elytra-command, #elytra-help, #elytra-info, #elytra-pending, #elytra-completion";
const SELECTION_HIGHLIGHT = "elytra-selection";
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
function altKeyLetter(event: KeyboardEvent): string | null {
    if (typeof event.code === "string" && /^Key[A-Z]$/.test(event.code)) return event.code.slice(3).toLowerCase();
    if (event.key.length === 1) return event.key.toLowerCase();
    return null;
}

const MODE_LABELS = {
    normal: "NOR",
    insert: "INS",
    hint: "HINT",
    find: "FIND",
    select: "SEL",
    command: "CMD",
    help: "HELP",
    off: "OFF",
} as const;

type Mode = keyof typeof MODE_LABELS;

const globalState = globalThis as { __elytraInstalled?: boolean };
if (!globalState.__elytraInstalled) {
    globalState.__elytraInstalled = true;
    install();
}

function install(): void {
    let prefix: PrefixKey | null = null;
    let hintState: HintState | null = null;
    let selectState: SelectionState | null = null;
    let selectionEnds: { anchor: number; focus: number } | null = null;
    let selectionLineRange: { start: number; end: number } | null = null;
    let selectionSiblings: { parent: HTMLElement; blocks: HTMLElement[]; start: number; end: number } | null = null;
    let modalInfoSignature = "";
    let lastPointer: { x: number; y: number } | null = null;
    let commandPrompt: CommandPrompt | null = null;
    let helpOverlay: HelpOverlay | null = null;
    let findState: FindState | null = null;
    const marks = new Map<string, MarkPosition>();
    let lastPosition: MarkPosition | null = null;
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
    let pendingKeysEl: HTMLSpanElement | null = null;
    let keyInfoEl: HTMLDivElement | null = null;
    let completionEl: HTMLDivElement | null = null;
    let completionMenuEl: HTMLDivElement | null = null;
    let completionDocEl: HTMLDivElement | null = null;
    let placeSearchTimer = 0;
    let placeSearchSeq = 0;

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

    function parentAcrossShadow(node: Element): Element | null {
        if (node.parentElement) return node.parentElement;
        const root = node.getRootNode();
        return root instanceof ShadowRoot ? root.host : null;
    }

    function collectRoots(): Array<Document | ShadowRoot> {
        const roots: Array<Document | ShadowRoot> = [document];
        for (let i = 0; i < roots.length; i++) {
            for (const el of roots[i].querySelectorAll("*")) {
                if (el.shadowRoot) roots.push(el.shadowRoot);
            }
        }
        return roots;
    }

    function queryAllDeep<T extends Element>(selector: string): T[] {
        const found: T[] = [];
        for (const root of collectRoots()) {
            found.push(...root.querySelectorAll<T>(selector));
        }
        return found;
    }

    function deepActiveElement(): Element | null {
        let active: Element | null = document.activeElement;
        while (active?.shadowRoot?.activeElement) {
            active = active.shadowRoot.activeElement;
        }
        return active;
    }

    function deepElementFromPoint(x: number, y: number): Element | null {
        let el = document.elementFromPoint(x, y);
        while (el?.shadowRoot) {
            const inner = el.shadowRoot.elementFromPoint(x, y);
            if (!inner || inner === el) break;
            el = inner;
        }
        return el;
    }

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

    function showInfoPopup(titleText: string, rows: ReadonlyArray<{ key: string; description: string }>): void {
        if (!keyInfoEl) return;
        keyInfoEl.replaceChildren();
        const title = document.createElement("div");
        title.className = "elytra-info-title";
        title.textContent = titleText;
        keyInfoEl.appendChild(title);
        for (const row of rows) {
            const line = document.createElement("div");
            line.className = "elytra-info-row";
            const key = document.createElement("span");
            key.className = "elytra-info-key";
            key.textContent = row.key;
            const description = document.createElement("span");
            description.className = "elytra-info-desc";
            description.textContent = row.description;
            line.append(key, description);
            keyInfoEl.appendChild(line);
        }
        keyInfoEl.classList.remove("elytra-info--hidden");
    }

    function hideModalInfo(): void {
        modalInfoSignature = "";
        if (keyInfoEl) keyInfoEl.classList.add("elytra-info--hidden");
    }

    function modalInfoFor(mode: Mode): {
        signature: string;
        title: string;
        rows: ReadonlyArray<{ key: string; description: string }>;
    } | null {
        if (prefix) {
            const info = prefixInfo(prefix, keymap);
            return { signature: `prefix:${prefix}:${keymap.id}`, title: info.title, rows: info.rows };
        }
        if (mode === "select" && selectState) {
            return {
                signature: "selection",
                title: "Selection",
                rows: [
                    { key: "h/l · j/k", description: "select char / visual line" },
                    { key: "i/o", description: "add previous / next sibling block" },
                    { key: "Alt-p/Alt-n", description: "move selection prev / next block" },
                    { key: "Alt-a", description: "select all sibling blocks" },
                    { key: "Alt-o/Alt-i", description: "expand / shrink block" },
                    { key: "x · X · Alt-x", description: "select row / line bounds" },
                    { key: "% · s · S", description: "all · regex · split" },
                    { key: "Esc", description: "clear selection" },
                ],
            };
        }
        if (mode === "command" && commandPrompt) {
            if (commandPrompt.kind === "regex") {
                const split = commandPrompt.regexMode === "split";
                return {
                    signature: `prompt:regex:${split ? "split" : "select"}`,
                    title: split ? "Split selection" : "Select matches",
                    rows: [
                        { key: "Enter", description: split ? "Split selection" : "Select matches" },
                        { key: "Esc", description: "Cancel" },
                    ],
                };
            }
            if (commandPrompt.kind === "url") {
                const newTab = commandPrompt.newTab;
                return {
                    signature: `prompt:url:${newTab ? "new" : "current"}`,
                    title: newTab ? "Open URL in new tab" : "Open URL",
                    rows: [
                        { key: "Tab / Shift-Tab", description: "Complete next / previous" },
                        { key: "Enter", description: newTab ? "Open in new tab" : "Open" },
                        { key: "Esc", description: "Cancel" },
                    ],
                };
            }
            return {
                signature: "prompt:command",
                title: "Command",
                rows: [
                    { key: "Tab / Shift-Tab", description: "Complete next / previous" },
                    { key: "Enter", description: "Run command" },
                    { key: "Esc", description: "Cancel" },
                ],
            };
        }
        if (mode === "find" && findState) {
            if (findState.open) {
                return {
                    signature: "find:edit",
                    title: "Find",
                    rows: [
                        { key: "Enter", description: "Lock search" },
                        { key: "Esc", description: "Cancel" },
                    ],
                };
            }
            const hasLink = Boolean(activeFindLink());
            return {
                signature: `find:lock:${hasLink ? "link" : "plain"}`,
                title: "Find",
                rows: [
                    { key: "n / N", description: "Next / previous match" },
                    ...(hasLink ? [{ key: "Enter", description: "Open link" }] : []),
                    { key: "Esc", description: "Clear search" },
                ],
            };
        }
        return null;
    }

    function syncModalInfo(mode: Mode): void {
        if (!keyInfoEl) return;
        const spec = modalInfoFor(mode);
        if (!spec) {
            if (modalInfoSignature) hideModalInfo();
            return;
        }
        if (spec.signature === modalInfoSignature && !keyInfoEl.classList.contains("elytra-info--hidden")) return;
        modalInfoSignature = spec.signature;
        showInfoPopup(spec.title, spec.rows);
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
                node = parentAcrossShadow(node);
            }
        };
        considerPath(deepElementFromPoint(innerWidth / 2, innerHeight / 2));
        if (!best) considerPath(deepActiveElement());
        return best ?? root;
    }

    function isVerticalScrollContainer(el: Element): boolean {
        if (el === document.documentElement || el === document.body) return false;
        const overflow = getComputedStyle(el).overflowY;
        if (overflow !== "auto" && overflow !== "scroll" && overflow !== "overlay") return false;
        return el.scrollHeight > el.clientHeight + 1;
    }

    function ensureScrollClearance(el: Element | null): void {
        if (!el || el === document.documentElement || el === document.body) return;
        if (!(el instanceof HTMLElement) || el.classList.contains("elytra-scroll-clearance")) return;
        if (!isVerticalScrollContainer(el)) return;
        const rect = el.getBoundingClientRect();
        if (rect.width * rect.height < innerWidth * innerHeight * 0.25) return;
        const barTop = status ? status.root.getBoundingClientRect().top : innerHeight - 30;
        if (rect.bottom <= barTop + 1) return;
        const base = parseFloat(getComputedStyle(el).paddingBottom) || 0;
        el.style.setProperty("--elytra-clearance-base", `${base}px`);
        el.classList.add("elytra-scroll-clearance");
    }

    function refreshScrollClearance(): void {
        if (!document.body) return;
        const points: Array<[number, number]> = [[innerWidth / 2, innerHeight / 2]];
        if (lastPointer && lastPointer.x >= 0 && lastPointer.y >= 0 && lastPointer.x < innerWidth && lastPointer.y < innerHeight) {
            points.unshift([lastPointer.x, lastPointer.y]);
        }
        for (const [x, y] of points) {
            let node = deepElementFromPoint(x, y);
            while (node && node !== document.documentElement) {
                ensureScrollClearance(node);
                node = parentAcrossShadow(node);
            }
        }
    }

    function scrollByOffset(left: number, top: number): void {
        const target = scrollTarget(top !== 0 ? "y" : "x");
        if (top !== 0) ensureScrollClearance(target);
        if (target === (document.scrollingElement ?? document.documentElement)) {
            window.scrollBy(left, top);
            return;
        }
        target.scrollLeft += left;
        target.scrollTop += top;
    }

    function scrollToTop(): void {
        const target = scrollTarget("y");
        ensureScrollClearance(target);
        if (target === (document.scrollingElement ?? document.documentElement)) {
            window.scrollTo(0, 0);
            return;
        }
        target.scrollTop = 0;
    }

    function scrollToBottom(): void {
        const target = scrollTarget("y");
        ensureScrollClearance(target);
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

    function clearSelectionState(removeNative = true): void {
        selectState = null;
        selectionEnds = null;
        selectionLineRange = null;
        selectionSiblings = null;
        hideModalInfo();
        try {
            CSS.highlights?.delete(SELECTION_HIGHLIGHT);
        } catch {}
        if (removeNative) {
            try {
                window.getSelection()?.removeAllRanges();
            } catch {}
        }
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
        hideCompletionMenu();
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
            if (hintState) removeHints();
            if (findState) removeFind();
            clearSelectionState();
            closeCommandPrompt();
            closeHelp();
        }
    }

    function currentMode(): Mode {
        if (!isActive()) return "off";
        if (helpOverlay) return "help";
        if (commandPrompt) return "command";
        if (hintState) return "hint";
        if (selectState) return "select";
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
        const text = selectState?.text ?? window.getSelection()?.toString() ?? "";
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
        if (hintState) removeHints();
        if (findState) removeFind();
        clearSelectionState();
        closeCommandPrompt();
        closeHelp();
        refreshStatus();
    }

    function setIgnoredOverride(next: boolean): void {
        ignoredOverride = next;
        clearPrefix();
        if (hintState) removeHints();
        if (findState) removeFind();
        clearSelectionState();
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
        if (status) return;
        const rootElement = document.documentElement;
        if (!rootElement) return;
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
            else openFind();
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
            if (findState && findState.matches.length > 0) {
                jumpFind(1);
                return;
            }
            openFind();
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
        } else if (mode === "find" && findState) {
            const state = findState;
            const total = state.matches.length;
            const position = total === 0 ? "0/0" : `${state.active >= 0 ? state.active + 1 : 0}/${total}`;
            info = `find ${position}`;
            if (!state.open) {
                const prefix = state.direction < 0 ? "?" : "/";
                if (state.query) info += ` · ${prefix}${state.query}`;
            }
        } else if (mode === "select" && selectState) {
            const rangeLabel = selectState.ranges.length > 1 ? `${selectState.ranges.length} ranges · ` : "";
            info = `selected ${rangeLabel}${selectState.text.length} chars`;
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

    function collectHintTargets(selector = HINT_SELECTOR): HTMLElement[] {
        const visible: HTMLElement[] = [];
        for (const el of queryAllDeep<HTMLElement>(selector)) {
            if (el.closest("#elytra-hint-layer, #elytra-status, #elytra-find, #elytra-command, #elytra-help")) continue;
            if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") continue;
            if (!isVisible(el)) continue;
            const rect = el.getBoundingClientRect();
            if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) continue;
            visible.push(el);
        }
        return visible.filter(el => !visible.some(other => other !== el && withinRoot(other, el)));
    }

    function isChromeElement(el: Element): boolean {
        return Boolean(el.closest(CHROME_SELECTOR));
    }

    function intersectsViewport(rect: DOMRect): boolean {
        return rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
    }

    function withinRoot(el: Element, root: Element): boolean {
        if (el === root || root.contains(el)) return true;
        let node: Node | null = el.getRootNode();
        while (node instanceof ShadowRoot) {
            node = node.host;
            if (node === root || root.contains(node)) return true;
            node = node.getRootNode();
        }
        return false;
    }

    function selectableRoot(): HTMLElement {
        const candidates = queryAllDeep<HTMLElement>("main, [role='main'], article").filter(
            el => !isChromeElement(el) && isVisible(el)
        );
        let best: HTMLElement | null = null;
        let bestLength = 0;
        for (const el of candidates) {
            if (candidates.some(other => other !== el && other.contains(el))) continue;
            const length = (el.textContent ?? "").trim().length;
            if (length > bestLength) {
                best = el;
                bestLength = length;
            }
        }
        return best ?? (document.body ?? document.documentElement);
    }

    function collectSelectableBlocks(): HTMLElement[] {
        const root = selectableRoot();
        const order = new Map<Element, number>();
        let orderIndex = 0;
        for (const scope of collectRoots()) {
            for (const el of scope.querySelectorAll("*")) order.set(el, orderIndex++);
        }
        const explicit: HTMLElement[] = [];
        for (const el of queryAllDeep<HTMLElement>(BLOCK_SELECTOR)) {
            if (!withinRoot(el, root)) continue;
            if (isChromeElement(el) || !isVisible(el)) continue;
            if (!(el.textContent ?? "").trim()) continue;
            if (!intersectsViewport(el.getBoundingClientRect())) continue;
            explicit.push(el);
        }

        // Repeated sibling cards/rows (comments, file rows, diff blocks) become one selectable block.
        const repeated: HTMLElement[] = [];
        for (const parent of queryAllDeep<HTMLElement>("div, section, ul, ol, tbody, main, article, [role='list']")) {
            if (!withinRoot(parent, root) || isChromeElement(parent) || !isVisible(parent)) continue;
            const groups = new Map<string, HTMLElement[]>();
            for (const child of Array.from(parent.children)) {
                if (!(child instanceof HTMLElement) || isChromeElement(child) || !isVisible(child)) continue;
                const className = typeof child.className === "string" ? child.className.trim() : "";
                if (!className && child.tagName !== "LI" && child.tagName !== "TR") continue;
                const key = `${child.tagName}|${className}`;
                const group = groups.get(key);
                if (group) group.push(child);
                else groups.set(key, [child]);
            }
            for (const group of groups.values()) {
                if (group.length < 3) continue;
                const visibleGroup = group.filter(
                    child =>
                        (child.textContent ?? "").trim().length >= 8 &&
                        intersectsViewport(child.getBoundingClientRect())
                );
                if (visibleGroup.length === 0) continue;
                repeated.push(...visibleGroup);
            }
        }

        const explicitBlocks = explicit.filter(
            el => !repeated.some(block => block !== el && block.contains(el))
        );
        const genericBlocks: HTMLElement[] = [];
        for (const el of queryAllDeep<HTMLElement>("div, span, label, a, summary, strong, em, small, b, i, time")) {
            if (!withinRoot(el, root) || isChromeElement(el) || !isVisible(el)) continue;
            if (!intersectsViewport(el.getBoundingClientRect())) continue;
            if ((el.textContent ?? "").trim().length < 8) continue;
            if (getComputedStyle(el).display === "inline") continue;
            if (repeated.some(block => block === el || block.contains(el))) continue;
            if (explicitBlocks.some(block => block === el || block.contains(el))) continue;
            let insideBlock = false;
            for (let parent = parentAcrossShadow(el); parent && parent !== root; parent = parentAcrossShadow(parent)) {
                if (parent.matches(BLOCK_SELECTOR)) {
                    insideBlock = true;
                    break;
                }
            }
            if (insideBlock) continue;
            if (
                Array.from(el.children).some(
                    child =>
                        child instanceof HTMLElement &&
                        (child.textContent ?? "").trim().length > 0 &&
                        getComputedStyle(child).display !== "inline"
                )
            ) {
                continue;
            }
            genericBlocks.push(el);
        }

        const all = new Set<HTMLElement>([...repeated, ...explicitBlocks, ...genericBlocks]);
        return Array.from(all)
            .filter(el => !Array.from(all).some(other => other !== el && el.contains(other)))
            .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    }

    function linkHref(el: HTMLElement): string | null {
        const anchor = (el.matches("a[href]") ? el : el.closest("a[href]")) as HTMLAnchorElement | null;
        if (anchor?.href) return anchor.href;
        const raw = el.getAttribute("href");
        if (!raw) return null;
        try {
            return new URL(raw, location.href).href;
        } catch {
            return null;
        }
    }

    function linkLabel(el: HTMLElement): string {
        return (el.textContent ?? "").replace(/\s+/g, " ").trim() || linkHref(el) || "";
    }

    function selectionLink(el: HTMLElement): HTMLElement | null {
        if (el.matches(LINK_SELECTOR)) return el;
        const links = Array.from(el.querySelectorAll<HTMLElement>(LINK_SELECTOR));
        return links.length === 1 ? links[0] : null;
    }

    function linkForRange(range: Range): HTMLElement | null {
        const container = range.startContainer;
        const el = (container instanceof Element ? container : container.parentElement) ?? null;
        const direct = (el?.closest(LINK_SELECTOR) as HTMLElement | null) ?? null;
        if (direct) return direct;
        if (range.commonAncestorContainer instanceof Element) {
            return selectionLink(range.commonAncestorContainer as HTMLElement);
        }
        return null;
    }

    function elementForRange(range: Range): HTMLElement {
        const container = range.startContainer;
        const start = (container instanceof Element ? container : container.parentElement) ?? document.body;
        return (
            (start.closest(`${BLOCK_SELECTOR}, ${SEMANTIC_CONTAINER_SELECTOR}`) as HTMLElement | null) ??
            (document.body ?? document.documentElement)
        );
    }

    function setSelectionRanges(ranges: Range[], el: HTMLElement, link: HTMLElement | null = null): void {
        if (ranges.length === 0) {
            flashStatusNote("no matches");
            return;
        }
        const entries: SelectionRange[] = ranges.map(range => ({
            range,
            text: range.toString(),
            link: link ?? linkForRange(range),
        }));
        selectionEnds = null;
        selectionLineRange = null;
        selectionSiblings = null;
        const primary = entries[0];
        selectState = {
            ranges: entries,
            active: 0,
            el,
            range: primary.range,
            text: entries.map(entry => entry.text).join("\n"),
            link: primary.link,
        };
        try {
            CSS.highlights?.delete(SELECTION_HIGHLIGHT);
            CSS.highlights?.set(SELECTION_HIGHLIGHT, new Highlight(...ranges));
        } catch {}
        try {
            const selection = window.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(primary.range);
        } catch {
            flashStatusNote("selection unsupported");
            return;
        }
        refreshStatus();
    }

    function selectBlock(el: HTMLElement): void {
        clearFlashNote();
        const range = document.createRange();
        range.selectNodeContents(el);
        setSelectionRanges([range], el, selectionLink(el));
    }

    function blockIndexAtPoint(x: number, y: number, blocks: HTMLElement[]): number {
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return -1;
        if (deepElementFromPoint(x, y)?.closest(CHROME_SELECTOR)) return -1;
        return blocks.findIndex(block => {
            const rect = block.getBoundingClientRect();
            return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
        });
    }

    function selectWholePage(): void {
        const root = selectableRoot();
        const range = document.createRange();
        range.selectNodeContents(root);
        setSelectionRanges([range], root, selectionLink(root));
    }

    function enterSelectionMode(): void {
        refreshAccessState();
        if (!isActive()) return;
        clearFlashNote();
        clearPrefix();
        if (hintState) removeHints();
        if (findState) removeFind();
        closeCommandPrompt();
        closeHelp();
        const selection = window.getSelection();
        if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
            clearSelectionState(false);
            const range = selection.getRangeAt(0).cloneRange();
            setSelectionRanges([range], elementForRange(range));
            return;
        }
        clearSelectionState();
        const blocks = collectSelectableBlocks();
        if (blocks.length === 0) {
            flashStatusNote("no selectable block");
            return;
        }
        let index = lastPointer ? blockIndexAtPoint(lastPointer.x, lastPointer.y, blocks) : -1;
        if (index < 0) {
            const centerY = innerHeight / 2;
            index = blocks.findIndex(el => {
                const rect = el.getBoundingClientRect();
                return rect.top <= centerY && rect.bottom >= centerY;
            });
        }
        if (index < 0) index = blocks.findIndex(el => el.getBoundingClientRect().top >= 0);
        if (index < 0) index = 0;
        selectBlock(blocks[index]);
    }

    function shrinkSelection(): void {
        const current = selectState;
        if (!current) return;
        const scope = current.el;
        const candidates = collectSelectableBlocks().filter(el => el !== scope && scope.contains(el));
        if (candidates.length === 0) {
            flashStatusNote("at smallest block");
            return;
        }
        const centerY = innerHeight / 2;
        const target =
            candidates.find(el => {
                const rect = el.getBoundingClientRect();
                return rect.top <= centerY && rect.bottom >= centerY;
            }) ?? candidates[0];
        selectBlock(target);
    }

    function expandSelection(): void {
        const current = selectState;
        if (!current) return;
        let parent = parentAcrossShadow(current.el);
        const parentSelector = `${BLOCK_SELECTOR}, ${SEMANTIC_CONTAINER_SELECTOR}`;
        while (parent && !parent.matches(parentSelector)) parent = parentAcrossShadow(parent);
        if (!(parent instanceof HTMLElement) || parent === document.body || parent === document.documentElement) {
            flashStatusNote("at top block");
            return;
        }
        selectBlock(parent);
    }

    interface RangeTextPart {
        node: Text;
        start: number;
        end: number;
        offset: number;
    }

    function rangeTextParts(range: Range): { parts: RangeTextPart[]; total: number } {
        const parts: RangeTextPart[] = [];
        let total = 0;
        const roots: Node[] = [document.body ?? document.documentElement];
        for (const shadowRoot of collectRoots().slice(1)) roots.push(shadowRoot);
        for (const root of roots) {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            let current = walker.nextNode() as Text | null;
            while (current) {
                const node = current;
                current = walker.nextNode() as Text | null;
                let inRange = false;
                try {
                    inRange = range.intersectsNode(node);
                } catch {}
                if (!inRange) continue;
                const start = node === range.startContainer ? range.startOffset : 0;
                const end = node === range.endContainer ? range.endOffset : (node.nodeValue ?? "").length;
                if (end <= start) continue;
                parts.push({ node, start, end, offset: total });
                total += end - start;
            }
        }
        return { parts, total };
    }

    function rangeFromTextOffsets(parts: RangeTextPart[], from: number, to: number): Range | null {
        if (from >= to) return null;
        let startPart: RangeTextPart | null = null;
        let endPart: RangeTextPart | null = null;
        for (const part of parts) {
            const length = part.end - part.start;
            if (!startPart && from >= part.offset && from < part.offset + length) startPart = part;
            if (to > part.offset && to <= part.offset + length) {
                endPart = part;
                break;
            }
        }
        if (!startPart || !endPart) return null;
        const range = document.createRange();
        range.setStart(startPart.node, startPart.start + (from - startPart.offset));
        range.setEnd(endPart.node, endPart.start + (to - endPart.offset));
        return range;
    }

    interface SelectionTextPart {
        node: Text;
        offset: number;
        length: number;
    }

    function selectionTextParts(root: HTMLElement): { parts: SelectionTextPart[]; total: number } {
        const parts: SelectionTextPart[] = [];
        let total = 0;
        const hiddenCache = new WeakMap<Element, boolean>();
        for (const scope of collectRoots()) {
            const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
            let current = walker.nextNode() as Text | null;
            while (current) {
                const node = current;
                current = walker.nextNode() as Text | null;
                const parent = node.parentElement;
                if (!parent || !withinRoot(parent, root)) continue;
                if (parent.closest(CHROME_SELECTOR) || parent.closest(FIND_EXCLUDED_SELECTOR)) continue;
                if (!isTextNodeVisible(node, hiddenCache)) continue;
                const length = (node.nodeValue ?? "").length;
                if (length === 0) continue;
                parts.push({ node, offset: total, length });
                total += length;
            }
        }
        return { parts, total };
    }

    function rangeOffsetsInParts(
        range: Range,
        parts: SelectionTextPart[]
    ): { start: number; end: number } | null {
        let start = -1;
        let end = -1;
        for (const part of parts) {
            let intersects = false;
            try {
                intersects = range.intersectsNode(part.node);
            } catch {}
            if (!intersects) continue;
            const from = part.node === range.startContainer ? Math.max(0, Math.min(range.startOffset, part.length)) : 0;
            const to =
                part.node === range.endContainer ? Math.max(0, Math.min(range.endOffset, part.length)) : part.length;
            if (to <= from) continue;
            if (start < 0) start = part.offset + from;
            end = part.offset + to;
        }
        return start >= 0 && end > start ? { start, end } : null;
    }

    function rangeFromLinear(
        parts: SelectionTextPart[],
        total: number,
        from: number,
        to: number
    ): Range | null {
        const start = Math.max(0, Math.min(Math.min(from, to), total));
        const end = Math.max(0, Math.min(Math.max(from, to), total));
        if (start >= end) return null;
        const startPart = parts.find(part => start >= part.offset && start < part.offset + part.length);
        let endPart: SelectionTextPart | null = null;
        for (const part of parts) {
            if (end > part.offset && end <= part.offset + part.length) {
                endPart = part;
                break;
            }
        }
        if (!startPart || !endPart) return null;
        const range = document.createRange();
        range.setStart(startPart.node, start - startPart.offset);
        range.setEnd(endPart.node, end - endPart.offset);
        return range;
    }

    function caretRectAt(parts: SelectionTextPart[], total: number, offset: number): DOMRect | null {
        if (total === 0) return null;
        const index = Math.max(0, Math.min(offset, total));
        const start = index > 0 ? index - 1 : 0;
        const end = index > 0 ? index : Math.min(1, total);
        const range = rangeFromLinear(parts, total, start, end);
        if (!range) return null;
        const rect = range.getBoundingClientRect();
        return rect.width > 0 || rect.height > 0 ? rect : null;
    }

    function visualLineOffset(
        parts: SelectionTextPart[],
        total: number,
        offset: number,
        direction: 1 | -1
    ): number | null {
        const doc = document as Document & {
            caretPositionFromPoint?: (
                x: number,
                y: number
            ) => { offsetNode?: Node | null; offset?: number } | null;
        };
        if (typeof doc.caretPositionFromPoint !== "function") return null;
        const rect = caretRectAt(parts, total, offset);
        if (!rect) return null;
        const currentTop = rect.top;
        const currentX = offset > 0 ? rect.right - 1 : rect.left + 1;
        const fragments: Array<{ left: number; right: number; top: number; bottom: number }> = [];
        for (const part of parts) {
            const range = document.createRange();
            range.selectNodeContents(part.node);
            for (const lineRect of range.getClientRects()) {
                if (lineRect.width < 1 || lineRect.height < 1) continue;
                fragments.push({
                    left: lineRect.left,
                    right: lineRect.right,
                    top: lineRect.top,
                    bottom: lineRect.bottom,
                });
            }
        }
        const lineTolerance = Math.max(2, rect.height * 0.5);
        let best: { left: number; right: number; top: number; bottom: number } | null = null;
        let bestVertical = Infinity;
        let bestHorizontal = Infinity;
        for (const fragment of fragments) {
            const delta = direction > 0 ? fragment.top - currentTop : currentTop - fragment.top;
            if (delta <= lineTolerance) continue;
            const x = Math.max(fragment.left + 1, Math.min(currentX, fragment.right - 1));
            const horizontal = Math.abs(x - currentX);
            if (delta < bestVertical - 2) {
                best = fragment;
                bestVertical = delta;
                bestHorizontal = horizontal;
            } else if (Math.abs(delta - bestVertical) <= 2 && horizontal < bestHorizontal) {
                best = fragment;
                bestVertical = Math.min(bestVertical, delta);
                bestHorizontal = horizontal;
            }
        }
        if (!best) return null;
        const centerY = (best.top + best.bottom) / 2;
        const candidates = [
            Math.max(best.left + 1, Math.min(currentX, best.right - 1)),
            best.left + 1,
            best.right - 1,
            (best.left + best.right) / 2,
        ];
        for (const x of candidates) {
            const position = doc.caretPositionFromPoint(x, centerY);
            if (!position?.offsetNode || position.offsetNode.nodeType !== Node.TEXT_NODE) continue;
            const node = position.offsetNode as Text;
            const part = parts.find(item => item.node === node);
            if (!part) continue;
            const local = Math.max(0, Math.min(position.offset ?? 0, part.length));
            return part.offset + local;
        }
        return null;
    }

    function selectionEditingState(): {
        current: SelectionState;
        parts: SelectionTextPart[];
        total: number;
        anchor: number;
        focus: number;
    } | null {
        const current = selectState;
        if (!current) return null;
        const candidate = selectableRoot();
        const root = withinRoot(current.el, candidate) ? candidate : (document.body ?? document.documentElement);
        const { parts, total } = selectionTextParts(root);
        if (total === 0) return null;
        if (!selectionEnds) {
            const offsets = rangeOffsetsInParts(current.range, parts);
            if (!offsets) return null;
            selectionEnds = { anchor: offsets.start, focus: offsets.end };
        }
        const ends = selectionEnds;
        const anchor = Math.max(0, Math.min(ends.anchor, total));
        const focus = Math.max(0, Math.min(ends.focus, total));
        return { current, parts, total, anchor, focus };
    }

    function moveSelectionEnd(direction: "left" | "right" | "up" | "down"): void {
        const state = selectionEditingState();
        if (!state) return;
        let focus = state.focus;
        if (direction === "left") focus = Math.max(0, focus - 1);
        else if (direction === "right") focus = Math.min(state.total, focus + 1);
        else {
            const moved = visualLineOffset(state.parts, state.total, focus, direction === "down" ? 1 : -1);
            if (moved === null) {
                flashStatusNote(direction === "down" ? "no line below" : "no line above");
                return;
            }
            focus = moved;
        }
        if (focus === state.focus) return;
        if (focus === state.anchor) {
            clearSelectionState();
            refreshStatus();
            return;
        }
        const range = rangeFromLinear(state.parts, state.total, state.anchor, focus);
        if (!range) return;
        const caret = caretRectAt(state.parts, state.total, focus);
        const anchor = state.anchor;
        setSelectionRanges([range], elementForRange(range));
        selectionEnds = { anchor, focus };
        if (caret) {
            if (caret.bottom > innerHeight - 40) scrollByOffset(0, caret.bottom - (innerHeight - 40));
            else if (caret.top < 0) scrollByOffset(0, caret.top - 20);
        }
        refreshStatus();
    }

    interface SelectionLineFragment {
        left: number;
        right: number;
        top: number;
        bottom: number;
        start: number;
        end: number;
    }

    function caretPointAt(x: number, y: number): { node: Text; offset: number } | null {
        const doc = document as Document & {
            caretPositionFromPoint?: (
                x: number,
                y: number
            ) => { offsetNode?: Node | null; offset?: number } | null;
        };
        if (typeof doc.caretPositionFromPoint !== "function") return null;
        const position = doc.caretPositionFromPoint(x, y);
        if (!position?.offsetNode || position.offsetNode.nodeType !== Node.TEXT_NODE) return null;
        return { node: position.offsetNode as Text, offset: position.offset ?? 0 };
    }

    function textLineFragments(parts: SelectionTextPart[]): SelectionLineFragment[] {
        const fragments: SelectionLineFragment[] = [];
        for (const part of parts) {
            const range = document.createRange();
            range.selectNodeContents(part.node);
            const rects = Array.from(range.getClientRects()).filter(rect => rect.width >= 1 && rect.height >= 1);
            if (rects.length === 0) continue;
            if (rects.length === 1) {
                const rect = rects[0];
                fragments.push({
                    left: rect.left,
                    right: rect.right,
                    top: rect.top,
                    bottom: rect.bottom,
                    start: part.offset,
                    end: part.offset + part.length,
                });
                continue;
            }
            let previousEnd = part.offset;
            for (const rect of rects) {
                const midY = (rect.top + rect.bottom) / 2;
                const startPos = caretPointAt(rect.left + 1, midY);
                const endPos = caretPointAt(Math.max(rect.left + 1, rect.right - 1), midY);
                let start =
                    startPos?.node === part.node
                        ? part.offset + Math.max(0, Math.min(startPos.offset, part.length))
                        : previousEnd;
                let end =
                    endPos?.node === part.node
                        ? part.offset + Math.max(0, Math.min(endPos.offset + 1, part.length))
                        : part.offset + part.length;
                start = Math.max(previousEnd, Math.min(start, part.offset + part.length));
                end = Math.max(start + 1, Math.min(end, part.offset + part.length));
                if (start >= part.offset + part.length) break;
                fragments.push({
                    left: rect.left,
                    right: rect.right,
                    top: rect.top,
                    bottom: rect.bottom,
                    start,
                    end,
                });
                previousEnd = end;
            }
        }
        return fragments;
    }

    function combineLineFragments(fragments: SelectionLineFragment[]): SelectionLineFragment | null {
        if (fragments.length === 0) return null;
        let left = Infinity;
        let right = -Infinity;
        let top = Infinity;
        let bottom = -Infinity;
        let start = Infinity;
        let end = -Infinity;
        for (const fragment of fragments) {
            left = Math.min(left, fragment.left);
            right = Math.max(right, fragment.right);
            top = Math.min(top, fragment.top);
            bottom = Math.max(bottom, fragment.bottom);
            start = Math.min(start, fragment.start);
            end = Math.max(end, fragment.end);
        }
        return { left, right, top, bottom, start, end };
    }

    function visualLineAt(parts: SelectionTextPart[], total: number, offset: number): SelectionLineFragment | null {
        const rect = caretRectAt(parts, total, offset);
        if (!rect) return null;
        const fragments = textLineFragments(parts);
        const onLine = fragments.filter(
            fragment => fragment.bottom > rect.top + 1 && fragment.top < rect.bottom - 1
        );
        return combineLineFragments(onLine);
    }

    function adjacentVisualLine(
        parts: SelectionTextPart[],
        line: SelectionLineFragment,
        direction: 1 | -1
    ): SelectionLineFragment | null {
        const fragments = textLineFragments(parts);
        const tolerance = Math.max(2, (line.bottom - line.top) * 0.5);
        let bestDelta: number | null = null;
        for (const fragment of fragments) {
            const delta = direction > 0 ? fragment.top - line.top : line.top - fragment.top;
            if (delta <= tolerance) continue;
            if (bestDelta === null || delta < bestDelta - 2) bestDelta = delta;
        }
        if (bestDelta === null) return null;
        const same = fragments.filter(fragment => {
            const delta = direction > 0 ? fragment.top - line.top : line.top - fragment.top;
            return Math.abs(delta - bestDelta!) <= 2;
        });
        return combineLineFragments(same);
    }

    function applySelectionRange(
        range: Range,
        anchor: number,
        focus: number,
        lineRange: { start: number; end: number } | null = null
    ): void {
        const el = elementForRange(range);
        setSelectionRanges([range], el);
        selectionEnds = { anchor, focus };
        selectionLineRange = lineRange;
        const partsInfo = selectionEditingState();
        const caret = partsInfo ? caretRectAt(partsInfo.parts, partsInfo.total, focus) : null;
        if (caret) {
            if (caret.bottom > innerHeight - 40) scrollByOffset(0, caret.bottom - (innerHeight - 40));
            else if (caret.top < 0) scrollByOffset(0, caret.top - 20);
        }
        refreshStatus();
    }

    function selectCurrentLine(): void {
        const state = selectionEditingState();
        if (!state) return;
        const { parts, total, anchor, focus } = state;
        const rangeStart = Math.min(anchor, focus);
        const rangeEnd = Math.max(anchor, focus);
        const focusLine = visualLineAt(parts, total, focus);
        if (!focusLine) {
            flashStatusNote("no line");
            return;
        }
        let targetStart: number;
        let targetEnd: number;
        if (
            selectionLineRange &&
            selectionLineRange.start === rangeStart &&
            selectionLineRange.end === rangeEnd
        ) {
            const lastLine = visualLineAt(parts, total, Math.max(0, rangeEnd - 1)) ?? focusLine;
            const next = adjacentVisualLine(parts, lastLine, 1);
            if (!next) {
                flashStatusNote("at last line");
                return;
            }
            targetStart = selectionLineRange.start;
            targetEnd = next.end;
        } else {
            targetStart = focusLine.start;
            targetEnd = focusLine.end;
        }
        const range = rangeFromLinear(parts, total, targetStart, targetEnd);
        if (!range) return;
        applySelectionRange(range, targetStart, targetEnd, { start: targetStart, end: targetEnd });
    }

    function selectLineAtPointer(): void {
        const state = selectionEditingState();
        if (!state) return;
        const { parts, total } = state;
        let offset: number | null = null;
        if (lastPointer && lastPointer.x >= 0 && lastPointer.y >= 0 && lastPointer.x < innerWidth && lastPointer.y < innerHeight) {
            const point = caretPointAt(lastPointer.x, lastPointer.y);
            if (point) {
                const part = parts.find(item => item.node === point.node);
                if (part) offset = part.offset + Math.max(0, Math.min(point.offset, part.length));
            }
        }
        const probe = offset ?? state.anchor;
        const line = visualLineAt(parts, total, probe);
        if (!line) {
            selectCurrentLine();
            return;
        }
        const range = rangeFromLinear(parts, total, line.start, line.end);
        if (!range) return;
        applySelectionRange(range, line.start, line.end, { start: line.start, end: line.end });
    }

    function startLineSelection(): void {
        enterSelectionMode();
        if (selectState) selectLineAtPointer();
    }

    function extendToLineBounds(): void {
        const state = selectionEditingState();
        if (!state) return;
        const { parts, total, anchor, focus } = state;
        const startLine = visualLineAt(parts, total, anchor);
        const endLine = visualLineAt(parts, total, focus);
        if (!startLine || !endLine) {
            flashStatusNote("no line");
            return;
        }
        const start = Math.min(startLine.start, endLine.start);
        const end = Math.max(startLine.end, endLine.end);
        if (end <= start) return;
        const range = rangeFromLinear(parts, total, start, end);
        if (!range) return;
        applySelectionRange(range, start, end, { start, end });
    }

    function shrinkToLineBounds(): void {
        const state = selectionEditingState();
        if (!state) return;
        const { parts, total, focus } = state;
        const line = visualLineAt(parts, total, focus);
        if (!line) {
            flashStatusNote("no line");
            return;
        }
        const range = rangeFromLinear(parts, total, line.start, line.end);
        if (!range) return;
        applySelectionRange(range, line.start, line.end, { start: line.start, end: line.end });
    }

    function siblingBlockContext(): {
        parent: HTMLElement;
        blocks: HTMLElement[];
        index: number;
    } | null {
        const current = selectState;
        if (!current) return null;
        const visibleBlocks = collectSelectableBlocks();
        const target = current.el;
        let index = visibleBlocks.indexOf(target);
        if (index < 0) index = visibleBlocks.findIndex(el => el === target || el.contains(target) || target.contains(el));
        if (index < 0) return null;
        const reference = visibleBlocks[index];
        const parent = parentAcrossShadow(reference);
        if (!(parent instanceof HTMLElement)) return null;
        const className = typeof reference.className === "string" ? reference.className.trim() : "";
        let blocks: HTMLElement[] = [];
        if (className) {
            blocks = Array.from(parent.children).filter(
                (child): child is HTMLElement =>
                    child instanceof HTMLElement &&
                    child.tagName === reference.tagName &&
                    typeof child.className === "string" &&
                    child.className.trim() === className &&
                    !isChromeElement(child) &&
                    (child.textContent ?? "").trim().length > 0
            );
        }
        if (blocks.length < 2 || !blocks.includes(reference)) {
            blocks = visibleBlocks.filter(el => parentAcrossShadow(el) === parent);
        }
        index = blocks.indexOf(reference);
        if (index < 0) return null;
        return { parent, blocks, index };
    }

    function selectSiblingRange(parent: HTMLElement, blocks: HTMLElement[], startIndex: number, endIndex: number): void {
        if (blocks.length === 0) return;
        const start = Math.max(0, Math.min(startIndex, endIndex, blocks.length - 1));
        const end = Math.min(blocks.length - 1, Math.max(startIndex, endIndex));
        const first = blocks[start];
        const last = blocks[end];
        if (!first || !last) return;
        const range = document.createRange();
        if (first === last) range.selectNodeContents(first);
        else {
            range.setStart(first, 0);
            range.setEnd(last, last.childNodes.length);
        }
        setSelectionRanges([range], parent, null);
        selectionSiblings = { parent, blocks, start, end };
        const rect = last.getBoundingClientRect();
        if (rect.bottom > innerHeight - 40) scrollByOffset(0, rect.bottom - (innerHeight - 40));
        else if (rect.top < 0) scrollByOffset(0, rect.top - 20);
        refreshStatus();
    }

    function growSelectionSibling(direction: -1 | 1): void {
        if (selectionSiblings && selectionSiblings.parent.isConnected) {
            const { parent, blocks, start, end } = selectionSiblings;
            const nextStart = direction < 0 ? start - 1 : start;
            const nextEnd = direction > 0 ? end + 1 : end;
            if (nextStart < 0 || nextEnd >= blocks.length) {
                flashStatusNote(direction < 0 ? "at first sibling" : "at last sibling");
                return;
            }
            selectSiblingRange(parent, blocks, nextStart, nextEnd);
            return;
        }
        const context = siblingBlockContext();
        if (!context) {
            flashStatusNote("no sibling blocks");
            return;
        }
        const start = direction < 0 ? context.index - 1 : context.index;
        const end = direction > 0 ? context.index + 1 : context.index;
        if (start < 0 || end >= context.blocks.length) {
            flashStatusNote(direction < 0 ? "at first sibling" : "at last sibling");
            return;
        }
        selectSiblingRange(context.parent, context.blocks, start, end);
    }

    function moveSelectionSibling(direction: -1 | 1): void {
        if (selectionSiblings && selectionSiblings.parent.isConnected) {
            const { parent, blocks, start, end } = selectionSiblings;
            const span = end - start;
            const nextStart = start + direction;
            const nextEnd = nextStart + span;
            if (nextStart < 0 || nextEnd >= blocks.length) {
                flashStatusNote(direction < 0 ? "at first sibling" : "at last sibling");
                return;
            }
            selectSiblingRange(parent, blocks, nextStart, nextEnd);
            return;
        }
        const context = siblingBlockContext();
        if (!context) {
            flashStatusNote("no sibling blocks");
            return;
        }
        const next = context.index + direction;
        if (next < 0 || next >= context.blocks.length) {
            flashStatusNote(direction < 0 ? "at first sibling" : "at last sibling");
            return;
        }
        selectSiblingRange(context.parent, context.blocks, next, next);
    }

    function selectAllSiblings(): void {
        const context = selectionSiblings
            ? { parent: selectionSiblings.parent, blocks: selectionSiblings.blocks, index: selectionSiblings.start }
            : siblingBlockContext();
        if (!context || context.blocks.length < 2) {
            flashStatusNote("no sibling blocks");
            return;
        }
        selectSiblingRange(context.parent, context.blocks, 0, context.blocks.length - 1);
    }

    function applySelectionRegex(pattern: string, mode: "select" | "split"): void {
        if (!selectState) {
            flashStatusNote("no selection");
            return;
        }
        if (!pattern.trim()) {
            flashStatusNote("empty regex");
            return;
        }
        let regex: RegExp;
        try {
            regex = new RegExp(pattern, "g");
        } catch {
            flashStatusNote("invalid regex");
            return;
        }
        const ranges: Range[] = [];
        for (const source of selectState.ranges) {
            const { parts, total } = rangeTextParts(source.range);
            if (total === 0) continue;
            const text = parts.map(part => (part.node.nodeValue ?? "").slice(part.start, part.end)).join("");
            const matches: Array<{ start: number; end: number }> = [];
            regex.lastIndex = 0;
            let match: RegExpExecArray | null;
            while ((match = regex.exec(text)) !== null) {
                if (match[0].length === 0) {
                    regex.lastIndex += 1;
                    continue;
                }
                matches.push({ start: match.index, end: match.index + match[0].length });
                if (matches.length >= MAX_FIND_MATCHES) break;
            }
            if (matches.length === 0) continue;
            if (mode === "select") {
                for (const item of matches) {
                    const range = rangeFromTextOffsets(parts, item.start, item.end);
                    if (range) ranges.push(range);
                }
            } else {
                let cursor = 0;
                for (const item of matches) {
                    if (item.start > cursor) {
                        const gap = rangeFromTextOffsets(parts, cursor, item.start);
                        if (gap) ranges.push(gap);
                    }
                    cursor = item.end;
                }
                if (cursor < total) {
                    const gap = rangeFromTextOffsets(parts, cursor, total);
                    if (gap) ranges.push(gap);
                }
            }
        }
        if (ranges.length === 0) {
            flashStatusNote("no matches");
            return;
        }
        setSelectionRanges(ranges, selectState.el);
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

    function enterHints(action: HintAction): boolean {
        clearFlashNote();
        exitHints();
        clearSelectionState();
        const targets =
            action === "select"
                ? collectSelectableBlocks()
                : action === "yank-url" || action === "yank-markdown"
                  ? collectHintTargets(LINK_SELECTOR)
                  : collectHintTargets(HINT_SELECTOR);
        if (targets.length === 0) {
            flashStatusNote("no targets");
            return false;
        }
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
        hintState = { action, items, buffer: "", layer };
        window.addEventListener("scroll", repositionHints, true);
        window.addEventListener("resize", repositionHints);
        repositionHints();
        return true;
    }

    function activateHint(item: HintItem, action: HintAction): void {
        const el = item.el;
        exitHints();
        if (action === "select") {
            selectBlock(el);
            return;
        }
        if (action === "yank-url" || action === "yank-markdown") {
            const href = linkHref(el);
            if (!href) {
                flashStatusNote("no link");
                return;
            }
            if (action === "yank-url") copyText(href, "copied link");
            else copyText(markdownLink(linkLabel(el), href), "copied markdown link");
            return;
        }
        if (action === "background") {
            const href = linkHref(el);
            if (href && /^(https?|file|ftp):/i.test(href)) {
                browser.runtime
                    .sendMessage({ type: "elytra:openBackgroundTab", url: href })
                    .then(
                        response => {
                            const result = response as { ok?: boolean } | undefined;
                            if (!result?.ok) console.error("elytra: openBackgroundTab failed", response);
                        },
                        (error: unknown) => console.error("elytra: openBackgroundTab failed", error)
                    )
                    .catch(() => {});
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
                activateHint(item, state.action);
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
            const parent = parentAcrossShadow(el);
            if (!hidden && parent) hidden = isHiddenElement(parent, cache);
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
        const roots: Node[] = [document.body ?? document.documentElement];
        for (const shadowRoot of collectRoots().slice(1)) roots.push(shadowRoot);
        const limit = Math.max(0, MAX_FIND_MATCHES - state.matches.length);
        const hiddenCache = new WeakMap<Element, boolean>();
        let candidateMatches = 0;
        for (const root of roots) {
            if (candidateMatches >= limit) break;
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
    }

    function updateFindQuery(query: string): void {
        const state = findState;
        if (!state) return;
        state.query = query;
        clearFindMarks(state);
        if (query.length > 0) wrapFindMatches(state, query);
        updateFindIndex(state);
        if (state.matches.length > 0) {
            setActiveFind(state, state.direction < 0 ? state.matches.length - 1 : 0);
        } else {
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
        bar.append(prefix, input, count);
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
        index.addEventListener("click", event => {
            const state = findState;
            const target = event.target instanceof HTMLElement ? event.target.closest(".elytra-find-tick") : null;
            if (!state || !target) return;
            const tickIndex = state.ticks.indexOf(target as HTMLSpanElement);
            if (tickIndex < 0) return;
            event.preventDefault();
            event.stopPropagation();
            setActiveFind(state, tickIndex);
            refreshStatus();
        });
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
        ensureStatusBar();
        if (status) status.root.insertBefore(bar, status.title);
        else document.documentElement.appendChild(bar);
        document.documentElement.append(index, focus, crosshair, linkBadge);
        findState = {
            open: false,
            query: "",
            direction: 1,
            matches: [],
            active: -1,
            bar,
            prefix,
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

    function openFind(direction: 1 | -1 = 1): void {
        refreshAccessState();
        if (!isActive()) return;
        clearFlashNote();
        clearFindInputTimer();
        closeCommandPrompt();
        clearSelectionState();
        findHeavy = (document.body?.getElementsByTagName("*").length ?? 0) > 1500;
        if (!findState) findEditSnapshot = null;
        else if (!findState.open && findState.matches.length > 0)
            findEditSnapshot = {
                query: findState.query,
                active: findState.active,
                direction: findState.direction,
            };
        const state = ensureFindBar();
        state.open = true;
        state.direction = direction;
        state.prefix.textContent = direction < 0 ? "?" : "/";
        state.bar.classList.remove("elytra-find--hidden");
        setStatusEditing(true);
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
        setStatusEditing(false);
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
        state.direction = snapshot.direction;
        state.prefix.textContent = snapshot.direction < 0 ? "?" : "/";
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
        if (!commandPrompt) setStatusEditing(false);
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

    function alignActiveFind(where: "top" | "center" | "bottom"): void {
        const state = findState;
        const match = state && state.active >= 0 ? state.matches[state.active] : null;
        if (!state || !match) {
            flashStatusNote("no active find");
            return;
        }
        const rect = match.range.getBoundingClientRect();
        const root = document.scrollingElement ?? document.documentElement;
        const target = scrollTarget("y");
        const targetRect = target === root ? { top: 0, bottom: innerHeight } : target.getBoundingClientRect();
        const usableBottom = Math.min(targetRect.bottom, innerHeight - 40);
        const desired =
            where === "top"
                ? targetRect.top + 8
                : where === "bottom"
                  ? usableBottom - rect.height - 8
                  : (targetRect.top + usableBottom - rect.height) / 2;
        scrollByOffset(0, rect.top - desired);
        updateFindFocus(state);
        refreshStatusSoon();
    }

    function searchSelectedText(): void {
        const text = selectState?.text ?? window.getSelection()?.toString() ?? "";
        if (!text.trim()) {
            flashStatusNote("no selection");
            return;
        }
        openFind(1);
        const state = findState;
        if (!state) return;
        state.input.value = text;
        updateFindQuery(text);
        if (state.matches.length > 0) commitFind();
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

    function ensureCompletionEl(): HTMLDivElement {
        if (completionEl && completionEl.isConnected) return completionEl;
        const root = document.createElement("div");
        root.id = "elytra-completion";
        root.className = "elytra-completion elytra-completion--hidden";
        root.setAttribute("aria-hidden", "true");
        const doc = document.createElement("div");
        doc.className = "elytra-completion-doc elytra-completion-doc--hidden";
        const menu = document.createElement("div");
        menu.className = "elytra-completion-menu";
        root.append(doc, menu);
        document.documentElement.appendChild(root);
        completionEl = root;
        completionMenuEl = menu;
        completionDocEl = doc;
        return root;
    }

    function hideCompletionMenu(): void {
        if (completionEl) completionEl.classList.add("elytra-completion--hidden");
    }

    function renderCompletionMenu(prompt: CommandPrompt): void {
        if (
            prompt.kind === "regex" ||
            !prompt.completion ||
            prompt.completion.candidates.length === 0
        ) {
            hideCompletionMenu();
            return;
        }
        ensureCompletionEl();
        if (!completionMenuEl || !completionDocEl || !completionEl) return;
        const state = prompt.completion;
        completionMenuEl.replaceChildren();
        const rows = Math.min(state.candidates.length, 10);
        completionMenuEl.style.gridTemplateRows = `repeat(${rows}, auto)`;
        for (let index = 0; index < state.candidates.length; index++) {
            const candidate = state.candidates[index];
            const item = document.createElement("div");
            item.className = "elytra-completion-item";
            item.classList.toggle("is-selected", index === state.index);
            item.textContent = candidate.label ?? candidate.display;
            completionMenuEl.appendChild(item);
        }
        let active = state.index >= 0 ? state.candidates[state.index] : undefined;
        if (!active && prompt.kind === "command") {
            const token = prompt.input.value.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
            active = state.candidates.find(candidate => candidate.value.toLowerCase() === token);
        }
        if (!active && prompt.kind === "url") active = state.candidates[0];
        const detail = active?.detail?.trim() ?? "";
        completionDocEl.textContent = detail;
        completionDocEl.classList.toggle("elytra-completion-doc--hidden", detail.length === 0);
        completionEl.classList.remove("elytra-completion--hidden");
    }

    function resetCommandCompletion(prompt: CommandPrompt): void {
        if (prompt.kind === "command") {
            const context = commandCompletion(prompt.input.value);
            prompt.completion = context
                ? {
                      start: context.start,
                      end: context.end,
                      candidates: context.candidates,
                      index: -1,
                  }
                : null;
        } else if (prompt.kind === "url") {
            prompt.completion = null;
        }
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
                        updateCommandCompletionHint();
                        renderCompletionMenu(prompt);
                        refreshStatus();
                    },
                    () => {}
                )
                .catch(() => {});
        }, 110);
    }

    function updateCommandCompletionHint(): void {
        const prompt = commandPrompt;
        if (!prompt) return;
        if (prompt.kind === "regex") {
            prompt.hint.textContent = "";
            return;
        }
        if (prompt.completion && prompt.completion.candidates.length > 0) {
            const state = prompt.completion;
            const active = state.candidates[state.index >= 0 ? state.index : 0];
            if (prompt.kind === "url" && state.index < 0) {
                prompt.hint.textContent = `${state.candidates.length} place${state.candidates.length === 1 ? "" : "s"}`;
                return;
            }
            if (prompt.kind === "command" && state.index < 0 && !prompt.input.value.trim()) {
                prompt.hint.textContent = `${state.candidates.length} commands`;
                return;
            }
            if (active) {
                const index = (state.index >= 0 ? state.index : 0) + 1;
                prompt.hint.textContent = `${active.display} ${index}/${state.candidates.length}`;
                return;
            }
        }
        prompt.hint.textContent = "";
    }

    function cycleCommandCompletion(prompt: CommandPrompt, delta: 1 | -1): void {
        if (prompt.kind === "regex") return;
        const state = prompt.completion;
        if (!state || state.candidates.length === 0) return;
        const input = prompt.input;
        const length = state.candidates.length;
        state.index = state.index < 0 ? (delta > 0 ? 0 : length - 1) : (state.index + delta + length) % length;
        const next = state.candidates[state.index];
        input.value = input.value.slice(0, state.start) + next.value + input.value.slice(state.end);
        state.end = state.start + next.value.length;
        try {
            input.setSelectionRange(input.value.length, input.value.length);
        } catch {}
        updateCommandCompletionHint();
        renderCompletionMenu(prompt);
        refreshStatus();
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
        if (hintState) removeHints();
        if (findState) removeFind();
        closeHelp();
        if (kind !== "regex") clearSelectionState();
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
                hideCompletionMenu();
                schedulePlaceSearch(prompt);
            } else {
                renderCompletionMenu(prompt);
            }
            updateCommandCompletionHint();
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
        updateCommandCompletionHint();
        renderCompletionMenu(commandPrompt);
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
                openFind(1);
                if (findState) {
                    findState.input.value = args;
                    updateFindQuery(args);
                }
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
            cycleCommandCompletion(prompt, event.shiftKey ? -1 : 1);
            return;
        }
        if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            consume(event);
            const raw = prompt.input.value;
            const kind = prompt.kind;
            const newTab = prompt.newTab;
            const regexMode = prompt.regexMode;
            closeCommandPrompt();
            if (kind === "regex") applySelectionRegex(raw, regexMode ?? "select");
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
        if (hintState) removeHints();
        if (findState) removeFind();
        closeCommandPrompt();
        clearSelectionState();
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
        if (
            event.key === "Shift" ||
            event.key === "Control" ||
            event.key === "Alt" ||
            event.key === "AltGraph" ||
            event.key === "Meta" ||
            event.key === "CapsLock" ||
            event.key === "NumLock" ||
            event.key === "ScrollLock"
        ) {
            return;
        }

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

        if (commandPrompt && document.activeElement === commandPrompt.input) {
            handleCommandKey(event);
            return;
        }

        if (findState && findState.open && document.activeElement === findState.input) {
            handleFindKey(event);
            return;
        }

        if (hintState) {
            handleHintKey(event);
            return;
        }

        if (helpOverlay) {
            consume(event);
            if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey) {
                closeHelp();
                refreshStatus();
            }
            return;
        }

        // Ladybird may report a shifted letter as its lowercase key with shiftKey set, so normalize both forms.
        const key = event.shiftKey && event.key.length === 1 ? event.key.toUpperCase() : event.key;

        const active = deepActiveElement();
        if (isEditable(active)) {
            if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey) {
                consume(event);
                if (selectState) clearSelectionState();
                (active as HTMLElement).blur();
                refreshStatus();
            }
            return;
        }

        if (selectState) {
            if (event.altKey && !event.ctrlKey && !event.metaKey) {
                const letter = altKeyLetter(event);
                if (letter === "p") {
                    consume(event);
                    moveSelectionSibling(-1);
                    return;
                }
                if (letter === "n") {
                    consume(event);
                    moveSelectionSibling(1);
                    return;
                }
                if (letter === "a") {
                    consume(event);
                    selectAllSiblings();
                    return;
                }
                if (letter === "o") {
                    consume(event);
                    expandSelection();
                    return;
                }
                if (letter === "i") {
                    consume(event);
                    shrinkSelection();
                    return;
                }
                if (letter === "x") {
                    consume(event);
                    shrinkToLineBounds();
                    return;
                }
                consume(event);
                return;
            }
            if (!event.ctrlKey && !event.metaKey) {
                if (key === "Escape" || key === "v") {
                    consume(event);
                    clearSelectionState();
                    refreshStatus();
                    return;
                }
                if (key === "y") {
                    consume(event);
                    copyCurrentSelection();
                    return;
                }
                if (key === "Y") {
                    consume(event);
                    const link = selectState.link;
                    const href = link ? linkHref(link) : null;
                    if (href) copyText(href, "copied link");
                    else flashStatusNote("no link in selection");
                    return;
                }
                if (key === "Enter") {
                    consume(event);
                    const link = selectState.link;
                    clearSelectionState();
                    if (link) {
                        try {
                            link.click();
                        } catch (error) {
                            console.error("elytra: click failed", error);
                        }
                    }
                    refreshStatus();
                    return;
                }
                if (key === "*") {
                    consume(event);
                    searchSelectedText();
                    return;
                }
                if (key === "h" || key === "ArrowLeft") {
                    consume(event);
                    moveSelectionEnd("left");
                    return;
                }
                if (key === "l" || key === "ArrowRight") {
                    consume(event);
                    moveSelectionEnd("right");
                    return;
                }
                if (key === "j" || key === "ArrowDown") {
                    consume(event);
                    moveSelectionEnd("down");
                    return;
                }
                if (key === "k" || key === "ArrowUp") {
                    consume(event);
                    moveSelectionEnd("up");
                    return;
                }
                if (key === "%") {
                    consume(event);
                    selectWholePage();
                    return;
                }
                if (key === "s") {
                    consume(event);
                    openCommandPrompt("regex", false, "select");
                    return;
                }
                if (key === "S") {
                    consume(event);
                    openCommandPrompt("regex", false, "split");
                    return;
                }
                if (key === "i") {
                    consume(event);
                    growSelectionSibling(-1);
                    return;
                }
                if (key === "o") {
                    consume(event);
                    growSelectionSibling(1);
                    return;
                }
                if (key === "x") {
                    consume(event);
                    selectCurrentLine();
                    return;
                }
                if (key === "X") {
                    consume(event);
                    extendToLineBounds();
                    return;
                }
                consume(event);
                return;
            }
        }
        if (selectState) clearSelectionState();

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
        if (key === "/" && !event.shiftKey && !prefix) {
            consume(event);
            openFind(1);
            return;
        }
        if (key === "?" && !prefix) {
            consume(event);
            openFind(-1);
            return;
        }
        if (findState && !findState.open && findState.matches.length > 0) {
            const step = findState.direction < 0 ? -1 : 1;
            if (key === "n" && !event.shiftKey) {
                consume(event);
                jumpFind(step);
                return;
            }
            if (key === "N") {
                consume(event);
                jumpFind(-step);
                return;
            }
        }

        if (prefix === "g") {
            clearPrefix();
            consume(event);
            if (key === "g") {
                lastPosition = captureMark();
                scrollToTop();
                refreshStatusSoon();
                return;
            }
            if (key === "e" && keymap.bottom === "ge") {
                lastPosition = captureMark();
                scrollToBottom();
                refreshStatusSoon();
                return;
            }
            if (key === "i") {
                focusFirstField();
                return;
            }
            if (key === "h") {
                goHome(false);
                return;
            }
            if (key === "H") {
                goHome(true);
                return;
            }
            if (key === "w" && keymap.hintAlias === "gw") {
                enterHints("open");
                return;
            }
            if (key === "t") {
                sendTabAction("next");
                return;
            }
            if (key === "T") {
                sendTabAction("prev");
                return;
            }
            if (key === "0") {
                sendTabAction("first");
                return;
            }
            if (key === "$") {
                sendTabAction("last");
                return;
            }
            if (key === "u") {
                goRelative("up");
                return;
            }
            if (key === "U") {
                goRelative("root");
                return;
            }
            if (key === "?") {
                openHelp();
                return;
            }
            return;
        }

        if (prefix === "y") {
            clearPrefix();
            consume(event);
            if (key === "y") copyPageUrl();
            else if (key === "t") copyPageTitle();
            else if (key === "m") copyPageMarkdown();
            else if (key === "s") copyCurrentSelection();
            else if (key === "f") enterHints("yank-url");
            else if (key === "F") enterHints("yank-markdown");
            return;
        }

        if (prefix === "m") {
            clearPrefix();
            consume(event);
            if (key.length === 1 && /[a-z0-9]/i.test(key)) {
                const mark = key.toLowerCase();
                marks.set(mark, captureMark());
                flashStatusNote(`mark ${mark}`);
            }
            return;
        }

        if (prefix === "'") {
            clearPrefix();
            consume(event);
            if (key === "'") {
                if (lastPosition) jumpToMark(lastPosition);
                else flashStatusNote("no previous jump");
                return;
            }
            if (key.length === 1 && /[a-z0-9]/i.test(key)) {
                const mark = marks.get(key.toLowerCase());
                if (mark) jumpToMark(mark);
                else flashStatusNote(`mark ${key.toLowerCase()} not set`);
            }
            return;
        }

        if (prefix === "z") {
            clearPrefix();
            consume(event);
            if (key === "z") alignActiveFind("center");
            else if (key === "t") alignActiveFind("top");
            else if (key === "b") alignActiveFind("bottom");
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
            startPrefix("g");
            return;
        }
        if (key === "y" && !event.shiftKey) {
            consume(event);
            startPrefix("y");
            return;
        }
        if (key === "m" && !event.shiftKey) {
            consume(event);
            startPrefix("m");
            return;
        }
        if (key === "'" && !event.shiftKey) {
            consume(event);
            startPrefix("'");
            return;
        }
        if (key === "z" && !event.shiftKey) {
            consume(event);
            startPrefix("z");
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
                    lastPosition = captureMark();
                    scrollToBottom();
                    refreshStatusSoon();
                }
                break;
            case "v":
                consume(event);
                enterSelectionMode();
                break;
            case "V":
                consume(event);
                enterHints("select");
                break;
            case "f":
                consume(event);
                enterHints("open");
                break;
            case "F":
                consume(event);
                enterHints("background");
                break;
            case "*":
                consume(event);
                searchSelectedText();
                break;
            case "p":
                consume(event);
                openClipboardUrl(false);
                break;
            case "P":
                consume(event);
                openClipboardUrl(true);
                break;
            case "o":
                consume(event);
                openCommandPrompt("url", false);
                break;
            case "O":
                consume(event);
                openCommandPrompt("url", true);
                break;
            case ":":
                consume(event);
                openCommandPrompt("command");
                break;
            case "t":
                consume(event);
                sendTabAction("new");
                break;
            case "x":
                consume(event);
                startLineSelection();
                break;
            case "X":
                consume(event);
                sendTabAction("reopen");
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
        event => {
            const target = event.composedPath?.()[0] ?? event.target;
            if (target instanceof Element) ensureScrollClearance(target);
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
        refreshScrollClearance();
        if (findState) {
            updateFindIndex(findState);
            updateFindFocus(findState);
        }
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
        if (!selectState) return;
        const selection = window.getSelection();
        if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
            clearSelectionState(false);
            refreshStatus();
        }
    });
    window.addEventListener(
        "focusin",
        event => {
            const target = event.target;
            if (hintState && target instanceof Element && isEditable(target)) exitHints();
            if (findState && findState.open && target !== findState.input) cancelFindEdit();
            if (commandPrompt && target !== commandPrompt.input) closeCommandPrompt();
            refreshStatus();
        },
        true
    );
    window.addEventListener("focusout", () => refreshStatusSoon(), true);
    window.addEventListener("blur", () => {
        clearPrefix();
        if (hintState) removeHints();
        if (findState && findState.open) cancelFindEdit();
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
