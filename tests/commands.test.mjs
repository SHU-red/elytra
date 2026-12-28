// Unit checks for URL/command helpers (pure TS module bundled via esbuild).
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const built = await build({
    entryPoints: [path.join(repoRoot, "src", "content", "commands.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
});
const moduleCode = built.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(moduleCode).toString("base64")}`);
const { resolveInput, goUpUrl, goRootUrl, markdownLink, parseCommand, commandCompletion, START_PAGE_URL } = mod;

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

check("absolute http URL stays a URL", resolveInput("https://example.com/a", "https://current.test/"), {
    kind: "url",
    url: "https://example.com/a",
});
check("bare host gets https", resolveInput("example.com/path", "https://current.test/"), {
    kind: "url",
    url: "https://example.com/path",
});
check("localhost gets http", resolveInput("localhost:8080/i/", "https://current.test/"), {
    kind: "url",
    url: "http://localhost:8080/i/",
});
check("private IP gets http", resolveInput("192.168.1.50:8080", "https://current.test/"), {
    kind: "url",
    url: "http://192.168.1.50:8080/",
});
check("non-URL text searches", resolveInput("helix editor", "https://current.test/"), {
    kind: "search",
    url: "https://duckduckgo.com/?q=helix%20editor",
});
check("javascript scheme is not navigated", resolveInput("javascript:alert(1)", "https://current.test/").kind, "search");
check("empty input is null", resolveInput("   ", "https://current.test/"), null);
check("same-origin path resolves", resolveInput("/docs/page", "https://current.test/a/b"), {
    kind: "url",
    url: "https://current.test/docs/page",
});
check("goUpUrl removes last segment", goUpUrl("https://example.com/a/b/c?x=1#h"), "https://example.com/a/b/");
check("goUpUrl leaves site root", goUpUrl("https://example.com/a"), "https://example.com/");
check("goUpUrl null at root", goUpUrl("https://example.com/"), null);
check("goRootUrl clears path/query", goRootUrl("https://example.com:8080/a/b?x=1#h"), "https://example.com:8080/");
check("markdownLink formats label and url", markdownLink("  A [link]  ", "https://example.com/a_(b)"), "[A \\[link\\]](https://example.com/a_%28b%29)");
check("parseCommand strips colon and splits args", parseCommand("  :open  example.com  "), {
    name: "open",
    args: "example.com",
});
check("parseCommand empty is null", parseCommand(" :  "), null);
check(
    "command completion filters command names by prefix",
    commandCompletion("ta")?.candidates.map(candidate => candidate.value),
    ["tabnew", "tabclose", "tabnext", "tabprevious"]
);
check("command completion gives the replacement span", commandCompletion("ta")?.start, 0);
check("command completion gives the prefix end", commandCompletion("ta")?.end, 2);
check(
    "command completion completes yank arguments",
    {
        start: commandCompletion("yank se")?.start,
        end: commandCompletion("yank se")?.end,
        values: commandCompletion("yank se")?.candidates.map(candidate => candidate.value),
    },
    { start: 5, end: 7, values: ["selection"] }
);
check(
    "command completion completes set keymap values",
    commandCompletion("set keymap v")?.candidates.map(candidate => candidate.value),
    ["vim"]
);
check(
    "command completion completes set keys",
    commandCompletion("set e")?.candidates.map(candidate => candidate.value),
    ["enabled"]
);
check("command completion returns null for unknown commands", commandCompletion("zzz"), null);
check("start page URL targets Ladybird start page", START_PAGE_URL, "about:newtab");
check("command completion includes home", commandCompletion("ho")?.candidates.map(candidate => candidate.value), ["home"]);
check("command completion includes q tab close", commandCompletion("q")?.candidates.map(candidate => candidate.value), ["q"]);
check(
    "command completion fuzzy matches command names",
    commandCompletion("tbn")?.candidates.map(candidate => candidate.value),
    ["tabnew", "tabnext"]
);

console.log(`commands: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
