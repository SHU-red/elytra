// Regenerates docs/screenshots via headless Ladybird (no visible window, no input injection).
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import {
    repoRoot,
    distDir,
    detectLadybird,
    startTestServer,
    stageExtension,
    createProfile,
    readExtensionId,
    readExtensionUuid,
    runScreenshot,
    runText,
} from "./lib/ladybird.mjs";

execFileSync(process.execPath, [path.join(repoRoot, "scripts", "build.mjs")], { cwd: repoRoot, stdio: "inherit" });

const ladybird = detectLadybird();
const server = await startTestServer();
const stage = await stageExtension(distDir, ladybird.flatpak);
const profile = await createProfile(ladybird.flatpak);
const outDir = path.join(repoRoot, "docs", "screenshots");
await mkdir(outDir, { recursive: true });
const tempDir = await mkdtemp(path.join(path.dirname(stage.dir), "shots-"));
let shotHints = null;
let shotTyped = null;
let shotCommand = null;
let shotOptions = null;

try {
    const hintsPath = path.join(tempDir, "hints.png");
    const hints = await runScreenshot(ladybird, {
        extDir: stage.dir,
        profileDir: profile.dir,
        url: `${server.baseUrl}/shot-hints.html`,
        outPath: hintsPath,
        width: 900,
        height: 640,
        delay: 2,
    });
    if (hints.code !== 0) throw new Error(`hints screenshot failed:\n${hints.output}`);
    await cp(hintsPath, path.join(outDir, "hints.png"));
    shotHints = path.join(outDir, "hints.png");

    const typedPath = path.join(tempDir, "typed.png");
    const typed = await runScreenshot(ladybird, {
        extDir: stage.dir,
        profileDir: profile.dir,
        url: `${server.baseUrl}/shot-typed.html`,
        outPath: typedPath,
        width: 900,
        height: 640,
        delay: 2,
    });
    if (typed.code !== 0) throw new Error(`typed screenshot failed:\n${typed.output}`);
    await cp(typedPath, path.join(outDir, "typed.png"));
    shotTyped = path.join(outDir, "typed.png");

    const commandPath = path.join(tempDir, "command.png");
    const command = await runScreenshot(ladybird, {
        extDir: stage.dir,
        profileDir: profile.dir,
        url: `${server.baseUrl}/shot-command.html`,
        outPath: commandPath,
        width: 900,
        height: 640,
        delay: 2,
    });
    if (command.code !== 0) throw new Error(`command screenshot failed:\n${command.output}`);
    await cp(commandPath, path.join(outDir, "command.png"));
    shotCommand = path.join(outDir, "command.png");

    // Warm-up creates the extension UUID binding so the options page can be loaded by its moz-extension URL.
    const warmUp = await runText(ladybird, {
        extDir: stage.dir,
        profileDir: profile.dir,
        url: `${server.baseUrl}/blank.html`,
    });
    if (warmUp.code !== 0) throw new Error(`options warm-up failed:\n${warmUp.output}`);
    const uuid = await readExtensionUuid(profile.dir, await readExtensionId());

    const optionsPath = path.join(tempDir, "options.png");
    const options = await runScreenshot(ladybird, {
        extDir: stage.dir,
        profileDir: profile.dir,
        url: `moz-extension://${uuid}/options.html`,
        outPath: optionsPath,
        width: 900,
        height: 1550,
        delay: 1,
    });
    if (options.code !== 0) throw new Error(`options screenshot failed:\n${options.output}`);
    await cp(optionsPath, path.join(outDir, "options.png"));
    shotOptions = path.join(outDir, "options.png");
} finally {
    await rm(tempDir, { recursive: true, force: true });
    await profile.cleanup();
    await stage.cleanup();
    await server.close();
}

console.log(
    `Screenshots written: ${path.relative(repoRoot, shotHints)}, ${path.relative(repoRoot, shotTyped)}, ${path.relative(repoRoot, shotCommand)}, ${path.relative(repoRoot, shotOptions)}`
);
