import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { hostname, homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { LocalDeviceCapability } from "@praxa/sdk";
import {
  LOCAL_BRIDGE_ARGUMENT, LOCAL_BRIDGE_CAPABILITIES, localBridgeConfigPath, localBridgeDirectory, localBridgeOwnerPath,
  localBridgeOwnerMatches, localBridgeSessionPath, localBridgeStatusPath, readLocalBridgeConfig, type LocalBridgeConfig, type LocalBridgeConnectRequest,
  type LocalBridgeFolder, type LocalBridgeStatus,
} from "../../shared/local-bridge.js";
import { createAccountBoundPraxaClient, type PraxaDesktopSession } from "../../shared/node/praxa-agent-client.js";
import { backgroundAutomationLaunchAgent, backgroundAutomationWindowsTask } from "../background/background-automation-service.js";
import { stageBackgroundAutomationRuntime } from "../background/background-runtime-staging.js";
import { createLocalBridgeCredentialStore, type LocalBridgeCredentialSafeStorage } from "./credential-store.js";
import { findCloudflared, LOCAL_BRIDGE_CONTROL_PORT, startLocalBridgeRuntime, type LocalBridgeBrowserFactory } from "./runtime.js";

export interface LocalBridgeServiceOptions {
  readonly dataDir: string;
  readonly userDataDir: string;
  readonly executable: string;
  readonly appDirectory?: string;
  readonly envFile?: string;
  readonly getSession: () => Promise<PraxaDesktopSession>;
  readonly safeStorage: LocalBridgeCredentialSafeStorage;
  readonly pickFolders?: () => Promise<readonly string[]>;
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly run?: (executable: string, args: readonly string[]) => Promise<void>;
  readonly getWindowsUserSid?: () => Promise<string>;
  readonly browserFactory?: LocalBridgeBrowserFactory;
  readonly runtimeFactory?: typeof startLocalBridgeRuntime;
  readonly findCloudflared?: () => Promise<string | undefined>;
  readonly clientFactory?: (session: PraxaDesktopSession, assertCurrent: () => void) => ReturnType<typeof createAccountBoundPraxaClient>["platform"]["localDevices"];
}
const inputRecord = (raw: unknown, fields: readonly string[]) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(key => !fields.includes(key))) throw new Error("Invalid Local Bridge settings.");
  return raw as Record<string, unknown>;
};
function permissions(capabilities: unknown, browserOrigins: unknown): { capabilities: LocalDeviceCapability[]; browserOrigins: string[] } {
  if (!Array.isArray(capabilities) || capabilities.length > LOCAL_BRIDGE_CAPABILITIES.length || capabilities.some(value => !LOCAL_BRIDGE_CAPABILITIES.includes(value)) || new Set(capabilities).size !== capabilities.length) throw new Error("Choose valid local capabilities.");
  if (!Array.isArray(browserOrigins) || browserOrigins.length > 64 || new Set(browserOrigins).size !== browserOrigins.length) throw new Error("Choose exact browser origins.");
  const origins = browserOrigins.map(value => {
    if (typeof value !== "string" || value.length > 2048) throw new Error("Enter an exact HTTPS browser origin.");
    const url = new URL(value);
    if (url.origin !== value || url.username || url.password || url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) throw new Error("Enter an exact HTTPS browser origin.");
    return value;
  });
  return { capabilities: [...capabilities], browserOrigins: origins };
}
const executeOS = (executable: string, args: readonly string[]) => new Promise<void>((resolve, reject) => execFile(executable, [...args], { timeout: 15_000, windowsHide: true, maxBuffer: 128 * 1024 }, error => error ? reject(new Error("The operating system could not update the Local Bridge background service.")) : resolve()));
async function windowsSid(): Promise<string> {
  const output = await new Promise<string>((resolve, reject) => execFile("whoami.exe", ["/user", "/fo", "csv", "/nh"], { timeout: 5000, windowsHide: true, maxBuffer: 64 * 1024 }, (error, stdout) => error ? reject(new Error("Windows could not identify the current user.")) : resolve(stdout)));
  const sid = /S-1-\d+(?:-\d+)+/.exec(output)?.[0]; if (!sid) throw new Error("Windows could not identify the current user."); return sid;
}

