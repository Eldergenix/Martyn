import type { SandInferenceProvider } from "./inference-router.js";

/** App policy for every request routed through the OpenAI provider. */
export const OPENAI_MODEL_ID = "gpt-6-luna";

export type ConfigurableInferenceProvider = Exclude<SandInferenceProvider, "cursor">;
export type InferenceProviderModels = Partial<Record<ConfigurableInferenceProvider, string>>;
export const CONFIGURABLE_INFERENCE_PROVIDERS = ["openai", "openrouter", "codex", "claude-code"] as const;

export function isInferenceModelId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/+\-]{0,199}$/.test(value);
}

export function normalizeInferenceProviderModels(value: unknown): InferenceProviderModels {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  return Object.fromEntries(CONFIGURABLE_INFERENCE_PROVIDERS.flatMap(provider => {
    // Discard legacy preferences as well as writes from older clients.
    if (provider === "openai") return [];
    const model = source[provider];
    return isInferenceModelId(model) ? [[provider, model]] : [];
  }));
}
