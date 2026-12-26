// Packages dist/elytra into dist/elytra.zip with manifest.json at the archive root.
// Uses `zip` when available and falls back to Python's zipfile module.
import { execFileSync } from "node:child_process";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extDir = path.join(repoRoot, "dist", "elytra");
const zipPath = path.join(repoRoot, "dist", "elytra.zip");

await rm(zipPath, { force: true });
// Only list real files: Python's zipfile CLI duplicates/mangles paths when a directory entry is passed.
const files = [];
for (const entry of await readdir(extDir, { recursive: true })) {
    if ((await stat(path.join(extDir, entry))).isFile()) files.push(entry.split(path.sep).join("/"));
}

let packaged = false;
try {
    execFileSync("zip", ["-q", "-r", zipPath, ...files], { cwd: extDir, stdio: "inherit" });
    packaged = true;
} catch {}
if (!packaged) {
    // Python's `-m zipfile -c` loses directory paths; build the archive explicitly with relative names.
    const script = [
        "import os, sys, zipfile",
        "archive, root = sys.argv[1], sys.argv[2]",
        "with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as zf:",
        "    for dirpath, _, filenames in os.walk(root):",
        "        for name in sorted(filenames):",
        "            full = os.path.join(dirpath, name)",
        "            zf.write(full, os.path.relpath(full, root))",
    ].join("\n");
    execFileSync("python3", ["-c", script, zipPath, extDir], { stdio: "inherit" });
}

console.log(`Packaged ${path.relative(repoRoot, zipPath)} (${files.length} files)`);
