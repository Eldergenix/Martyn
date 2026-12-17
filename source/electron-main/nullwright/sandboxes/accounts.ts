import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { sandboxProviders, type SandboxProvider } from "../../../shared/sandboxCredentials.js";
import { record } from "../agentTools.js";
import type { SandboxAdapter, SandboxKey } from "./types.js";
import { baseten } from "./baseten.js";
import { cloudflare } from "./cloudflare.js";
import { daytona } from "./daytona.js";
import { deepinfra } from "./deepinfra.js";
import { e2b } from "./e2b.js";
import { modal } from "./modal.js";
import { vercel } from "./vercel.js";

export const adapters: Record<SandboxProvider, SandboxAdapter> = { e2b, daytona, modal, deepinfra, vercel, cloudflare, baseten };
// Providers whose API Nullwright cannot reach without an SDK it does not ship.
const unavailable = new Set<SandboxProvider>(["modal"]);

export type Vault = Pick<Electron.SafeStorage, "decryptStringAsync">;

/** Reads a key saved on Settings → Sandboxes. Only the main process calls this, for an approved sandbox. */
export async function readSandboxKey(folder: string, vault: Vault, provider: SandboxProvider): Promise<SandboxKey | undefined> {
  const path = join(folder, "sandbox-keys", provider + ".enc");
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return;
  try {
    const { result } = await vault.decryptStringAsync(readFileSync(path));
    const saved = record(JSON.parse(result));
    if (typeof saved.secret !== "string" || !saved.secret) return;
    return { secret: saved.secret, ...(typeof saved.tokenId === "string" && saved.tokenId && { tokenId: saved.tokenId }) };
  } catch { return; }
}

/** Providers with a saved key and a working adapter, in Settings order. */
export function savedProviders(folder: string): SandboxProvider[] {
  return (Object.keys(sandboxProviders) as SandboxProvider[]).filter(provider => !unavailable.has(provider) &&
    (statSync(join(folder, "sandbox-keys", provider + ".enc"), { throwIfNoEntry: false })?.size ?? 0) > 0);
}
