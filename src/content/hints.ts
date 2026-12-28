// Two-character hint mode: target badges, filtering, and activation.
import { markdownLink } from "./commands";
import {
    HINT_SELECTOR,
    LINK_SELECTOR,
    collectHintTargets,
    collectSelectableBlocks,
    linkHref,
    linkLabel,
} from "./blocks";
import type { HintAction, HintItem, HintState } from "./types";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz";

export interface HintContext {
    refreshStatus(): void;
    flashStatusNote(note: string): void;
    clearFlashNote(): void;
    clearSelectionState(): void;
    selectBlock(el: HTMLElement): void;
    copyText(text: string, note: string): void;
}

export interface HintController {
    getState(): HintState | null;
    enter(action: HintAction): boolean;
    exit(): void;
    remove(): void;
    handleKey(event: KeyboardEvent): void;
}

export function createHintController(ctx: HintContext): HintController {
    let hintState: HintState | null = null;

    function consume(event: Event): void {
        event.preventDefault();
        event.stopImmediatePropagation();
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
        ctx.refreshStatus();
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

    function remove(): void {
        const state = hintState;
        if (!state) return;
        window.removeEventListener("scroll", repositionHints, true);
        window.removeEventListener("resize", repositionHints);
        state.layer.remove();
        hintState = null;
    }

    function exit(): void {
        if (!hintState) return;
        remove();
        ctx.refreshStatus();
    }

    function activateHint(item: HintItem, action: HintAction): void {
        const el = item.el;
        exit();
        if (action === "select") {
            ctx.selectBlock(el);
            return;
        }
        if (action === "yank-url" || action === "yank-markdown") {
            const href = linkHref(el);
            if (!href) {
                ctx.flashStatusNote("no link");
                return;
            }
            if (action === "yank-url") ctx.copyText(href, "copied link");
            else ctx.copyText(markdownLink(linkLabel(el), href), "copied markdown link");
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

    function enter(action: HintAction): boolean {
        ctx.clearFlashNote();
        exit();
        ctx.clearSelectionState();
        const targets =
            action === "select"
                ? collectSelectableBlocks()
                : action === "yank-url" || action === "yank-markdown"
                  ? collectHintTargets(LINK_SELECTOR)
                  : collectHintTargets(HINT_SELECTOR);
        if (targets.length === 0) {
            ctx.flashStatusNote("no targets");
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

    function handleKey(event: KeyboardEvent): void {
        const state = hintState;
        if (!state) return;
        consume(event);
        if (event.key === "Escape") {
            exit();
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

    return {
        getState: () => hintState,
        enter,
        exit,
        remove,
        handleKey,
    };
}
