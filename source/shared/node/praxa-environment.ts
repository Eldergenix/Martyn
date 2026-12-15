import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

// Keep the existing project's credentials in its own file. Only the settings
// needed by this authentication/provider integration enter the host process.
export function readPraxaEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const file = env.PRAXA_ENV_FILE?.trim();
  if (!file) return env;
  const values = parseEnv(readFileSync(file, "utf8"));
  const result = { ...env };
  for (const name of ["OPENAI_API_KEY", "EXPO_PUBLIC_SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_KEY", "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_URL", "PRAXA_API_ORIGIN", "PRAXA_AUTH_PROVIDER", "PRAXA_AGENT_API_URL", "EXPO_PUBLIC_AGENT_API_URL", "PRAXA_PRODUCT_ID", "EXPO_PUBLIC_PRAXA_PRODUCT_ID"]) {
    if (!result[name]?.trim() && values[name]?.trim()) result[name] = values[name];
  }
  return result;
}
