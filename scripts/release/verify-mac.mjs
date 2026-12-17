// Verify the actual distribution image, including the app a user would drag out.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const arch = process.env.MARTYN_MAC_ARCH || process.arch;
assert(process.platform === "darwin" && ["arm64", "x64"].includes(arch));
const name = "Martyn-macOS-" + arch + ".dmg";
const image = resolve(".build/packages", name);
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: "inherit" });
const read = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const version = JSON.parse(await readFile("package.json", "utf8")).version.split("-")[0];
const identity = '=anchor apple generic and certificate leaf[subject.OU] = "Y92483U7GL" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists';

run("codesign", "--verify", "--strict", "-R", identity, image);
run("xcrun", "stapler", "validate", image);
run("spctl", "--assess", "--type", "open", "--context", "context:primary-signature", "-vv", image);
const mount = await mkdtemp(join(tmpdir(), "martyn-dmg-"));
try {
  run("hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, image);
  try {
    const app = join(mount, "Martyn.app");
    const executable = join(app, "Contents/MacOS/Martyn");
    const helper = join(app, "Contents/Resources/app.asar.unpacked/dist/electron-main/nullwright-dictation");
    assert.equal(read("plutil", "-extract", "CFBundleShortVersionString", "raw", join(app, "Contents/Info.plist")), version);
    for (const binary of [executable, helper]) {
      assert.equal(read("lipo", "-archs", binary), arch === "arm64" ? "arm64" : "x86_64");
    }
    run("codesign", "--verify", "--strict", "--deep", "-R", identity + ' and identifier "com.martyn-ai.desktop"', app);
    run("codesign", "--verify", "--strict", "-R", identity, helper);
    run("spctl", "--assess", "--type", "execute", "-vv", app);
    if (process.env.GITHUB_ACTIONS === "true") {
      const { verify } = await import("./verify.mjs");
      await verify(executable, version);
    }
  } finally {
    run("hdiutil", "detach", mount);
  }
} finally {
  await rmdir(mount);
}
await mkdir(".build/downloads", { recursive: true });
await copyFile(image, join(".build/downloads", name));
console.log("Verified Martyn", version, name);
