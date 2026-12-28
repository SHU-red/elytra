// Global keydown dispatch for normal, select, prefix, hint, find, prompt, and help modes.
import { linkHref } from "./blocks";
import { deepActiveElement, isEditable } from "./dom";
import type { KeymapPreset, PrefixKey } from "./keymaps";
import type {
    CommandPrompt,
    FindState,
    HelpOverlay,
    HintAction,
    HintState,
    MarkPosition,
    SelectionState,
} from "./types";

export interface KeyDispatchContext {
    getEnabled(): boolean;
    getPaused(): boolean;
    getIgnoredOverride(): boolean;
    getMatchedPattern(): string | null;
    getPrefix(): PrefixKey | null;
    getKeymap(): Readonly<KeymapPreset>;
    getLastPosition(): MarkPosition | null;
    setLastPosition(position: MarkPosition | null): void;
    getMarks(): Map<string, MarkPosition>;
    getCommandPrompt(): CommandPrompt | null;
    getFindState(): FindState | null;
    getHintState(): HintState | null;
    getHelpOverlay(): HelpOverlay | null;
    getSelectState(): SelectionState | null;
    consume(event: Event): void;
    refreshAccessState(): void;
    isActive(): boolean;
    setPaused(next: boolean): void;
    setIgnoredOverride(next: boolean): void;
    handleCommandKey(event: KeyboardEvent): void;
    handleFindKey(event: KeyboardEvent): void;
    handleHintKey(event: KeyboardEvent): void;
    closeHelp(): void;
    refreshStatus(): void;
    refreshStatusSoon(): void;
    clearSelectionState(): void;
    moveSelectionSibling(direction: -1 | 1): void;
    selectAllSiblings(): void;
    expandSelection(): void;
    shrinkSelection(): void;
    shrinkToLineBounds(): void;
    copyCurrentSelection(): void;
    copyText(text: string, note: string): void;
    flashStatusNote(note: string): void;
    searchSelectedText(): void;
    moveSelectionEnd(direction: "left" | "right" | "up" | "down"): void;
    selectWholePage(): void;
    openCommandPrompt(
        kind: "url" | "command" | "regex",
        newTab?: boolean,
        regexMode?: "select" | "split"
    ): void;
    growSelectionSibling(direction: -1 | 1): void;
    selectCurrentLine(): void;
    extendToLineBounds(): void;
    scrollByOffset(left: number, top: number): void;
    cancelFindEdit(): void;
    clearFind(): void;
    openFind(direction?: 1 | -1): void;
    jumpFind(delta: number): void;
    clearPrefix(): void;
    captureMark(): MarkPosition;
    scrollToTop(): void;
    scrollToBottom(): void;
    focusFirstField(): boolean;
    goHome(newTab: boolean): void;
    enterHints(action: HintAction): boolean;
    sendTabAction(action: "new" | "close" | "reopen" | "next" | "prev" | "first" | "last"): void;
    goRelative(direction: "up" | "root"): void;
    openHelp(): void;
    copyPageUrl(): void;
    copyPageTitle(): void;
    copyPageMarkdown(): void;
    jumpToMark(position: MarkPosition): void;
    alignActiveFind(where: "top" | "center" | "bottom"): void;
    activeFindLink(): HTMLElement | null;
    activateFindLink(link: HTMLElement): void;
    startPrefix(next: PrefixKey): void;
    enterSelectionMode(): void;
    openClipboardUrl(newTab: boolean): void;
    startLineSelection(): void;
}

export function altKeyLetter(event: KeyboardEvent): string | null {
    if (typeof event.code === "string" && /^Key[A-Z]$/.test(event.code)) return event.code.slice(3).toLowerCase();
    if (event.key.length === 1) return event.key.toLowerCase();
    return null;
}

