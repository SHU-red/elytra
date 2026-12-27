// Wildcard ignore patterns: match hostname + pathname; an optional `:port` on the host restricts the port.
// `*` matches any characters. Hosts are case-insensitive; paths are case-sensitive; scheme, query and hash are ignored.

export const DEFAULT_ENABLED = true;
export const DEFAULT_IGNORED_PATTERNS: readonly string[] = Object.freeze([]);

export function normalizeIgnoredPatterns(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const seen: Set<string> = new Set();
    const patterns: string[] = [];
    for (const entry of value) {
        if (typeof entry !== "string") continue;
        const trimmed = entry.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        patterns.push(trimmed);
    }
    return patterns;
}

export function normalizeEnabled(value: unknown): boolean {
    return typeof value === "boolean" ? value : DEFAULT_ENABLED;
}

export function matchIgnoredPattern(url: string, patterns: readonly string[]): string | null {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname || "/";
    const port =
        parsed.port ||
        (parsed.protocol === "http:" ? "80" : parsed.protocol === "https:" ? "443" : "");
    for (const pattern of normalizeIgnoredPatterns(patterns)) {
        const slash = pattern.indexOf("/");
        const rawHost = slash === -1 ? pattern : pattern.slice(0, slash);
        const pathPattern = slash === -1 ? null : pattern.slice(slash);
        const { host: hostPattern, port: portPattern } = parseHostPattern(rawHost);
        if (!globMatch(hostPattern, host)) continue;
        if (portPattern !== null && !globMatch(portPattern, port)) continue;
        if (pathPattern !== null && !globMatch(pathPattern, path)) continue;
        return pattern;
    }
    return null;
}

function parseHostPattern(pattern: string): { host: string; port: string | null } {
    if (pattern.startsWith("[")) {
        const close = pattern.indexOf("]");
        if (close !== -1) {
            const rest = pattern.slice(close + 1);
            return {
                host: pattern.slice(0, close + 1).toLowerCase(),
                port: rest.startsWith(":") ? rest.slice(1).toLowerCase() : null,
            };
        }
    }
    const colon = pattern.lastIndexOf(":");
    if (colon > 0) {
        return { host: pattern.slice(0, colon).toLowerCase(), port: pattern.slice(colon + 1).toLowerCase() };
    }
    return { host: pattern.toLowerCase(), port: null };
}

function globMatch(pattern: string, text: string): boolean {
    let p = 0;
    let t = 0;
    let star = -1;
    let starText = 0;
    while (t < text.length) {
        if (p < pattern.length && pattern[p] !== "*" && pattern[p] === text[t]) {
            p += 1;
            t += 1;
        } else if (p < pattern.length && pattern[p] === "*") {
            star = p;
            p += 1;
            starText = t;
        } else if (star !== -1) {
            p = star + 1;
            starText += 1;
            t = starText;
        } else {
            return false;
        }
    }
    while (p < pattern.length && pattern[p] === "*") p += 1;
    return p === pattern.length;
}
