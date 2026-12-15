import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CONFIGURABLE_INFERENCE_PROVIDERS, OPENAI_MODEL_ID, type ConfigurableInferenceProvider, type InferenceProviderModels } from "../inference-provider-models.js";
import { readPraxaEnvironment } from "./praxa-environment.js";

export interface InferenceModelConfiguration {
  readonly model: string | null;
  readonly source: "managed" | "settings" | "environment" | "local-config" | "default";
}

/** OpenAI is app-managed; other providers keep their own configuration. */
export function resolveInferenceModel(provider: ConfigurableInferenceProvider, models: InferenceProviderModels, env: NodeJS.ProcessEnv = process.env): InferenceModelConfiguration {
  if (provider === "openai") return { model: OPENAI_MODEL_ID, source: "managed" };
  const preference = models[provider];
  if (preference) return { model: preference, source: "settings" };
  const variable = { openrouter: "SAND_OPENROUTER_MODEL", codex: "SAND_CODEX_MODEL", "claude-code": "SAND_CLAUDE_MODEL" }[provider];
  const configured = env[variable]?.trim();
  if (configured) return { model: configured, source: "environment" };
  if (provider === "codex") {
    try {
      const config = readFileSync(join(env.CODEX_HOME?.trim() || join(homedir(), ".codex"), "config.toml"), "utf8");
      const model = /^\s*model\s*=\s*["']([^"']+)["']/m.exec(config)?.[1]?.trim();
      if (model) return { model, source: "local-config" };
    } catch { /* Fall back to the runtime default when no local model is configured. */ }
  }
  return { model: { openrouter: "openai/gpt-5.2", codex: "gpt-5.4", "claude-code": null }[provider], source: "default" };
}

export function inferenceModelConfigurations(models: InferenceProviderModels) {
  return Object.fromEntries(CONFIGURABLE_INFERENCE_PROVIDERS.map(provider => [provider, resolveInferenceModel(provider, models)]));
}

export function inferenceEnvironmentCredentialStatus() {
  const env = readPraxaEnvironment();
  return { openai: Boolean(env.OPENAI_API_KEY?.trim()), openrouter: Boolean(env.OPENROUTER_API_KEY?.trim()) };
}
