// Generates dist/updates.json for self-hosted WebExtension update_url consumers (Mozilla format).
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(await readFile(path.join(repoRoot, "package.json"), "utf8"));
const extensionManifest = JSON.parse(await readFile(path.join(repoRoot, "src", "manifest.json"), "utf8"));
const version = pkg.version;
if (extensionManifest.version !== version) {
    throw new Error(`version mismatch: package.json ${version} vs src/manifest.json ${extensionManifest.version}`);
}
const extensionId = extensionManifest.browser_specific_settings?.gecko?.id;
if (!extensionId) throw new Error("manifest is missing browser_specific_settings.gecko.id");

const zipPath = path.join(repoRoot, "dist", "elytra.zip");
const digest = createHash("sha256").update(await readFile(zipPath)).digest("hex");
const repo = process.env.GITHUB_REPOSITORY || "SHU-red/elytra";
const releaseTag = process.env.RELEASE_TAG || `v${version}`;
const zipName = `elytra-${version}.zip`;
const updateLink = `https://github.com/${repo}/releases/download/${releaseTag}/${zipName}`;
const updateManifest = {
    addons: {
        [extensionId]: {
            updates: [
                {
                    version,
                    update_link: updateLink,
                    update_hash: `sha256:${digest}`,
                },
            ],
        },
    },
};

const outPath = path.join(repoRoot, "dist", "updates.json");
await writeFile(outPath, JSON.stringify(updateManifest, null, 2) + "\n");
console.log(`Wrote ${path.relative(repoRoot, outPath)} for ${extensionId} ${version}`);
