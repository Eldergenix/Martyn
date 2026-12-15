import { isAbsolute, join } from "node:path";
import { readFile } from "node:fs/promises";
import { parseLocalDevice, type LocalDevice, type LocalDeviceCapability, type LocalDeviceTransport } from "@praxa/sdk";

export const LOCAL_BRIDGE_ARGUMENT = "--praxa-local-bridge=";
export const LOCAL_BRIDGE_PORT = 18473;
export const LOCAL_BRIDGE_CAPABILITIES: readonly LocalDeviceCapability[] = ["files.read", "files.write", "projects.transfer", "commands.run", "browser.act", "wake"];
export interface LocalBridgeFolder { readonly id: string; readonly label: string; readonly path: string }
export interface LocalBridgeConfig {
  readonly schemaVersion: 1;
  readonly enabled: boolean;
  readonly revision: string;
  readonly accountScope: string;
  readonly userDataDir: string;
  readonly dataDir: string;
  readonly apiUrl: string;
  readonly productId: string;
  readonly device: LocalDevice;
  readonly roots: readonly LocalBridgeFolder[];
  readonly envFile?: string;
  readonly cloudflaredPath?: string;
}
export interface LocalBridgeStatus {
  readonly enabled: boolean;
  readonly connected: boolean;
  readonly state: "disconnected" | "connecting" | "online" | "offline" | "blocked";
  readonly detail: string;
  readonly deviceId?: string;
  readonly label?: string;
  readonly transport: LocalDeviceTransport;
  readonly backgroundEnabled: boolean;
  readonly capabilities: readonly LocalDeviceCapability[];
  readonly browserOrigins: readonly string[];
  readonly folders: readonly { id: string; label: string }[];
  readonly cloudflaredAvailable: boolean;
}
export interface LocalBridgeConnectRequest {
  readonly label?: string;
  readonly transport?: LocalDeviceTransport;
  readonly capabilities?: readonly LocalDeviceCapability[];
  readonly browserOrigins?: readonly string[];
  readonly backgroundEnabled?: boolean;
}
export const localBridgeDirectory = (dataDir: string) => join(dataDir, "local-bridge");
export const localBridgeConfigPath = (dataDir: string) => join(localBridgeDirectory(dataDir), "config.json");
export const localBridgeOwnerPath = (dataDir: string) => join(localBridgeDirectory(dataDir), "owner.json");
export const localBridgeSessionPath = (dataDir: string) => join(localBridgeDirectory(dataDir), "session.json");
export const localBridgeStatusPath = (dataDir: string) => join(localBridgeDirectory(dataDir), "status.json");
export function parseLocalBridgeConfig(raw: unknown): LocalBridgeConfig | undefined {
  try {
    if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const value = raw as Record<string, unknown>;
    if (Object.keys(value).some(key => !["schemaVersion", "enabled", "revision", "accountScope", "userDataDir", "dataDir", "apiUrl", "productId", "device", "roots", "envFile", "cloudflaredPath"].includes(key))) return undefined;
    if (value.schemaVersion !== 1 || typeof value.enabled !== "boolean" || typeof value.revision !== "string" || !/^[A-Za-z0-9-]{16,80}$/.test(value.revision)
      || typeof value.accountScope !== "string" || !/^[0-9a-f]{64}$/.test(value.accountScope)
      || typeof value.userDataDir !== "string" || !isAbsolute(value.userDataDir) || typeof value.dataDir !== "string" || !isAbsolute(value.dataDir)
      || typeof value.apiUrl !== "string" || typeof value.productId !== "string" || !/^[A-Za-z0-9_.:-]{1,80}$/.test(value.productId)
      || value.envFile !== undefined && (typeof value.envFile !== "string" || !isAbsolute(value.envFile))
      || value.cloudflaredPath !== undefined && (typeof value.cloudflaredPath !== "string" || !isAbsolute(value.cloudflaredPath))
      || !Array.isArray(value.roots) || value.roots.length > 64) return undefined;
    const url = new URL(value.apiUrl);
    if (url.username || url.password || url.search || url.hash || !["https:", "http:"].includes(url.protocol)
      || url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return undefined;
    const device = parseLocalDevice(value.device);
    const roots = value.roots.map(rawRoot => {
      if (rawRoot == null || typeof rawRoot !== "object" || Array.isArray(rawRoot)) throw new Error("Invalid folder grant.");
      const root = rawRoot as Record<string, unknown>;
      if (Object.keys(root).some(key => !["id", "label", "path"].includes(key)) || typeof root.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(root.id)
        || typeof root.label !== "string" || !root.label || root.label.length > 200 || typeof root.path !== "string" || !isAbsolute(root.path) || root.path.includes("\0")) throw new Error("Invalid folder grant.");
      return { id: root.id, label: root.label, path: root.path };
    });
    if (new Set(roots.map(root => root.id)).size !== roots.length || device.roots.length !== roots.length
      || device.roots.some(root => !roots.some(local => local.id === root.id && local.label === root.label))) return undefined;
    return { schemaVersion: 1, enabled: value.enabled, revision: value.revision, accountScope: value.accountScope, userDataDir: value.userDataDir,
      dataDir: value.dataDir, apiUrl: value.apiUrl, productId: value.productId, device, roots,
      ...(value.envFile === undefined ? {} : { envFile: value.envFile as string }), ...(value.cloudflaredPath === undefined ? {} : { cloudflaredPath: value.cloudflaredPath as string }) };
  } catch { return undefined; }
}
export async function readLocalBridgeConfig(dataDir: string): Promise<LocalBridgeConfig | undefined> {
  try { return parseLocalBridgeConfig(JSON.parse(await readFile(localBridgeConfigPath(dataDir), "utf8"))); } catch { return undefined; }
}
/** A background helper keeps serving only while the foreground account's owner marker remains current. */
export async function localBridgeOwnerMatches(config: LocalBridgeConfig): Promise<boolean> {
  try {
    const owner = JSON.parse(await readFile(localBridgeOwnerPath(config.dataDir), "utf8")) as Record<string, unknown>;
    const session = JSON.parse(await readFile(localBridgeSessionPath(config.dataDir), "utf8")) as Record<string, unknown>;
    return session.signedIn === true && typeof session.nonce === "string" && session.nonce === owner.sessionNonce
      && session.accountScope === config.accountScope && session.userId === config.device.userId
      && owner.accountScope === config.accountScope && owner.userId === config.device.userId && owner.deviceId === config.device.id;
  } catch { return false; }
}