/** Pairing credentials and absolute paths are main-process-only. Every public method returns a redacted status. */
export function createLocalBridgeService(options: LocalBridgeServiceOptions) {
  const platform = options.platform ?? process.platform, execute = options.run ?? executeOS;
  const vault = createLocalBridgeCredentialStore({ dataDir: options.dataDir, safeStorage: options.safeStorage });
  const serviceName = `com.praxa.local-bridge.${createHash("sha256").update(options.dataDir).digest("hex").slice(0, 16)}`;
  const configPath = localBridgeConfigPath(options.dataDir);
  const servicePath = platform === "darwin" ? join(homedir(), "Library", "LaunchAgents", `${serviceName}.plist`) : join(localBridgeDirectory(options.dataDir), "task.xml");
  const logPath = platform === "darwin" ? join(homedir(), "Library", "Logs", "Praxa", `${serviceName}.log`) : join(localBridgeDirectory(options.dataDir), "helper.log");
  let runtime: Awaited<ReturnType<typeof startLocalBridgeRuntime>> | undefined, disposed = false, generation = 0;
  let operations: Promise<unknown> = Promise.resolve(), blocked: string | undefined, cloudflaredAvailable = false;
  const serialized = <T>(work: () => Promise<T>) => { const result = operations.then(work); operations = result.catch(() => undefined); return result; };
  const writePrivate = async (path: string, value: unknown) => {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 }); const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: "wx" }); await rename(temporary, path); } finally { await rm(temporary, { force: true }); }
  };
  const writeConfig = (config: LocalBridgeConfig) => writePrivate(configPath, config);
  const writeSessionMarker = async (captured: PraxaDesktopSession, assertCurrent: () => void) => {
    assertCurrent();
    try {
      const marker = JSON.parse(await readFile(localBridgeSessionPath(options.dataDir), "utf8")) as Record<string, unknown>;
      assertCurrent();
      if (marker.signedIn === true && marker.accountScope === captured.accountScope && marker.userId === captured.userId && typeof marker.nonce === "string") return;
    } catch (error) { assertCurrent(); }
    await writePrivate(localBridgeSessionPath(options.dataDir), { signedIn: true, accountScope: captured.accountScope, userId: captured.userId, nonce: randomUUID() });
    try { assertCurrent(); } catch (error) { rmSync(localBridgeSessionPath(options.dataDir), { force: true }); throw error; }
  };
  const writeOwner = async (config: LocalBridgeConfig, assertCurrent: () => void = () => {}) => {
    assertCurrent();
    const marker = JSON.parse(await readFile(localBridgeSessionPath(options.dataDir), "utf8")) as Record<string, unknown>;
    assertCurrent();
    if (marker.signedIn !== true || marker.accountScope !== config.accountScope || marker.userId !== config.device.userId || typeof marker.nonce !== "string") throw new Error("The paired account is no longer signed in.");
    await writePrivate(localBridgeOwnerPath(options.dataDir), { accountScope: config.accountScope, userId: config.device.userId, deviceId: config.device.id, sessionNonce: marker.nonce });
    assertCurrent();
  };
  const session = async () => {
    if (disposed) throw new Error("Local Bridge has stopped.");
    const epoch = generation, captured = await options.getSession();
    if (disposed || epoch !== generation || !/^[0-9a-f]{64}$/.test(captured.accountScope)) throw new Error("The signed-in account changed.");
    const assertCurrent = () => { if (disposed || epoch !== generation) throw new Error("The signed-in account changed."); };
    const client = options.clientFactory?.(captured, assertCurrent) ?? createAccountBoundPraxaClient({ session: captured, getSession: options.getSession, assertCurrent }).platform.localDevices;
    return { captured, client, assertCurrent };
  };
  const stopBackground = async () => {
    if (platform === "darwin") { await execute("/bin/launchctl", ["bootout", `gui/${process.getuid?.() ?? -1}/${serviceName}`]).catch(() => undefined); await rm(servicePath, { force: true }); }
    else if (platform === "win32") { await execute("schtasks.exe", ["/End", "/TN", serviceName]).catch(() => undefined); await execute("schtasks.exe", ["/Delete", "/TN", serviceName, "/F"]).catch(() => undefined); await rm(servicePath, { force: true }); }
  };
  const stopRunning = async () => { const active = runtime; runtime = undefined; await active?.stop(); await stopBackground(); };
  const start = async (config: LocalBridgeConfig) => {
    if (disposed) throw new Error("Local Bridge has stopped.");
    if (!config.device.backgroundEnabled) {
      const epoch = generation;
      runtime = await (options.runtimeFactory ?? startLocalBridgeRuntime)({ config, safeStorage: options.safeStorage, isCurrent: () => !disposed && epoch === generation, ...(options.browserFactory ? { browserFactory: options.browserFactory } : {}) }); return;
    }
    if (platform !== "darwin" && platform !== "win32") throw new Error("Background Local Bridge currently supports macOS and Windows.");
    const paths = await stageBackgroundAutomationRuntime({ executable: options.executable, ...(options.appDirectory ? { appDirectory: options.appDirectory } : {}), serviceName, platform,
      forbiddenPaths: [options.dataDir, options.userDataDir, ...(options.envFile ? [options.envFile] : [])] });
    const arguments_ = [paths.executable, ...(paths.appDirectory ? [paths.appDirectory] : []), `${LOCAL_BRIDGE_ARGUMENT}${configPath}`];
    await mkdir(dirname(servicePath), { recursive: true, mode: 0o700 });
    if (platform === "darwin") {
      await mkdir(dirname(logPath), { recursive: true, mode: 0o700 }); await writeFile(logPath, "", { mode: 0o600, flag: "a" }); await chmod(logPath, 0o600);
      await writeFile(servicePath, backgroundAutomationLaunchAgent({ label: serviceName, arguments: arguments_, logPath }), { mode: 0o600 });
      await execute("/bin/launchctl", ["bootstrap", `gui/${process.getuid?.() ?? -1}`, servicePath]);
    } else {
      const sid = await (options.getWindowsUserSid ?? windowsSid)();
      await writeFile(servicePath, Buffer.from(`\uFEFF${backgroundAutomationWindowsTask({ label: serviceName, executable: paths.executable, arguments: arguments_.slice(1), userId: sid })}`, "utf16le"), { mode: 0o600 });
      await execute("schtasks.exe", ["/Create", "/TN", serviceName, "/XML", servicePath, "/F"]); await execute("schtasks.exe", ["/Run", "/TN", serviceName]);
    }
  };
  const disabledStatus = (detail = "Connect this computer to let your agents use approved local folders and accounts."): LocalBridgeStatus => ({ enabled: false, connected: false, state: blocked ? "blocked" : "disconnected", detail: blocked ?? detail,
    transport: "cloudflare-tunnel", backgroundEnabled: false, capabilities: [], browserOrigins: [], folders: [], cloudflaredAvailable });
  const getStatus = async (): Promise<LocalBridgeStatus> => {
    let active: PraxaDesktopSession;
    try { active = await options.getSession(); } catch { return disabledStatus("Sign in to connect this computer."); }
    const config = await readLocalBridgeConfig(options.dataDir);
    if (!config || config.accountScope !== active.accountScope || config.device.userId !== active.userId) return disabledStatus();
    let state: LocalBridgeStatus["state"] = config.enabled ? "connecting" : "disconnected";
    let detail = config.enabled ? "The Local Bridge is starting. This computer must remain awake." : "This computer is disconnected.";
    if (config.enabled && !await localBridgeOwnerMatches(config)) { state = "blocked"; detail = "The paired account is no longer active."; }
    else if (config.enabled) {
      try {
        const status = JSON.parse(await readFile(localBridgeStatusPath(options.dataDir), "utf8")) as Record<string, unknown>;
        if (status.deviceId === config.device.id && status.accountScope === config.accountScope && typeof status.heartbeatAt === "number" && Date.now() - status.heartbeatAt < 15_000
          && typeof status.detail === "string" && ["online", "offline", "connecting", "blocked"].includes(String(status.state))) { state = status.state as LocalBridgeStatus["state"]; detail = status.detail.slice(0, 1000); }
        else { state = "offline"; detail = "Waiting for this computer to reconnect. Sleeping computers must wake before work can run."; }
      } catch {}
    }
    if (blocked) { state = "blocked"; detail = blocked; }
    return { enabled: config.enabled, connected: state === "online", state, detail, deviceId: config.device.id, label: config.device.label, transport: config.device.transport,
      backgroundEnabled: config.device.backgroundEnabled, capabilities: [...config.device.capabilities], browserOrigins: [...config.device.browserOrigins],
      folders: config.roots.map(({ id, label }) => ({ id, label })), cloudflaredAvailable };
  };
  const chosenFolders = async (previous: readonly LocalBridgeFolder[] = []) => {
    const selected = await options.pickFolders?.() ?? [];
    const roots = [...previous];
    for (const path of selected) {
      const canonical = await realpath(path); const info = await stat(canonical);
      if (!info.isDirectory()) throw new Error("Choose a local folder.");
      if (!roots.some(root => root.path === canonical)) roots.push({ id: randomUUID(), label: basename(canonical) || "Folder", path: canonical });
    }
    if (roots.length > 64) throw new Error("At most 64 local folders can be connected."); return roots;
  };
  const requireConfig = async () => {
    const actor = await session(), config = await readLocalBridgeConfig(options.dataDir);
    if (!config || !config.enabled || config.accountScope !== actor.captured.accountScope || config.device.userId !== actor.captured.userId) throw new Error("Connect this computer first.");
    return { ...actor, config };
  };
  const replaceConfiguration = async (config: LocalBridgeConfig, assertCurrent: () => void = () => {}) => {
    await writeConfig({ ...config, enabled: false, revision: randomUUID() }); await stopRunning();
    assertCurrent(); await writeConfig(config); await writeOwner(config, assertCurrent);
    try { assertCurrent(); await start(config); assertCurrent(); blocked = undefined; } catch (error) { await writeConfig({ ...config, enabled: false, revision: randomUUID() }); await stopRunning(); throw error; }
  };
  const update = async (patch: { roots?: readonly LocalBridgeFolder[]; capabilities?: LocalDeviceCapability[]; browserOrigins?: string[]; backgroundEnabled?: boolean }) => {
    const actor = await requireConfig();
    // Fence old grants before the cloud update, so a disconnected helper cannot use a revoked permission.
    await writeConfig({ ...actor.config, enabled: false, revision: randomUUID() }); await stopRunning(); actor.assertCurrent();
    const device = await actor.client.update(actor.config.device.id, { ...(patch.roots ? { roots: patch.roots.map(({ id, label }) => ({ id, label })) } : {}),
      ...(patch.capabilities ? { capabilities: patch.capabilities } : {}), ...(patch.browserOrigins ? { browserOrigins: patch.browserOrigins } : {}), ...(patch.backgroundEnabled === undefined ? {} : { backgroundEnabled: patch.backgroundEnabled }) }, { productId: actor.captured.productId });
    actor.assertCurrent();
    await replaceConfiguration({ ...actor.config, enabled: true, device, roots: patch.roots ?? actor.config.roots, revision: randomUUID() }, actor.assertCurrent); return getStatus();
  };
  const connect = (raw: unknown = {}) => serialized(async () => {
    const request = inputRecord(raw, ["label", "transport", "capabilities", "browserOrigins", "backgroundEnabled"]) as unknown as LocalBridgeConnectRequest;
    const transport = request.transport ?? "cloudflare-tunnel";
    if (!["cloudflare-tunnel", "outbound"].includes(transport) || request.backgroundEnabled !== undefined && typeof request.backgroundEnabled !== "boolean") throw new Error("Choose valid connection settings.");
    const grants = permissions(request.capabilities ?? ["files.read"], request.browserOrigins ?? []);
    const label = request.label ?? hostname(); if (typeof label !== "string" || !label.trim() || label.length > 200 || /[\0\r\n]/.test(label)) throw new Error("Enter a name for this computer.");
    if (platform !== "darwin" && platform !== "win32" && platform !== "linux") throw new Error("This operating system is unsupported.");
    if (request.backgroundEnabled && platform !== "darwin" && platform !== "win32") throw new Error("Background Local Bridge currently supports macOS and Windows.");
    const actor = await session();
    const previous = await readLocalBridgeConfig(options.dataDir);
    if (previous?.enabled && previous.accountScope === actor.captured.accountScope && previous.device.userId === actor.captured.userId) {
      if (previous.device.transport !== transport) throw new Error("Disconnect this computer before changing connection transport.");
      await writeSessionMarker(actor.captured, actor.assertCurrent);
      const credentials = await vault.read(previous.accountScope); actor.assertCurrent();
      if (!credentials || credentials.deviceId !== previous.device.id) throw new Error("The pairing credentials are missing. Disconnect and reconnect this computer.");
      await replaceConfiguration({ ...previous, revision: randomUUID() }, actor.assertCurrent); return getStatus();
    }
    const cloudflaredPath = await (options.findCloudflared ?? (() => findCloudflared({ ...(options.env ? { env: options.env } : {}), platform })))();
    cloudflaredAvailable = !!cloudflaredPath;
    if (transport === "cloudflare-tunnel" && !cloudflaredPath) throw new Error("Install cloudflared on this computer before connecting with Cloudflare Tunnel, or choose Outbound connection.");
    // Fail before provisioning if the credential vault cannot persist securely.
    if (!options.safeStorage.isEncryptionAvailable() || options.safeStorage.getSelectedStorageBackend?.() === "basic_text") throw new Error("Unlock the system keychain before connecting this computer.");
    const roots = await chosenFolders(previous?.accountScope === actor.captured.accountScope ? previous.roots : []); actor.assertCurrent();
    await writeSessionMarker(actor.captured, actor.assertCurrent);
    const paired = await actor.client.pair({ label, platform, roots: roots.map(({ id, label: folderLabel }) => ({ id, label: folderLabel })), ...grants, transport, backgroundEnabled: request.backgroundEnabled ?? false }, { productId: actor.captured.productId });
    const config: LocalBridgeConfig = { schemaVersion: 1, enabled: true, revision: randomUUID(), accountScope: actor.captured.accountScope, userDataDir: options.userDataDir, dataDir: options.dataDir,
      apiUrl: actor.captured.apiUrl, productId: actor.captured.productId, device: paired.device, roots, ...(options.envFile ? { envFile: options.envFile } : {}), ...(cloudflaredPath ? { cloudflaredPath } : {}) };
    try {
      actor.assertCurrent();
      if (paired.device.userId !== actor.captured.userId || paired.device.transport !== transport || transport === "cloudflare-tunnel" && !paired.tunnel) throw new Error("The pairing response did not match this account and transport.");
      await vault.write(config.accountScope, { deviceId: paired.device.id, userId: paired.device.userId, deviceToken: paired.deviceToken, signingSecret: paired.signingSecret, ...(paired.tunnel ? { tunnel: paired.tunnel } : {}) });
      actor.assertCurrent(); await replaceConfiguration(config, actor.assertCurrent); actor.assertCurrent();
    } catch (error) {
      await writeConfig({ ...config, enabled: false, revision: randomUUID() }); await rm(localBridgeOwnerPath(options.dataDir), { force: true }); await stopRunning();
      await vault.remove(config.accountScope); await actor.client.revoke(paired.device.id, { productId: actor.captured.productId }).catch(() => undefined); throw error;
    }
    return getStatus();
  });
  const localDisconnect = async (revoke: boolean) => {
    const config = await readLocalBridgeConfig(options.dataDir);
    await rm(localBridgeOwnerPath(options.dataDir), { force: true });
    if (config) await writeConfig({ ...config, enabled: false, revision: randomUUID() });
    await stopRunning();
    if (config) {
      try { if (revoke) { const actor = await session(); if (actor.captured.accountScope !== config.accountScope) throw new Error("The paired account changed."); await actor.client.revoke(config.device.id, { productId: actor.captured.productId }); } }
      finally { await vault.remove(config.accountScope); }
    }
    blocked = undefined; return getStatus();
  };
  return {
    serviceName, configPath, getStatus, connect,
    initialize: () => serialized(async () => {
      const actor = await session(), config = await readLocalBridgeConfig(options.dataDir);
      cloudflaredAvailable = !!await (options.findCloudflared ?? (() => findCloudflared({ ...(options.env ? { env: options.env } : {}), platform })))();
      if (!config?.enabled) return getStatus();
      if (config.accountScope !== actor.captured.accountScope || config.device.userId !== actor.captured.userId || config.apiUrl !== actor.captured.apiUrl || config.productId !== actor.captured.productId) { await localDisconnect(false); return getStatus(); }
      actor.assertCurrent();
      await writeSessionMarker(actor.captured, actor.assertCurrent);
      await writeOwner(config, actor.assertCurrent);
      if (config.device.backgroundEnabled) {
        try { const heartbeat = JSON.parse(await readFile(localBridgeStatusPath(options.dataDir), "utf8")) as Record<string, unknown>;
          if (heartbeat.deviceId === config.device.id && heartbeat.accountScope === config.accountScope && typeof heartbeat.heartbeatAt === "number" && Date.now() - heartbeat.heartbeatAt < 15_000 && ["online", "connecting"].includes(String(heartbeat.state))) return getStatus();
        } catch {}
      }
      await stopRunning(); await start(config); return getStatus();
    }),
    disconnect: () => serialized(() => localDisconnect(true)),
    setBackgroundEnabled: (raw: unknown) => serialized(async () => {
      const enabled = typeof raw === "boolean" ? raw : inputRecord(raw, ["enabled"]).enabled;
      if (typeof enabled !== "boolean") throw new Error("Choose whether background access is enabled.");
      if (enabled && platform !== "darwin" && platform !== "win32") throw new Error("Background Local Bridge currently supports macOS and Windows.");
      return update({ backgroundEnabled: enabled });
    }),
    updatePermissions: (raw: unknown) => serialized(async () => { const value = inputRecord(raw, ["capabilities", "browserOrigins"]); return update(permissions(value.capabilities, value.browserOrigins)); }),
    addFolder: () => serialized(async () => { const actor = await requireConfig(); const roots = await chosenFolders(actor.config.roots); actor.assertCurrent(); return roots.length === actor.config.roots.length ? getStatus() : update({ roots }); }),
    removeFolder: (raw: unknown) => serialized(async () => { const id = typeof raw === "string" ? raw : inputRecord(raw, ["folderId"]).folderId; const actor = await requireConfig(); if (typeof id !== "string" || !actor.config.roots.some(root => root.id === id)) throw new Error("Choose a connected folder."); return update({ roots: actor.config.roots.filter(root => root.id !== id) }); }),
    openBrowserSignIn: (raw: unknown) => serialized(async () => {
      const origin = typeof raw === "string" ? raw : inputRecord(raw, ["origin"]).origin; const actor = await requireConfig();
      if (typeof origin !== "string" || !actor.config.device.capabilities.includes("browser.act") || !actor.config.device.browserOrigins.includes(origin)) throw new Error("Choose an approved local browser origin.");
      if (runtime) await runtime.openForSignIn(origin);
      else {
        const credentials = await vault.read(actor.config.accountScope); actor.assertCurrent();
        if (!credentials || credentials.deviceId !== actor.config.device.id) throw new Error("The local browser credentials are unavailable.");
        const response = await fetch(`http://127.0.0.1:${LOCAL_BRIDGE_CONTROL_PORT}/sign-in`, { method: "POST", headers: { Authorization: `Bearer ${credentials.deviceToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ origin }), signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error("The background browser is starting or locked. Unlock this computer and retry.");
      }
      actor.assertCurrent(); return getStatus();
    }),
    accountDeparted: () => { generation++; rmSync(localBridgeSessionPath(options.dataDir), { force: true }); rmSync(localBridgeOwnerPath(options.dataDir), { force: true }); return serialized(() => localDisconnect(false)); },
    dispose: async () => { if (disposed) return; disposed = true; generation++; await operations.catch(() => undefined); const active = runtime; runtime = undefined; await active?.stop(); },
  };
}
