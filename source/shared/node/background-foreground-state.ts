import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const backgroundForegroundStatePath = (dataDir: string) => join(dataDir, "background-automations", "foreground.json");
export function backgroundForegroundStateIsPresent(raw: unknown, accountScope: string, now = Date.now()): boolean {
  if (raw == null || typeof raw !== "object" || Array.isArray(raw)) return false;
  const value = raw as Record<string, unknown>;
  return value.accountScope === accountScope && typeof value.heartbeatAt === "number" && Number.isFinite(value.heartbeatAt) && value.heartbeatAt <= now + 1_000 && now - value.heartbeatAt < 15_000;
}
export function backgroundForegroundStateIsFocused(raw: unknown, accountScope: string, now = Date.now()): boolean {
  return backgroundForegroundStateIsPresent(raw, accountScope, now) && (raw as Record<string, unknown>).focused === true;
}
export async function backgroundForegroundIsPresent(dataDir: string, accountScope: string): Promise<boolean> {
  try { return backgroundForegroundStateIsPresent(JSON.parse(await readFile(backgroundForegroundStatePath(dataDir), "utf8")), accountScope); }
  catch { return false; }
}
export async function backgroundForegroundIsFocused(dataDir: string, accountScope: string): Promise<boolean> {
  try { return backgroundForegroundStateIsFocused(JSON.parse(await readFile(backgroundForegroundStatePath(dataDir), "utf8")), accountScope); }
  catch { return false; }
}
