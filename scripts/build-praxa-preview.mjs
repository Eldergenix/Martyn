import { extractAll } from "@electron/asar";
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reconstructedUpdaterGuard } from "./lib/build-asar.mjs";
import { assertSupportedRuntimePlatform, cachedRuntimeApp, outputApp, reconstructedName, runtimeExecutablePath, runtimeResourcesPath } from "./lib/config.mjs";
import {
  electronMainNodeTarget,
  electronMainProductionBindingInventorySpecs,
  electronMainProductionEntrySource,
} from "./electron-main-production-activation.mjs";
import { hostProductionBindingInventorySpecs, hostProductionEntrySource } from "./host-production-activation.mjs";
import { buildMacOSNotificationsSwitch } from "./lib/build-macos-notifications-switch.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const praxaPreviewAppDirectory = path.join(root, ".build/praxa-preview");
const previewRuntimeStampPath = path.join(root, ".build/praxa-preview-runtime.json");
const previewFiles = [
  "package.json",
  "dist/electron-main/main.cjs",
  "dist/node-agent-coordinator/main.cjs",
  "dist/host/host-main.cjs",
  "dist/electron-preload/preload.cjs",
  "dist/electron-preload/preload-webview.cjs",
  "dist/electron-preload/preload-vnc.cjs",
];

function isRuntimeDirectory(candidate) {
  const executable = runtimeExecutablePath(candidate);
  const archive = path.join(runtimeResourcesPath(candidate), "app.asar");
  return existsSync(executable) && statSync(executable).isFile()
    && existsSync(archive) && statSync(archive).isFile();
}

export function resolvePraxaInstalledApp(configured = process.env.PRAXA_DESKTOP_APP) {
  assertSupportedRuntimePlatform();
  if (configured?.trim()) {
    const installed = path.resolve(configured.trim());
    if (!isRuntimeDirectory(installed)) throw new Error(`Local Praxa runtime not found at ${installed}`);
    return installed;
  }
  const candidates = [
    ...(process.platform === "darwin" ? ["/Applications/Praxa.app", "/Applications/Grok Bot Praxa Local.app"] : []),
    outputApp,
    path.join(root, "dist", process.platform === "win32" ? "Grok Bot 0.18 Reconstructed" : "Grok Bot 0.18 Reconstructed.app"),
    ...(process.env.GROK_BOT_018_APP?.trim() ? [path.resolve(process.env.GROK_BOT_018_APP.trim())] : []),
    cachedRuntimeApp,
    ...(process.platform === "win32" && process.env.LOCALAPPDATA
      ? [path.join(process.env.LOCALAPPDATA, "Programs", "Grok Bot")]
      : []),
  ];
  const installed = candidates.find(isRuntimeDirectory);
  if (!installed) throw new Error("No local Praxa runtime found. Run npm run bootstrap or set PRAXA_DESKTOP_APP to a matching installed runtime.");
  return installed;
}

export function praxaDevelopmentElectronExecutable() {
  assertSupportedRuntimePlatform();
  const electronRoot = path.join(root, "node_modules/electron");
  const pathFile = path.join(electronRoot, "path.txt");
  if (!existsSync(pathFile)) throw new Error("The Electron development runtime is missing. Run node node_modules/electron/install.js first.");
  const relativeExecutable = readFileSync(pathFile, "utf8").trim();
  const expectedExecutable = process.platform === "win32" ? "electron.exe"
    : process.platform === "darwin" ? "Electron.app/Contents/MacOS/Electron" : "electron";
  if (relativeExecutable.replaceAll("\\", "/") !== expectedExecutable) {
    throw new Error(`The Electron development runtime does not match ${process.platform}. Run node node_modules/electron/install.js first.`);
  }
  const executable = path.join(electronRoot, "dist", relativeExecutable);
  if (!existsSync(executable)) throw new Error("The Electron development executable is missing. Run node node_modules/electron/install.js first.");
  return executable;
}

export function praxaDevelopmentEnvironment(appEnvironment, inheritedEnvironment = process.env, {
  platform = process.platform,
  defaultProfile = path.join(root, ".cache/praxa-profile"),
} = {}) {
  const variables = new Map();
  for (const environment of [appEnvironment, inheritedEnvironment]) {
    for (const [name, value] of Object.entries(environment)) {
      if (value !== undefined) variables.set(platform === "win32" ? name.toUpperCase() : name, [name, value]);
    }
  }
  const env = Object.fromEntries(variables.values());
  const configuredProfile = variables.get("SAND_USER_DATA_DIR");
  if (configuredProfile) delete env[configuredProfile[0]];
  const paths = platform === "win32" ? path.win32 : path;
  env.SAND_USER_DATA_DIR = paths.resolve(configuredProfile?.[1]?.trim() || defaultProfile);
  return env;
}

function runtimeStamp(installedApp) {
  const archive = path.join(runtimeResourcesPath(installedApp), "app.asar");
  const archiveStat = statSync(archive);
  return JSON.stringify({ schemaVersion: 2, archive, size: archiveStat.size, modified: archiveStat.mtimeMs, platform: process.platform, arch: process.arch });
}

function assertPreviewNativeRuntime(appDirectory) {
  const manifestPath = path.join(appDirectory, "dist/deps/runtime-deps-manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.platform !== process.platform || manifest.arch !== process.arch) {
    throw new Error(`The preview's native runtime is ${manifest.platform}-${manifest.arch}, but this host is ${process.platform}-${process.arch}. Prepare the preview using a matching runtime.`);
  }
}

