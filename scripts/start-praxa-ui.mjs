import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertPraxaDevelopmentPreviewReady, buildPraxaDevelopmentPreview, praxaDevelopmentElectronExecutable, praxaDevelopmentEnvironment, praxaPreviewAppDirectory, resolvePraxaInstalledApp } from "./build-praxa-preview.mjs";
import { runtimeExecutablePath, runtimeResourcesPath } from "./lib/config.mjs";
import { readPreparedClient } from "./praxa-runtime-measurement/client-selection.mjs";
import { ensurePraxaConnectorsService } from "./lib/praxa-connectors-service.mjs";

// Use source main/preloads in Electron's normal development app-directory
// launch, with the installed app's account/profile environment. --installed-runtime
// retains the previous renderer-only launch. No credentials are copied or logged.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (!["darwin", "win32"].includes(process.platform)) throw new Error("The desktop preview currently supports macOS and Windows.");
const preparedIndex = process.argv.indexOf("--prepared-client");
const prepared = preparedIndex < 0 ? undefined : await readPreparedClient(process.argv[preparedIndex + 1] ?? "", root);
// Refresh renderer-only changes while retaining the verified native client.
const sourceRenderer = process.argv.includes("--source-renderer");
if (sourceRenderer && !prepared) throw new Error("--source-renderer requires a prepared native client.");
if (prepared && process.argv.includes("--installed-runtime")) throw new Error("A prepared client uses its pinned development app directory.");
const selectedAppDirectory = prepared?.appDirectory ?? praxaPreviewAppDirectory;
const debugIndex = process.argv.indexOf("--debug-port");
const debugPort = debugIndex < 0 ? undefined : Number(process.argv[debugIndex + 1]);
if (debugPort !== undefined && (!prepared || !Number.isSafeInteger(debugPort) || debugPort < 1024 || debugPort > 65535))
  throw new Error("--debug-port requires a prepared client and a loopback port from 1024 to 65535.");
const app = resolvePraxaInstalledApp();
const installedExecutable = runtimeExecutablePath(app);
if (!existsSync(installedExecutable)) throw new Error(`Local runtime not found at ${app}`);
let appEnvironment = {};
if (process.platform === "darwin") {
  const plist = path.join(app, "Contents/Info.plist");
  let raw = "{}";
  try {
    raw = execFileSync("/usr/bin/plutil", ["-extract", "LSEnvironment", "json", "-o", "-", plist], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    // Ordinary reconstructed bundles do not require a custom LSEnvironment.
  }
  appEnvironment = JSON.parse(raw);
}
const environmentFile = path.join(runtimeResourcesPath(app), "reconstructed-environment.json");
if (existsSync(environmentFile)) {
  const { environment } = JSON.parse(readFileSync(environmentFile, "utf8"));
  if (environment == null || typeof environment !== "object" || Array.isArray(environment)
      || Object.values(environment).some((value) => typeof value !== "string")) {
    throw new Error(`Invalid desktop environment configuration at ${environmentFile}`);
  }
  Object.assign(appEnvironment, environment);
}
const env = praxaDevelopmentEnvironment(appEnvironment);
await ensurePraxaConnectorsService({ root, env });

if ((!prepared || sourceRenderer) && !process.argv.includes("--skip-build")) {
  const build = spawn(process.execPath, [path.join(root, "node_modules/vite/bin/vite.js"), "build", "--config", "frontend/vite.config.ts"], { cwd: root, stdio: "inherit" });
  const code = await new Promise((resolve, reject) => { build.once("error", reject); build.once("exit", resolve); });
  if (code !== 0) throw new Error(`Renderer build failed (${code}).`);
}
const html = prepared && !sourceRenderer ? prepared.rendererHtml : path.join(root, ".build/frontend-shell/index.html");
if (!existsSync(html)) throw new Error("Build the frontend before using --skip-build.");

const useInstalledRuntime = process.argv.includes("--installed-runtime");
let executable = installedExecutable;
if (!useInstalledRuntime) {
  try {
    executable = praxaDevelopmentElectronExecutable();
  } catch (error) {
    if (prepared) throw error;
    execFileSync(process.execPath, [path.join(root, "node_modules/electron/install.js")], { cwd: root, stdio: "inherit" });
    executable = praxaDevelopmentElectronExecutable();
  }
  if (!prepared && process.argv.includes("--skip-native-build")) assertPraxaDevelopmentPreviewReady({ installedApp: app });
}

const sameExecutable = (left, right) => typeof left === "string" && (process.platform === "win32"
  ? path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase()
  : left === right);
let windowsProcesses = [];
if (process.platform === "win32") {
  const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
  const raw = execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); @(Get-CimInstance Win32_Process | Select-Object ProcessId, ExecutablePath, CommandLine, CreationDate) | ConvertTo-Json -Compress"],
  { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16 * 1024 * 1024 });
  const processes = JSON.parse(raw.trim() || "[]");
  windowsProcesses = Array.isArray(processes) ? processes : [processes];
}
const running = prepared ? [] : process.platform === "win32"
  ? windowsProcesses.filter((entry) => sameExecutable(entry.ExecutablePath, installedExecutable)).map((entry) => Number(entry.ProcessId))
  : execFileSync("/bin/ps", ["-axo", "pid=,comm="], { encoding: "utf8" }).split("\n").flatMap((line) => {
    const match = line.trim().match(/^(\d+)\s+(.+)$/);
    return match?.[2] === installedExecutable ? [Number(match[1])] : [];
  });
