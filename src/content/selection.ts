// Selection mode state, range editing, sibling growth, and regex selection.
import {
    BLOCK_SELECTOR,
    SEMANTIC_CONTAINER_SELECTOR,
    blockIndexAtPoint,
    collectSelectableBlocks,
    elementForRange,
    linkForRange,
    selectableRoot,
    selectionLink,
} from "./blocks";
import { isChromeElement, parentAcrossShadow, withinRoot } from "./dom";
import { MAX_FIND_MATCHES } from "./find";
import {
    adjacentVisualLine,
    caretPointAt,
    caretRectAt,
    rangeFromLinear,
    rangeFromTextOffsets,
    rangeOffsetsInParts,
    rangeTextParts,
    selectionTextParts,
    visualLineAt,
    visualLineOffset,
    type SelectionTextPart,
} from "./selection-geometry";
import type { Point, SelectionRange, SelectionState } from "./types";

const SELECTION_HIGHLIGHT = "elytra-selection";

export interface SelectionContext {
    clearFlashNote(): void;
    clearPrefix(): void;
    removeHints(): void;
    removeFind(): void;
    closeCommandPrompt(): void;
    closeHelp(): void;
    hideModalInfo(): void;
    flashStatusNote(note: string): void;
    refreshStatus(): void;
    refreshAccessState(): void;
    isActive(): boolean;
    scrollByOffset(left: number, top: number): void;
    getLastPointer(): Point | null;
}

export interface SelectionController {
    getState(): SelectionState | null;
    clear(removeNative?: boolean): void;
    selectBlock(el: HTMLElement): void;
    selectWholePage(): void;
    enter(): void;
    shrink(): void;
    expand(): void;
    moveEnd(direction: "left" | "right" | "up" | "down"): void;
    selectCurrentLine(): void;
    startLineSelection(): void;
    extendToLineBounds(): void;
    shrinkToLineBounds(): void;
    growSibling(direction: -1 | 1): void;
    moveSibling(direction: -1 | 1): void;
    selectAllSiblings(): void;
    applyRegex(pattern: string, mode: "select" | "split"): void;
}

