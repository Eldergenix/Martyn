import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { BACKGROUND_AUTOMATION_ARGUMENT, backgroundAutomationConfigPath, parseBackgroundAutomationConfig } from "../../shared/background-automations.js";
import { createBackgroundAutomationRuntime } from "./background-automation-runtime.js";
import { SandOsNotificationDecider, toNotificationSnapshot, buildNotificationContent } from "../../shared/os-notification.js";
import type { SecureStorageCodec } from "../secrets/secret-store.js";
import { backgroundForegroundIsFocused } from "../../shared/node/background-foreground-state.js";

interface BackgroundElectronPort {
  readonly app: {
    setPath(name: "userData", path: string): void;
    whenReady(): Promise<unknown>;
    quit(): void;
    on(event: "before-quit", listener: (event: { preventDefault(): void }) => void): void;
    dock?: { hide(): void };
  };
  readonly safeStorage: SecureStorageCodec;
  readonly Notification?: {
    new(options: { title: string; body: string; silent: boolean }): { show(): void; on(event: "click", listener: () => void): void };
    isSupported(): boolean;
  };
}

/** Call before normal desktop composition or single-instance/window setup. */
export function startBackgroundAutomationsIfRequested(electron: BackgroundElectronPort, argv: readonly string[] = process.argv): boolean {
  const argument = argv.find(value => value.startsWith(BACKGROUND_AUTOMATION_ARGUMENT));
  if (argument == null) return false;
  const configPath = argument.slice(BACKGROUND_AUTOMATION_ARGUMENT.length);
  void (async () => {
    const config = parseBackgroundAutomationConfig(JSON.parse(await readFile(configPath, "utf8")));
    if (config == null || resolve(configPath) !== resolve(backgroundAutomationConfigPath(config.dataDir))) throw new Error("Invalid background monitoring configuration.");
    if (!config.enabled) { electron.app.quit(); return; }
    // Share safeStorage's original app identity and account vault, but no window
    // or regular desktop single-instance lock is created by this entry.
    electron.app.setPath("userData", config.userDataDir);
    process.env.SAND_DATA_ROOT = config.dataDir;
    process.env.SAND_USER_DATA_DIR = config.userDataDir;
    process.env.PRAXA_BACKGROUND_AUTOMATIONS = "1";
    if (config.envFile != null) process.env.PRAXA_ENV_FILE = config.envFile;
    if (config.apiOrigin != null) process.env.PRAXA_API_ORIGIN = config.apiOrigin;
    await electron.app.whenReady(); electron.app.dock?.hide();
    if (!electron.safeStorage.isEncryptionAvailable()) throw new Error("Unlock the system keychain before background monitoring starts.");
    const decider = new SandOsNotificationDecider();
    let quitting = false, settled = false;
    let runtime: Awaited<ReturnType<typeof createBackgroundAutomationRuntime>> | undefined;
    const shutdown = () => {
      if (quitting) return;
      quitting = true;
      void runtime?.shutdown().catch(() => undefined).finally(() => { settled = true; electron.app.quit(); });
      if (runtime == null) { settled = true; electron.app.quit(); }
    };
    electron.app.on("before-quit", event => { if (settled) return; event.preventDefault(); shutdown(); });
    process.on("SIGTERM", shutdown); process.on("SIGINT", shutdown);
    runtime = await createBackgroundAutomationRuntime({ config, safeStorage: electron.safeStorage, onStopRequested: shutdown,
      onNotification: async (response, agent) => {
        if (quitting || !electron.Notification?.isSupported() || await backgroundForegroundIsFocused(config.dataDir, config.accountScope)) return;
        const changes = decider.decideRoutedReply({ ...toNotificationSnapshot(agent), lastMessageId: response.messageId, lastMessagePreview: `${response.automationName}: ${response.summary}` }, { isWindowFocused: false, nowMs: Date.now() });
        for (const change of changes) {
          const notification = new electron.Notification!({ ...buildNotificationContent(change), silent: true });
          notification.on("click", () => {
            // Explicit user click opens the foreground app. No approval or
            // queued external action is executed by this notification.
            const foregroundArgs = (process as NodeJS.Process & { defaultApp?: boolean }).defaultApp && process.argv[1] ? [process.argv[1]] : [];
            const foregroundEnv: NodeJS.ProcessEnv = { ...process.env, SAND_USER_DATA_DIR: config.userDataDir };
            delete foregroundEnv.PRAXA_BACKGROUND_AUTOMATIONS;
            const child = spawn(process.execPath, foregroundArgs, { detached: true, stdio: "ignore", env: foregroundEnv, windowsHide: false });
            child.unref();
          });
          notification.show();
        }
      },
    });
    if (quitting) await runtime.shutdown();
  })().catch(() => {
    // Logs intentionally exclude fetched payloads, tokens and credential paths.
    process.stderr.write("[praxa-background] Background monitoring could not start. Open Praxa to reconnect.\n");
    electron.app.quit();
  });
  return true;
}
