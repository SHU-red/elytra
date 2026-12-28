// Command/URL prompt completion menu, candidate cycling, and hint text.
import { commandCompletion } from "./commands";
import type { CommandPrompt } from "./types";

export interface CompletionView {
    root: HTMLDivElement | null;
    menu: HTMLDivElement | null;
    doc: HTMLDivElement | null;
}

export function ensureCompletionEl(view: CompletionView): HTMLDivElement {
    if (view.root && view.root.isConnected) return view.root;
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
    view.root = root;
    view.menu = menu;
    view.doc = doc;
    return root;
}

export function hideCompletionMenu(view: CompletionView): void {
    if (view.root) view.root.classList.add("elytra-completion--hidden");
}

export function renderCompletionMenu(view: CompletionView, prompt: CommandPrompt): void {
    if (prompt.kind === "regex" || !prompt.completion || prompt.completion.candidates.length === 0) {
        hideCompletionMenu(view);
        return;
    }
    ensureCompletionEl(view);
    if (!view.menu || !view.doc || !view.root) return;
    const state = prompt.completion;
    view.menu.replaceChildren();
    const rows = Math.min(state.candidates.length, 10);
    view.menu.style.gridTemplateRows = `repeat(${rows}, auto)`;
    for (let index = 0; index < state.candidates.length; index++) {
        const candidate = state.candidates[index];
        const item = document.createElement("div");
        item.className = "elytra-completion-item";
        item.classList.toggle("is-selected", index === state.index);
        item.textContent = candidate.label ?? candidate.display;
        view.menu.appendChild(item);
    }
    let active = state.index >= 0 ? state.candidates[state.index] : undefined;
    if (!active && prompt.kind === "command") {
        const token = prompt.input.value.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
        active = state.candidates.find(candidate => candidate.value.toLowerCase() === token);
    }
    if (!active && prompt.kind === "url") active = state.candidates[0];
    const detail = active?.detail?.trim() ?? "";
    view.doc.textContent = detail;
    view.doc.classList.toggle("elytra-completion-doc--hidden", detail.length === 0);
    view.root.classList.remove("elytra-completion--hidden");
}

export function resetCommandCompletion(prompt: CommandPrompt): void {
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

export function updateCommandCompletionHint(prompt: CommandPrompt): void {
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

export function cycleCommandCompletion(
    view: CompletionView,
    prompt: CommandPrompt,
    delta: 1 | -1,
    refreshStatus: () => void
): void {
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
    updateCommandCompletionHint(prompt);
    renderCompletionMenu(view, prompt);
    refreshStatus();
}
