// Background relay: opens a hint target in a background tab on request from the content script.
// MV2 persistent background page: Ladybird 2026.52 rejects MV3 service-worker-only backgrounds.
type OpenBackgroundTabMessage = { type: "elytra:openBackgroundTab"; url: string };
type OpenTabMessage = { type: "elytra:openTab"; url: string };
type TabAction = "new" | "close" | "reopen" | "next" | "prev" | "first" | "last";
type TabActionMessage = { type: "elytra:tabAction"; action: TabAction };
type GoHomeMessage = { type: "elytra:goHome"; newTab: boolean };
type OpenOptionsMessage = { type: "elytra:openOptions" };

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

async function runGoHome(newTab: boolean): Promise<{ ok: boolean; error?: string; id?: number }> {
    // Current-tab home is handled by direct about:newtab navigation in the content script.
    // Ladybird's tabs API rejects about:newtab URLs, so a new-tab home opens without a URL
    // and lets the browser use its configured new-tab/start page and extension override.
    if (!newTab) return { ok: false, error: "current-tab home uses page navigation" };
    const created = await browser.tabs.create({ active: true });
    return { ok: true, id: created.id };
}

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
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
