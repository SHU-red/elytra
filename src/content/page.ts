// Page scroll targeting and fixed-status-bar footer clearance.
import { deepActiveElement, deepElementFromPoint, parentAcrossShadow } from "./dom";
import type { Point } from "./types";

export const STATUS_BAR_HEIGHT = 26;

const BOTTOM_CLEARANCE_CLASS = "elytra-bottom-clearance";
const FIXED_CLEARANCE_CLASS = "elytra-fixed-clearance";

function isSubstantialRect(rect: DOMRect): boolean {
    if (rect.width * rect.height >= innerWidth * innerHeight * 0.25) return true;
    return rect.height >= innerHeight * 0.5 && rect.width >= 96;
}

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

export function createPageController(getBarTop: () => number, getPointer: () => Point | null) {
    function ensureScrollClearance(el: Element | null): void {
        const barTop = getBarTop();
        let node: Element | null = el;
        let viewportFallback: HTMLElement | null = null;
        while (node && node !== document.body && node !== document.documentElement) {
            if (node instanceof HTMLElement && node.closest("[id^='elytra-']") === null) {
                if (node.classList.contains(BOTTOM_CLEARANCE_CLASS) || node.classList.contains(FIXED_CLEARANCE_CLASS)) return;
                const rect = node.getBoundingClientRect();
                if (rect.bottom > barTop + 1 && rect.right > 0 && rect.left < innerWidth) {
                    const style = getComputedStyle(node);
                    if (style.position === "fixed" && rect.bottom <= innerHeight + 1 && rect.height < innerHeight - 1) {
                        node.classList.add(FIXED_CLEARANCE_CLASS);
                        return;
                    }
                    const overflowY = style.overflowY;
                    if ((overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") && isSubstantialRect(rect)) {
                        node.classList.add(BOTTOM_CLEARANCE_CLASS);
                        return;
                    }
                    if (
                        !viewportFallback &&
                        rect.height >= innerHeight - 1 &&
                        rect.bottom <= innerHeight + 1 &&
                        isSubstantialRect(rect)
                    ) {
                        viewportFallback = node;
                    }
                }
            }
            node = parentAcrossShadow(node);
        }
        viewportFallback?.classList.add(BOTTOM_CLEARANCE_CLASS);
    }

    function refreshScrollClearance(): void {
        if (!document.body) return;
        const bottomY = Math.max(0, getBarTop() - 2);
        const points: Array<[number, number]> = [
            [innerWidth / 2, innerHeight / 2],
            [8, innerHeight / 2],
            [innerWidth - 8, innerHeight / 2],
            [8, bottomY],
            [innerWidth * 0.25, bottomY],
            [innerWidth / 2, bottomY],
            [innerWidth * 0.75, bottomY],
            [innerWidth - 8, bottomY],
        ];
        const pointer = getPointer();
        if (pointer && pointer.x >= 0 && pointer.y >= 0 && pointer.x < innerWidth && pointer.y < innerHeight) {
            points.unshift([pointer.x, pointer.y]);
        }
        for (const [x, y] of points) {
            ensureScrollClearance(deepElementFromPoint(x, y));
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
