// Pure selection text/range geometry. No selection state lives here.
import {
    CHROME_SELECTOR,
    FIND_EXCLUDED_SELECTOR,
    collectRoots,
    isTextNodeVisible,
    withinRoot,
} from "./dom";

export interface RangeTextPart {
    node: Text;
    start: number;
    end: number;
    offset: number;
}

export interface SelectionTextPart {
    node: Text;
    offset: number;
    length: number;
}

export interface SelectionLineFragment {
    left: number;
    right: number;
    top: number;
    bottom: number;
    start: number;
    end: number;
}

export function rangeTextParts(range: Range): { parts: RangeTextPart[]; total: number } {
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

export function rangeFromTextOffsets(parts: RangeTextPart[], from: number, to: number): Range | null {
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

export function selectionTextParts(root: HTMLElement): { parts: SelectionTextPart[]; total: number } {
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

export function rangeOffsetsInParts(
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

export function rangeFromLinear(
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

export function caretRectAt(parts: SelectionTextPart[], total: number, offset: number): DOMRect | null {
    if (total === 0) return null;
    const index = Math.max(0, Math.min(offset, total));
    const start = index > 0 ? index - 1 : 0;
    const end = index > 0 ? index : Math.min(1, total);
    const range = rangeFromLinear(parts, total, start, end);
    if (!range) return null;
    const rect = range.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0 ? rect : null;
}

export function visualLineOffset(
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

export function caretPointAt(x: number, y: number): { node: Text; offset: number } | null {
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

export function textLineFragments(parts: SelectionTextPart[]): SelectionLineFragment[] {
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

export function combineLineFragments(fragments: SelectionLineFragment[]): SelectionLineFragment | null {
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

export function visualLineAt(parts: SelectionTextPart[], total: number, offset: number): SelectionLineFragment | null {
    const rect = caretRectAt(parts, total, offset);
    if (!rect) return null;
    const fragments = textLineFragments(parts);
    const onLine = fragments.filter(
        fragment => fragment.bottom > rect.top + 1 && fragment.top < rect.bottom - 1
    );
    return combineLineFragments(onLine);
}

export function adjacentVisualLine(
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
