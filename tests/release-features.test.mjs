// Guards the integrations that every Martyn build ships. Earlier releases removed them
// behind a MARTYN_RESEARCH build flag. See AGENTS.md before changing anything here.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { missingReleaseFeatures, releaseFeatures } from "../scripts/verify-release-features.mjs";

const read = path => readFile(path, "utf8");

async function sourceFiles(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && /\.(m?[jt]sx?|cjs)$/.test(entry.name)) files.push(join(entry.parentPath, entry.name));
  }
  return files;
}

/** The one line that contains needle, which must render or run unconditionally. */
async function unconditionalLine(path, needle) {
  const lines = (await read(path)).split("\n").filter(line => line.includes(needle));
  assert.equal(lines.length, 1, `${path} should contain ${needle} exactly once`);
  assert.doesNotMatch(lines[0], /&&|process\.env|import\.meta\.env|^\s*if\b/, `${path} gates ${needle}: ${lines[0].trim()}`);
}

test("no build flag strips integrations from the app", async () => {
  for (const dir of ["source/electron-main/nullwright", "source/electron-preload", "source/shared", "frontend/src/bounty", "scripts"]) {
    for (const file of await sourceFiles(dir)) {
      assert.doesNotMatch(await read(file), /MARTYN_RESEARCH/, `${file} reintroduces the release-stripping flag`);
    }
  }
});

test("the release build bundles every integration and desktop control", async () => {
  const script = await read("scripts/start-nullwright.mjs");
  assert.doesNotMatch(script, /sideEffects:\s*false/, "the build must not drop modules' side effects");
  assert.doesNotMatch(script, /artex|notholy|obliteratus|desktopControl|controlOverlay|sandboxes/i,
    "the build script must not single out integrations");
  // A top-level call: every build, release included, copies the desktop-control binary.
  assert.match(script, /^await copyAgentDesktop\(dist\b/m, "every build must copy agent-desktop");
  assert.equal(script.match(/copyAgentDesktop\(/g)?.length, 1, "copyAgentDesktop should be called once, unconditionally");
});

test("every specialist provider stays selectable", async () => {
  const shared = await read("source/shared/nullwright.ts");
  const clouds = shared.match(/const allClouds = \[([^\]]*)\]/)?.[1];
  assert.ok(clouds, "source/shared/nullwright.ts should declare allClouds");
  for (const provider of ["notholy", "hinoki", "lysios", "abliteration"]) assert.match(clouds, new RegExp(`"${provider}"`));
});

test("the workspace shows each integration in every build", async () => {
  await unconditionalLine("frontend/src/bounty/Workspace.tsx", 'onClick={() => navigate("artex")}');
  await unconditionalLine("frontend/src/bounty/Workspace.tsx", 'page === "artex" ? <Artex');
  await unconditionalLine("frontend/src/bounty/Workspace.tsx", "<AgentActivityBar");
  await unconditionalLine("frontend/src/bounty/Settings.tsx", 'section === "sandboxes" ? <Sandboxes');
  await unconditionalLine("frontend/src/bounty/Settings.tsx", 'section === "permissions" ? <PermissionSettings');
  const picker = await read("frontend/src/bounty/ModelPicker.tsx");
  assert.match(picker, /<ObliterateButton /);
  assert.doesNotMatch(picker, /(pinnedModels|shortcuts)[^=\n]*=[^\n]*\?\s*\[\]/, "pinned models and shortcuts must not be emptied");
});

test("CI and the release packager reject a build without the integrations", async () => {
  assert.match(await read(".github/workflows/check.yml"), /node scripts\/verify-release-features\.mjs/);
  const packager = await read("scripts/release/package.mjs");
  const build = packager.indexOf('"scripts/start-nullwright.mjs", "--research"');
  const verify = packager.indexOf("missingReleaseFeatures(projectDir)");
  assert.ok(build >= 0 && verify > build, "the packager should verify the research build right after building it");
});

async function fakeApp({ main, renderer, binary = true }) {
  const app = await mkdtemp(join(tmpdir(), "martyn-features-"));
  await mkdir(join(app, "dist/electron-main/agent-desktop"), { recursive: true });
  await mkdir(join(app, "dist/renderer/assets"), { recursive: true });
  await writeFile(join(app, "dist/electron-main/main.cjs"), main);
  await writeFile(join(app, "dist/renderer/assets/index.js"), renderer);
  if (binary) await writeFile(join(app, "dist/electron-main/agent-desktop/agent-desktop"), "");
  return app;
}

const allMain = releaseFeatures.flatMap(feature => feature.main).join("\n");
const allRenderer = releaseFeatures.flatMap(feature => feature.renderer).join("\n");

test("the verifier accepts a complete build", async () => {
  assert.deepEqual(await missingReleaseFeatures(await fakeApp({ main: allMain, renderer: allRenderer })), []);
});

test("the verifier names each stripped integration", async () => {
  const stripped = await fakeApp({
    main: allMain.replaceAll("artex_start_test", "").replaceAll('"notholy"', ""),
    renderer: allRenderer.replaceAll("Run OBLITERATUS on ", ""),
    binary: false,
  });
  assert.deepEqual(await missingReleaseFeatures(stripped), [
    'NotHoly provider and research tools: main process lacks "notholy"',
    "OBLITERATUS model modification: renderer lacks Run OBLITERATUS on ",
    "ARTEX pentests: main process lacks artex_start_test",
    "Desktop control: no agent-desktop binary in dist/electron-main/agent-desktop",
  ]);
});
