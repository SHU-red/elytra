// Wildcard ignore patterns: match hostname + pathname; `*` matches any characters.
// Hosts are case-insensitive; paths are case-sensitive; scheme, port, query and hash are ignored.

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
    for (const pattern of normalizeIgnoredPatterns(patterns)) {
        const slash = pattern.indexOf("/");
        const hostPattern = (slash === -1 ? pattern : pattern.slice(0, slash)).toLowerCase();
        const pathPattern = slash === -1 ? null : pattern.slice(slash);
        if (!globMatch(hostPattern, host)) continue;
        if (pathPattern !== null && !globMatch(pathPattern, path)) continue;
        return pattern;
    }
    return null;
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