export function handleKeyDown(event: KeyboardEvent, ctx: KeyDispatchContext): void {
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

    ctx.refreshAccessState();

    if (
        event.key === "Escape" &&
        event.shiftKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        ctx.getEnabled()
    ) {
        ctx.consume(event);
        if (ctx.getMatchedPattern() !== null) ctx.setIgnoredOverride(!ctx.getIgnoredOverride());
        else ctx.setPaused(!ctx.getPaused());
        return;
    }

    if (!ctx.isActive()) return;

    const commandPrompt = ctx.getCommandPrompt();
    const findState = ctx.getFindState();
    const hintState = ctx.getHintState();
    const helpOverlay = ctx.getHelpOverlay();
    const selectState = ctx.getSelectState();
    const prefix = ctx.getPrefix();
    const keymap = ctx.getKeymap();

    if (commandPrompt && document.activeElement === commandPrompt.input) {
        ctx.handleCommandKey(event);
        return;
    }

    if (findState && findState.open && document.activeElement === findState.input) {
        ctx.handleFindKey(event);
        return;
    }

    if (hintState) {
        ctx.handleHintKey(event);
        return;
    }

    if (helpOverlay) {
        ctx.consume(event);
        if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            ctx.closeHelp();
            ctx.refreshStatus();
        }
        return;
    }

    // Ladybird may report a shifted letter as its lowercase key with shiftKey set, so normalize both forms.
    const key = event.shiftKey && event.key.length === 1 ? event.key.toUpperCase() : event.key;

    const active = deepActiveElement();
    if (isEditable(active)) {
        if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey) {
            ctx.consume(event);
            if (selectState) ctx.clearSelectionState();
            (active as HTMLElement).blur();
            ctx.refreshStatus();
        }
        return;
    }

    if (selectState) {
        if (event.altKey && !event.ctrlKey && !event.metaKey) {
            const letter = altKeyLetter(event);
            if (letter === "p") {
                ctx.consume(event);
                ctx.moveSelectionSibling(-1);
                return;
            }
            if (letter === "n") {
                ctx.consume(event);
                ctx.moveSelectionSibling(1);
                return;
            }
            if (letter === "a") {
                ctx.consume(event);
                ctx.selectAllSiblings();
                return;
            }
            if (letter === "o") {
                ctx.consume(event);
                ctx.expandSelection();
                return;
            }
            if (letter === "i") {
                ctx.consume(event);
                ctx.shrinkSelection();
                return;
            }
            if (letter === "x") {
                ctx.consume(event);
                ctx.shrinkToLineBounds();
                return;
            }
            ctx.consume(event);
            return;
        }
        if (!event.ctrlKey && !event.metaKey) {
            if (key === "Escape" || key === "v") {
                ctx.consume(event);
                ctx.clearSelectionState();
                ctx.refreshStatus();
                return;
            }
            if (key === "y") {
                ctx.consume(event);
                ctx.copyCurrentSelection();
                return;
            }
            if (key === "Y") {
                ctx.consume(event);
                const link = selectState.link;
                const href = link ? linkHref(link) : null;
                if (href) ctx.copyText(href, "copied link");
                else ctx.flashStatusNote("no link in selection");
                return;
            }
            if (key === "Enter") {
                ctx.consume(event);
                const link = selectState.link;
                ctx.clearSelectionState();
                if (link) {
                    try {
                        link.click();
                    } catch (error) {
                        console.error("elytra: click failed", error);
                    }
                }
                ctx.refreshStatus();
                return;
            }
            if (key === "*") {
                ctx.consume(event);
                ctx.searchSelectedText();
                return;
            }
            if (key === "h" || key === "ArrowLeft") {
                ctx.consume(event);
                ctx.moveSelectionEnd("left");
                return;
            }
            if (key === "l" || key === "ArrowRight") {
                ctx.consume(event);
                ctx.moveSelectionEnd("right");
                return;
            }
            if (key === "j" || key === "ArrowDown") {
                ctx.consume(event);
                ctx.moveSelectionEnd("down");
                return;
            }
            if (key === "k" || key === "ArrowUp") {
                ctx.consume(event);
                ctx.moveSelectionEnd("up");
                return;
            }
            if (key === "%") {
                ctx.consume(event);
                ctx.selectWholePage();
                return;
            }
            if (key === "s") {
                ctx.consume(event);
                ctx.openCommandPrompt("regex", false, "select");
                return;
            }
            if (key === "S") {
                ctx.consume(event);
                ctx.openCommandPrompt("regex", false, "split");
                return;
            }
            if (key === "i") {
                ctx.consume(event);
                ctx.growSelectionSibling(-1);
                return;
            }
            if (key === "o") {
                ctx.consume(event);
                ctx.growSelectionSibling(1);
                return;
            }
            if (key === "x") {
                ctx.consume(event);
                ctx.selectCurrentLine();
                return;
            }
            if (key === "X") {
                ctx.consume(event);
                ctx.extendToLineBounds();
                return;
            }
            ctx.consume(event);
            return;
        }
    }
    if (selectState) ctx.clearSelectionState();

    if (event.ctrlKey && !event.altKey && !event.metaKey) {
        const lower = key.toLowerCase();
        if (lower === "d") {
            ctx.consume(event);
            ctx.scrollByOffset(0, innerHeight * 0.5);
            ctx.refreshStatusSoon();
            return;
        }
        if (lower === "u") {
            ctx.consume(event);
            ctx.scrollByOffset(0, -innerHeight * 0.5);
            ctx.refreshStatusSoon();
            return;
        }
        if (lower === "f") {
            ctx.consume(event);
            ctx.scrollByOffset(0, innerHeight * 0.9);
            ctx.refreshStatusSoon();
            return;
        }
        if (lower === "b") {
            ctx.consume(event);
            ctx.scrollByOffset(0, -innerHeight * 0.9);
            ctx.refreshStatusSoon();
            return;
        }
        return;
    }
    if (event.altKey || event.metaKey) return;

    if (key === "Escape" && findState) {
        ctx.consume(event);
        if (findState.open) ctx.cancelFindEdit();
        else ctx.clearFind();
        return;
    }
    if (key === "/" && !event.shiftKey && !prefix) {
        ctx.consume(event);
        ctx.openFind(1);
        return;
    }
    if (key === "?" && !prefix) {
        ctx.consume(event);
        ctx.openFind(-1);
        return;
    }
    if (findState && !findState.open && findState.matches.length > 0) {
        const step = findState.direction < 0 ? -1 : 1;
        if (key === "n" && !event.shiftKey) {
            ctx.consume(event);
            ctx.jumpFind(step);
            return;
        }
        if (key === "N") {
            ctx.consume(event);
            ctx.jumpFind(-step);
            return;
        }
    }

    if (prefix === "g") {
        ctx.clearPrefix();
        ctx.consume(event);
        if (key === "g") {
            ctx.setLastPosition(ctx.captureMark());
            ctx.scrollToTop();
            ctx.refreshStatusSoon();
            return;
        }
        if (key === "e" && keymap.bottom === "ge") {
            ctx.setLastPosition(ctx.captureMark());
            ctx.scrollToBottom();
            ctx.refreshStatusSoon();
            return;
        }
        if (key === "i") {
            ctx.focusFirstField();
            return;
        }
        if (key === "h") {
            ctx.goHome(false);
            return;
        }
        if (key === "H") {
            ctx.goHome(true);
            return;
        }
        if (key === "w" && keymap.hintAlias === "gw") {
            ctx.enterHints("open");
            return;
        }
        if (key === "t") {
            ctx.sendTabAction("next");
            return;
        }
        if (key === "T") {
            ctx.sendTabAction("prev");
            return;
        }
        if (key === "0") {
            ctx.sendTabAction("first");
            return;
        }
        if (key === "$") {
            ctx.sendTabAction("last");
            return;
        }
        if (key === "u") {
            ctx.goRelative("up");
            return;
        }
        if (key === "U") {
            ctx.goRelative("root");
            return;
        }
        if (key === "?") {
            ctx.openHelp();
            return;
        }
        return;
    }

    if (prefix === "y") {
        ctx.clearPrefix();
        ctx.consume(event);
        if (key === "y") ctx.copyPageUrl();
        else if (key === "t") ctx.copyPageTitle();
        else if (key === "m") ctx.copyPageMarkdown();
        else if (key === "s") ctx.copyCurrentSelection();
        else if (key === "f") ctx.enterHints("yank-url");
        else if (key === "F") ctx.enterHints("yank-markdown");
        return;
    }

    if (prefix === "m") {
        ctx.clearPrefix();
        ctx.consume(event);
        if (key.length === 1 && /[a-z0-9]/i.test(key)) {
            const mark = key.toLowerCase();
            ctx.getMarks().set(mark, ctx.captureMark());
            ctx.flashStatusNote(`mark ${mark}`);
        }
        return;
    }

    if (prefix === "'") {
        ctx.clearPrefix();
        ctx.consume(event);
        if (key === "'") {
            const lastPosition = ctx.getLastPosition();
            if (lastPosition) ctx.jumpToMark(lastPosition);
            else ctx.flashStatusNote("no previous jump");
            return;
        }
        if (key.length === 1 && /[a-z0-9]/i.test(key)) {
            const mark = ctx.getMarks().get(key.toLowerCase());
            if (mark) ctx.jumpToMark(mark);
            else ctx.flashStatusNote(`mark ${key.toLowerCase()} not set`);
        }
        return;
    }

    if (prefix === "z") {
        ctx.clearPrefix();
        ctx.consume(event);
        if (key === "z") ctx.alignActiveFind("center");
        else if (key === "t") ctx.alignActiveFind("top");
        else if (key === "b") ctx.alignActiveFind("bottom");
        return;
    }

    if (findState && !findState.open && findState.matches.length > 0 && key === "Enter") {
        ctx.consume(event);
        const link = ctx.activeFindLink();
        if (link) ctx.activateFindLink(link);
        return;
    }

    if (key === "g" && !event.shiftKey) {
        ctx.consume(event);
        ctx.startPrefix("g");
        return;
    }
    if (key === "y" && !event.shiftKey) {
        ctx.consume(event);
        ctx.startPrefix("y");
        return;
    }
    if (key === "m" && !event.shiftKey) {
        ctx.consume(event);
        ctx.startPrefix("m");
        return;
    }
    if (key === "'" && !event.shiftKey) {
        ctx.consume(event);
        ctx.startPrefix("'");
        return;
    }
    if (key === "z" && !event.shiftKey) {
        ctx.consume(event);
        ctx.startPrefix("z");
        return;
    }

    switch (key) {
        case "j":
            ctx.consume(event);
            ctx.scrollByOffset(0, 70);
            ctx.refreshStatusSoon();
            break;
        case "k":
            ctx.consume(event);
            ctx.scrollByOffset(0, -70);
            ctx.refreshStatusSoon();
            break;
        case "h":
            ctx.consume(event);
            ctx.scrollByOffset(-70, 0);
            break;
        case "l":
            ctx.consume(event);
            ctx.scrollByOffset(70, 0);
            break;
        case "G":
            if (keymap.bottom === "G") {
                ctx.consume(event);
                ctx.setLastPosition(ctx.captureMark());
                ctx.scrollToBottom();
                ctx.refreshStatusSoon();
            }
            break;
        case "v":
            ctx.consume(event);
            ctx.enterSelectionMode();
            break;
        case "V":
            ctx.consume(event);
            ctx.enterHints("select");
            break;
        case "f":
            ctx.consume(event);
            ctx.enterHints("open");
            break;
        case "F":
            ctx.consume(event);
            ctx.enterHints("background");
            break;
        case "*":
            ctx.consume(event);
            ctx.searchSelectedText();
            break;
        case "p":
            ctx.consume(event);
            ctx.openClipboardUrl(false);
            break;
        case "P":
            ctx.consume(event);
            ctx.openClipboardUrl(true);
            break;
        case "o":
            ctx.consume(event);
            ctx.openCommandPrompt("url", false);
            break;
        case "O":
            ctx.consume(event);
            ctx.openCommandPrompt("url", true);
            break;
        case ":":
            ctx.consume(event);
            ctx.openCommandPrompt("command");
            break;
        case "t":
            ctx.consume(event);
            ctx.sendTabAction("new");
            break;
        case "x":
            ctx.consume(event);
            ctx.startLineSelection();
            break;
        case "X":
            ctx.consume(event);
            ctx.sendTabAction("reopen");
            break;
        case "i":
            ctx.consume(event);
            ctx.focusFirstField();
            break;
        case "r":
            ctx.consume(event);
            location.reload();
            break;
        case "H":
            ctx.consume(event);
            history.back();
            break;
        case "L":
            ctx.consume(event);
            history.forward();
            break;
    }
}
