import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
async function load(relative) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "praxa-background-"));
  const output = path.join(directory, "module.mjs");
  await build({ entryPoints: [path.join(root, relative)], outfile: output, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "silent" });
  return { module: await import(pathToFileURL(output).href), directory, output, cleanup: () => rm(directory, { recursive: true, force: true }) };
}
const scope = createHash("sha256").update("background-test-account").digest("hex");

test("kernel runner claim excludes a second process and a crash releases it", async () => {
  const loaded = await load("source/shared/node/automation-process-lease.ts");
  const identity = path.join(loaded.directory, "runner");
  const child = spawn(process.execPath, ["--input-type=module", "-e", `import {tryAcquireAutomationProcessLease} from ${JSON.stringify(pathToFileURL(loaded.output).href)}; const lease=await tryAcquireAutomationProcessLease(${JSON.stringify(identity)}); if(!lease)process.exit(2); console.log('ready'); setInterval(()=>{},10000);`], { stdio: ["ignore", "pipe", "pipe"] });
  try {
    await new Promise((resolve, reject) => { child.stdout.once("data", resolve); child.once("error", reject); child.once("exit", code => reject(new Error(`Child exited ${code}`))); });
    assert.equal(await loaded.module.tryAcquireAutomationProcessLease(identity), undefined);
    child.kill("SIGKILL"); await new Promise(resolve => child.once("exit", resolve));
    const lease = await loaded.module.tryAcquireAutomationProcessLease(identity);
    assert.equal(lease.isHeld(), true); await lease.release(); assert.equal(lease.isHeld(), false);
  } finally { child.kill("SIGKILL"); await loaded.cleanup(); }
});

test("cross-process file claim covers the entire read modify write", async () => {
  const loaded = await load("source/shared/node/automation-process-lease.ts");
  const file = path.join(loaded.directory, "counter.json");
  await writeFile(file, "0");
  try {
    await Promise.all([1, 2, 3].map(() => loaded.module.withAutomationFileLock(file, async () => {
      const before = Number(await readFile(file, "utf8"));
      await new Promise(resolve => setTimeout(resolve, 20));
      await writeFile(file, String(before + 1));
    })));
    assert.equal(await readFile(file, "utf8"), "3");
  } finally { await loaded.cleanup(); }
});

test("OS service arguments contain paths only and disable removes supervised work", async () => {
  const loaded = await load("source/electron-main/background/background-automation-service.ts");
  const invocations = [];
  const service = loaded.module.createBackgroundAutomationService({ dataDir: loaded.directory, userDataDir: path.join(loaded.directory, "profile"), executable: "/Applications/Praxa & Test.app/Contents/MacOS/Praxa", appDirectory: path.join(loaded.directory, "preview"), envFile: path.join(loaded.directory, "original.env"), apiOrigin: "http://127.0.0.1:8791", getAccountScope: () => scope, platform: "darwin", run: async (executable, args) => { invocations.push({ executable, args }); } });
  try {
    await service.setEnabled(true);
    const config = JSON.parse(await readFile(service.configPath, "utf8"));
    assert.equal(config.accountScope, scope); assert.equal(config.enabled, true);
    assert.deepEqual(Object.keys(config).sort(), ["schemaVersion", "enabled", "revision", "accountScope", "userDataDir", "dataDir", "envFile", "apiOrigin"].sort());
    const launch = loaded.module.backgroundAutomationLaunchAgent({ label: service.serviceName, arguments: loaded.module.backgroundAutomationProgramArguments({ executable: "path & executable", configPath: service.configPath }), logPath: path.join(loaded.directory, "log") });
    assert.match(launch, /path &amp; executable/); assert.match(launch, /KeepAlive/); assert.doesNotMatch(launch, /API_KEY|accessToken|refreshToken/);
    const task = loaded.module.backgroundAutomationWindowsTask({ label: service.serviceName, executable: "C:\\Praxa\\Praxa.exe", arguments: ["C:\\preview with spaces", "--praxa-background-automations=C:\\user\\config.json"], userId: "S-1-5-21-1001" });
    assert.match(task, /InteractiveToken/); assert.match(task, /LeastPrivilege/); assert.match(task, /IgnoreNew/); assert.doesNotMatch(task, /API_KEY|accessToken|refreshToken/);
    assert.equal(invocations.some(row => row.args[0] === "bootstrap"), true);
    await service.setEnabled(false);
    assert.equal(JSON.parse(await readFile(service.configPath, "utf8")).enabled, false);
    assert.equal((await service.getStatus()).state, "disabled");
  } finally { await service.setEnabled(false); service.dispose(); await loaded.cleanup(); }
});