export function assertPraxaDevelopmentPreviewReady({
  installedApp,
  appDirectory = praxaPreviewAppDirectory,
  stampPath = previewRuntimeStampPath,
} = {}) {
  installedApp = resolvePraxaInstalledApp(installedApp);
  if (!existsSync(stampPath) || readFileSync(stampPath, "utf8") !== runtimeStamp(installedApp)
      || previewFiles.some((file) => !existsSync(path.join(appDirectory, file)) || !statSync(path.join(appDirectory, file)).isFile())) {
    throw new Error("Prepare the native preview for this runtime before using --skip-native-build.");
  }
  assertPreviewNativeRuntime(appDirectory);
}

/** Prepare a normal development app directory; leave installed bundles and profiles intact. */
export async function buildPraxaDevelopmentPreview({
  installedApp,
} = {}) {
  praxaDevelopmentElectronExecutable();
  installedApp = resolvePraxaInstalledApp(installedApp);
  const archive = path.join(runtimeResourcesPath(installedApp), "app.asar");
  if (!existsSync(archive)) throw new Error(`Installed local runtime payload not found at ${archive}`);
  const stamp = runtimeStamp(installedApp);
  const stampPath = previewRuntimeStampPath;
  const oldStamp = existsSync(stampPath) ? readFileSync(stampPath, "utf8") : "";
  rmSync(stampPath, { force: true });
  // Reuse native helpers and assets. The source main, coordinator, and host must
  // share the same computer-use RPCs in this development app.
  if (oldStamp !== stamp || !existsSync(path.join(praxaPreviewAppDirectory, "package.json"))) {
    mkdirSync(path.dirname(praxaPreviewAppDirectory), { recursive: true });
    rmSync(praxaPreviewAppDirectory, { recursive: true, force: true });
    extractAll(archive, praxaPreviewAppDirectory);
  }
  assertPreviewNativeRuntime(praxaPreviewAppDirectory);
  const previewPackagePath = path.join(praxaPreviewAppDirectory, "package.json");
  const previewPackage = JSON.parse(readFileSync(previewPackagePath, "utf8"));
  previewPackage.productName = reconstructedName;
  previewPackage.description = `${reconstructedName} desktop agent`;
  previewPackage.author = "Praxa Labs";
  previewPackage.homepage = "https://praxa.io";
  writeFileSync(previewPackagePath, `${JSON.stringify(previewPackage, null, 2)}\n`);
  cpSync(path.join(root, "src/app/assets"), path.join(praxaPreviewAppDirectory, "assets"), { recursive: true });
  buildMacOSNotificationsSwitch(path.join(praxaPreviewAppDirectory, "dist/native"));
  const bindings = electronMainProductionBindingInventorySpecs.map((binding) => ({
    ...binding,
    resolvedModule: path.resolve(root, binding.module),
  }));
  const options = {
    absWorkingDir: root,
    bundle: true,
    format: "cjs",
    platform: "node",
    target: electronMainNodeTarget,
    legalComments: "none",
    logLevel: "silent",
    sourcemap: false,
  };
  await build({
    ...options,
    banner: { js: `${reconstructedUpdaterGuard}const __import_meta_url = require("node:url").pathToFileURL(__filename).href;` },
    define: { "import.meta.url": "__import_meta_url" },
    external: ["electron", "undici", "ws"],
    outfile: path.join(praxaPreviewAppDirectory, "dist/electron-main/main.cjs"),
    stdin: {
      contents: electronMainProductionEntrySource(bindings),
      loader: "ts",
      resolveDir: root,
      sourcefile: "scripts/build-entry/praxa-preview-main.ts",
    },
  });
  await build({
    ...options,
    banner: { js: 'const __import_meta_url = require("node:url").pathToFileURL(__filename + ".bundled").href;' },
    define: { "import.meta.url": "__import_meta_url" },
    external: ["electron"],
    outfile: path.join(praxaPreviewAppDirectory, "dist/node-agent-coordinator/main.cjs"),
    stdin: {
      contents: `
import { composeCoordinator } from "./source/node-agent-coordinator/main.ts";

void composeCoordinator().catch((error) => {
  process.stderr.write(\`node-agent-coordinator: composition failure: \${String(error)}\\n\`);
  process.exit(1);
});
`,
      loader: "ts",
      resolveDir: root,
      sourcefile: "scripts/build-entry/praxa-preview-coordinator.ts",
    },
  });
  const hostBindings = hostProductionBindingInventorySpecs.map(({ path: bindingPath, binding }) => ({
    path: bindingPath, ...binding, resolvedModule: path.resolve(root, binding.module),
  }));
  await build({
    ...options,
    target: "node22",
    mainFields: ["module", "main"],
    banner: { js: 'const __import_meta_url = require("node:url").pathToFileURL(__filename + ".bundled").href;' },
    define: { "import.meta.url": "__import_meta_url" },
    outfile: path.join(praxaPreviewAppDirectory, "dist/host/host-main.cjs"),
    stdin: {
      contents: hostProductionEntrySource(hostBindings), loader: "ts", resolveDir: root,
      sourcefile: "scripts/build-entry/praxa-preview-host.ts",
    },
  });
  for (const [entry, filename] of [
    ["primary", "preload.cjs"],
    ["webview", "preload-webview.cjs"],
    ["vnc", "preload-vnc.cjs"],
  ]) {
    await build({
      ...options,
      external: ["electron"],
      entryPoints: [path.join(root, `source/electron-preload/runtime/${entry}.ts`)],
      outfile: path.join(praxaPreviewAppDirectory, "dist/electron-preload", filename),
    });
  }
  writeFileSync(stampPath, stamp);
  return { appDirectory: praxaPreviewAppDirectory, executable: praxaDevelopmentElectronExecutable() };
}

if (process.argv[1] != null && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const preview = await buildPraxaDevelopmentPreview();
  console.log(`Prepared native Praxa UI preview at ${preview.appDirectory}`);
}
