import { isAbsolute, join } from "node:path";
import { readFile } from "node:fs/promises";

export const BACKGROUND_AUTOMATION_ARGUMENT = "--praxa-background-automations=";
export const BACKGROUND_AUTOMATION_HEARTBEAT_MS = 5_000;
export interface BackgroundAutomationConfig {
  readonly schemaVersion: 1;
  readonly enabled: boolean;
  readonly revision: string;
  readonly accountScope: string;
  readonly userDataDir: string;
  readonly dataDir: string;
  readonly envFile?: string;
  readonly apiOrigin?: string;
}
export type BackgroundAutomationState = "disabled" | "starting" | "running" | "waiting" | "needs-review" | "blocked";
export interface BackgroundAutomationStatus {
  readonly enabled: boolean;
  readonly state: BackgroundAutomationState;
  readonly detail: string;
  readonly pid?: number;
  readonly heartbeatAt?: number;
  readonly accountScope?: string;
  readonly pendingReviewCount?: number;
  readonly completedChecks?: number;
  readonly localTriggerStatuses?: Readonly<Record<string, { state: string; detail?: string }>>;
}
export const backgroundAutomationConfigPath = (dataDir: string) => join(dataDir, "background-automations", "config.json");
export const backgroundAutomationStatusPath = (dataDir: string) => join(dataDir, "background-automations", "status.json");
export const backgroundAutomationReviewPath = (dataDir: string) => join(dataDir, "background-automations", "reviews.json");

export function parseBackgroundAutomationConfig(raw: unknown): BackgroundAutomationConfig | undefined {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  if (value.schemaVersion !== 1 || typeof value.enabled !== "boolean" || typeof value.revision !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(value.revision)
    || typeof value.accountScope !== "string" || !/^[0-9a-f]{64}$/.test(value.accountScope)
    || typeof value.userDataDir !== "string" || !isAbsolute(value.userDataDir) || typeof value.dataDir !== "string" || !isAbsolute(value.dataDir)
    || (value.envFile != null && (typeof value.envFile !== "string" || !isAbsolute(value.envFile)))
    || (value.apiOrigin != null && typeof value.apiOrigin !== "string")) return undefined;
  if (value.apiOrigin != null) {
    try { const url = new URL(value.apiOrigin as string); if (url.username || url.password || url.origin !== value.apiOrigin || (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))) return undefined; }
    catch { return undefined; }
  }
  return value as unknown as BackgroundAutomationConfig;
}

export async function readBackgroundAutomationConfig(dataDir: string): Promise<BackgroundAutomationConfig | undefined> {
  try { return parseBackgroundAutomationConfig(JSON.parse(await readFile(backgroundAutomationConfigPath(dataDir), "utf8"))); }
  catch { return undefined; }
}
