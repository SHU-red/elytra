// Settings for the keymap preset, global enable switch, and wildcard ignored sites.
import { DEFAULT_KEYMAP, KEYMAPS, normalizeKeymap, type KeymapId } from "../content/keymaps";
import { normalizeEnabled, normalizeIgnoredPatterns } from "../content/pattern";

const form = document.getElementById("keymap-form") as HTMLFormElement | null;
const statusEl = document.getElementById("save-status") as HTMLParagraphElement | null;
const enabledToggle = document.getElementById("enabled-toggle") as HTMLInputElement | null;
const behaviorStatusEl = document.getElementById("behavior-status") as HTMLParagraphElement | null;
const ignoredTextarea = document.getElementById("ignored-patterns") as HTMLTextAreaElement | null;
const ignoredStatusEl = document.getElementById("ignored-status") as HTMLParagraphElement | null;

if (!form) {
    throw new Error("elytra options: #keymap-form is missing");
}

const radios = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="keymap"]'));
const choices = Array.from(form.querySelectorAll<HTMLLabelElement>(".choice"));
let ignoredSaveTimer = 0;

function titleOf(id: KeymapId): string {
    const title = KEYMAPS[id].title;
    return id === DEFAULT_KEYMAP ? `${title} (default)` : title;
}

function paint(): void {
    for (const label of choices) {
        const input = label.querySelector<HTMLInputElement>('input[name="keymap"]');
        label.classList.toggle("is-selected", Boolean(input?.checked));
    }
}

function show(value: unknown, saved: boolean): void {
    const id = normalizeKeymap(value);
    for (const radio of radios) radio.checked = radio.value === id;
    paint();
    if (saved && statusEl) statusEl.textContent = `Saved — ${titleOf(id)} keybinds apply to open pages now.`;
}

function showEnabled(value: unknown, saved: boolean): void {
    const enabled = normalizeEnabled(value);
    if (enabledToggle) enabledToggle.checked = enabled;
    if (saved && behaviorStatusEl) {
        behaviorStatusEl.textContent = enabled ? "Saved — elytra is enabled everywhere." : "Saved — elytra is off everywhere.";
    }
}

function showIgnored(value: unknown, saved: boolean): void {
    const patterns = normalizeIgnoredPatterns(value);
    if (ignoredTextarea && document.activeElement !== ignoredTextarea) {
        ignoredTextarea.value = patterns.join("\n");
    }
    if (saved && ignoredStatusEl) {
        const count = patterns.length;
        ignoredStatusEl.textContent = `Saved — ${count} ignored pattern${count === 1 ? "" : "s"} apply to open pages now.`;
    }
}

browser.storage.local
    .get({ keymap: DEFAULT_KEYMAP, enabled: true, ignoredPatterns: [] })
    .then(
        items => {
            show(items.keymap, false);
            showEnabled(items.enabled, false);
            showIgnored(items.ignoredPatterns, false);
        },
        () => {
            show(DEFAULT_KEYMAP, false);
            showEnabled(true, false);
            showIgnored([], false);
        }
    );

form.addEventListener("change", event => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const id = normalizeKeymap(target.value);
    show(id, false);
    browser.storage.local.set({ keymap: id }).then(
        () => show(id, true),
        (error: unknown) => {
            if (statusEl) {
                statusEl.textContent = `Could not save: ${error instanceof Error ? error.message : String(error)}`;
            }
        }
    );
});

enabledToggle?.addEventListener("change", () => {
    const enabled = enabledToggle.checked;
    showEnabled(enabled, false);
    browser.storage.local.set({ enabled }).then(
        () => showEnabled(enabled, true),
        (error: unknown) => {
            showEnabled(!enabled, false);
            if (behaviorStatusEl) {
                behaviorStatusEl.textContent = `Could not save: ${error instanceof Error ? error.message : String(error)}`;
            }
        }
    );
});

function saveIgnored(): void {
    if (!ignoredTextarea) return;
    if (ignoredSaveTimer) {
        clearTimeout(ignoredSaveTimer);
        ignoredSaveTimer = 0;
    }
    const patterns = normalizeIgnoredPatterns(ignoredTextarea.value.split(/\r?\n/));
    browser.storage.local.set({ ignoredPatterns: patterns }).then(
        () => showIgnored(patterns, true),
        (error: unknown) => {
            if (ignoredStatusEl) {
                ignoredStatusEl.textContent = `Could not save: ${error instanceof Error ? error.message : String(error)}`;
            }
        }
    );
}

ignoredTextarea?.addEventListener("input", () => {
    ignoredSaveTimer = window.setTimeout(saveIgnored, 300);
});

ignoredTextarea?.addEventListener("blur", () => {
    if (ignoredSaveTimer) saveIgnored();
});

browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.keymap) show(changes.keymap.newValue, false);
    if (changes.enabled) showEnabled(changes.enabled.newValue, false);
    if (changes.ignoredPatterns) showIgnored(changes.ignoredPatterns.newValue, false);
});
