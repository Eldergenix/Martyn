import { Arch, build, Platform } from "electron-builder";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { missingReleaseFeatures } from "../verify-release-features.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
process.chdir(root);
const { devDependencies } = JSON.parse(await readFile("package.json", "utf8"));
const projectDir = resolve(".build/martyn");
const output = resolve(".build/packages");
const downloads = resolve(".build/downloads");
const icon = resolve("docs/assets/martyn/Martyn-Dark.png");
const { platform } = process;
const arch = platform === "darwin" ? (process.env.MARTYN_MAC_ARCH || process.arch) : process.arch;
const entitlements = resolve("scripts/release/entitlements.mac.plist");
const target = {
  darwin: { label: "macOS", types: ["dmg"], executable: "Martyn.app/Contents/MacOS/Martyn" },
  win32: { label: "Windows", types: ["nsis"], executable: "Martyn.exe" },
  linux: { label: "Linux", types: ["AppImage", "deb"], executable: "martyn" },
}[platform];
assert(target && (arch === "x64" || (platform === "darwin" && arch === "arm64")), "Unsupported release host");

// Only the fresh, self-contained research build is passed to electron-builder.
execFileSync(process.execPath, ["scripts/start-nullwright.mjs", "--research"], { stdio: "inherit" });
// Refuse to package a build that lost any integration every release must ship (see AGENTS.md).
const missing = await missingReleaseFeatures(projectDir);
assert.deepEqual(missing, [], "The Martyn build is missing required features:\n- " + missing.join("\n- "));
const { version, name } = JSON.parse(await readFile(join(projectDir, "package.json"), "utf8"));
assert.equal(name, "martyn");
let appDir;
const artifacts = await build({
  projectDir, targets: Platform.current().createTarget(target.types, Arch[arch]), publish: "never",
  config: {
    appId: "com.martyn-ai.desktop", productName: "Martyn",
    directories: { output }, electronVersion: devDependencies.electron,
    files: ["dist/**/*", "package.json"],
    asarUnpack: ["dist/electron-main/nullwright-dictation", "dist/electron-main/night.cjs", "dist/training/**/*"],
    npmRebuild: false, artifactName: "Martyn-" + target.label + "-" + arch + ".${ext}",
    forceCodeSigning: platform === "darwin",
    dmg: { sign: true, writeUpdateInfo: false },
    mac: {
      icon, identity: "Y92483U7GL", hardenedRuntime: true,
      entitlements, entitlementsInherit: entitlements,
      // Submit the signed, outermost disk image in the separate notarization step.
      notarize: false,
      category: "public.app-category.productivity",
      extendInfo: { NSMicrophoneUsageDescription: "Martyn uses the microphone when you start dictation." },
    },
    win: { icon },
    nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true },
    linux: { icon, category: "Office", executableName: "martyn", maintainer: "Eldergenix" },
    afterPack: async context => { appDir = context.appOutDir; },
  },
});
assert.ok(appDir);
if (platform === "darwin") {
  execFileSync("codesign", ["--verify", "--deep", "--strict", join(appDir, "Martyn.app")]);
}
if (platform !== "darwin" && process.env.GITHUB_ACTIONS === "true") {
  // Run on disposable workers only. Never open a developer's current profile.
  const { verify } = await import("./verify.mjs");
  await verify(join(appDir, target.executable), version);
}
await mkdir(downloads, { recursive: true });
for (const type of target.types) {
  const ext = type === "nsis" ? "exe" : type;
  const file = "Martyn-" + target.label + "-" + arch + "." + ext;
  const path = join(output, file);
  assert(artifacts.includes(path) && (await stat(path)).size > 0, "Missing " + file);
  // Mac downloads are staged only after the stapled image passes Gatekeeper.
  if (platform !== "darwin") await copyFile(path, join(downloads, file));
  console.log("Packaged", version, file);
}
