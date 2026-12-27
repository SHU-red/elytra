// Pure URL and command-line helpers shared by the content script and unit tests.

export interface NavigationTarget {
    kind: "url" | "search";
    url: string;
}

export const START_PAGE_URL = "about:newtab";

export interface ParsedCommand {
    name: string;
    args: string;
}

export interface CommandSpec {
    readonly name: string;
    readonly usage: string;
}

export interface CommandCandidate {
    readonly value: string;
    readonly display: string;
}

export interface CommandCompletion {
    readonly start: number;
    readonly end: number;
    readonly prefix: string;
    readonly candidates: CommandCandidate[];
}

export const COMMAND_SPECS: readonly CommandSpec[] = [
    { name: "open", usage: "<url>" },
    { name: "tabnew", usage: "[url]" },
    { name: "tabclose", usage: "" },
    { name: "tabnext", usage: "" },
    { name: "tabprevious", usage: "" },
    { name: "back", usage: "" },
    { name: "forward", usage: "" },
    { name: "reload", usage: "" },
    { name: "find", usage: "<query>" },
    { name: "yank", usage: "url|title|selection|markdown" },
    { name: "ignore", usage: "[pattern]" },
    { name: "set", usage: "keymap|enabled <value>" },
    { name: "help", usage: "" },
    { name: "home", usage: "[new]" },
];

const SEARCH_BASE = "https://duckduckgo.com/?q=";
const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "file:", "ftp:"]);
const LOCAL_HOST =
    /^(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})(?::\d+)?(?:[/?#].*)?$/i;
const HOST_SHAPE =
    /^(?:(?:localhost|\[[0-9a-f:]+\]|(?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?)(?:[/?#].*)?$/i;

export function resolveInput(raw: string, currentUrl: string): NavigationTarget | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
    if (hasScheme && !LOCAL_HOST.test(trimmed) && !/^[a-z0-9-]+:\d+(?:[/?#]|$)/i.test(trimmed)) {
        try {
            const url = new URL(trimmed);
            if (ALLOWED_PROTOCOLS.has(url.protocol)) return { kind: "url", url: url.href };
        } catch {}
        return { kind: "search", url: `${SEARCH_BASE}${encodeURIComponent(trimmed)}` };
    }

    if (trimmed.startsWith("//")) {
        return { kind: "url", url: `https:${trimmed}` };
    }

    if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
        try {
            return { kind: "url", url: new URL(trimmed, currentUrl).href };
        } catch {}
    }

    if (!/\s/.test(trimmed) && HOST_SHAPE.test(trimmed)) {
        const scheme = LOCAL_HOST.test(trimmed) ? "http" : "https";
        try {
            return { kind: "url", url: new URL(`${scheme}://${trimmed}`).href };
        } catch {}
    }

    return { kind: "search", url: `${SEARCH_BASE}${encodeURIComponent(trimmed)}` };
}

export function goUpUrl(currentUrl: string): string | null {
    let url: URL;
    try {
        url = new URL(currentUrl);
    } catch {
        return null;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.pathname || url.pathname === "/") return null;
    const cleaned = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
    const slash = cleaned.lastIndexOf("/");
    url.pathname = slash <= 0 ? "/" : cleaned.slice(0, slash + 1);
    url.search = "";
    url.hash = "";
    return url.href;
}

export function goRootUrl(currentUrl: string): string {
    try {
        const url = new URL(currentUrl);
        if (url.origin === "null") return currentUrl;
        return `${url.origin}/`;
    } catch {
        return currentUrl;
    }
}

export function markdownLink(label: string, url: string): string {
    const text = label.replace(/\s+/g, " ").trim().replace(/[[\]]/g, "\\$&");
    const href = url.replace(/\(/g, "%28").replace(/\)/g, "%29");
    return `[${text}](${href})`;
}

export function parseCommand(raw: string): ParsedCommand | null {
    const trimmed = raw.trim().replace(/^:\s*/, "");
    if (!trimmed) return null;
    const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(trimmed);
    if (!match) return null;
    return { name: match[1].toLowerCase(), args: (match[2] ?? "").trim() };
}

export function commandCompletion(raw: string): CommandCompletion | null {
    const input = raw.replace(/^:\s*/, "");
    if (!input.includes(" ")) {
        const prefix = input.trim().toLowerCase();
        const start = input.length - input.trimStart().length;
        const candidates = COMMAND_SPECS.filter(spec => spec.name.startsWith(prefix)).map(spec => ({
            value: spec.name,
            display: spec.usage ? `${spec.name} ${spec.usage}` : spec.name,
        }));
        if (candidates.length === 0) return null;
        return { start, end: start + prefix.length, prefix, candidates };
    }

    const commandMatch = /^(\s*)(\S+)(\s+)([\s\S]*)$/.exec(input);
    if (!commandMatch) return null;
    const name = commandMatch[2].toLowerCase();
    if (!COMMAND_SPECS.some(spec => spec.name === name)) return null;
    const args = commandMatch[4];
    const tokenMatch = /^(.*\s)?(\S*)$/.exec(args);
    const prefix = tokenMatch?.[2] ?? "";
    const before = args.slice(0, Math.max(0, args.length - prefix.length));
    const words = before.trim().split(/\s+/).filter(Boolean);
    let values: string[] = [];
    if (name === "yank" && words.length === 0) values = ["url", "title", "selection", "markdown"];
    else if (name === "set") {
        if (words.length === 0) values = ["keymap", "enabled"];
        else if (words.length === 1 && words[0] === "keymap") values = ["helix", "vim"];
        else if (words.length === 1 && words[0] === "enabled") values = ["true", "false"];
    }
    const lowerPrefix = prefix.toLowerCase();
    const candidates = values
        .filter(value => value.startsWith(lowerPrefix))
        .map(value => ({ value, display: value }));
    if (candidates.length === 0) return null;
    const start = input.length - prefix.length;
    return { start, end: input.length, prefix, candidates };
}
