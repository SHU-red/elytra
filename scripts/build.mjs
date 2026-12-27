// Builds dist/elytra: strict typecheck via tsc, bundles TS with esbuild, copies static assets.
import { execFileSync } from "node:child_process";
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = path.join(repoRoot, "src");
const outDir = path.join(repoRoot, "dist", "elytra");
const tscBin = path.join(repoRoot, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

execFileSync(tscBin, ["--noEmit"], { cwd: repoRoot, stdio: "inherit" });

await build({
    entryPoints: {
        "content/elytra": path.join(srcDir, "content", "elytra.ts"),
        background: path.join(srcDir, "background.ts"),
        options: path.join(srcDir, "options", "options.ts"),
        newtab: path.join(srcDir, "newtab", "newtab.ts"),
    },
    outdir: outDir,
    bundle: true,
    format: "iife",
    target: "es2022",
    logLevel: "warning",
});

for (const [from, to] of [
    ["manifest.json", "manifest.json"],
    ["content/elytra.css", "content/elytra.css"],
    ["options/options.html", "options.html"],
    ["options/options.css", "options.css"],
    ["newtab/newtab.html", "newtab.html"],
    ["newtab/newtab.css", "newtab.css"],
]) {
    await cp(path.join(srcDir, from), path.join(outDir, to));
}

console.log(`Built ${path.relative(repoRoot, outDir)}`);
