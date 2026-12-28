// Hint target collection, selectable blocks, and link helpers.
import {
    CHROME_SELECTOR,
    collectRoots,
    deepElementFromPoint,
    intersectsViewport,
    isChromeElement,
    isVisible,
    parentAcrossShadow,
    queryAllDeep,
    withinRoot,
} from "./dom";

export const HINT_SELECTOR =
    'a[href], button, [role="link"], [role="button"], summary, [onclick], [tabindex]:not([tabindex="-1"])';
export const LINK_SELECTOR = 'a[href], [role="link"]';
export const BLOCK_SELECTOR =
    "p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, td, th, dt, dd, figcaption";
export const SEMANTIC_CONTAINER_SELECTOR =
    "article, section, main, [role='article'], [role='region'], [role='main']";

export function collectHintTargets(selector = HINT_SELECTOR): HTMLElement[] {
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

export function selectableRoot(): HTMLElement {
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

export function collectSelectableBlocks(): HTMLElement[] {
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

export function linkHref(el: HTMLElement): string | null {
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

export function linkLabel(el: HTMLElement): string {
    return (el.textContent ?? "").replace(/\s+/g, " ").trim() || linkHref(el) || "";
}

export function selectionLink(el: HTMLElement): HTMLElement | null {
    if (el.matches(LINK_SELECTOR)) return el;
    const links = Array.from(el.querySelectorAll<HTMLElement>(LINK_SELECTOR));
    return links.length === 1 ? links[0] : null;
}

export function linkForRange(range: Range): HTMLElement | null {
    const container = range.startContainer;
    const el = (container instanceof Element ? container : container.parentElement) ?? null;
    const direct = (el?.closest(LINK_SELECTOR) as HTMLElement | null) ?? null;
    if (direct) return direct;
    if (range.commonAncestorContainer instanceof Element) {
        return selectionLink(range.commonAncestorContainer as HTMLElement);
    }
    return null;
}

export function elementForRange(range: Range): HTMLElement {
    const container = range.startContainer;
    const start = (container instanceof Element ? container : container.parentElement) ?? document.body;
    return (
        (start.closest(`${BLOCK_SELECTOR}, ${SEMANTIC_CONTAINER_SELECTOR}`) as HTMLElement | null) ??
        (document.body ?? document.documentElement)
    );
}

export function blockIndexAtPoint(x: number, y: number, blocks: HTMLElement[]): number {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return -1;
    if (deepElementFromPoint(x, y)?.closest(CHROME_SELECTOR)) return -1;
    return blocks.findIndex(block => {
        const rect = block.getBoundingClientRect();
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    });
}
