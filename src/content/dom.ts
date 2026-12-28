// DOM geometry, shadow-root traversal, visibility, and text visibility helpers.

export const CHROME_SELECTOR =
    "nav, header, footer, aside, [role='navigation'], [role='banner'], [role='contentinfo'], [role='complementary'], #elytra-status, #elytra-hint-layer, #elytra-find, #elytra-command, #elytra-help, #elytra-info, #elytra-completion";
export const FIND_EXCLUDED_SELECTOR =
    "script, style, noscript, textarea, input, select, option, svg, [contenteditable]:not([contenteditable='false'])";
export const FIELD_TYPES: Readonly<Record<string, true>> = {
    text: true,
    search: true,
    email: true,
    url: true,
    tel: true,
    password: true,
    number: true,
    date: true,
    "datetime-local": true,
    month: true,
    week: true,
    time: true,
};
const NON_TEXT_INPUT_TYPES: Readonly<Record<string, true>> = {
    button: true,
    submit: true,
    reset: true,
    checkbox: true,
    radio: true,
    file: true,
    image: true,
    hidden: true,
    range: true,
    color: true,
};

export function isEditable(el: Element | null): boolean {
    if (!el) return false;
    if ((el as HTMLElement).isContentEditable) return true;
    if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
    if (el.tagName === "INPUT") {
        const type = ((el as HTMLInputElement).getAttribute("type") || "text").toLowerCase();
        return NON_TEXT_INPUT_TYPES[type] !== true;
    }
    return false;
}

export function isVisible(el: HTMLElement): boolean {
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
    return true;
}

export function parentAcrossShadow(node: Element): Element | null {
    if (node.parentElement) return node.parentElement;
    const root = node.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
}

export function collectRoots(): Array<Document | ShadowRoot> {
    const roots: Array<Document | ShadowRoot> = [document];
    for (let i = 0; i < roots.length; i++) {
        for (const el of roots[i].querySelectorAll("*")) {
            if (el.shadowRoot) roots.push(el.shadowRoot);
        }
    }
    return roots;
}

export function queryAllDeep<T extends Element>(selector: string): T[] {
    const found: T[] = [];
    for (const root of collectRoots()) {
        found.push(...root.querySelectorAll<T>(selector));
    }
    return found;
}

export function deepActiveElement(): Element | null {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) {
        active = active.shadowRoot.activeElement;
    }
    return active;
}

export function deepElementFromPoint(x: number, y: number): Element | null {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
        const inner = el.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === el) break;
        el = inner;
    }
    return el;
}

export function intersectsViewport(rect: DOMRect): boolean {
    return rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
}

export function withinRoot(el: Element, root: Element): boolean {
    if (el === root || root.contains(el)) return true;
    let node: Node | null = el.getRootNode();
    while (node instanceof ShadowRoot) {
        node = node.host;
        if (node === root || root.contains(node)) return true;
        node = node.getRootNode();
    }
    return false;
}

export function isChromeElement(el: Element): boolean {
    return Boolean(el.closest(CHROME_SELECTOR));
}

export function isHiddenElement(el: Element, cache: WeakMap<Element, boolean>): boolean {
    const cached = cache.get(el);
    if (cached !== undefined) return cached;
    let hidden = false;
    if (el !== document.body && el !== document.documentElement) {
        const style = getComputedStyle(el);
        hidden =
            style.display === "none" ||
            Number(style.opacity) === 0 ||
            style.getPropertyValue("content-visibility") === "hidden";
        if (
            !hidden &&
            (style.overflowX === "hidden" ||
                style.overflowX === "clip" ||
                style.overflowY === "hidden" ||
                style.overflowY === "clip")
        ) {
            const rect = el.getBoundingClientRect();
            hidden = rect.width <= 1 || rect.height <= 1;
        }
        const parent = parentAcrossShadow(el);
        if (!hidden && parent) hidden = isHiddenElement(parent, cache);
    }
    cache.set(el, hidden);
    return hidden;
}

export function isTextNodeVisible(node: Text, hiddenCache: WeakMap<Element, boolean>): boolean {
    const parent = node.parentElement;
    if (!parent) return false;
    const style = getComputedStyle(parent);
    if (style.visibility === "hidden" || style.visibility === "collapse") return false;
    if (isHiddenElement(parent, hiddenCache)) return false;
    for (const rect of parent.getClientRects()) {
        if (rect.width > 1 && rect.height > 1) return true;
    }
    if (style.display === "contents") {
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
            if (rect.width > 1 && rect.height > 1) return true;
        }
    }
    return false;
}
