import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  BACKGROUND_AUTOMATION_ARGUMENT, backgroundAutomationConfigPath, backgroundAutomationStatusPath,
  readBackgroundAutomationConfig, type BackgroundAutomationConfig, type BackgroundAutomationStatus,
} from "../../shared/background-automations.js";
import { withAutomationFileLock } from "../../shared/node/automation-process-lease.js";
import { backgroundForegroundStatePath } from "../../shared/node/background-foreground-state.js";
import { stageBackgroundAutomationRuntime } from "./background-runtime-staging.js";

export function backgroundAutomationServiceName(dataDir: string): string {
  return `com.praxa.background-automations.${createHash("sha256").update(dataDir).digest("hex").slice(0, 16)}`;
}
const xml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

export function backgroundAutomationProgramArguments(options: { executable: string; appDirectory?: string; configPath: string }): string[] {
  return [options.executable, ...(options.appDirectory == null ? [] : [options.appDirectory]), `${BACKGROUND_AUTOMATION_ARGUMENT}${options.configPath}`];
}

export function backgroundAutomationLaunchAgent(options: { label: string; arguments: readonly string[]; logPath: string }): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>
<key>Label</key><string>${xml(options.label)}</string>
<key>ProgramArguments</key><array>${options.arguments.map(argument => `<string>${xml(argument)}</string>`).join("")}</array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>15</integer>
<key>ProcessType</key><string>Background</string><key>LimitLoadToSessionType</key><string>Aqua</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
<key>StandardOutPath</key><string>${xml(options.logPath)}</string><key>StandardErrorPath</key><string>${xml(options.logPath)}</string>
</dict></plist>\n`;
}

/** CommandLineToArgvW quoting; values never pass through a command shell. */
export function quoteWindowsBackgroundArgument(value: string): string {
  return `"${value.replace(/(\\*)"/g, "$1$1\\\"").replace(/(\\+)$/g, "$1$1")}"`;
}

