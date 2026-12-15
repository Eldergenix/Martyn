import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { withAutomationFileLock } from "../../shared/node/automation-process-lease.js";
import { parseIOSDeviceConnection, type IOSDeviceConnection } from "./ios-transport.js";

const MAX_VAULT_BYTES = 128 * 1024;
const MAX_TOKEN_LENGTH = 32 * 1024;

export type LocalBridgeCredentials = {
  deviceId: string;
  userId: string;
  deviceToken: string;
  signingSecret: string;
  ios?: IOSDeviceConnection;
  tunnel?: {
    id: string;
    hostname: string;
    token: string;
    accessAudience: string;
    accessTeamDomain: string;
  };
};

export interface LocalBridgeCredentialSafeStorage {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
  getSelectedStorageBackend?(): string;
}

export interface LocalBridgeCredentialStoreOptions {
  readonly dataDir: string;
  readonly safeStorage: LocalBridgeCredentialSafeStorage;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maximum && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}

function validateCredentials(value: unknown): LocalBridgeCredentials {
  const row = record(value);
  if (!row || !text(row.deviceId, 250) || !text(row.userId, 250) || !text(row.deviceToken, MAX_TOKEN_LENGTH) || typeof row.signingSecret !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(row.signingSecret)) throw new Error("Local Bridge credentials are invalid.");
  const secret = Buffer.from(row.signingSecret, "base64url");
  try {
    if (secret.length !== 32 || secret.toString("base64url") !== row.signingSecret) throw new Error("Local Bridge signing credentials are invalid.");
  } finally { secret.fill(0); }
  const credentials: LocalBridgeCredentials = { deviceId: row.deviceId, userId: row.userId, deviceToken: row.deviceToken, signingSecret: row.signingSecret };
  if (row.ios !== undefined) credentials.ios = parseIOSDeviceConnection(row.ios);
  if (row.tunnel !== undefined) {
    const tunnel = record(row.tunnel);
    if (!tunnel || !text(tunnel.id, 250) || !text(tunnel.hostname, 253) || !text(tunnel.token, MAX_TOKEN_LENGTH) || !text(tunnel.accessAudience, 2048) || !text(tunnel.accessTeamDomain, 253)) throw new Error("Local Bridge tunnel credentials are invalid.");
    credentials.tunnel = { id: tunnel.id, hostname: tunnel.hostname, token: tunnel.token, accessAudience: tunnel.accessAudience, accessTeamDomain: tunnel.accessTeamDomain };
  }
  return credentials;
}

function missing(error: unknown): boolean { return (error as NodeJS.ErrnoException)?.code === "ENOENT"; }

async function directoryExists(path: string): Promise<boolean> {
  try {
    const info = await lstat(path);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("The Local Bridge credential directory is invalid.");
    return true;
  } catch (error) { if (missing(error)) return false; throw error; }
}

async function createPrivateDirectory(path: string): Promise<void> {
  try { await mkdir(path, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  if (!await directoryExists(path)) throw new Error("The Local Bridge credential directory is unavailable.");
  await chmod(path, 0o700);
}

async function regularFileOrMissing(path: string) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("The Local Bridge credential vault is invalid.");
    return info;
  } catch (error) { if (missing(error)) return undefined; throw error; }
}

