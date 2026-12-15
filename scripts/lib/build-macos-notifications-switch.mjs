import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sourceDirectory = path.join(repoRoot, "native/macos-notifications-switch");
const cacheDirectory = path.join(repoRoot, ".build/macos-notifications-switch");
const nativeFiles = ["notifications-switch.node", "libPraxaNotificationsSwitch.dylib"];

function cachedNodeHeaders() {
  const configured = process.env.PRAXA_NODE_HEADERS?.trim();
  if (configured) {
    const directory = path.resolve(configured);
    if (existsSync(path.join(directory, "node_api.h"))) return directory;
    throw new Error("PRAXA_NODE_HEADERS must name an existing directory containing node_api.h.");
  }
  // N-API uses the stable C ABI. No Electron/V8 headers or downloads are needed.
  for (const cache of [path.join(homedir(), "Library/Caches/node-gyp"), path.join(homedir(), ".cache/node-gyp")]) {
    if (!existsSync(cache)) continue;
    const versions = readdirSync(cache).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of versions) {
      const directory = path.join(cache, version, "include/node");
      if (existsSync(path.join(directory, "node_api.h"))) return directory;
    }
  }
  throw new Error("Native macOS notifications need existing node_api.h headers. Set PRAXA_NODE_HEADERS to their directory.");
}

/** Build only this native control, then copy its two runtime files into dist/native. */
export function buildMacOSNotificationsSwitch(outputDirectory) {
  if (process.platform !== "darwin") return false;
  const headers = cachedNodeHeaders();
  const digest = createHash("sha256");
  for (const file of ["NotificationsSwitch.swift", "addon.c"]) digest.update(readFileSync(path.join(sourceDirectory, file)));
  digest.update(readFileSync(fileURLToPath(import.meta.url)));
  digest.update(`${process.arch}:${headers}`);
  const fingerprint = digest.digest("hex");
  const fingerprintPath = path.join(cacheDirectory, "source.sha256");
  const cacheValid = existsSync(fingerprintPath) && readFileSync(fingerprintPath, "utf8") === fingerprint
    && nativeFiles.every(file => existsSync(path.join(cacheDirectory, file)));
  if (!cacheValid) {
    const temporaryDirectory = `${cacheDirectory}.tmp-${process.pid}`;
    rmSync(temporaryDirectory, { recursive: true, force: true });
    mkdirSync(temporaryDirectory, { recursive: true });
    const swiftLibrary = path.join(temporaryDirectory, nativeFiles[1]);
    try {
      execFileSync("/usr/bin/swiftc", ["-swift-version", "5", "-O", "-emit-library",
        "-module-name", "PraxaNotificationsSwitch", "-target", `${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-macosx13.0`,
        "-Xlinker", "-install_name", "-Xlinker", `@rpath/${nativeFiles[1]}`,
        path.join(sourceDirectory, "NotificationsSwitch.swift"), "-o", swiftLibrary], { stdio: "pipe" });
      const exports = execFileSync("/usr/bin/nm", ["-gU", swiftLibrary], { encoding: "utf8" });
      for (const symbol of ["praxa_notifications_switch_update", "praxa_notifications_switch_remove"]) {
        if (!exports.split("\n").some(line => line.endsWith(` _${symbol}`))) throw new Error(`Swift native entry is not exported: ${symbol}`);
      }
      // Only Node's APIs may remain dynamically resolved. Missing Swift entry
      // points must fail the link instead of becoming null call targets.
      const cSource = readFileSync(path.join(sourceDirectory, "addon.c"), "utf8");
      const nodeImports = [...new Set(cSource.match(/\bnapi_[a-z0-9_]+(?=\()/g) ?? [])]
        .map(symbol => `-Wl,-U,_${symbol}`);
      execFileSync("/usr/bin/clang", ["-O2", "-std=c11", "-DNAPI_VERSION=8", "-bundle",
        ...nodeImports, "-mmacosx-version-min=13.0", "-I", headers,
        path.join(sourceDirectory, "addon.c"), "-L", temporaryDirectory, "-lPraxaNotificationsSwitch",
        "-Wl,-rpath,@loader_path", "-o", path.join(temporaryDirectory, nativeFiles[0])], { stdio: "pipe" });
      writeFileSync(path.join(temporaryDirectory, "source.sha256"), fingerprint);
      rmSync(cacheDirectory, { recursive: true, force: true });
      renameSync(temporaryDirectory, cacheDirectory);
    } catch (error) {
      rmSync(temporaryDirectory, { recursive: true, force: true });
      const details = error?.stderr?.toString().trim() || error?.message || String(error);
      throw new Error(`Native macOS notifications switch could not compile: ${details}`);
    }
  }
  if (outputDirectory) {
    mkdirSync(outputDirectory, { recursive: true });
    for (const file of nativeFiles) cpSync(path.join(cacheDirectory, file), path.join(outputDirectory, file));
  }
  return true;
}
