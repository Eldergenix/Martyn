import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import { access, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import {
  LOCAL_BRIDGE_PORT, localBridgeDirectory, localBridgeOwnerMatches, localBridgeStatusPath,
  readLocalBridgeConfig, type LocalBridgeConfig,
} from "../../shared/local-bridge.js";
import { createLocalBridgeCredentialStore, type LocalBridgeCredentialSafeStorage } from "./credential-store.js";
import { startLocalBridgeHelper } from "./helper.js";
import { createLocalBridgeBrowser } from "./browser.js";
import { IOSDeviceClient } from "./ios-transport.js";
import { createIOSLocalBridgeExecutor } from "./ios-executor.js";

export const LOCAL_BRIDGE_CONTROL_PORT = LOCAL_BRIDGE_PORT + 1;
export interface LocalBridgeBrowserAdapter {
  execute(action: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>;
  openForSignIn(origin: string): Promise<unknown>;
  dispose?(): void | Promise<void>;
}
export type LocalBridgeBrowserFactory = (config: LocalBridgeConfig, getCurrent: () => LocalBridgeConfig | undefined) => Promise<LocalBridgeBrowserAdapter> | LocalBridgeBrowserAdapter;
function assertSignInOpened(result: unknown): void {
  const state = result != null && typeof result === "object" ? Reflect.get(result, "status") : undefined;
  if (state === "denied" || state === "needs_unlock") throw new Error("The local browser is unavailable or this computer is locked.");
}

/** Probe the installed connector before provisioning a tunnel. No installer or download runs here. */
export async function findCloudflared(options: { readonly env?: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform } = {}): Promise<string | undefined> {
  const env = options.env ?? process.env, platform = options.platform ?? process.platform;
  const executable = platform === "win32" ? "cloudflared.exe" : "cloudflared";
  const configured = env.PRAXA_CLOUDFLARED_PATH;
  if (configured && !isAbsolute(configured)) throw new Error("PRAXA_CLOUDFLARED_PATH must name an absolute executable path.");
  const candidates = [...(configured ? [configured] : []), "/opt/homebrew/bin/cloudflared", "/usr/local/bin/cloudflared",
    ...(env.PATH ?? "").split(platform === "win32" ? ";" : ":").filter(isAbsolute).map(directory => join(directory, executable))];
  for (const candidate of [...new Set(candidates)]) {
    try {
      await access(candidate, platform === "win32" ? constants.F_OK : constants.X_OK);
      await new Promise<void>((resolve, reject) => execFile(candidate, ["--version"], { timeout: 5000, windowsHide: true, maxBuffer: 32 * 1024 }, error => error ? reject(error) : resolve()));
      return candidate;
    } catch { if (candidate === configured) throw new Error("The configured cloudflared executable is unavailable."); }
  }
  return undefined;
}

export async function createDefaultLocalBridgeBrowser(config: LocalBridgeConfig, getCurrent: () => LocalBridgeConfig | undefined): Promise<LocalBridgeBrowserAdapter> {
  const electron = await import("electron");
  const profile = join(localBridgeDirectory(config.dataDir), "browser-profile");
  await mkdir(profile, { recursive: true, mode: 0o700 });
  const browserSession = (partition: string) => electron.session.fromPath(join(profile, partition.replace(/^persist:/, "")));
  return createLocalBridgeBrowser({
    deviceId: config.device.id, accountScope: config.accountScope, allowedOrigins: config.device.browserOrigins,
    getAccountScope: () => getCurrent()?.accountScope ?? null,
    getAllowedOrigins: () => getCurrent()?.device.browserOrigins ?? [],
    getBackgroundAccess: () => getCurrent()?.device.backgroundEnabled ?? false,
    isMainWindowOpen: () => electron.BrowserWindow.getAllWindows().some(window => window.isVisible() && !window.isDestroyed() && !window.webContents.getURL().startsWith("https:")),
    isLocked: () => electron.powerMonitor.getSystemIdleState(1) === "locked",
    createWindow: options => new electron.BrowserWindow({ ...options, webPreferences: { ...options.webPreferences, session: browserSession(options.webPreferences.partition) } }) as unknown as ReturnType<Parameters<typeof createLocalBridgeBrowser>[0]["createWindow"]>,
    ownsSession: (window, partition) => window.webContents.session === browserSession(partition),
  });
}

export async function startLocalBridgeRuntime(options: {
  readonly config: LocalBridgeConfig;
  readonly safeStorage: LocalBridgeCredentialSafeStorage;
  readonly browserFactory?: LocalBridgeBrowserFactory;
  readonly helperFactory?: typeof startLocalBridgeHelper;
  readonly spawn?: typeof spawn;
  readonly isCurrent?: () => boolean;
  readonly onStopRequested?: () => void;
}) {
  const initial = options.config;
  if (!initial.enabled || options.isCurrent?.() === false || !await localBridgeOwnerMatches(initial)) throw new Error("The paired account is no longer signed in.");
  const vault = createLocalBridgeCredentialStore({ dataDir: initial.dataDir, safeStorage: options.safeStorage });
  const credentials = await vault.read(initial.accountScope);
  if (!credentials || credentials.deviceId !== initial.device.id || credentials.userId !== initial.device.userId) throw new Error("The paired device credentials are unavailable.");
  if (initial.device.platform === "ios" && (initial.roots.length || initial.device.browserOrigins.length ||
    initial.device.capabilities.some(capability => !["screen.read", "input.act"].includes(capability)))) throw new Error("An iPhone relay permits only screen and input grants.");
  if (initial.device.platform === "ios" && !credentials.ios) throw new Error("The locally approved iPhone session is unavailable.");
  const ios = initial.device.platform === "ios" ? createIOSLocalBridgeExecutor(new IOSDeviceClient(credentials.ios!)) : undefined;
  let current: LocalBridgeConfig | undefined = initial, stopped = false, child: ChildProcess | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined, tunnelConnected = initial.device.transport === "outbound";
  let browser: LocalBridgeBrowserAdapter | undefined;
  let control: Server | undefined;
  const controller = new AbortController();
  const tokenPath = join(localBridgeDirectory(initial.dataDir), `tunnel-${process.pid}-${randomUUID()}.token`);
  const configuration = async () => {
    const config = await readLocalBridgeConfig(initial.dataDir);
    if (stopped || options.isCurrent?.() === false || !config?.enabled || config.accountScope !== initial.accountScope || config.device.id !== initial.device.id
      || config.device.userId !== initial.device.userId || !await localBridgeOwnerMatches(config)) { current = undefined; return null; }
    current = config;
    return { device: config.device, roots: [...config.roots] };
  };
  if (initial.device.capabilities.includes("browser.act")) browser = await (options.browserFactory ?? createDefaultLocalBridgeBrowser)(initial, () => current);
  let helper: Awaited<ReturnType<typeof startLocalBridgeHelper>>;
  try { helper = await (options.helperFactory ?? startLocalBridgeHelper)({
      device: initial.device, deviceToken: credentials.deviceToken, signingSecret: credentials.signingSecret,
      apiUrl: initial.apiUrl, productId: initial.productId, roots: [...initial.roots], stateDir: join(localBridgeDirectory(initial.dataDir), "operations", initial.device.id),
      port: LOCAL_BRIDGE_PORT, signal: controller.signal, getConfiguration: configuration, ...(browser ? { browser } : {}), ...(ios ? { ios } : {}),
    }); }
  catch (error) { ios?.close(); await browser?.dispose?.(); throw error; }
  const statusPath = localBridgeStatusPath(initial.dataDir);
  let statusWrites: Promise<unknown> = Promise.resolve();
  const writeStatus = () => {
    statusWrites = statusWrites.catch(() => undefined).then(async () => {
      const state = helper.getStatus();
      const status = { deviceId: initial.device.id, accountScope: initial.accountScope, pid: process.pid, heartbeatAt: Date.now(),
        state: stopped ? "offline" : state.status === "revoked" ? "blocked" : state.status === "offline" ? "offline" : tunnelConnected ? "online" : "connecting",
        detail: stopped ? "Local Bridge stopped." : state.status === "revoked" ? "This device was revoked. Reconnect it in Praxa." : state.status === "offline" ? "Waiting for the Praxa connection to return." : tunnelConnected ? "This computer is connected while it remains awake." : "Cloudflare Tunnel is establishing its connection." };
      await mkdir(dirname(statusPath), { recursive: true, mode: 0o700 });
      const temporary = `${statusPath}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(status), { mode: 0o600 }); await rename(temporary, statusPath);
    });
    void statusWrites.catch(() => undefined);
  };
  const startTunnel = () => {
    if (stopped || !initial.cloudflaredPath) return;
    tunnelConnected = false;
    child = (options.spawn ?? spawn)(initial.cloudflaredPath, ["tunnel", "--no-autoupdate", "run", "--token-file", tokenPath], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    // Consume readiness only. Connector output never enters app logs or status.
    child.stderr?.on("data", (chunk: Buffer) => { if (chunk.toString("utf8").includes("Registered tunnel connection")) { tunnelConnected = true; writeStatus(); } });
    const reconnect = () => { child = undefined; tunnelConnected = false; writeStatus(); if (!stopped && !reconnectTimer) reconnectTimer = setTimeout(() => { reconnectTimer = undefined; startTunnel(); }, 2500); };
    child.once("error", reconnect); child.once("exit", reconnect);
  };
  const stop = async () => {
    if (stopped) return;
    stopped = true; current = undefined; controller.abort(new Error("Local Bridge stopped."));
    ios?.close();
    clearInterval(timer); if (reconnectTimer) clearTimeout(reconnectTimer);
    const running = child; child = undefined;
    if (running && running.exitCode === null) {
      await new Promise<void>(resolve => {
        const timeout = setTimeout(() => { running.kill("SIGKILL"); resolve(); }, 3000);
        running.once("exit", () => { clearTimeout(timeout); resolve(); });
        running.kill();
      });
    }
    if (control) { control.closeAllConnections(); await new Promise<void>(resolve => control!.close(() => resolve())); }
    await Promise.allSettled([helper.stop(), Promise.resolve(browser?.dispose?.()), rm(tokenPath, { force: true })]);
    writeStatus(); await statusWrites.catch(() => undefined);
  };
  const timer = setInterval(() => { void configuration().then(config => { if (!config || helper.getStatus().status === "revoked") { void stop().finally(options.onStopRequested); } else writeStatus(); }).catch(() => { void stop().finally(options.onStopRequested); }); }, 5000);
  timer.unref();
  try {
    if (initial.device.transport === "cloudflare-tunnel") {
      if (!initial.cloudflaredPath || !credentials.tunnel?.token) throw new Error("Cloudflare Tunnel credentials or connector are unavailable.");
      await mkdir(dirname(tokenPath), { recursive: true, mode: 0o700 });
      await writeFile(tokenPath, credentials.tunnel.token, { mode: 0o600, flag: "wx" }); startTunnel();
    }
    control = createServer((request, response) => {
      const authorization = request.headers.authorization ?? "", expected = `Bearer ${credentials.deviceToken}`;
      if (request.method !== "POST" || request.url !== "/sign-in" || request.headers.origin || Buffer.byteLength(authorization) !== Buffer.byteLength(expected)
        || !timingSafeEqual(Buffer.from(authorization), Buffer.from(expected))) { response.writeHead(403).end(); return; }
      let body = "";
      request.on("data", chunk => { body += String(chunk); if (body.length > 4096) request.destroy(); });
      request.on("end", () => { void (async () => {
        if (!await configuration() || !browser) throw new Error("The local browser is unavailable.");
        const input = JSON.parse(body) as { origin?: unknown };
        if (typeof input.origin !== "string" || Object.keys(input).some(key => key !== "origin") || !current?.device.browserOrigins.includes(input.origin)) throw new Error("Choose an approved browser origin.");
        assertSignInOpened(await browser.openForSignIn(input.origin)); response.writeHead(200, { "Content-Type": "application/json" }).end("{}");
      })().catch(() => response.writeHead(409).end()); });
    });
    await new Promise<void>((resolve, reject) => { control!.once("error", reject); control!.listen(LOCAL_BRIDGE_CONTROL_PORT, "127.0.0.1", resolve); });
    writeStatus();
    return { stop, getStatus: helper.getStatus, openForSignIn: async (origin: string) => {
      if (!await configuration() || !browser) throw new Error("Enable local browser access first.");
      const result = await browser.openForSignIn(origin); assertSignInOpened(result); return result;
    } };
  } catch (error) { await stop(); throw error; }
}
