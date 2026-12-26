// Keybind presets. Helix is the default; Vim (Neovim) is the alternative.
// UI labels and option descriptions must stay in sync with this table.

export type KeymapId = "helix" | "vim";

export interface KeymapPreset {
    readonly id: KeymapId;
    /** Short label shown in the status bar. */
    readonly label: string;
    /** Human-readable name shown on the options page. */
    readonly title: string;
    /** Key that scrolls to the bottom of the page. */
    readonly bottom: "ge" | "G";
    /** Helix-only alias for link hints, if any. */
    readonly hintAlias: "gw" | null;
}

export const DEFAULT_KEYMAP: KeymapId = "helix";

export const KEYMAPS: Readonly<Record<KeymapId, Readonly<KeymapPreset>>> = Object.freeze({
    helix: Object.freeze({
        id: "helix",
        label: "helix",
        title: "Helix",
        bottom: "ge",
        hintAlias: "gw",
    }),
    vim: Object.freeze({
        id: "vim",
        label: "vim",
        title: "Vim (Neovim)",
        bottom: "G",
        hintAlias: null,
    }),
});

export function normalizeKeymap(value: unknown): KeymapId {
    return value === "vim" ? "vim" : DEFAULT_KEYMAP;
}