export function createSelectionController(ctx: SelectionContext): SelectionController {
    let selectState: SelectionState | null = null;
    let selectionEnds: { anchor: number; focus: number } | null = null;
    let selectionLineRange: { start: number; end: number } | null = null;
    let selectionSiblings: { parent: HTMLElement; blocks: HTMLElement[]; start: number; end: number } | null = null;

    function clear(removeNative = true): void {
        selectState = null;
        selectionEnds = null;
        selectionLineRange = null;
        selectionSiblings = null;
        ctx.hideModalInfo();
        try {
            CSS.highlights?.delete(SELECTION_HIGHLIGHT);
        } catch {}
        if (removeNative) {
            try {
                window.getSelection()?.removeAllRanges();
            } catch {}
        }
    }

    function setSelectionRanges(ranges: Range[], el: HTMLElement, link: HTMLElement | null = null): void {
        if (ranges.length === 0) {
            ctx.flashStatusNote("no matches");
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
            ctx.flashStatusNote("selection unsupported");
            return;
        }
        ctx.refreshStatus();
    }

    function selectBlock(el: HTMLElement): void {
        ctx.clearFlashNote();
        const range = document.createRange();
        range.selectNodeContents(el);
        setSelectionRanges([range], el, selectionLink(el));
    }

    function selectWholePage(): void {
        const root = selectableRoot();
        const range = document.createRange();
        range.selectNodeContents(root);
        setSelectionRanges([range], root, selectionLink(root));
    }

    function enter(): void {
        ctx.refreshAccessState();
        if (!ctx.isActive()) return;
        ctx.clearFlashNote();
        ctx.clearPrefix();
        ctx.removeHints();
        ctx.removeFind();
        ctx.closeCommandPrompt();
        ctx.closeHelp();
        const selection = window.getSelection();
        if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
            clear(false);
            const range = selection.getRangeAt(0).cloneRange();
            setSelectionRanges([range], elementForRange(range));
            return;
        }
        clear();
        const blocks = collectSelectableBlocks();
        if (blocks.length === 0) {
            ctx.flashStatusNote("no selectable block");
            return;
        }
        const pointer = ctx.getLastPointer();
        let index = pointer ? blockIndexAtPoint(pointer.x, pointer.y, blocks) : -1;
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

    function shrink(): void {
        const current = selectState;
        if (!current) return;
        const scope = current.el;
        const candidates = collectSelectableBlocks().filter(el => el !== scope && scope.contains(el));
        if (candidates.length === 0) {
            ctx.flashStatusNote("at smallest block");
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

    function expand(): void {
        const current = selectState;
        if (!current) return;
        let parent = parentAcrossShadow(current.el);
        const parentSelector = `${BLOCK_SELECTOR}, ${SEMANTIC_CONTAINER_SELECTOR}`;
        while (parent && !parent.matches(parentSelector)) parent = parentAcrossShadow(parent);
        if (!(parent instanceof HTMLElement) || parent === document.body || parent === document.documentElement) {
            ctx.flashStatusNote("at top block");
            return;
        }
        selectBlock(parent);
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

    function moveEnd(direction: "left" | "right" | "up" | "down"): void {
        const state = selectionEditingState();
        if (!state) return;
        let focus = state.focus;
        if (direction === "left") focus = Math.max(0, focus - 1);
        else if (direction === "right") focus = Math.min(state.total, focus + 1);
        else {
            const moved = visualLineOffset(state.parts, state.total, focus, direction === "down" ? 1 : -1);
            if (moved === null) {
                ctx.flashStatusNote(direction === "down" ? "no line below" : "no line above");
                return;
            }
            focus = moved;
        }
        if (focus === state.focus) return;
        if (focus === state.anchor) {
            clear();
            ctx.refreshStatus();
            return;
        }
        const range = rangeFromLinear(state.parts, state.total, state.anchor, focus);
        if (!range) return;
        const caret = caretRectAt(state.parts, state.total, focus);
        const anchor = state.anchor;
        setSelectionRanges([range], elementForRange(range));
        selectionEnds = { anchor, focus };
        if (caret) {
            if (caret.bottom > innerHeight - 40) ctx.scrollByOffset(0, caret.bottom - (innerHeight - 40));
            else if (caret.top < 0) ctx.scrollByOffset(0, caret.top - 20);
        }
        ctx.refreshStatus();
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
            if (caret.bottom > innerHeight - 40) ctx.scrollByOffset(0, caret.bottom - (innerHeight - 40));
            else if (caret.top < 0) ctx.scrollByOffset(0, caret.top - 20);
        }
        ctx.refreshStatus();
    }

    function selectCurrentLine(): void {
        const state = selectionEditingState();
        if (!state) return;
        const { parts, total, anchor, focus } = state;
        const rangeStart = Math.min(anchor, focus);
        const rangeEnd = Math.max(anchor, focus);
        const focusLine = visualLineAt(parts, total, focus);
        if (!focusLine) {
            ctx.flashStatusNote("no line");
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
                ctx.flashStatusNote("at last line");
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
        const pointer = ctx.getLastPointer();
        if (pointer && pointer.x >= 0 && pointer.y >= 0 && pointer.x < innerWidth && pointer.y < innerHeight) {
            const point = caretPointAt(pointer.x, pointer.y);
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
        enter();
        if (selectState) selectLineAtPointer();
    }

    function extendToLineBounds(): void {
        const state = selectionEditingState();
        if (!state) return;
        const { parts, total, anchor, focus } = state;
        const startLine = visualLineAt(parts, total, anchor);
        const endLine = visualLineAt(parts, total, focus);
        if (!startLine || !endLine) {
            ctx.flashStatusNote("no line");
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
            ctx.flashStatusNote("no line");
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
        if (rect.bottom > innerHeight - 40) ctx.scrollByOffset(0, rect.bottom - (innerHeight - 40));
        else if (rect.top < 0) ctx.scrollByOffset(0, rect.top - 20);
        ctx.refreshStatus();
    }

    function growSibling(direction: -1 | 1): void {
        if (selectionSiblings && selectionSiblings.parent.isConnected) {
            const { parent, blocks, start, end } = selectionSiblings;
            const nextStart = direction < 0 ? start - 1 : start;
            const nextEnd = direction > 0 ? end + 1 : end;
            if (nextStart < 0 || nextEnd >= blocks.length) {
                ctx.flashStatusNote(direction < 0 ? "at first sibling" : "at last sibling");
                return;
            }
            selectSiblingRange(parent, blocks, nextStart, nextEnd);
            return;
        }
        const context = siblingBlockContext();
        if (!context) {
            ctx.flashStatusNote("no sibling blocks");
            return;
        }
        const start = direction < 0 ? context.index - 1 : context.index;
        const end = direction > 0 ? context.index + 1 : context.index;
        if (start < 0 || end >= context.blocks.length) {
            ctx.flashStatusNote(direction < 0 ? "at first sibling" : "at last sibling");
            return;
        }
        selectSiblingRange(context.parent, context.blocks, start, end);
    }

    function moveSibling(direction: -1 | 1): void {
        if (selectionSiblings && selectionSiblings.parent.isConnected) {
            const { parent, blocks, start, end } = selectionSiblings;
            const span = end - start;
            const nextStart = start + direction;
            const nextEnd = nextStart + span;
            if (nextStart < 0 || nextEnd >= blocks.length) {
                ctx.flashStatusNote(direction < 0 ? "at first sibling" : "at last sibling");
                return;
            }
            selectSiblingRange(parent, blocks, nextStart, nextEnd);
            return;
        }
        const context = siblingBlockContext();
        if (!context) {
            ctx.flashStatusNote("no sibling blocks");
            return;
        }
        const next = context.index + direction;
        if (next < 0 || next >= context.blocks.length) {
            ctx.flashStatusNote(direction < 0 ? "at first sibling" : "at last sibling");
            return;
        }
        selectSiblingRange(context.parent, context.blocks, next, next);
    }

    function selectAllSiblings(): void {
        const context = selectionSiblings
            ? { parent: selectionSiblings.parent, blocks: selectionSiblings.blocks, index: selectionSiblings.start }
            : siblingBlockContext();
        if (!context || context.blocks.length < 2) {
            ctx.flashStatusNote("no sibling blocks");
            return;
        }
        selectSiblingRange(context.parent, context.blocks, 0, context.blocks.length - 1);
    }

    function applyRegex(pattern: string, mode: "select" | "split"): void {
        if (!selectState) {
            ctx.flashStatusNote("no selection");
            return;
        }
        if (!pattern.trim()) {
            ctx.flashStatusNote("empty regex");
            return;
        }
        let regex: RegExp;
        try {
            regex = new RegExp(pattern, "g");
        } catch {
            ctx.flashStatusNote("invalid regex");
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
            ctx.flashStatusNote("no matches");
            return;
        }
        setSelectionRanges(ranges, selectState.el);
    }

    return {
        getState: () => selectState,
        clear,
        selectBlock,
        selectWholePage,
        enter,
        shrink,
        expand,
        moveEnd,
        selectCurrentLine,
        startLineSelection,
        extendToLineBounds,
        shrinkToLineBounds,
        growSibling,
        moveSibling,
        selectAllSiblings,
        applyRegex,
    };
}
