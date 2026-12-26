// Shared decoupled/headless Ladybird helpers for tests and screenshots.
// Never launches a visible window: display environment variables are stripped and --headless* is used.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const distDir = path.join(repoRoot, "dist", "elytra");
export const testsDir = path.join(repoRoot, "tests", "headless");

const FLATPAK_APP_ID = "org.ladybird.Ladybird";
const SLOW_IMAGE_DELAY_MS = 2000;
const SLOW_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64"
);

const MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
};

export function detectLadybird() {
    const override = process.env.LADYBIRD;
    if (override) return { prefix: [override], flatpak: false, label: override };

    const flatpak = spawnSync("flatpak", ["info", FLATPAK_APP_ID], { stdio: "ignore" });
    if (flatpak.status === 0) {
        return { prefix: ["flatpak", "run", FLATPAK_APP_ID], flatpak: true, label: `flatpak ${FLATPAK_APP_ID}` };
    }

    const native = spawnSync("sh", ["-c", "command -v ladybird"], { encoding: "utf8" });
    if (native.status === 0 && native.stdout.trim()) {
        return { prefix: [native.stdout.trim()], flatpak: false, label: native.stdout.trim() };
    }

    throw new Error(
        "Ladybird not found. Install the Flatpak (flatpak install flathub org.ladybird.Ladybird) or set LADYBIRD=/path/to/ladybird."
    );
}

// Flatpak's Ladybird only sees ~/Downloads by default, so staged copies and profiles live there.
function sharedScratchDir(flatpak) {
    if (process.env.ELYTRA_STAGE_DIR) return process.env.ELYTRA_STAGE_DIR;
    return flatpak ? path.join(os.homedir(), "Downloads") : os.tmpdir();
}

export async function startTestServer() {
    const server = createServer(async (request, response) => {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");

        if (url.pathname === "/slow.png") {
            setTimeout(() => {
                response.writeHead(200, {
                    "Content-Type": "image/png",
                    "Content-Length": SLOW_PNG.length,
                    "Cache-Control": "no-store",
                });
                response.end(SLOW_PNG);
            }, SLOW_IMAGE_DELAY_MS);
            return;
        }

        const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "blank.html";
        const filePath = path.resolve(testsDir, relative);
        if (filePath !== testsDir && !filePath.startsWith(testsDir + path.sep)) {
            response.writeHead(403);
            response.end();
            return;
        }
        try {
            const data = await readFile(filePath);
            response.writeHead(200, {
                "Content-Type": MIME_TYPES[path.extname(filePath)] ?? "application/octet-stream",
                "Cache-Control": "no-store",
            });
            response.end(data);
        } catch {
            response.writeHead(404);
            response.end("not found");
        }
    });

    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    return {
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise(resolve => server.close(() => resolve())),
    };
}

export async function stageExtension(extensionDir, flatpak) {
    if (!flatpak) return { dir: extensionDir, cleanup: async () => {} };
    const base = sharedScratchDir(flatpak);
    await mkdir(base, { recursive: true });
    const root = await mkdtemp(path.join(base, ".elytra-ext-"));
    const dir = path.join(root, "extension");
    await cp(extensionDir, dir, { recursive: true });
    return { dir, cleanup: () => rm(root, { recursive: true, force: true }) };
}

export async function createProfile(flatpak) {
    const base = sharedScratchDir(flatpak);
    await mkdir(base, { recursive: true });
    const dir = await mkdtemp(path.join(base, flatpak ? ".elytra-profile-" : "elytra-profile-"));
    return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

export async function readExtensionId() {
    const manifest = JSON.parse(await readFile(path.join(repoRoot, "src", "manifest.json"), "utf8"));
    const id = manifest?.browser_specific_settings?.gecko?.id;
    if (typeof id !== "string") throw new Error("src/manifest.json has no browser_specific_settings.gecko.id");
    return id;
}

export async function readExtensionUuid(profileDir, extensionId) {
    const uuidsPath = path.join(profileDir, "data", "Extensions", "ExtensionUUIDs.json");
    const uuids = JSON.parse(await readFile(uuidsPath, "utf8"));
    const uuid = uuids?.[extensionId]?.uuid;
    if (typeof uuid !== "string") throw new Error(`No UUID for ${extensionId} in ${uuidsPath}`);
    return uuid;
}

// Writes browser.storage.local / keymap before a run so content scripts exercise the real storage read path.
export async function seedStorage(profileDir, extensionId, value) {
    const uuid = await readExtensionUuid(profileDir, extensionId);
    const storageDir = path.join(profileDir, "data", "Extensions", "Storage", uuid);
    await mkdir(storageDir, { recursive: true });
    await writeFile(path.join(storageDir, "local.json"), JSON.stringify(value));
    return uuid;
}

export function runLadybird(ladybird, args, { timeoutMs = 30000 } = {}) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env };
        delete env.WAYLAND_DISPLAY;
        delete env.DISPLAY;

        const child = spawn(ladybird.prefix[0], [...ladybird.prefix.slice(1), ...args], {
            env,
            stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "";
        child.stdout.on("data", chunk => {
            output += chunk;
        });
        child.stderr.on("data", chunk => {
            output += chunk;
        });
        const timer = setTimeout(() => {
            child.kill("SIGKILL");
            reject(new Error(`Ladybird headless timed out after ${timeoutMs} ms\n${output}`));
        }, timeoutMs);
        child.on("error", error => {
            clearTimeout(timer);
            reject(error);
        });
        child.on("close", (code, signal) => {
            clearTimeout(timer);
            resolve({ code, signal, output });
        });
    });
}

export function textArgs({ extDir, profileDir, url }) {
    return ["--headless=text", "--profile-path", profileDir, "--load-extension", extDir, url];
}

export function screenshotArgs({ extDir, profileDir, url, outPath, width, height, delay }) {
    return [
        "--headless",
        "--screenshot-path",
        outPath,
        "--screenshot-delay",
        String(delay),
        "--window-width",
        String(width),
        "--window-height",
        String(height),
        "--profile-path",
        profileDir,
        "--load-extension",
        extDir,
        url,
    ];
}

export async function runText(ladybird, options, { timeoutMs = 30000 } = {}) {
    return runLadybird(ladybird, textArgs(options), { timeoutMs });
}

export async function runScreenshot(ladybird, options, { timeoutMs = 30000 } = {}) {
    return runLadybird(ladybird, screenshotArgs(options), { timeoutMs });
}
