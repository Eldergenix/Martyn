import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { McpAccount, McpAccountChange } from "../../shared/extensions.js";
import type { Confirm } from "./agentTools.js";
import { publicEndpoint, type McpAuth, type McpCredential } from "./extensions.js";
import { authorizeMcp, renewMcp } from "./mcpOAuth.js";
import type { Browser, Grant } from "./oauth.js";

type Vault = Pick<Electron.SafeStorage, "isAsyncEncryptionAvailable" | "encryptStringAsync" | "decryptStringAsync" | "getSelectedStorageBackend">;
type Stored = McpAccount & { sealed: string };
const fileName = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex") + ".json";
const local = /^local:[a-f0-9]{64}$/;

function destination(value: string) {
  return typeof value === "string" && local.test(value) ? value : publicEndpoint(value).href;
}

function apiHeader(header: string) {
  if (typeof header !== "string" || !/^[a-z][a-z0-9_-]{0,58}[-_](key|token)$/i.test(header) ||
      /^(mcp|proxy|sec)[-_]/i.test(header)) throw new Error("Use an API key header such as X-API-Key or CONTEXT7_API_KEY.");
  return header;
}

function environment(name: string) {
  if (typeof name !== "string" || !/^[A-Z][A-Z0-9_]{0,60}_(KEY|TOKEN|SECRET|PASSWORD)$/.test(name))
    throw new Error("Use a credential variable such as SERVICE_API_KEY or SERVICE_TOKEN.");
  return name;
}

function secret(value: string) {
  if (typeof value !== "string" || !/^[\x21\x23-\x5b\x5d-\x7e]{1,16384}$/.test(value))
    throw new Error("Enter the access token or key alone, without quotes, spaces or the Bearer prefix.");
  return value;
}

/** Public labels can be listed without unlocking the keychain. Each sealed grant
 * also contains its destination so moving or editing a label cannot redirect it. */
export class McpCredentials implements McpAuth {
  private readonly dir: string;
  private readonly pending = new Map<string, AbortController>();
  private readonly opening = new Map<string, Promise<McpCredential | undefined>>();
  private readonly running = new Map<string, AbortController>();

  constructor(home: string, private readonly vault: Vault, private readonly open: Browser, private readonly confirm: Confirm) {
    this.dir = join(home, "mcp-accounts");
  }

  private read(file: string): Stored | undefined {
    const path = join(this.dir, file);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return;
    try {
      if (!stat.isFile() || stat.size > 262144) throw new Error();
      const data: Stored = JSON.parse(readFileSync(path, "utf8"));
      if (destination(data.endpoint) !== data.endpoint || fileName(data.endpoint) !== file ||
          !["oauth", "bearer", "header", "environment"].includes(data.method) || typeof data.sealed !== "string" ||
          (data.method === "environment") !== local.test(data.endpoint)) throw new Error();
      if (data.method === "header") apiHeader(data.header!);
      if (data.method === "environment") environment(data.header!);
      return data;
    } catch { throw new Error("Cannot read an MCP account. Remove the saved connection and sign in again."); }
  }

  private async available() {
    if (!await this.vault.isAsyncEncryptionAvailable() || (process.platform === "linux" &&
        ["unknown", "basic_text"].includes(this.vault.getSelectedStorageBackend())))
      throw new Error("Unlock the system keychain before using an authenticated MCP server.");
  }

  private async save(account: McpAccount, grant: Grant, signal: AbortSignal) {
    secret(grant.key);
    await this.available();
    const sealed = await this.vault.encryptStringAsync(JSON.stringify({ ...account, grant })).catch(() => {
      throw new Error("The system keychain could not encrypt this MCP credential.");
    });
    const temp = join(this.dir, randomUUID() + ".tmp");
    signal.throwIfAborted();
    try {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      writeFileSync(temp, JSON.stringify({ ...account, sealed: sealed.toString("base64") }), { flag: "wx", mode: 0o600 });
      renameSync(temp, join(this.dir, fileName(account.endpoint)));
      this.revoke(account.endpoint);
    } finally { rmSync(temp, { force: true }); }
  }

  private revoke(endpoint: string) {
    this.running.get(endpoint)?.abort();
    this.running.delete(endpoint);
  }

