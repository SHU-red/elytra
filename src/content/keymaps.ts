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
        label: "hx",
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

export type PrefixKey = "g" | "y" | "m" | "'" | "z";

export interface KeyInfoRow {
    readonly key: string;
    readonly description: string;
}

export interface KeyInfo {
    readonly title: string;
    readonly rows: readonly KeyInfoRow[];
}

export function prefixInfo(prefix: PrefixKey, preset: Readonly<KeymapPreset>): KeyInfo {
    switch (prefix) {
        case "g": {
            const rows: KeyInfoRow[] = [
                { key: "g", description: "Top of page" },
                ...(preset.bottom === "ge" ? [{ key: "e", description: "Bottom of page" }] : []),
                ...(preset.hintAlias === "gw" ? [{ key: "w", description: "Link hints" }] : []),
                { key: "i", description: "Focus first input" },
                { key: "h", description: "Home" },
                { key: "H", description: "Home in new tab" },
                { key: "t", description: "Next tab" },
                { key: "T", description: "Previous tab" },
                { key: "0", description: "First tab" },
                { key: "$", description: "Last tab" },
                { key: "u", description: "Parent URL" },
                { key: "U", description: "Site root" },
                { key: "?", description: "Keybind help" },
            ];
            return { title: "Goto", rows };
        }
        case "y":
            return {
                title: "Yank",
                rows: [
                    { key: "y", description: "URL" },
                    { key: "t", description: "Title" },
                    { key: "m", description: "Markdown link" },
                    { key: "s", description: "Selection" },
                    { key: "f", description: "Link URL" },
                    { key: "F", description: "Markdown link" },
                ],
            };
        case "m":
            return { title: "Mark", rows: [{ key: "a-z", description: "Set mark" }] };
        case "'":
            return {
                title: "Jump",
                rows: [
                    { key: "'", description: "Jump to last jump" },
                    { key: "a-z", description: "Jump to mark" },
                ],
            };
        case "z":
            return {
                title: "Align",
                rows: [
                    { key: "z", description: "Center find match" },
                    { key: "t", description: "Top find match" },
                    { key: "b", description: "Bottom find match" },
                ],
            };
    }
}
