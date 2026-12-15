type ProviderSecretName = "OPENAI_API_KEY" | "OPENROUTER_API_KEY";
let snapshot: Partial<Record<ProviderSecretName, string>> | null = null;

/** Receives only the trusted main-process secret sync; never persisted by the coordinator. */
export function setInferenceProviderSecrets(value: unknown): void {
  const source = typeof value === "object" && value != null && !Array.isArray(value) ? value as Record<string, unknown> : {};
  snapshot = {};
  for (const name of ["OPENAI_API_KEY", "OPENROUTER_API_KEY"] as const) {
    if (typeof source[name] === "string" && source[name].trim()) snapshot[name] = source[name].trim();
  }
}

export function inferenceProviderSecret(name: ProviderSecretName, persisted: () => Record<string, string>): string | undefined {
  // Once synced, absent keys represent removal. Never resurrect a stale host file.
  return snapshot == null ? persisted()[name]?.trim() || undefined : snapshot[name];
}