for (const handoffReason of ["background disabled", "desktop open"]) test(`${handoffReason}: scheduler handoff waits for interrupted work`, async () => {
  const loaded = await load("source/node-agent-coordinator/local-automations.ts");
  const configDir = path.join(loaded.directory, "background-automations"), configPath = path.join(configDir, "config.json");
  await mkdir(configDir);
  const config = { schemaVersion: 1, enabled: true, revision: "background-test-revision-12345", accountScope: scope, userDataDir: loaded.directory, dataDir: loaded.directory };
  await writeFile(configPath, JSON.stringify(config));
  const automation = { id: "clock", name: "Clock", prompt: "Report a useful update", trigger: { type: "cron", schedule: "@every 30s" }, isEnabled: true, createdAt: Date.now(), lastRunAt: null };
  let reads = 0, dueRead = false, started = false, finish;
  const dispatchRemote = async method => {
    if (method === "listAllAutomationDefinitions") { reads++; return [{ agentId: "bot", automation }]; }
    if (method === "pollDueScheduledAutomations") { if (dueRead) return []; dueRead = true; return [{ agentId: "bot", automation, runId: "background-due", scheduledForMs: Date.now() }]; }
    return [];
  };
  const create = runnerMode => loaded.module.createCoordinatorLocalAutomations({ dataDir: loaded.directory, runnerMode, dispatchRemote, getAccountScope: () => scope, isReady: () => true, isAgentBusy: () => false,
    eventSource: { dispose() {}, poll: async () => ({ state: {}, statuses: [], events: [] }) },
    runAutomation: async (_wake, options) => { await options.onStarted(); started = true; await new Promise(resolve => { finish = resolve; }); return { status: "ok", delivered: false }; },
  });
  const foreground = create("foreground"), background = create("background");
  try {
    await foreground.tick(); assert.equal(reads, 0);
    await background.tick();
    for (let attempts = 0; !started && attempts < 100; attempts++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(started, true); assert.equal(background.isRunning(), true);
    if (handoffReason === "background disabled") await writeFile(configPath, JSON.stringify({ ...config, enabled: false }));
    else await writeFile(path.join(configDir, "foreground.json"), JSON.stringify({ accountScope: scope, focused: false, heartbeatAt: Date.now() }));
    const handoff = background.tick();
    await foreground.tick(); assert.equal(reads, 1, "Foreground cannot poll before the previous provider promise settles");
    finish(); await handoff; await foreground.tick(); assert.equal(reads, 2);
    assert.equal(background.isRunning(), false); assert.equal(foreground.isRunning(), true);
    if (handoffReason === "desktop open") {
      // An expired or different-account app cannot keep this account's worker
      // paused. Conversely, it cannot bypass the foreground's existing claim.
      for (const presence of [{ accountScope: scope, heartbeatAt: Date.now() - 20_000 }, { accountScope: "another-account", heartbeatAt: Date.now() }]) {
        await writeFile(path.join(configDir, "foreground.json"), JSON.stringify(presence));
        await background.tick(); assert.equal(background.isRunning(), false);
        await foreground.tick(); assert.equal(foreground.isRunning(), false);
        await background.tick(); assert.equal(background.isRunning(), true);
        await writeFile(path.join(configDir, "foreground.json"), JSON.stringify({ accountScope: scope, focused: false, heartbeatAt: Date.now() }));
        await background.tick(); await foreground.tick(); assert.equal(foreground.isRunning(), true);
      }
    }
  } finally { finish?.(); await foreground.stop(); await background.stop(); await loaded.cleanup(); }
});

test("shutdown settles only its original owned run and does not repeat an uncertain result", async () => {
  const loaded = await load("source/electron-main/background/background-automation-cleanup.ts");
  const requests = [];
  const cleanup = loaded.module.createBackgroundAutomationCleanup(async (url, request) => { requests.push({ url, request }); throw new Error("lost response"); });
  const connection = { baseUrl: "http://127.0.0.1:1340", token: "existing-original-gateway-token" };
  try {
    cleanup.retainRun("owned-token", connection);
    assert.deepEqual(await cleanup.dispatch("finishRoutedAutomationRun", { runToken: "other-token", status: "error" }), { handled: false });
    await assert.rejects(cleanup.dispatch("finishRoutedAutomationRun", { runToken: "owned-token", status: "error", detail: "Stopped" }), /lost response/);
    assert.equal(requests.length, 1); assert.equal(requests[0].request.headers.authorization, "Bearer existing-original-gateway-token");
    await assert.rejects(cleanup.dispatch("finishRoutedAutomationRun", { runToken: "owned-token", status: "error" }), /already attempted/);
    assert.equal(requests.length, 1);
  } finally { await loaded.cleanup(); }
});

test("daemon notifications suppress only a fresh focused window for the same account", async () => {
  const loaded = await load("source/shared/node/background-foreground-state.ts");
  const at = Date.now(), snapshot = { accountScope: scope, focused: true, heartbeatAt: at };
  try {
    assert.equal(loaded.module.backgroundForegroundStateIsFocused(snapshot, scope, at), true);
    assert.equal(loaded.module.backgroundForegroundStateIsFocused(snapshot, "other-owner", at), false);
    assert.equal(loaded.module.backgroundForegroundStateIsFocused(snapshot, scope, at + 15_001), false);
    assert.equal(loaded.module.backgroundForegroundStateIsFocused({ ...snapshot, focused: false }, scope, at), false);
    assert.equal(loaded.module.backgroundForegroundStateIsPresent({ ...snapshot, focused: false }, scope, at), true);
    assert.equal(loaded.module.backgroundForegroundStateIsPresent(snapshot, "other-owner", at), false);
    assert.equal(loaded.module.backgroundForegroundStateIsPresent(snapshot, scope, at + 15_001), false);
    assert.equal(loaded.module.backgroundForegroundStateIsPresent({ ...snapshot, heartbeatAt: at + 5_000 }, scope, at), false);
  } finally { await loaded.cleanup(); }
});

test("protected-folder service staging moves executable code and leaves credentials in their original paths", async () => {
  const loaded = await load("source/electron-main/background/background-runtime-staging.ts");
  const homeDir = loaded.directory, appDirectory = path.join(homeDir, "Downloads", "checkout", "preview");
  const executable = path.join(homeDir, "Downloads", "checkout", "Electron.app", "Contents", "MacOS", "Electron");
  const profile = path.join(homeDir, "Downloads", "checkout", "profile"), envFile = path.join(homeDir, "Downloads", "checkout", "original.env");
  try {
    await mkdir(path.dirname(executable), { recursive: true }); await writeFile(executable, "runtime", { mode: 0o755 });
    await mkdir(path.join(appDirectory, "dist", "electron-main"), { recursive: true }); await writeFile(path.join(appDirectory, "dist", "electron-main", "main.cjs"), "code");
    await mkdir(profile); await writeFile(path.join(profile, "sand-secrets.json"), "encrypted-vault-original"); await writeFile(envFile, "ORIGINAL_KEY=not-a-real-key");
    const staged = await loaded.module.stageBackgroundAutomationRuntime({ executable, appDirectory, serviceName: "test-runner", platform: "darwin", homeDir, forbiddenPaths: [profile, envFile] });
    assert.equal(staged.executable.startsWith(path.join(homeDir, "Library", "Application Support")), true);
    assert.equal(await readFile(staged.executable, "utf8"), "runtime");
    assert.equal(await readFile(path.join(staged.appDirectory, "dist", "electron-main", "main.cjs"), "utf8"), "code");
    assert.equal(await readFile(path.join(profile, "sand-secrets.json"), "utf8"), "encrypted-vault-original");
    await assert.rejects(readFile(path.join(staged.appDirectory, "original.env")), { code: "ENOENT" });
  } finally { await loaded.cleanup(); }
});
