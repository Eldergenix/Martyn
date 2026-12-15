import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "dotenv";

/** Native/server use only. Never copy this value into renderer state or bot environments. */
export function readHiggsfieldCredentials(
  env: NodeJS.ProcessEnv = process.env,
  envFile = env.PRAXA_HIGGSFIELD_ENV_FILE || resolve(process.cwd(), ".env.local"),
): string | null {
  let value = env.HF_CREDENTIALS?.trim();
  if (!value) {
    try {
      // parse(), unlike config(), does not mutate process.env or log anything.
      value = parse(readFileSync(envFile)).HF_CREDENTIALS?.trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new Error("Higgsfield configuration could not be loaded. Check access to the local environment file.");
    }
  }
  if (!value) return null;
  if (value.length > 4096 || !/^[^\s:]+:[^\s:]+$/.test(value) || /[^\x21-\x7e]/.test(value)) {
    throw new Error("Set HF_CREDENTIALS locally in key-id:key-secret format.");
  }
  return value;
}
