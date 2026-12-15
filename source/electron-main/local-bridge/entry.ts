import { mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { LOCAL_BRIDGE_ARGUMENT, localBridgeConfigPath, localBridgeDirectory, parseLocalBridgeConfig } from "../../shared/local-bridge.js";
import { startLocalBridgeRuntime } from "./runtime.js";
import type { LocalBridgeCredentialSafeStorage } from "./credential-store.js";

interface LocalBridgeElectronPort {
  readonly app: {
    setPath(name: "userData" | "sessionData", path: string): void;
    whenReady(): Promise<unknown>;
    quit(): void;
    on(event: "before-quit", listener: (event: { preventDefault(): void }) => void): void;
    dock?: { hide(): void };
  };
  readonly safeStorage: LocalBridgeCredentialSafeStorage;
}

/** Run before window creation and the foreground single-instance lock. */
export function startLocalBridgeIfRequested(electron: LocalBridgeElectronPort, argv: readonly string[] = process.argv): boolean {
  const argument = argv.find(value => value.startsWith(LOCAL_BRIDGE_ARGUMENT));
  if (!argument) return false;
  const configPath = argument.slice(LOCAL_BRIDGE_ARGUMENT.length);
  void (async () => {
    const config = parseLocalBridgeConfig(JSON.parse(await readFile(configPath, "utf8")));
    if (!config || resolve(configPath) !== resolve(localBridgeConfigPath(config.dataDir))) throw new Error("Invalid Local Bridge configuration.");
    if (!config.enabled || !config.device.backgroundEnabled) { electron.app.quit(); return; }
    // Share OS credential identity; give Chromium its own browser profile. The
    // sign-in window is opened by the authenticated local management endpoint.
    const sessionPath = join(localBridgeDirectory(config.dataDir), "browser-profile");
    await mkdir(sessionPath, { recursive: true, mode: 0o700 });
    electron.app.setPath("userData", config.userDataDir);
    electron.app.setPath("sessionData", sessionPath);
    process.env.SAND_DATA_ROOT = config.dataDir;
    process.env.SAND_USER_DATA_DIR = config.userDataDir;
    process.env.PRAXA_LOCAL_BRIDGE = "1";
    if (config.envFile) process.env.PRAXA_ENV_FILE = config.envFile;
    await electron.app.whenReady(); electron.app.dock?.hide();
    if (!electron.safeStorage.isEncryptionAvailable() || electron.safeStorage.getSelectedStorageBackend?.() === "basic_text") throw new Error("Unlock the system keychain before starting Local Bridge.");
    let runtime: Awaited<ReturnType<typeof startLocalBridgeRuntime>> | undefined, stopping = false, settled = false;
    const shutdown = () => {
      if (stopping) return; stopping = true;
      void Promise.resolve(runtime?.stop()).catch(() => undefined).finally(() => { settled = true; electron.app.quit(); });
    };
    electron.app.on("before-quit", event => { if (settled) return; event.preventDefault(); shutdown(); });
    process.on("SIGTERM", shutdown); process.on("SIGINT", shutdown);
    runtime = await startLocalBridgeRuntime({ config, safeStorage: electron.safeStorage, onStopRequested: shutdown });
    if (stopping) await runtime.stop();
  })().catch(() => {
    process.stderr.write("[praxa-local-bridge] Local Bridge could not start. Open Praxa to reconnect this computer.\n");
    electron.app.quit();
  });
  return true;
}
