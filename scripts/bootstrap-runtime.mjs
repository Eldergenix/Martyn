import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, copyFile, mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { archivedDmg, archivedWindowsInstaller, assertSupportedRuntimePlatform, cachedDmg, cachedRuntimeApp, cachedWindowsInstaller, dmgSha256, dmgUrl, windowsInstallerSha256, windowsInstallerUrl } from "./lib/config.mjs";
import { run } from "./lib/process.mjs";
import { cacheRuntimeFromApp, hydrateSourcePayloadFromRuntime, validateRuntimeApp } from "./lib/runtime.mjs";
import { SYSTEM_TOOLS } from "./lib/system-tools.mjs";

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function sha256(target) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  return hash.digest("hex");
}

async function downloadDmg() {
  await mkdir(path.dirname(cachedDmg), { recursive: true });
  if (await exists(cachedDmg)) {
    const digest = await sha256(cachedDmg);
    if (digest === dmgSha256) return;
    await rm(cachedDmg, { force: true });
  }

  if (await exists(archivedDmg)) {
    const archivedDigest = await sha256(archivedDmg);
    if (archivedDigest !== dmgSha256) {
      throw new Error(`Archived DMG checksum mismatch: expected ${dmgSha256}, got ${archivedDigest}. Run git lfs pull before bootstrapping.`);
    }
    console.log(`Using archived release ${archivedDmg}`);
    await copyFile(archivedDmg, cachedDmg);
    return;
  }

  console.log(`Downloading ${dmgUrl}`);
  const response = await fetch(dmgUrl, { redirect: "follow" });
  if (!response.ok || response.body == null) {
    throw new Error(`Download failed: HTTP ${response.status}`);
  }
  const partial = `${cachedDmg}.partial`;
  await rm(partial, { force: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(partial, { mode: 0o600 }));
  const digest = await sha256(partial);
  if (digest !== dmgSha256) {
    await rm(partial, { force: true });
    throw new Error(`DMG checksum mismatch: expected ${dmgSha256}, got ${digest}`);
  }
  await rename(partial, cachedDmg);
}

async function extractRuntime() {
  const mountRoot = await mkdtemp(path.join(tmpdir(), "grok-bot-018-mount-"));
  let attached = false;
  try {
    await run(SYSTEM_TOOLS.hdiutil, ["attach", "-readonly", "-nobrowse", "-mountpoint", mountRoot, cachedDmg]);
    attached = true;
    await cacheRuntimeFromApp(path.join(mountRoot, "Grok Bot.app"));
  } finally {
    if (attached) await run(SYSTEM_TOOLS.hdiutil, ["detach", mountRoot]);
    await rm(mountRoot, { recursive: true, force: true });
  }
}

assertSupportedRuntimePlatform();

async function downloadWindowsInstaller() {
  await mkdir(path.dirname(cachedWindowsInstaller), { recursive: true });
  if (await exists(cachedWindowsInstaller) && await sha256(cachedWindowsInstaller) === windowsInstallerSha256) return;
  const configuredInstaller = process.env.GROK_BOT_WINDOWS_INSTALLER?.trim();
  const installer = configuredInstaller || archivedWindowsInstaller;
  if (await exists(installer)) {
    const digest = await sha256(installer);
    if (digest === windowsInstallerSha256) {
      await copyFile(installer, cachedWindowsInstaller);
      return;
    }
    const pointer = (await readFile(installer)).subarray(0, 43).toString("utf8").startsWith("version https://git-lfs.github.com/spec/v1");
    if (configuredInstaller || !pointer) throw new Error(`Windows installer checksum mismatch at ${installer}; expected ${windowsInstallerSha256}, got ${digest}.`);
  }
  const response = await fetch(windowsInstallerUrl, { redirect: "follow" });
  if (!response.ok || response.body == null) {
    throw new Error(`Windows installer download failed: HTTP ${response.status}. Hydrate the original Windows archive with git lfs pull, or set GROK_BOT_WINDOWS_INSTALLER to the matching 0.18.0 installer.`);
  }
  const partial = `${cachedWindowsInstaller}.partial`;
  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(partial, { mode: 0o600 }));
    const digest = await sha256(partial);
    if (digest !== windowsInstallerSha256) throw new Error(`Windows installer checksum mismatch: expected ${windowsInstallerSha256}, got ${digest}`);
    await rename(partial, cachedWindowsInstaller);
  } finally {
    await rm(partial, { force: true });
  }
}

const configuredApp = process.env.GROK_BOT_018_APP?.trim();
let runtimeApp;
if (configuredApp) {
  runtimeApp = await cacheRuntimeFromApp(configuredApp);
} else if (await exists(cachedRuntimeApp)) {
  runtimeApp = await validateRuntimeApp(cachedRuntimeApp);
} else {
  if (process.platform === "win32") {
    await downloadWindowsInstaller();
    const { extractWindowsRuntimeInstaller } = await import("./lib/windows-runtime.mjs");
    await extractWindowsRuntimeInstaller(cachedWindowsInstaller, cachedRuntimeApp);
  } else {
    await downloadDmg();
    await extractRuntime();
  }
  runtimeApp = await validateRuntimeApp(cachedRuntimeApp);
}

const hydrated = await hydrateSourcePayloadFromRuntime(runtimeApp);

console.log(`Runtime ready: ${cachedRuntimeApp}`);
console.log(`Checksum-pinned source payload ready: ${hydrated.destination} (${hydrated.sha256})`);
console.log("The checksum-pinned app supplies only the Electron shell, ABI-matched native dependencies, and explicitly documented build fallbacks.");
