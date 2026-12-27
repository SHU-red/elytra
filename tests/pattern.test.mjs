// Unit checks for wildcard ignore-pattern matching (pure helper, bundled from TS via esbuild).
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const built = await build({
    entryPoints: [path.join(repoRoot, "src", "content", "pattern.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
});
const moduleCode = built.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(moduleCode).toString("base64")}`);
const { normalizeIgnoredPatterns, matchIgnoredPattern } = mod;

let passed = 0;
let failed = 0;
function check(name, actual, expected) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        passed += 1;
        console.log(`PASS ${name}`);
    } else {
        failed += 1;
        console.error(`FAIL ${name}: expected ${e}, got ${a}`);
    }
}

check(
    "normalizes and dedupes patterns",
    normalizeIgnoredPatterns([" example.com ", "", 3, "example.com", "*.example.com"]),
    ["example.com", "*.example.com"]
);
check("non-array normalizes to empty", normalizeIgnoredPatterns("example.com"), []);
check(
    "exact host ignores all paths, query, hash and port",
    matchIgnoredPattern("https://example.com:8443/some/path?q=1#top", ["example.com"]),
    "example.com"
);
check(
    "exact host does not match subdomain",
    matchIgnoredPattern("https://mail.example.com/inbox", ["example.com"]),
    null
);
check(
    "wildcard subdomain matches subdomains but not apex",
    [
        matchIgnoredPattern("https://a.example.com/x", ["*.example.com"]),
        matchIgnoredPattern("https://deep.a.example.com/x", ["*.example.com"]),
        matchIgnoredPattern("https://example.com/x", ["*.example.com"]),
    ],
    ["*.example.com", "*.example.com", null]
);
check(
    "host glob matches hostname",
    matchIgnoredPattern("http://127.0.0.1:8080/foo", ["127.0.0.*"]),
    "127.0.0.*"
);
check(
    "host port pattern matches that port only",
    [
        matchIgnoredPattern("http://192.168.178.55:8080/i/?rid=6b3103beef375", ["192.168.178.55:8080/*"]),
        matchIgnoredPattern("http://192.168.178.55:8081/i/?rid=6b3103beef375", ["192.168.178.55:8080/*"]),
    ],
    ["192.168.178.55:8080/*", null]
);
check(
    "port pattern supports wildcard",
    matchIgnoredPattern("https://example.com:8443/x", ["example.com:*"]),
    "example.com:*"
);
check(
    "path glob matches hostname + pathname only",
    [
        matchIgnoredPattern("http://127.0.0.1:8080/ignored-site.html?x=1", ["127.0.0.1/ignored-*"]),
        matchIgnoredPattern("http://127.0.0.1:8080/other.html", ["127.0.0.1/ignored-*"]),
    ],
    ["127.0.0.1/ignored-*", null]
);
check(
    "star matches every site",
    matchIgnoredPattern("https://anything.invalid/any/path", ["*"]),
    "*"
);
check(
    "host matching is case-insensitive",
    matchIgnoredPattern("https://EXAMPLE.com/Path", ["example.com"]),
    "example.com"
);
check(
    "first matching pattern wins",
    matchIgnoredPattern("https://a.example.com/x", ["*.example.com", "a.example.com"]),
    "*.example.com"
);
check(
    "query and hash are ignored in matching",
    matchIgnoredPattern("https://example.com/admin?next=/other", ["example.com/admin?next=*"]),
    null
);
check("invalid URLs do not match", matchIgnoredPattern("not a url", ["*"]), null);

console.log(`pattern: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
