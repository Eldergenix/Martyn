import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  BROWSER_SETTINGS_CHANNEL, normalizeWorkspaceBrowserUrl,
  type BrowserDataKind, type BrowserSettingsState, type ComputerPermission, type ComputerPermissionStatus,
} from "../../shared/browser-settings.js";
import type { ProductionServiceContext } from "../main-production-services.js";
import type { ScopedProductionIpcPort } from "../adapters/ipc.js";
import { createTrustedSenderGuards } from "../secrets/secrets-ipc.js";
import { WORKSPACE_BROWSER_PARTITION_PREFIX } from "./workspace-browser-security.js";

interface BrowserSession {
  clearCache(): Promise<void>;
  clearStorageData(): Promise<void>;
}

interface BrowserSettingsDependencies {
  readonly settingsPath: string;
  readonly platform: string;
  readonly getAccountKey: () => Promise<string | null>;
  readonly getSession: (partition: string) => BrowserSession;
  readonly getPermissions: () => BrowserSettingsState["permissions"];
  readonly openExternal: (url: string) => Promise<unknown>;
}

const SYSTEM_PERMISSION_LINKS: Record<ComputerPermission, string> = {
  screen: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  microphone: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
};

export function createBrowserSettingsService(deps: BrowserSettingsDependencies) {
  const readHomePage = (): string | null => {
    try {
      const data = JSON.parse(readFileSync(deps.settingsPath, "utf8")) as { homePageUrl?: unknown };
      return typeof data.homePageUrl === "string" ? normalizeWorkspaceBrowserUrl(data.homePageUrl) : null;
    } catch { return null; }
  };
  const get = async (): Promise<BrowserSettingsState> => ({
    homePageUrl: readHomePage(),
    canClearBrowsingData: (await deps.getAccountKey()) != null,
    platform: deps.platform,
    canOpenPermissionSettings: deps.platform === "darwin",
    permissions: deps.getPermissions(),
  });
  return {
    get,
    async setHomePage(raw: unknown): Promise<BrowserSettingsState> {
      if (raw !== null && typeof raw !== "string") throw new Error("Enter a website address, or leave it blank.");
      const url = raw == null || raw.trim() === "" ? null : normalizeWorkspaceBrowserUrl(raw);
      if (raw != null && raw.trim() !== "" && url == null) throw new Error("Enter an http or https website address without a username or password.");
      mkdirSync(dirname(deps.settingsPath), { recursive: true });
      const temporary = `${deps.settingsPath}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify({ version: 1, homePageUrl: url }, null, 2), { encoding: "utf8", mode: 0o600 });
      renameSync(temporary, deps.settingsPath);
      return get();
    },
    async clearBrowsingData(kind: unknown): Promise<BrowserSettingsState> {
      if (kind !== "cache" && kind !== "site-data" && kind !== "all") throw new Error("Choose the browsing data to clear.");
      const accountKey = await deps.getAccountKey();
      if (!accountKey) throw new Error("Sign in to clear this account's browser data.");
      // Match WorkspaceBrowserView's account partition, never Electron's default
      // session (which contains the desktop sign-in) or another account's data.
      const partition = `${WORKSPACE_BROWSER_PARTITION_PREFIX}${createHash("sha256").update(accountKey).digest("hex")}`;
      const session = deps.getSession(partition);
      if (kind === "cache" || kind === "all") await session.clearCache();
      if (kind === "site-data" || kind === "all") await session.clearStorageData();
      return get();
    },
    async openPermissionSettings(permission: unknown): Promise<void> {
      if (typeof permission !== "string" || !Object.hasOwn(SYSTEM_PERMISSION_LINKS, permission)) throw new Error("Unknown computer permission.");
      if (deps.platform !== "darwin") throw new Error("Open your operating system's privacy settings to manage this permission.");
      await deps.openExternal(SYSTEM_PERMISSION_LINKS[permission as ComputerPermission]);
    },
  };
}

function mediaStatus(value: string): ComputerPermissionStatus {
  return value === "granted" || value === "denied" || value === "restricted" || value === "not-determined" ? value : "unknown";
}

export function registerBrowserSettingsIpc(context: ProductionServiceContext, ipc: ScopedProductionIpcPort): void {
  const { session, systemPreferences } = require("electron") as typeof import("electron");
  const guards = createTrustedSenderGuards(context.getTrustedContents);
  const service = createBrowserSettingsService({
    settingsPath: join(dirname(context.settings.settingsStore.settingsPath), "browser-settings.json"),
    platform: process.platform,
    getAccountKey: async () => {
      if (context.accountLifecycle.isAccountDeparting()) return null;
      const status = await context.requireAccount().getStatus();
      if (context.accountLifecycle.isAccountDeparting() || status.kind !== "logged-in") return null;
      return status.authId ?? status.email ?? "account";
    },
    getSession: (partition) => session.fromPartition(partition),
    getPermissions: () => {
      if (process.platform !== "darwin") return { screen: "unsupported", microphone: "unsupported", accessibility: "unsupported" };
      const read = (kind: "screen" | "microphone"): ComputerPermissionStatus => {
        try { return mediaStatus(systemPreferences.getMediaAccessStatus(kind)); } catch { return "unknown"; }
      };
      let accessibility: ComputerPermissionStatus = "unknown";
      try { accessibility = systemPreferences.isTrustedAccessibilityClient(false) ? "granted" : "denied"; } catch { /* Show the unavailable status instead of claiming permission. */ }
      return { screen: read("screen"), microphone: read("microphone"), accessibility };
    },
    openExternal: (url) => context.native.shell.openExternal(url),
  });
  ipc.handle(BROWSER_SETTINGS_CHANNEL, async (event, request: unknown) => {
    guards.assertTrustedCoordinatorPortRequester(event);
    if (request == null || typeof request !== "object") throw new Error("Invalid browser settings request.");
    const input = request as { action?: unknown; url?: unknown; kind?: BrowserDataKind; permission?: unknown };
    if (input.action === "get") return service.get();
    if (input.action === "setHomePage") return service.setHomePage(input.url);
    if (input.action === "clearBrowsingData") return service.clearBrowsingData(input.kind);
    if (input.action === "openPermissionSettings") return service.openPermissionSettings(input.permission);
    throw new Error("Unknown browser settings action.");
  });
}
