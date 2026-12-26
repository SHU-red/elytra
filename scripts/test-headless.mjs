// Decoupled headless Ladybird test runner: runs helix + vim preset pages with no window and no input injection.
import { execFileSync } from "node:child_process";
import path from "node:path";
import {
    repoRoot,
    distDir,
    detectLadybird,
    startTestServer,
    stageExtension,
    createProfile,
    readExtensionId,
    seedStorage,
    runText,
} from "./lib/ladybird.mjs";

function summarize(label, output) {
    const passes = output.split("\n").filter(line => line.startsWith("PASS "));
    const fails = output.split("\n").filter(line => line.startsWith("FAIL "));
    console.log(`${label}: ${passes.length} passed, ${fails.length} failed`);
    if (fails.length > 0 || !output.includes("SUMMARY: ALL PASS")) {
        console.error(output.trim());
        return false;
    }
    return true;
}

execFileSync(process.execPath, [path.join(repoRoot, "scripts", "build.mjs")], { cwd: repoRoot, stdio: "inherit" });

const ladybird = detectLadybird();
console.log(`Ladybird: ${ladybird.label}`);
const extensionId = await readExtensionId();
const server = await startTestServer();
const stage = await stageExtension(distDir, ladybird.flatpak);
let ok = true;
let helixProfile = null;

try {
    helixProfile = await createProfile(ladybird.flatpak);
    const helix = await runText(ladybird, {
        extDir: stage.dir,
        profileDir: helixProfile.dir,
        url: `${server.baseUrl}/helix-test.html`,
    });
    ok = summarize("helix", helix.output) && ok;
} finally {
    await helixProfile?.cleanup();
}

let vimProfile = null;
try {
    vimProfile = await createProfile(ladybird.flatpak);
    // Warm-up run creates the profile UUID binding; then seed storage.local.keymap and test the real read path.
    const warmUp = await runText(ladybird, {
        extDir: stage.dir,
        profileDir: vimProfile.dir,
        url: `${server.baseUrl}/blank.html`,
    });
    if (warmUp.code !== 0) {
        console.error(warmUp.output);
        throw new Error("vim preset warm-up run failed");
    }
    await seedStorage(vimProfile.dir, extensionId, { keymap: "vim" });
    const vim = await runText(ladybird, {
        extDir: stage.dir,
        profileDir: vimProfile.dir,
        url: `${server.baseUrl}/vim-test.html`,
    });
    ok = summarize("vim", vim.output) && ok;
} finally {
    await vimProfile?.cleanup();
    await stage.cleanup();
    await server.close();
}

if (!ok) process.exit(1);