/** Only operating-system-encrypted credentials are persisted; plaintext fallback is disabled. */
export function createLocalBridgeCredentialStore(options: LocalBridgeCredentialStoreOptions) {
  const bridgeDirectory = join(options.dataDir, "local-bridge");
  const credentialDirectory = join(bridgeDirectory, "credentials");

  function pathFor(accountScope: string): string {
    if (typeof accountScope !== "string" || !/^[a-f0-9]{64}$/.test(accountScope)) throw new Error("A valid Local Bridge account scope is required.");
    return join(credentialDirectory, `${accountScope}.vault`);
  }

  function assertEncryption(): void {
    let available = false;
    try { available = options.safeStorage.isEncryptionAvailable() && options.safeStorage.getSelectedStorageBackend?.() !== "basic_text"; } catch { /* Fail closed if the OS secret store is unavailable. */ }
    if (!available) throw new Error("Secure operating-system encryption is unavailable. Unlock your keychain or secret store before connecting this computer.");
  }

  async function directoriesExist(): Promise<boolean> {
    return await directoryExists(options.dataDir) && await directoryExists(bridgeDirectory) && await directoryExists(credentialDirectory);
  }

  return {
    async read(accountScope: string): Promise<LocalBridgeCredentials | null> {
      const path = pathFor(accountScope);
      return withAutomationFileLock(path, async () => {
        assertEncryption();
        if (!await directoriesExist()) return null;
        const original = await regularFileOrMissing(path);
        if (!original) return null;
        if (original.size <= 0 || original.size > MAX_VAULT_BYTES) throw new Error("The Local Bridge credential vault exceeds its size limit or is empty.");
        const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
        const encrypted = Buffer.alloc(original.size + 1);
        try {
          const current = await file.stat();
          if (!current.isFile() || current.ino !== original.ino || current.dev !== original.dev || current.size !== original.size) throw new Error("The Local Bridge credential vault changed while opening it.");
          let length = 0;
          while (length < encrypted.length) {
            const { bytesRead } = await file.read(encrypted, length, encrypted.length - length, length);
            if (bytesRead === 0) break;
            length += bytesRead;
          }
          if (length !== original.size) throw new Error("The Local Bridge credential vault changed while reading it.");
          assertEncryption();
          let value: unknown;
          try {
            const decrypted = options.safeStorage.decryptString(encrypted.subarray(0, length));
            if (Buffer.byteLength(decrypted, "utf8") > MAX_VAULT_BYTES) throw new Error("Credential size limit exceeded.");
            value = JSON.parse(decrypted);
          } catch { throw new Error("Local Bridge credentials are locked or unreadable. Unlock your keychain or secret store and try again."); }
          const envelope = record(value);
          if (!envelope || envelope.version !== 1 || envelope.accountScope !== accountScope) throw new Error("The Local Bridge credential vault belongs to a different account or is invalid.");
          return validateCredentials(envelope.credentials);
        } finally { encrypted.fill(0); await file.close(); }
      });
    },

    async write(accountScope: string, credentials: LocalBridgeCredentials): Promise<void> {
      const path = pathFor(accountScope), validated = validateCredentials(credentials);
      const serialized = JSON.stringify({ version: 1, accountScope, credentials: validated });
      if (Buffer.byteLength(serialized, "utf8") > MAX_VAULT_BYTES) throw new Error("The Local Bridge credentials exceed the vault size limit.");
      await withAutomationFileLock(path, async () => {
        assertEncryption();
        await mkdir(options.dataDir, { recursive: true, mode: 0o700 });
        if (!await directoryExists(options.dataDir)) throw new Error("The Local Bridge data directory is unavailable.");
        await createPrivateDirectory(bridgeDirectory);
        await createPrivateDirectory(credentialDirectory);
        await regularFileOrMissing(path);
        assertEncryption();
        const encrypted = options.safeStorage.encryptString(serialized);
        if (!Buffer.isBuffer(encrypted) || encrypted.length === 0 || encrypted.length > MAX_VAULT_BYTES) {
          if (Buffer.isBuffer(encrypted)) encrypted.fill(0);
          throw new Error("The encrypted Local Bridge credentials exceed the vault size limit or are invalid.");
        }
        const temporary = `${path}.${randomUUID()}.tmp`;
        try {
          const file = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
          try { await file.writeFile(encrypted); await file.chmod(0o600); await file.sync(); }
          finally { await file.close(); }
          assertEncryption();
          if (!await directoriesExist()) throw new Error("The Local Bridge credential directory changed while saving.");
          await regularFileOrMissing(path);
          await rename(temporary, path);
        } finally { encrypted.fill(0); await unlink(temporary).catch(error => { if (!missing(error)) throw error; }); }
      });
    },

    async remove(accountScope: string): Promise<void> {
      const path = pathFor(accountScope);
      await withAutomationFileLock(path, async () => {
        if (!await directoriesExist() || !await regularFileOrMissing(path)) return;
        await unlink(path);
      });
    },
  };
}
