// Find-in-page highlights, match wrapping, index rail, and focus overlay.
import {
    FIND_EXCLUDED_SELECTOR,
    collectRoots,
    isTextNodeVisible,
} from "./dom";
import { scrollTarget } from "./page";
import type { FindEditSnapshot, FindState, StatusBar } from "./types";

export const MAX_FIND_MATCHES = 1000;
const FIND_LINK_SELECTOR = 'a[href], [role="link"]';
const FIND_HIGHLIGHT = "elytra-find";
const FIND_LINK_HIGHLIGHT = "elytra-find-link";
const FIND_ACTIVE_HIGHLIGHT = "elytra-find-active";
const FIND_ACTIVE_LINK_HIGHLIGHT = "elytra-find-active-link";

function setFindHighlight(name: string, ranges: Range[]): void {
    if (ranges.length === 0) CSS.highlights.delete(name);
    else CSS.highlights.set(name, new Highlight(...ranges));
}

export function clearFindHighlights(): void {
    CSS.highlights.delete(FIND_HIGHLIGHT);
    CSS.highlights.delete(FIND_LINK_HIGHLIGHT);
    CSS.highlights.delete(FIND_ACTIVE_HIGHLIGHT);
    CSS.highlights.delete(FIND_ACTIVE_LINK_HIGHLIGHT);
}

