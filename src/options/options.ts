// Settings for the keymap preset. Helix is the default; Vim (Neovim) is the alternative.
import { DEFAULT_KEYMAP, KEYMAPS, normalizeKeymap, type KeymapId } from "../content/keymaps";

const form = document.getElementById("keymap-form") as HTMLFormElement | null;
const statusEl = document.getElementById("save-status") as HTMLParagraphElement | null;

if (!form) {
    throw new Error("elytra options: #keymap-form is missing");
}

const radios = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="keymap"]'));
const choices = Array.from(form.querySelectorAll<HTMLLabelElement>(".choice"));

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

browser.storage.local.get({ keymap: DEFAULT_KEYMAP }).then(
    items => show(items.keymap, false),
    () => show(DEFAULT_KEYMAP, false)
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

browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.keymap) show(changes.keymap.newValue, false);
});
