// Background relay: opens a hint target in a background tab on request from the content script.
// MV2 persistent background page: Ladybird 2026.52 rejects MV3 service-worker-only backgrounds.
type OpenBackgroundTabMessage = { type: "elytra:openBackgroundTab"; url: string };
type OpenTabMessage = { type: "elytra:openTab"; url: string };
type TabAction = "new" | "close" | "reopen" | "next" | "prev" | "first" | "last";
type TabActionMessage = { type: "elytra:tabAction"; action: TabAction };
type GoHomeMessage = { type: "elytra:goHome"; newTab: boolean };
type OpenOptionsMessage = { type: "elytra:openOptions" };
type SearchPlacesMessage = { type: "elytra:searchPlaces"; text: string; limit?: number };
interface PlaceResult {
    url: string;
    title: string;
    source: "history" | "bookmark";
}

const TAB_ACTIONS: Readonly<Record<string, true>> = {
    new: true,
    close: true,
    reopen: true,
    next: true,
    prev: true,
    first: true,
    last: true,
};
let lastClosedUrl: string | null = null;

function isOpenTabMessage(value: unknown): value is OpenTabMessage {
    if (typeof value !== "object" || value === null) return false;
    const message = value as { type?: unknown; url?: unknown };
    return message.type === "elytra:openTab" && typeof message.url === "string";
}

function isGoHomeMessage(value: unknown): value is GoHomeMessage {
    if (typeof value !== "object" || value === null) return false;
    const message = value as { type?: unknown; newTab?: unknown };
    return message.type === "elytra:goHome" && typeof message.newTab === "boolean";
}

function isTabActionMessage(value: unknown): value is TabActionMessage {
    if (typeof value !== "object" || value === null) return false;
    const message = value as { type?: unknown; action?: unknown };
    return message.type === "elytra:tabAction" && typeof message.action === "string" && TAB_ACTIONS[message.action] === true;
}

function isOpenBackgroundTabMessage(value: unknown): value is OpenBackgroundTabMessage {
    if (typeof value !== "object" || value === null) return false;
    const message = value as { type?: unknown; url?: unknown };
    return message.type === "elytra:openBackgroundTab" && typeof message.url === "string";
}

function isOpenOptionsMessage(value: unknown): value is OpenOptionsMessage {
    if (typeof value !== "object" || value === null) return false;
    const message = value as { type?: unknown };
    return message.type === "elytra:openOptions";
}

function isSearchPlacesMessage(value: unknown): value is SearchPlacesMessage {
    if (typeof value !== "object" || value === null) return false;
    const message = value as { type?: unknown; text?: unknown; limit?: unknown };
    return (
        message.type === "elytra:searchPlaces" &&
        typeof message.text === "string" &&
        (message.limit === undefined || typeof message.limit === "number")
    );
}

async function runSearchPlaces(text: string, limit = 30): Promise<PlaceResult[]> {
    const query = text.trim();
    const max = Math.max(1, Math.min(50, Math.floor(limit)));
    const results: PlaceResult[] = [];
    const seen = new Set<string>();
    const add = (url: string | undefined, title: string | undefined, source: PlaceResult["source"]): void => {
        if (results.length >= max || !url || !/^(https?|file|ftp):/i.test(url) || seen.has(url)) return;
        seen.add(url);
        results.push({ url, title: (title ?? "").trim() || url, source });
    };
    try {
        if (browser.history?.search) {
            const items = await browser.history.search({ text: query, startTime: 0, maxResults: max });
            for (const item of items) add(item.url, item.title, "history");
        }
    } catch {}
    try {
        if (browser.bookmarks) {
            let nodes: ElytraBookmarkNode[] | null = null;
            if (!query && browser.bookmarks.getRecent) {
                try {
                    nodes = await browser.bookmarks.getRecent(max);
                } catch {}
            }
            if (!nodes && browser.bookmarks.search) nodes = await browser.bookmarks.search(query);
            for (const node of nodes ?? []) add(node.url, node.title, "bookmark");
        }
    } catch {}
    return results;
}

