// Background relay: opens a hint target in a background tab on request from the content script.
// MV2 persistent background page: Ladybird 2026.52 rejects MV3 service-worker-only backgrounds.

type OpenBackgroundTabMessage = { type: "elytra:openBackgroundTab"; url: string };

function isOpenBackgroundTabMessage(value: unknown): value is OpenBackgroundTabMessage {
    if (typeof value !== "object" || value === null) return false;
    const message = value as { type?: unknown; url?: unknown };
    return message.type === "elytra:openBackgroundTab" && typeof message.url === "string";
}

browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isOpenBackgroundTabMessage(message)) return;
    browser.tabs.create({ url: message.url, active: false }).then(
        tab => sendResponse({ ok: true, id: tab.id }),
        (error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
    );
    return true;
});
