import type { DesktopBridge } from "../../../contracts/desktop-bridge";
import { isRouterProviderId, type RouterProviderId } from "./router";
import { normalizeInferenceProviderModels, type ConfigurableInferenceProvider, type InferenceProviderModels } from "../../../../../../source/shared/inference-provider-models";

export interface InferenceRouterSnapshot {
  provider: RouterProviderId;
  models: InferenceProviderModels;
  effectiveModels: Partial<Record<ConfigurableInferenceProvider, { model: string | null; source: string }>>;
  environmentCredentials: { openai: boolean; openrouter: boolean };
  local: Partial<Record<"codex" | "claude-code", { installed: boolean; authenticated: boolean; executablePath: string | null }>>;
  usage: Partial<Record<RouterProviderId, { requests: number; inputTokens: number; outputTokens: number }>>;
  synced?: boolean;
}

const record = (value: unknown): Record<string, unknown> => typeof value === "object" && value != null && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function parseInferenceRouterSnapshot(value: unknown): InferenceRouterSnapshot {
  const raw = record(value);
  if (!isRouterProviderId(raw.provider)) throw new Error("The app returned an invalid inference provider.");
  const models = normalizeInferenceProviderModels(raw.models);
  const effectiveModels: InferenceRouterSnapshot["effectiveModels"] = {};
  for (const provider of ["openai", "openrouter", "codex", "claude-code"] as const) {
    const model = record(record(raw.effectiveModels)[provider]);
    if ((typeof model.model === "string" || model.model === null) && typeof model.source === "string") effectiveModels[provider] = { model: model.model, source: model.source };
  }
  const local: InferenceRouterSnapshot["local"] = {};
  for (const provider of ["codex", "claude-code"] as const) {
    const status = record(record(raw.local)[provider]);
    if (typeof status.installed === "boolean" && typeof status.authenticated === "boolean") local[provider] = { installed: status.installed, authenticated: status.authenticated, executablePath: typeof status.executablePath === "string" ? status.executablePath : null };
  }
  const usage: InferenceRouterSnapshot["usage"] = {};
  for (const [provider, value] of Object.entries(record(record(raw.usage).providers))) {
    const counts = record(value);
    if (!isRouterProviderId(provider)) continue;
    const count = (key: string) => typeof counts[key] === "number" && Number.isFinite(counts[key]) ? Math.max(0, counts[key]) : 0;
    usage[provider] = { requests: count("requests"), inputTokens: count("inputTokens"), outputTokens: count("outputTokens") };
  }
  const credentials = record(raw.environmentCredentials);
  return { provider: raw.provider, models, effectiveModels, local, usage, environmentCredentials: { openai: credentials.openai === true, openrouter: credentials.openrouter === true }, ...(typeof raw.synced === "boolean" ? { synced: raw.synced } : {}) };
}

export async function loadInferenceRouter(bridge: DesktopBridge): Promise<InferenceRouterSnapshot> {
  if (bridge.agent.getInferenceRouter == null) throw new Error("Provider settings require the current desktop runtime. Reopen Praxa after updating.");
  return parseInferenceRouterSnapshot(await bridge.agent.getInferenceRouter());
}

export async function saveInferenceRouter(bridge: DesktopBridge, provider: RouterProviderId, model?: string | null): Promise<InferenceRouterSnapshot> {
  if (bridge.agent.setInferenceRouter == null) throw new Error("Provider settings require the current desktop runtime. Reopen Praxa after updating.");
  return parseInferenceRouterSnapshot(await bridge.agent.setInferenceRouter(provider, provider === "openai" ? undefined : model));
}