async function runTabAction(action: TabAction, windowId: number | undefined): Promise<{ ok: boolean; error?: string }> {
    if (action === "new") {
        await browser.tabs.create({ active: true });
        return { ok: true };
    }
    if (action === "reopen") {
        if (!lastClosedUrl) return { ok: false, error: "no closed tab" };
        await browser.tabs.create({ url: lastClosedUrl, active: true });
        return { ok: true };
    }
    const tabs = Array.from(
        await browser.tabs.query(windowId !== undefined ? { windowId } : { currentWindow: true })
    ).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (tabs.length === 0) return { ok: false, error: "no tabs" };
    const activeIndex = Math.max(
        0,
        tabs.findIndex(tab => tab.active)
    );
    if (action === "close") {
        const active = tabs[activeIndex];
        if (active?.id === undefined) return { ok: false, error: "no active tab" };
        lastClosedUrl = active.url ?? null;
        await browser.tabs.remove(active.id);
        return { ok: true };
    }
    let targetIndex = activeIndex;
    if (action === "next") targetIndex = (activeIndex + 1) % tabs.length;
    else if (action === "prev") targetIndex = (activeIndex - 1 + tabs.length) % tabs.length;
    else if (action === "first") targetIndex = 0;
    else if (action === "last") targetIndex = tabs.length - 1;
    const target = tabs[targetIndex];
    if (!target || target.id === undefined) return { ok: false, error: "no target tab" };
    await browser.tabs.update(target.id, { active: true });
    return { ok: true };
}

async function getStartPageUrl(): Promise<string> {
    for (const setting of [browser.browserSettings?.newTabPageOverride, browser.browserSettings?.homepageOverride]) {
        if (!setting) continue;
        try {
            const result = await setting.get({});
            if (typeof result?.value === "string" && result.value.trim()) return result.value.trim();
        } catch {}
    }
    return "about:newtab";
}

async function runGoHome(newTab: boolean): Promise<{ ok: boolean; error?: string; id?: number; url?: string }> {
    // Current-tab home navigates to Ladybird's configured start page; a new-tab home opens
    // without a URL so Ladybird applies the same configured start page itself.
    if (!newTab) return { ok: true, url: await getStartPageUrl() };
    const created = await browser.tabs.create({ active: true });
    return { ok: true, id: created.id };
}

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (isSearchPlacesMessage(message)) {
        runSearchPlaces(message.text, message.limit).then(
            results => sendResponse({ ok: true, results }),
            (error: unknown) =>
                sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
        );
        return true;
    }
    if (isOpenOptionsMessage(message)) {
        const pending = browser.runtime.openOptionsPage
            ? Promise.resolve(browser.runtime.openOptionsPage())
            : browser.tabs.create({ url: browser.runtime.getURL("options.html"), active: true });
        pending.then(
            () => sendResponse({ ok: true }),
            (error: unknown) =>
                sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
        );
        return true;
    }
    if (isOpenTabMessage(message)) {
        browser.tabs.create({ url: message.url, active: true }).then(
            tab => sendResponse({ ok: true, id: tab.id }),
            (error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
        );
        return true;
    }
    if (isTabActionMessage(message)) {
        const senderWindow = (sender as { tab?: { windowId?: number } } | undefined)?.tab?.windowId;
        runTabAction(message.action, senderWindow).then(
            result => sendResponse(result),
            (error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
        );
        return true;
    }
    if (isGoHomeMessage(message)) {
        runGoHome(message.newTab).then(
            result => sendResponse(result),
            (error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
        );
        return true;
    }
    if (!isOpenBackgroundTabMessage(message)) return;
    browser.tabs.create({ url: message.url, active: false }).then(
        tab => sendResponse({ ok: true, id: tab.id }),
        (error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
    );
    return true;
});