export function backgroundAutomationWindowsTask(options: { label: string; executable: string; arguments: readonly string[]; userId: string }): string {
  if (!/^S-1-\d+(?:-\d+)+$/.test(options.userId)) throw new Error("Background monitoring needs the current Windows user identity.");
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<RegistrationInfo><Description>Praxa local scheduled and connected-app monitoring.</Description></RegistrationInfo>
<Triggers><LogonTrigger><Enabled>true</Enabled><UserId>${xml(options.userId)}</UserId></LogonTrigger></Triggers>
<Principals><Principal id="User"><UserId>${xml(options.userId)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><StartWhenAvailable>true</StartWhenAvailable><RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable><AllowHardTerminate>true</AllowHardTerminate><RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Enabled>true</Enabled></Settings>
<Actions Context="User"><Exec><Command>${xml(options.executable)}</Command><Arguments>${xml(options.arguments.map(quoteWindowsBackgroundArgument).join(" "))}</Arguments></Exec></Actions>
</Task>\n`;
}

async function run(executable: string, args: readonly string[], timeout = 15_000): Promise<void> {
  await new Promise<void>((resolve, reject) => execFile(executable, [...args], { timeout, windowsHide: true, maxBuffer: 128 * 1024 }, (error) => error == null ? resolve() : reject(new Error(`Background monitoring could not update the operating system service (${executable}).`))));
}

async function windowsUserSid(): Promise<string> {
  const output = await new Promise<string>((resolve, reject) => execFile("whoami.exe", ["/user", "/fo", "csv", "/nh"], { timeout: 5_000, windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout) => error == null ? resolve(stdout) : reject(new Error("Windows could not identify the interactive user for background monitoring."))));
  const sid = /S-1-\d+(?:-\d+)+/.exec(output)?.[0];
  if (sid == null) throw new Error("Windows did not return the current user identity for background monitoring.");
  return sid;
}

export function createBackgroundAutomationService(options: {
  readonly dataDir: string;
  readonly userDataDir: string;
  readonly executable: string;
  /** Only Electron development runtimes need the app directory argument. */
  readonly appDirectory?: string;
  readonly envFile?: string;
  readonly apiOrigin?: string;
  readonly getAccountScope: () => string | undefined;
  readonly platform?: NodeJS.Platform;
  readonly run?: (executable: string, args: readonly string[]) => Promise<void>;
  readonly getWindowsUserSid?: () => Promise<string>;
}) {
  const platform = options.platform ?? process.platform, execute = options.run ?? run;
  const name = backgroundAutomationServiceName(options.dataDir);
  const configPath = backgroundAutomationConfigPath(options.dataDir);
  const logPath = platform === "darwin" ? join(homedir(), "Library", "Logs", "Praxa", `${name}.log`) : join(dirname(configPath), "monitor.log");
  const focusPath = backgroundForegroundStatePath(options.dataDir), foregroundGeneration = randomUUID();
  let focused = false, foregroundDisposed = false;
  let focusWrites: Promise<unknown> = Promise.resolve();
  const writeFocusedState = () => {
    if (foregroundDisposed) return;
    focusWrites = focusWrites.catch(() => undefined).then(() => withAutomationFileLock(focusPath, async () => {
      if (foregroundDisposed) return;
      await mkdir(dirname(focusPath), { recursive: true, mode: 0o700 });
      const temporary = `${focusPath}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify({ accountScope: options.getAccountScope(), focused, heartbeatAt: Date.now(), pid: process.pid, generation: foregroundGeneration }), { mode: 0o600 });
      await rename(temporary, focusPath);
    }));
    void focusWrites.catch(() => undefined);
  };
  const focusTimer = setInterval(writeFocusedState, 5_000); focusTimer.unref(); writeFocusedState();
  const servicePath = platform === "darwin" ? join(homedir(), "Library", "LaunchAgents", `${name}.plist`) : join(dirname(configPath), "task.xml");
  let operations: Promise<unknown> = Promise.resolve();
  const serialized = <T>(operation: () => Promise<T>): Promise<T> => {
    const work = operations.then(operation); operations = work.catch(() => undefined); return work;
  };
  const writeConfig = async (config: BackgroundAutomationConfig) => {
    await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
    const temporary = `${configPath}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(config)}\n`, { mode: 0o600 });
    await rename(temporary, configPath);
  };
  const stop = async () => {
    if (platform === "darwin") {
      await execute("/bin/launchctl", ["bootout", `gui/${process.getuid?.() ?? -1}/${name}`]).catch(() => undefined);
      await rm(servicePath, { force: true });
    } else if (platform === "win32") {
      await execute("schtasks.exe", ["/End", "/TN", name]).catch(() => undefined);
      await execute("schtasks.exe", ["/Delete", "/TN", name, "/F"]).catch(() => undefined);
      await rm(servicePath, { force: true });
    }
  };
  const status = async (): Promise<BackgroundAutomationStatus> => {
    const config = await readBackgroundAutomationConfig(options.dataDir), scope = options.getAccountScope();
    if (config?.enabled !== true || config.accountScope !== scope) return { enabled: false, state: "disabled", detail: "Monitoring stops when Praxa closes. Enable background monitoring to keep saved routines running." };
    try {
      const raw = JSON.parse(await readFile(backgroundAutomationStatusPath(options.dataDir), "utf8")) as BackgroundAutomationStatus;
      if (raw.accountScope === scope && typeof raw.heartbeatAt === "number" && Date.now() - raw.heartbeatAt < 30_000 && typeof raw.detail === "string" && ["starting", "running", "waiting", "needs-review", "blocked"].includes(raw.state)) return { ...raw, enabled: true };
    } catch {}
    return { enabled: true, state: "starting", detail: "The operating system background service is starting or reconnecting. The computer must be awake and signed in." };
  };
  const setEnabled = (enabled: boolean): Promise<BackgroundAutomationStatus> => serialized(async () => {
    const scope = options.getAccountScope();
    const previous = await readBackgroundAutomationConfig(options.dataDir);
    if (!enabled) {
      if (previous != null) await writeConfig({ ...previous, enabled: false, revision: randomUUID() });
      await stop();
      return status();
    }
    if (platform !== "darwin" && platform !== "win32") throw new Error("Background monitoring currently supports macOS and Windows.");
    if (scope == null || !/^[0-9a-f]{64}$/.test(scope)) throw new Error("Sign in before enabling background monitoring.");
    const config: BackgroundAutomationConfig = { schemaVersion: 1, enabled: true, revision: randomUUID(), accountScope: scope, userDataDir: options.userDataDir, dataDir: options.dataDir,
      ...(options.envFile == null ? {} : { envFile: options.envFile }), ...(options.apiOrigin == null ? {} : { apiOrigin: options.apiOrigin }) };
    await writeConfig(config);
    // The only job arguments are the executable, app path and a nonsecret
    // configuration path. Keys and auth sessions remain in their existing stores.
    await mkdir(dirname(servicePath), { recursive: true, mode: 0o700 });
    try {
      const runtime = await stageBackgroundAutomationRuntime({ executable: options.executable, ...(options.appDirectory == null ? {} : { appDirectory: options.appDirectory }), serviceName: name, platform,
        forbiddenPaths: [options.userDataDir, options.dataDir, ...(options.envFile == null ? [] : [options.envFile])] });
      const arguments_ = backgroundAutomationProgramArguments({ ...runtime, configPath });
      if (platform === "darwin") {
        await mkdir(dirname(logPath), { recursive: true, mode: 0o700 });
        await writeFile(logPath, "", { flag: "a", mode: 0o600 }); await chmod(logPath, 0o600);
        await writeFile(servicePath, backgroundAutomationLaunchAgent({ label: name, arguments: arguments_, logPath }), { mode: 0o600 });
        await execute("/bin/launchctl", ["bootout", `gui/${process.getuid?.() ?? -1}/${name}`]).catch(() => undefined);
        await execute("/bin/launchctl", ["bootstrap", `gui/${process.getuid?.() ?? -1}`, servicePath]);
      } else {
        const userId = await (options.getWindowsUserSid ?? windowsUserSid)();
        await writeFile(servicePath, Buffer.from(`\uFEFF${backgroundAutomationWindowsTask({ label: name, executable: runtime.executable, arguments: arguments_.slice(1), userId })}`, "utf16le"), { mode: 0o600 });
        await execute("schtasks.exe", ["/Create", "/TN", name, "/XML", servicePath, "/F"]);
        await execute("schtasks.exe", ["/Run", "/TN", name]);
      }
      if (scope !== options.getAccountScope()) throw new Error("The account changed while enabling background monitoring.");
      return status();
    } catch (error) {
      await writeConfig({ ...config, enabled: false, revision: randomUUID() }); await stop(); throw error;
    }
  });
  return {
    getStatus: status, setEnabled, accountDeparted: () => setEnabled(false), serviceName: name, configPath,
    noteForegroundFocused(value: boolean): void { if (foregroundDisposed) return; focused = value; writeFocusedState(); },
    dispose(): void {
      if (foregroundDisposed) return;
      foregroundDisposed = true; clearInterval(focusTimer);
      void focusWrites.catch(() => undefined).then(() => withAutomationFileLock(focusPath, async () => {
        try { const raw = JSON.parse(await readFile(focusPath, "utf8")); if (raw?.generation === foregroundGeneration) await rm(focusPath, { force: true }); } catch {}
      })).catch(() => undefined);
    },
  };
}
