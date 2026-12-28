// Page scroll targeting and fixed-status-bar footer clearance.
import { deepActiveElement, deepElementFromPoint, parentAcrossShadow } from "./dom";
import type { Point } from "./types";

export function isScrollableOnAxis(el: Element, axis: "x" | "y"): boolean {
    const style = getComputedStyle(el);
    const overflow = axis === "y" ? style.overflowY : style.overflowX;
    const root = document.scrollingElement ?? document.documentElement;
    if (el === root) {
        if (overflow === "hidden" || overflow === "clip") return false;
    } else if (overflow !== "auto" && overflow !== "scroll" && overflow !== "overlay") {
        return false;
    }
    return axis === "y" ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1;
}

export function scrollTarget(axis: "x" | "y"): Element {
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

export function createPageController(getBarTop: () => number, getPointer: () => Point | null) {
    function ensureScrollClearance(el: Element | null): void {
        if (!el || el === document.documentElement || el === document.body) return;
        if (!(el instanceof HTMLElement) || el.classList.contains("elytra-scroll-clearance")) return;
        if (!isVerticalScrollContainer(el)) return;
        const rect = el.getBoundingClientRect();
        if (rect.width * rect.height < innerWidth * innerHeight * 0.25) return;
        const barTop = getBarTop();
        if (rect.bottom <= barTop + 1) return;
        const base = parseFloat(getComputedStyle(el).paddingBottom) || 0;
        el.style.setProperty("--elytra-clearance-base", `${base}px`);
        el.classList.add("elytra-scroll-clearance");
    }

    function refreshScrollClearance(): void {
        if (!document.body) return;
        const pointer = getPointer();
        const points: Array<[number, number]> = [[innerWidth / 2, innerHeight / 2]];
        if (pointer && pointer.x >= 0 && pointer.y >= 0 && pointer.x < innerWidth && pointer.y < innerHeight) {
            points.unshift([pointer.x, pointer.y]);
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

    return { ensureScrollClearance, refreshScrollClearance, scrollByOffset, scrollToTop, scrollToBottom };
}
