// Minimal WebExtension typings for the browser.* APIs elytra uses.
// Ladybird 2026.52 exposes the promise-based browser namespace in extension pages,
// the background page and content scripts (content scripts get runtime/storage/i18n/extension only).

interface ElytraRuntime {
    sendMessage(message: unknown): Promise<unknown>;
    getURL(path: string): string;
    openOptionsPage?: () => Promise<void> | void;
    onMessage: {
        addListener(
            listener: (message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | void
        ): void;
    };
}

interface ElytraStorageArea {
    get(defaults: Record<string, unknown>): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
}

interface ElytraStorage {
    local: ElytraStorageArea;
    onChanged: {
        addListener(
            listener: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, areaName: string) => void
        ): void;
    };
}

interface ElytraTab {
    id?: number;
    index?: number;
    active?: boolean;
    url?: string;
    windowId?: number;
}

interface ElytraTabs {
    create(properties: { url?: string; active?: boolean }): Promise<ElytraTab>;
    query(queryInfo: { windowId?: number; currentWindow?: boolean }): Promise<ElytraTab[]>;
    update(tabId: number, properties: { active?: boolean; url?: string }): Promise<ElytraTab>;
    remove(tabId: number): Promise<void>;
}

interface WebExtensionBrowser {
    runtime: ElytraRuntime;
    storage: ElytraStorage;
    tabs: ElytraTabs;
}

declare const browser: WebExtensionBrowser;
