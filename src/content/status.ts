// Status info popup spec and rendering. The status bar stays state-only.
import { prefixInfo, type KeymapPreset, type PrefixKey } from "./keymaps";
import type { CommandPrompt, FindState, Mode } from "./types";

export interface InfoRow {
    key: string;
    description: string;
}

export interface ModalInfo {
    signature: string;
    title: string;
    rows: ReadonlyArray<InfoRow>;
}

export interface ModalInfoContext {
    mode: Mode;
    prefix: PrefixKey | null;
    keymap: Readonly<KeymapPreset>;
    selectionActive: boolean;
    commandPrompt: CommandPrompt | null;
    findState: FindState | null;
    activeFindLink: boolean;
}

export function modalInfoFor(ctx: ModalInfoContext): ModalInfo | null {
    if (ctx.prefix) {
        const info = prefixInfo(ctx.prefix, ctx.keymap);
        return { signature: `prefix:${ctx.prefix}:${ctx.keymap.id}`, title: info.title, rows: info.rows };
    }
    if (ctx.mode === "select" && ctx.selectionActive) {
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
    if (ctx.mode === "command" && ctx.commandPrompt) {
        if (ctx.commandPrompt.kind === "regex") {
            const split = ctx.commandPrompt.regexMode === "split";
            return {
                signature: `prompt:regex:${split ? "split" : "select"}`,
                title: split ? "Split selection" : "Select matches",
                rows: [
                    { key: "Enter", description: split ? "Split selection" : "Select matches" },
                    { key: "Esc", description: "Cancel" },
                ],
            };
        }
        if (ctx.commandPrompt.kind === "url") {
            const newTab = ctx.commandPrompt.newTab;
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
    if (ctx.mode === "find" && ctx.findState) {
        if (ctx.findState.open) {
            return {
                signature: "find:edit",
                title: "Find",
                rows: [
                    { key: "Enter", description: "Lock search" },
                    { key: "Esc", description: "Cancel" },
                ],
            };
        }
        return {
            signature: `find:lock:${ctx.activeFindLink ? "link" : "plain"}`,
            title: "Find",
            rows: [
                { key: "n / N", description: "Next / previous match" },
                ...(ctx.activeFindLink ? [{ key: "Enter", description: "Open link" }] : []),
                { key: "Esc", description: "Clear search" },
            ],
        };
    }
    return null;
}

export function renderInfoPopup(el: HTMLDivElement, titleText: string, rows: ReadonlyArray<InfoRow>): void {
    el.replaceChildren();
    const title = document.createElement("div");
    title.className = "elytra-info-title";
    title.textContent = titleText;
    el.appendChild(title);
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
        el.appendChild(line);
    }
    el.classList.remove("elytra-info--hidden");
}