export function applyFindHighlights(state: FindState): void {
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

export function clearFindMarks(state: FindState): void {
    clearFindHighlights();
    if (state.active >= 0) state.ticks[state.active]?.classList.remove("elytra-find-tick--active");
    state.matches = [];
    state.active = -1;
    state.linkBadge.classList.add("elytra-find-link-badge--hidden");
}

export function updateFindCount(state: FindState): void {
    const total = state.matches.length;
    state.count.textContent = `${state.active >= 0 ? state.active + 1 : 0}/${total}`;
}

export function updateFindIndex(state: FindState): void {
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

export function updateFindFocus(state: FindState): void {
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

export function wrapFindMatches(state: FindState, query: string): void {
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

export interface FindContext {
    ensureStatusBar(): void;
    getStatus(): StatusBar | null;
    setStatusEditing(editing: boolean): void;
    refreshStatus(): void;
    refreshStatusSoon(): void;
    flashStatusNote(note: string): void;
    clearFlashNote(): void;
    refreshAccessState(): void;
    isActive(): boolean;
    closeCommandPrompt(): void;
    hasCommandPrompt(): boolean;
    clearSelection(): void;
    getSelectionText(): string;
    scrollByOffset(left: number, top: number): void;
}

export interface FindController {
    getState(): FindState | null;
    open(direction?: 1 | -1): void;
    openWithQuery(query: string): void;
    remove(): void;
    clear(): void;
    cancelEdit(): void;
    jump(delta: number): void;
    align(where: "top" | "center" | "bottom"): void;
    activeLink(): HTMLElement | null;
    activateLink(link: HTMLElement): void;
    updateFocus(): void;
    updateIndex(): void;
    scheduleFocusUpdate(): void;
    handleKey(event: KeyboardEvent): void;
    searchSelected(): void;
}

export function createFindController(ctx: FindContext): FindController {
    let findState: FindState | null = null;
    let findEditSnapshot: FindEditSnapshot | null = null;
    let findFocusFrame = 0;
    let findInputTimer = 0;
    let findHeavy = false;

    function consume(event: Event): void {
        event.preventDefault();
        event.stopImmediatePropagation();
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
            ctx.scrollByOffset(0, rect.top + rect.height / 2 - viewport / 2);
        }
        if (rect.left < 0 || rect.right > innerWidth) {
            const target = scrollTarget("x");
            const viewport = target === root ? innerWidth : target.clientWidth;
            ctx.scrollByOffset(rect.left + rect.width / 2 - viewport / 2, 0);
        }
        updateFindFocus(state);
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
        ctx.refreshStatus();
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
            ctx.refreshStatus();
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
        ctx.ensureStatusBar();
        const status = ctx.getStatus();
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

    function closeFindBar(): void {
        const state = findState;
        if (!state || !state.open) return;
        state.open = false;
        state.bar.classList.add("elytra-find--hidden");
        ctx.setStatusEditing(false);
        state.input.blur();
    }

    function open(direction: 1 | -1 = 1): void {
        ctx.refreshAccessState();
        if (!ctx.isActive()) return;
        ctx.clearFlashNote();
        clearFindInputTimer();
        ctx.closeCommandPrompt();
        ctx.clearSelection();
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
        ctx.setStatusEditing(true);
        const value = state.input.value;
        state.input.focus();
        state.input.select();
        updateFindQuery(value);
    }

    function openWithQuery(query: string): void {
        open(1);
        const state = findState;
        if (!state) return;
        state.input.value = query;
        updateFindQuery(query);
    }

    function commitFind(): void {
        const state = findState;
        if (!state || state.matches.length === 0) return;
        findEditSnapshot = null;
        closeFindBar();
        updateFindFocus(state);
        ctx.refreshStatus();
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
            clear();
            return;
        }
        setActiveFind(state, Math.min(Math.max(snapshot.active, 0), state.matches.length - 1));
        ctx.refreshStatus();
    }

    function cancelEdit(): void {
        clearFindInputTimer();
        const snapshot = findEditSnapshot;
        findEditSnapshot = null;
        if (snapshot) {
            restoreFindSnapshot(snapshot);
            return;
        }
        clear();
    }

    function remove(): void {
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
        if (!ctx.hasCommandPrompt()) ctx.setStatusEditing(false);
    }

    function clear(): void {
        if (!findState) return;
        remove();
        ctx.refreshStatus();
    }

    function jump(delta: number): void {
        const state = findState;
        if (!state || state.matches.length === 0) return;
        const current = state.active >= 0 ? state.active : delta > 0 ? -1 : 0;
        const next = (current + delta + state.matches.length) % state.matches.length;
        setActiveFind(state, next);
        ctx.refreshStatus();
    }

    function align(where: "top" | "center" | "bottom"): void {
        const state = findState;
        const match = state && state.active >= 0 ? state.matches[state.active] : null;
        if (!state || !match) {
            ctx.flashStatusNote("no active find");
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
        ctx.scrollByOffset(0, rect.top - desired);
        updateFindFocus(state);
        ctx.refreshStatusSoon();
    }

    function activeLink(): HTMLElement | null {
        const state = findState;
        if (!state || state.active < 0 || state.active >= state.matches.length) return null;
        return state.matches[state.active]?.link ?? null;
    }

    function activateLink(link: HTMLElement): void {
        closeFindBar();
        ctx.refreshStatus();
        try {
            link.click();
        } catch (error) {
            console.error("elytra: click failed", error);
        }
    }

    function searchSelected(): void {
        const text = ctx.getSelectionText();
        if (!text.trim()) {
            ctx.flashStatusNote("no selection");
            return;
        }
        open(1);
        const state = findState;
        if (!state) return;
        state.input.value = text;
        updateFindQuery(text);
        if (state.matches.length > 0) commitFind();
        ctx.refreshStatus();
    }

    function handleKey(event: KeyboardEvent): void {
        const state = findState;
        if (!state || document.activeElement !== state.input) return;
        if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            consume(event);
            cancelEdit();
            return;
        }
        if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            consume(event);
            flushDeferredFindInput();
            if (state.matches.length > 0) commitFind();
        }
    }

    function updateFocus(): void {
        if (findState) updateFindFocus(findState);
    }

    function updateIndex(): void {
        if (findState) updateFindIndex(findState);
    }

    function scheduleFocusUpdate(): void {
        if (!findState || findFocusFrame) return;
        findFocusFrame = requestAnimationFrame(() => {
            findFocusFrame = 0;
            if (findState) updateFindFocus(findState);
        });
    }

    return {
        getState: () => findState,
        open,
        openWithQuery,
        remove,
        clear,
        cancelEdit,
        jump,
        align,
        activeLink,
        activateLink,
        updateFocus,
        updateIndex,
        scheduleFocusUpdate,
        handleKey,
        searchSelected,
    };
}
