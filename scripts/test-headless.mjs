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
const frameServer = await startTestServer();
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
    const scroll = await runText(ladybird, {
        extDir: stage.dir,
        profileDir: helixProfile.dir,
        url: `${server.baseUrl}/internal-scroll.html`,
    });
    ok = summarize("scroll", scroll.output) && ok;
    for (const layoutPage of ["layout-root", "layout-short", "layout-inner", "layout-flex"]) {
        const layout = await runText(ladybird, {
            extDir: stage.dir,
            profileDir: helixProfile.dir,
            url: `${server.baseUrl}/${layoutPage}.html`,
        });
        ok = summarize(layoutPage, layout.output) && ok;
    }
    const actions = await runText(ladybird, {
        extDir: stage.dir,
        profileDir: helixProfile.dir,
        url: `${server.baseUrl}/actions-test.html`,
    });
    ok = summarize("actions", actions.output) && ok;
    const selection = await runText(ladybird, {
        extDir: stage.dir,
        profileDir: helixProfile.dir,
        url: `${server.baseUrl}/selection-test.html`,
    });
    ok = summarize("selection", selection.output) && ok;
    const iframe = await runText(ladybird, {
        extDir: stage.dir,
        profileDir: helixProfile.dir,
        url: `${server.baseUrl}/iframe-test.html?frame=${encodeURIComponent(`${frameServer.baseUrl}/iframe-child.html`)}`,
    });
    ok = summarize("iframe", iframe.output) && ok;
} finally {
    await helixProfile?.cleanup();
}

async function runSeeded(label, seed, pagePath, extras = []) {
    let profile = null;
    try {
        profile = await createProfile(ladybird.flatpak);
        // Warm-up run creates the profile UUID binding; then seed storage.local and test the real read path.
        const warmUp = await runText(ladybird, {
            extDir: stage.dir,
            profileDir: profile.dir,
            url: `${server.baseUrl}/blank.html`,
        });
        if (warmUp.code !== 0) {
            console.error(warmUp.output);
            throw new Error(`${label} warm-up run failed`);
        }
        await seedStorage(profile.dir, extensionId, seed);
        const result = await runText(ladybird, {
            extDir: stage.dir,
            profileDir: profile.dir,
            url: `${server.baseUrl}/${pagePath}`,
        });
        let ok = summarize(label, result.output);
        for (const extra of extras) {
            const extraResult = await runText(ladybird, {
                extDir: stage.dir,
                profileDir: profile.dir,
                url: `${server.baseUrl}/${extra.pagePath}`,
            });
            ok = summarize(extra.label, extraResult.output) && ok;
        }
        return ok;
    } finally {
        await profile?.cleanup();
    }
}

try {
    ok =
        (await runSeeded("vim", { keymap: "vim" }, "vim-test.html", [
            { label: "actions-vim", pagePath: "actions-test.html" },
        ])) && ok;
    ok =
        (await runSeeded(
            "ignore",
            { ignoredPatterns: ["*.example.com", "127.0.0.1/ignored-*"] },
            "ignored-site.html"
        )) && ok;
    ok = (await runSeeded("disabled", { enabled: false }, "off-test.html")) && ok;
} finally {
    await stage.cleanup();
    await server.close();
    await frameServer.close();
}

if (!ok) process.exit(1);
