export const BROWSER_SETTINGS_CHANNEL = "sand:browser-settings";
export type BrowserDataKind = "cache" | "site-data" | "all";
export type ComputerPermission = "screen" | "microphone" | "accessibility";
export type ComputerPermissionStatus = "granted" | "denied" | "restricted" | "not-determined" | "unknown" | "unsupported";

export interface BrowserSettingsState {
  readonly homePageUrl: string | null;
  readonly canClearBrowsingData: boolean;
  readonly platform: string;
  readonly canOpenPermissionSettings: boolean;
  readonly permissions: Record<ComputerPermission, ComputerPermissionStatus>;
}

export interface BrowserSettingsBridge {
  get(): Promise<BrowserSettingsState>;
  setHomePage(url: string | null): Promise<BrowserSettingsState>;
  clearBrowsingData(kind: BrowserDataKind): Promise<BrowserSettingsState>;
  openPermissionSettings(permission: ComputerPermission): Promise<void>;
}

/** Keep credentials, files, app protocols, and JavaScript outside the web guest. */
export function normalizeWorkspaceBrowserUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 8_192) return null;
  const hostWithPort = /^(?:[^:/?#]+|\[[\da-f:]+\]):\d+(?:[/?#]|$)/i.test(trimmed);
  const explicitScheme = !hostWithPort && /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  const candidate = trimmed.startsWith("//") ? `https:${trimmed}` : explicitScheme ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
