import { createHash } from "node:crypto";
import { access, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractAll, extractFile } from "@electron/asar";
import { cacheDir, cachedRuntimeApp, runtimeExecutablePath, runtimeResourcesPath, sourceAppDir, upstreamAsarSha256, upstreamVersion, windowsInstallerSha256 } from "./config.mjs";
import { capture, run } from "./process.mjs";
import { SYSTEM_TOOLS } from "./system-tools.mjs";

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

export async function windowsRuntimeIdentity(appPath, { expectedSha256 = process.env.GROK_BOT_WINDOWS_ASAR_SHA256?.trim() } = {}) {
  let origin;
  try { origin = JSON.parse(await readFile(path.join(appPath, "runtime-origin.json"), "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  if (expectedSha256 != null && !/^[0-9a-f]{64}$/i.test(expectedSha256)) throw new Error("GROK_BOT_WINDOWS_ASAR_SHA256 must be a full SHA-256 digest.");
  if (origin != null && (origin.schemaVersion !== 1 || origin.platform !== "win32" || origin.arch !== "x64"
      || origin.version !== upstreamVersion || !/^[0-9a-f]{64}$/i.test(origin.asarSha256)
      || !/^[0-9a-f]{64}$/i.test(origin.executableSha256)
      || (origin.installerSha256 !== windowsInstallerSha256 && origin.pinSource !== "explicit-asar-pin"))) {
    throw new Error(`Unrecognized Windows runtime origin at ${appPath}`);
  }
  const expected = expectedSha256?.toLowerCase() ?? origin?.asarSha256;
  if (origin != null && expected !== origin.asarSha256) throw new Error(`Windows runtime origin does not match its explicit ASAR pin at ${appPath}`);
  if (expected == null) {
    throw new Error("An installed Windows runtime requires GROK_BOT_WINDOWS_ASAR_SHA256, or bootstrap from the checksum-pinned Windows installer.");
  }
  const archive = path.join(runtimeResourcesPath(appPath, "win32"), "app.asar");
  const actualSha256 = sha256(await readFile(archive));
  if (actualSha256 !== expected) throw new Error(`Upstream app.asar checksum mismatch: expected ${expected}, got ${actualSha256}`);
  const executable = await readFile(runtimeExecutablePath(appPath, "win32"));
  const peOffset = executable.length >= 64 ? executable.readUInt32LE(0x3c) : -1;
  if (executable.toString("ascii", 0, 2) !== "MZ" || peOffset < 0 || peOffset + 6 > executable.length
      || executable.toString("ascii", peOffset, peOffset + 4) !== "PE\0\0" || executable.readUInt16LE(peOffset + 4) !== 0x8664) {
    throw new Error(`Expected a Windows x64 Grok Bot executable at ${appPath}`);
  }
  const executableSha256 = sha256(executable);
  if (origin?.executableSha256 != null && origin.executableSha256 !== executableSha256) {
    throw new Error(`Windows runtime executable checksum mismatch at ${appPath}`);
  }
  return origin ?? { schemaVersion: 1, platform: "win32", arch: "x64", version: upstreamVersion,
    asarSha256: actualSha256, executableSha256, pinSource: "explicit-asar-pin" };
}

export async function validateRuntimeApp(appPath, { platform = process.platform } = {}) {
  if (platform === "win32") {
    await windowsRuntimeIdentity(appPath);
    const archive = path.join(runtimeResourcesPath(appPath, platform), "app.asar");
    const metadata = JSON.parse(extractFile(archive, "package.json").toString("utf8"));
    if (metadata.version !== upstreamVersion) throw new Error(`Expected Grok Bot ${upstreamVersion}, got ${metadata.version} at ${appPath}`);
    if (!(await stat(`${archive}.unpacked`)).isDirectory()) throw new Error(`Incomplete Grok Bot runtime at ${appPath}`);
    return appPath;
  }
  if (platform !== "darwin") throw new Error(`Unsupported desktop platform: ${platform}`);
  const infoPlist = path.join(appPath, "Contents", "Info.plist");
  const executable = path.join(appPath, "Contents", "MacOS", "Grok Bot");
  const unpacked = path.join(appPath, "Contents", "Resources", "app.asar.unpacked");
  const version = await capture(SYSTEM_TOOLS.plutil, ["-extract", "CFBundleShortVersionString", "raw", infoPlist]);
  if (version !== upstreamVersion) {
    throw new Error(`Expected Grok Bot ${upstreamVersion}, got ${version} at ${appPath}`);
  }
  if (!(await stat(executable)).isFile() || !(await stat(unpacked)).isDirectory()) {
    throw new Error(`Incomplete Grok Bot runtime at ${appPath}`);
  }
  return appPath;
}

export async function resolveRuntimeApp() {
  const configured = process.env.GROK_BOT_018_APP?.trim();
  if (configured) {
    return await validateRuntimeApp(path.resolve(configured));
  }
  if (await exists(cachedRuntimeApp)) {
    return await validateRuntimeApp(cachedRuntimeApp);
  }
  throw new Error("Missing 0.18.0 runtime. Run `npm run bootstrap` first.");
}

export async function cacheRuntimeFromApp(source) {
  const validated = await validateRuntimeApp(path.resolve(source));
  if (path.resolve(validated) === path.resolve(cachedRuntimeApp)) return validated;
  const windowsOrigin = process.platform === "win32" ? await windowsRuntimeIdentity(validated) : null;
  const runtimeDir = path.dirname(cachedRuntimeApp);
  await mkdir(runtimeDir, { recursive: true });
  await rm(cachedRuntimeApp, { recursive: true, force: true });
  if (process.platform === "darwin") await run(SYSTEM_TOOLS.ditto, [validated, cachedRuntimeApp]);
  else {
    await cp(validated, cachedRuntimeApp, { recursive: true, dereference: false, preserveTimestamps: true });
    await writeFile(path.join(cachedRuntimeApp, "runtime-origin.json"), `${JSON.stringify(windowsOrigin, null, 2)}\n`);
  }
  return await validateRuntimeApp(cachedRuntimeApp);
}

export async function hydrateSourcePayloadFromAsar(archive, {
  destination = sourceAppDir,
  expectedSha256 = upstreamAsarSha256,
} = {}) {
  if (typeof expectedSha256 !== "string" || !/^[0-9a-f]{64}$/i.test(expectedSha256)) {
    throw new Error("Hydrating an upstream ASAR requires its explicit SHA-256 identity.");
  }
  const bytes = await readFile(archive);
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  if (actualSha256 !== expectedSha256) {
    throw new Error(`Upstream app.asar checksum mismatch: expected ${expectedSha256}, got ${actualSha256}`);
  }

  const hydrationRoot = path.join(cacheDir, "source-payloads");
  await mkdir(hydrationRoot, { recursive: true });
  const temporary = await mkdtemp(path.join(hydrationRoot, "grok-bot-018-"));
  try {
    extractAll(archive, temporary);
    for (const required of [
      "dist/electron-main/main.cjs",
      "dist/host/host-main.cjs",
      "dist/renderer/index.html",
    ]) {
      if (!(await stat(path.join(temporary, required))).isFile()) {
        throw new Error(`Upstream app.asar is missing ${required}`);
      }
    }
    await mkdir(destination, { recursive: true });
    await rm(path.join(destination, "dist"), { recursive: true, force: true });
    await cp(path.join(temporary, "dist"), path.join(destination, "dist"), {
      recursive: true,
      dereference: false,
      preserveTimestamps: true,
    });
    await writeFile(path.join(destination, "dist", "upstream-runtime.json"), `${JSON.stringify({
      schemaVersion: 1, platform: process.platform, arch: process.arch, version: upstreamVersion, asarSha256: actualSha256,
    }, null, 2)}\n`);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  return { archive, sha256: actualSha256, destination: path.join(destination, "dist") };
}

export async function hydrateSourcePayloadFromRuntime(runtimeApp, options = {}) {
  const validated = await validateRuntimeApp(runtimeApp);
  const archive = path.join(runtimeResourcesPath(validated), "app.asar");
  const expectedSha256 = process.platform === "win32" ? (await windowsRuntimeIdentity(validated)).asarSha256 : upstreamAsarSha256;
  return hydrateSourcePayloadFromAsar(archive, { expectedSha256, ...options });
}

export async function copyTree(source, destination) {
  await rm(destination, { recursive: true, force: true });
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true, dereference: false, preserveTimestamps: true });
}