  cancel(endpoint?: string) {
    for (const [url, task] of this.pending) if (!endpoint || endpoint === url) task.abort();
  }

  private async change(endpoint: string, run: (signal: AbortSignal) => Promise<void>, parent?: AbortSignal) {
    if (this.pending.has(endpoint)) throw new Error("An MCP account update is already in progress.");
    const task = new AbortController();
    this.pending.set(endpoint, task);
    try {
      await run(AbortSignal.any([task.signal, AbortSignal.timeout(360000), ...(parent ? [parent] : [])]));
    } finally { this.pending.delete(endpoint); }
  }

  async signIn(endpoint: string, challenge: string, signal: AbortSignal, clientId?: string) {
    await this.change(endpoint, async active => {
      await this.available();
      const grant = await authorizeMcp(endpoint, challenge, this.open, this.confirm, active, clientId);
      await this.save({ endpoint, method: "oauth" }, grant, active);
    }, signal);
  }

  async accounts(change?: McpAccountChange): Promise<McpAccount[]> {
    if (change !== undefined) {
      const endpoint = destination(change?.endpoint);
      if (change.action === "remove" || change.action === "cancel") {
        this.cancel(endpoint);
        if (change.action === "remove") {
          rmSync(join(this.dir, fileName(endpoint)), { force: true });
          this.revoke(endpoint);
        }
      } else if (change.action === "signIn" && !local.test(endpoint)) {
        await this.signIn(endpoint, "", AbortSignal.timeout(360000), change.clientId);
      } else if (change.action === "save" && (local.test(endpoint) ? change.method === "environment" :
          change.method === "bearer" || change.method === "header")) {
        const account: McpAccount = { endpoint, method: change.method,
          ...(change.method === "header" && { header: apiHeader(change.header) }),
          ...(change.method === "environment" && { header: environment(change.header) }) };
        await this.change(endpoint, signal => this.save(account, { key: secret(change.secret) }, signal));
      } else throw new Error("Unknown MCP account action.");
    }
    const accounts: McpAccount[] = [];
    if (!lstatSync(this.dir, { throwIfNoEntry: false })) return accounts;
    for (const file of readdirSync(this.dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
      const data = this.read(file);
      if (data) accounts.push({ endpoint: data.endpoint, method: data.method,
        ...(data.header && { header: data.header }) });
    }
    return accounts;
  }

  credential(endpoint: string, signal: AbortSignal) {
    // A refresh token can rotate. Concurrent discovery must not redeem it twice.
    const existing = this.opening.get(endpoint);
    if (existing) return existing;
    const task = this.unlock(endpoint, signal).finally(() => this.opening.delete(endpoint));
    this.opening.set(endpoint, task);
    return task;
  }

  private async unlock(endpoint: string, signal: AbortSignal): Promise<McpCredential | undefined> {
    const file = fileName(endpoint);
    const data = this.read(file);
    if (!data) return;
    await this.available();
    let grant: Grant;
    try {
      const { result } = await this.vault.decryptStringAsync(Buffer.from(data.sealed, "base64"));
      const saved = JSON.parse(result);
      if (saved.endpoint !== endpoint || saved.method !== data.method || saved.header !== data.header) throw new Error();
      grant = saved.grant;
      secret(grant.key);
    } catch { throw new Error("Could not unlock the MCP credential for this address. Reconnect in Settings → Connectors."); }
    signal.throwIfAborted();
    if (this.read(file)?.sealed !== data.sealed) throw new Error("MCP access changed. Reconnect to continue.");
    if (grant.expires && grant.expires <= Date.now() + 15000) {
      if (!grant.renewal) throw new Error("MCP access expired. Sign in again in Settings → Connectors.");
      await this.change(endpoint, async active => {
        grant = await renewMcp(grant, active);
        await this.save({ endpoint, method: "oauth" }, grant, active);
      }, signal);
      data.sealed = this.read(file)!.sealed;
    }
    const revocation = this.running.get(endpoint) ?? new AbortController();
    this.running.set(endpoint, revocation);
    return { endpoint, header: data.header ?? "Authorization", secret: grant.key, revoked: revocation.signal,
      active: () => this.read(file)?.sealed === data.sealed && (!grant.expires || grant.expires > Date.now()) };
  }
}
