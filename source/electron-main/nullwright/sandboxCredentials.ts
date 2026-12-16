import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxKeyProblem, sandboxProviders, type SandboxKeyChange, type SandboxKeyDates, type SandboxProvider } from "../../shared/sandboxCredentials.js";

type Vault = Pick<Electron.SafeStorage, "isAsyncEncryptionAvailable" | "encryptStringAsync" | "getSelectedStorageBackend">;

function field(input: unknown) {
  const value = typeof input === "string" ? input.trim() : "";
  if (!/^[!-~]{1,4096}$/.test(value)) throw new Error("Enter a value without spaces or line breaks.");
  return value;
}

// This store is isolated from inference accounts. No operation reads a saved secret.
export function sandboxKeySettings(folder: string, vault: Vault) {
  const directory = join(folder, "sandbox-keys");
  const path = (id: SandboxProvider) => join(directory, id + ".enc");
  let pending = false;

  async function save(change: Extract<SandboxKeyChange, { action: "save" }>) {
    const secret = field(change.secret);
    const problem = sandboxKeyProblem(change.provider, secret);
    if (problem) throw new Error(problem);
    const tokenId = change.provider === "modal" ? field(change.tokenId) : undefined;
    const temporary = join(directory, randomUUID() + ".tmp");
    try {
      if (!await vault.isAsyncEncryptionAvailable() || (process.platform === "linux" &&
          ["basic_text", "unknown"].includes(vault.getSelectedStorageBackend()))) {
        throw new Error();
      }
      const encrypted = await vault.encryptStringAsync(JSON.stringify({ secret, tokenId }));
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeFileSync(temporary, encrypted, { mode: 0o600, flag: "wx" });
      renameSync(temporary, path(change.provider));
    } catch {
      try { rmSync(temporary, { force: true }); } catch { /* Preserve the original error message. */ }
      throw new Error("Couldn’t save the key. Check your system keychain and storage permissions.");
    }
  }

  return async (change?: SandboxKeyChange): Promise<SandboxKeyDates> => {
    if (pending) throw new Error("A key is being saved. Try again in a moment.");
    if (change !== undefined) {
      if (!change || typeof change.provider !== "string" || !Object.hasOwn(sandboxProviders, change.provider)) {
        throw new Error("Unknown sandbox provider.");
      }
      if (change.action === "save") {
        pending = true;
        try { await save(change); } finally { pending = false; }
      } else if (change.action === "remove") {
        try { rmSync(path(change.provider), { force: true }); }
        catch { throw new Error("Couldn’t remove the local key."); }
      } else throw new Error("Unknown key action.");
    }
    const dates: SandboxKeyDates = {};
    try {
      for (const provider of Object.keys(sandboxProviders) as SandboxProvider[]) {
        const file = statSync(path(provider), { throwIfNoEntry: false });
        if (file?.isFile() && file.size) dates[provider] = file.mtimeMs;
      }
    } catch { throw new Error("Couldn’t check the saved keys. Check your storage permissions."); }
    return dates;
  };
}