// Only stop the previous development process recorded by this launcher, never
// another Electron app. Verify both executable and its explicit app directory.
const pidFile = path.join(root, prepared ? ".cache/praxa-runtime-repair-20261010/launcher.pid" : ".cache/praxa-local.pid");
const launchRecordPath = path.join(root, ".cache/praxa-runtime-repair-20261010/launcher.json");
if (existsSync(pidFile)) {
  const previousPid = Number(readFileSync(pidFile, "utf8"));
  if (Number.isSafeInteger(previousPid) && previousPid > 0) {
    try {
      const previous = process.platform === "win32" ? windowsProcesses.find((entry) => Number(entry.ProcessId) === previousPid) : null;
      const previousExecutable = process.platform === "win32" ? previous?.ExecutablePath
        : execFileSync("/bin/ps", ["-p", String(previousPid), "-o", "comm="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      const previousArguments = process.platform === "win32" ? previous?.CommandLine ?? ""
        : execFileSync("/bin/ps", ["-p", String(previousPid), "-o", "args="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      const previousRecord = prepared && existsSync(launchRecordPath) ? JSON.parse(readFileSync(launchRecordPath, "utf8")) : undefined;
      const previousAppDirectory = prepared ? previousRecord?.appDirectory : praxaPreviewAppDirectory;
      if (prepared && (previousRecord?.pid !== previousPid || typeof previousAppDirectory !== "string"
          || !previousAppDirectory.startsWith(path.join(root, ".cache/praxa-runtime-repair-20261010") + path.sep)))
        throw new Error("The previous process is not owned by this prepared-client launcher.");
      const startIdentity = process.platform === "win32" ? String(previous?.CreationDate ?? "")
        : execFileSync("/bin/ps", ["-p", String(previousPid), "-o", "lstart="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      const ownedStart = !prepared || previousRecord?.processStart === startIdentity && previousRecord?.executable === previousExecutable;
      if (!ownedStart) throw new Error("The previous prepared-client PID no longer has its recorded process identity.");
      const appArgument = previousAppDirectory.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const matchesOwnedApp = sameExecutable(previousExecutable, praxaDevelopmentElectronExecutable())
          && new RegExp(`(?:^|[\\s\"])${appArgument}(?=$|[\\s\"])`, process.platform === "win32" ? "i" : "").test(previousArguments);
      if (prepared && !matchesOwnedApp) throw new Error("The previous prepared-client process no longer runs its recorded app directory.");
      if (matchesOwnedApp
          && ownedStart
          && !running.includes(previousPid)) running.push(previousPid);
    } catch (error) {
      if (prepared) {
        let exists = true;
        try { process.kill(previousPid, 0); } catch (probe) { exists = probe?.code !== "ESRCH"; }
        if (exists) throw new Error("An unconfirmed previous client is still running; it has not been stopped.", { cause: error });
      }
    }
  }
}
for (const pid of running) {
  if (process.platform === "win32") {
    const taskkill = path.join(process.env.SystemRoot || "C:\\Windows", "System32/taskkill.exe");
    try {
      execFileSync(taskkill, ["/PID", String(pid), "/T"], { windowsHide: true, stdio: "ignore" });
    } catch (error) {
      try { process.kill(pid, 0); } catch { continue; }
      throw new Error("The previous app could not be closed. Quit it and run this command again.", { cause: error });
    }
  } else {
    process.kill(pid, "SIGTERM");
  }
}
for (let attempt = 0; attempt < 30; attempt++) {
  if (running.every((pid) => { try { process.kill(pid, 0); return false; } catch { return true; } })) break;
  if (attempt === 29) throw new Error("The app is still closing. Quit it and run this command again.");
  await new Promise((resolve) => setTimeout(resolve, 100));
}
if (!useInstalledRuntime && !prepared) {
  if (!process.argv.includes("--skip-native-build")) await buildPraxaDevelopmentPreview({ installedApp: app });
}
mkdirSync(path.join(root, ".cache"), { recursive: true });
const log = openSync(path.join(root, ".cache/praxa-local.log"), "a", 0o600);
const child = spawn(executable, useInstalledRuntime ? [] : [selectedAppDirectory,
  ...(debugPort === undefined ? [] : [`--remote-debugging-port=${debugPort}`, "--remote-debugging-address=127.0.0.1"])], {
  cwd: root,
  detached: true,
  windowsHide: true,
  stdio: ["ignore", log, log],
  env: { ...env, PRAXA_HIGGSFIELD_ENV_FILE: path.join(root, ".env.local"), VITE_DEV_SERVER_URL: pathToFileURL(html).href },
});
await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
child.unref();
closeSync(log);
writeFileSync(pidFile, String(child.pid), { mode: 0o600 });
if (prepared) {
  let processStart;
  if (process.platform === "win32") {
    const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32/WindowsPowerShell/v1.0/powershell.exe");
    processStart = execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command",
      `Get-CimInstance Win32_Process -Filter 'ProcessId = ${child.pid}' | Select-Object -ExpandProperty CreationDate | ConvertTo-Json -Compress`],
    { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim();
    processStart = String(JSON.parse(processStart));
  } else processStart = execFileSync("/bin/ps", ["-p", String(child.pid), "-o", "lstart="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  writeFileSync(launchRecordPath, JSON.stringify({ schema: "praxa-prepared-client-launch-v1", pid: child.pid, processStart,
    executable, appDirectory: selectedAppDirectory, rendererUrl: pathToFileURL(html).href, selectionPath: prepared.selectionPath,
    rendererSource: sourceRenderer ? "workspace" : "prepared",
    selectionSha256: prepared.selectionSha256, debugPort, profileDirectory: env.SAND_USER_DATA_DIR,
    launchedAt: new Date().toISOString() }, null, 2) + "\n", { mode: 0o600 });
}
console.log(useInstalledRuntime
  ? "Opened Nullwright using the installed runtime and your Praxa profile."
  : "Opened Nullwright from source with your Praxa profile.");
