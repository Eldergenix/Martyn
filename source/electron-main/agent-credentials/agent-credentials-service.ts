import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { AgentAutofillAccount, AgentAutofillResult, AgentCredentialsState, AgentHistoryMatch, AgentImportedSource, AgentImportKind } from "../../shared/agent-credentials.js";
import { withAutomationFileLock } from "../../shared/node/automation-process-lease.js";
import { credentialOrigin, MAX_IMPORTED_HISTORY, MAX_IMPORTED_PASSWORDS, parseHistoryJson, parsePasswordCsv, text, type ParsedHistory, type ParsedPassword } from "./import-parsers.js";

const MAX_HISTORY_BYTES = 32 * 1024 * 1024;
const MAX_PASSWORD_BYTES = 5 * 1024 * 1024;
const MAX_ENCRYPTED_BYTES = 256 * 1024 * 1024;
const MAX_IMPORTS = 24;
type Grants = { history: boolean; passwords: boolean };
type StoredHistory = ParsedHistory & { importId: string };
type StoredPassword = ParsedPassword & { id: string; importId: string };
type Vault = { version: 1; accountKey: string; imports: AgentImportedSource[]; grants: Record<string, Grants>; history: StoredHistory[]; passwords: StoredPassword[] };
type Scope = { account: string; accountKey: string; agentId: string; ownerAgentId: string; path: string; assertCurrent: () => Promise<void> };
export interface AgentCredentialsSafeStorage {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
  getSelectedStorageBackend?(): string;
}
export interface AgentCredentialFillRequest {
  readonly agentId: string;
  readonly expectedOrigin: string;
  readonly username: string;
  /** Main-process-only. Never return, log, persist as plaintext, or send through app IPC. */
  readonly password: string;
  /** Recheck immediately before injection, after every async boundary. */
  readonly assertCurrent: () => Promise<void>;
}
export interface AgentCredentialsServiceOptions {
  readonly dataDir: string;
  readonly getAccountScope: () => string | null | undefined;
  /** Must validate active account access and resolve a child conversation's durable owner. */
  readonly resolveAgentScope: (agentId: string) => Promise<{ agentId: string; ownerAgentId?: string }>;
  readonly safeStorage: AgentCredentialsSafeStorage;
  /** Paths may only come from a native user-selected export; renderer paths are ignored. */
  readonly pickImport: (kind: AgentImportKind) => Promise<string | null>;
  readonly openPasswordManager?: () => Promise<void>;
  readonly browser?: {
    /** Return only the currently visible, owned conversation browser's top-level origin. */
    readonly getOrigin: (agentId: string) => Promise<string>;
    readonly approveFill: (request: { agentId: string; origin: string; username: string; label: string }, signal: AbortSignal) => Promise<boolean>;
    /** Fixed main-process controller: same top-level HTTPS document, no iframes or submission. */
    readonly fill: (request: AgentCredentialFillRequest, signal: AbortSignal) => Promise<void>;
  };
  readonly onAccessRevoked?: (ownerAgentId: string, account: string) => void;
  readonly now?: () => number;
}
function hash(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function record(value: unknown): Record<string, unknown> | undefined { return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined; }
function validId(value: unknown): value is string { return typeof value === "string" && value.length > 0 && value.length <= 250 && !/[\0\r\n]/.test(value); }
function ownGrants(vault: Vault, owner: string): Grants { return Object.hasOwn(vault.grants, owner) ? vault.grants[owner]! : { history: false, passwords: false }; }
function publicAccount(value: StoredPassword): AgentAutofillAccount { return { id: value.id, origin: value.origin, username: value.username, label: value.label }; }

/** Private account vault with explicit per-agent grants. No credential-reveal API exists. */
export function createAgentCredentialsService(options: AgentCredentialsServiceOptions) {
  const now = options.now ?? Date.now;
  const browserOperations = new Set<string>();
  const activeFills = new Set<{ account: string; owner: string; controller: AbortController }>();
  let generation = 0, picking = false, disposed = false;
  function encryptionAvailable(): boolean {
    try { return options.safeStorage.isEncryptionAvailable() && options.safeStorage.getSelectedStorageBackend?.() !== "basic_text"; } catch { return false; }
  }
  function assertEncryption(): void { if (!encryptionAvailable()) throw new Error("Secure operating-system encryption is unavailable. Unlock your keychain or secret store before importing or using account data."); }
  async function scopeFor(rawAgentId: unknown): Promise<Scope> {
    if (!validId(rawAgentId)) throw new Error("Choose a Praxa agent before accessing imported account data.");
    const account = options.getAccountScope(), startedGeneration = generation;
    if (!account || disposed) throw new Error("Sign in before accessing imported account data.");
    const resolved = await options.resolveAgentScope(rawAgentId), ownerAgentId = resolved.ownerAgentId ?? resolved.agentId;
    if (resolved.agentId !== rawAgentId || !validId(ownerAgentId)) throw new Error("This conversation does not have access to an agent's imported account data.");
    const accountKey = hash(account);
    const assertCurrent = async () => {
      if (disposed || startedGeneration !== generation || options.getAccountScope() !== account) throw new Error("The active account changed. Reopen agent setup.");
      const current = await options.resolveAgentScope(rawAgentId);
      if (current.agentId !== rawAgentId || (current.ownerAgentId ?? current.agentId) !== ownerAgentId || options.getAccountScope() !== account || generation !== startedGeneration) throw new Error("Agent access changed. Reopen agent setup.");
    };
    await assertCurrent();
    return { account, accountKey, agentId: rawAgentId, ownerAgentId, path: join(options.dataDir, "agent-credentials", `${accountKey}.vault`), assertCurrent };
  }
  async function load(scope: Scope): Promise<Vault> {
    assertEncryption();
    let encrypted: Buffer;
    try {
      const info = await lstat(scope.path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_ENCRYPTED_BYTES) throw new Error("Invalid encrypted store.");
      const file = await open(scope.path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try { encrypted = await file.readFile(); } finally { await file.close(); }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, accountKey: scope.accountKey, imports: [], grants: {}, history: [], passwords: [] };
      throw new Error("Imported account data could not be read. No data was enabled.");
    }
    let parsed: unknown;
    try { parsed = JSON.parse(options.safeStorage.decryptString(encrypted)); }
    catch { throw new Error("Imported account data is locked or unreadable. Unlock your keychain or secret store and try again."); }
    finally { encrypted.fill(0); }
    const vault = record(parsed);
    if (vault?.version !== 1 || vault.accountKey !== scope.accountKey || !Array.isArray(vault.imports) || vault.imports.length > MAX_IMPORTS || !Array.isArray(vault.history) || vault.history.length > MAX_IMPORTED_HISTORY || !Array.isArray(vault.passwords) || vault.passwords.length > MAX_IMPORTED_PASSWORDS || !record(vault.grants)) throw new Error("Imported account data is invalid. No data was enabled.");
    const importIds = new Set<string>();
    for (const value of vault.imports) {
      const row = record(value);
      if (!row || !validId(row.id) || !["history", "passwords"].includes(String(row.kind)) || typeof row.filename !== "string" || typeof row.importedAtMs !== "number" || typeof row.count !== "number") throw new Error("Imported account records are invalid.");
      importIds.add(row.id);
    }
    for (const value of vault.history) {
      const row = record(value);
      if (!row || typeof row.title !== "string" || typeof row.url !== "string" || typeof row.importId !== "string" || !importIds.has(row.importId) || (row.visitedAtMs !== undefined && typeof row.visitedAtMs !== "number")) throw new Error("Imported history records are invalid.");
    }
    for (const value of vault.passwords) {
      const row = record(value);
      if (!row || !validId(row.id) || typeof row.origin !== "string" || credentialOrigin(row.origin) !== row.origin || typeof row.username !== "string" || typeof row.password !== "string" || typeof row.label !== "string" || typeof row.importId !== "string" || !importIds.has(row.importId)) throw new Error("Imported password records are invalid.");
    }
    for (const [id, value] of Object.entries(vault.grants as Record<string, unknown>)) {
      const grant = record(value);
      if (!validId(id) || !grant || typeof grant.history !== "boolean" || typeof grant.passwords !== "boolean") throw new Error("Imported account permissions are invalid.");
    }
    await scope.assertCurrent();
    return vault as unknown as Vault;
  }
  async function mutate(scope: Scope, update: (vault: Vault) => void): Promise<Vault> {
    return withAutomationFileLock(scope.path, async () => {
      const vault = await load(scope);
      update(vault);
      await scope.assertCurrent(); assertEncryption();
      await mkdir(join(options.dataDir, "agent-credentials"), { recursive: true, mode: 0o700 });
      const serialized = JSON.stringify(vault);
      if (Buffer.byteLength(serialized, "utf8") > MAX_ENCRYPTED_BYTES - 1_048_576) throw new Error("Imported account data reached the local vault size limit. Remove an older import first.");
      const temporary = `${scope.path}.${randomUUID()}.tmp`, encrypted = options.safeStorage.encryptString(serialized);
      if (encrypted.length > MAX_ENCRYPTED_BYTES) { encrypted.fill(0); throw new Error("The encrypted account data exceeds the local vault size limit."); }
      try {
        await writeFile(temporary, encrypted, { mode: 0o600, flag: "wx" });
        await scope.assertCurrent();
        await rename(temporary, scope.path);
      } finally { encrypted.fill(0); await unlink(temporary).catch(() => undefined); }
      await scope.assertCurrent();
      return vault;
    });
  }
  function abortFills(account?: string, owner?: string): void {
    for (const fill of activeFills) if ((account === undefined || fill.account === account) && (owner === undefined || fill.owner === owner)) fill.controller.abort(new Error("Account data access was revoked."));
  }
  function state(scope: Scope, vault: Vault | undefined, notices: readonly string[] = []): AgentCredentialsState {
    return { agentId: scope.agentId, ownerAgentId: scope.ownerAgentId, grants: vault ? { ...ownGrants(vault, scope.ownerAgentId) } : { history: false, passwords: false },
      imports: vault?.imports.map(row => ({ id: row.id, kind: row.kind, filename: row.filename, importedAtMs: row.importedAtMs, count: row.count })) ?? [], historyCount: vault?.history.length ?? 0, passwordCount: vault?.passwords.length ?? 0,
      encryptionAvailable: encryptionAvailable(), passwordManagerAvailable: options.openPasswordManager !== undefined, notices };
  }
  async function readSelection(path: string, kind: AgentImportKind): Promise<string> {
    if ((kind === "passwords" && extname(path).toLowerCase() !== ".csv") || (kind === "history" && extname(path).toLowerCase() !== ".json")) throw new Error(kind === "passwords" ? "Select a password CSV export." : "Select a Google Takeout or browser history JSON export. In Google Takeout, choose JSON as the export format.");
    const maximum = kind === "passwords" ? MAX_PASSWORD_BYTES : MAX_HISTORY_BYTES;
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size <= 0 || info.size > maximum) throw new Error(`Select a regular ${kind === "passwords" ? "password CSV up to 5 MB" : "history JSON up to 32 MB"} file.`);
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const current = await file.stat();
      if (!current.isFile() || current.ino !== info.ino || current.dev !== info.dev || current.size > maximum) throw new Error("The selected export changed. Select it again.");
      const bytes = await file.readFile();
      try { if (bytes.length > maximum) throw new Error("The selected export exceeds the import size limit."); return bytes.toString("utf8"); } finally { bytes.fill(0); }
    } finally { await file.close(); }
  }
  async function importSelected(scope: Scope, kind: AgentImportKind): Promise<AgentCredentialsState> {
    assertEncryption();
    if (picking) throw new Error("Finish the current import selection first.");
    picking = true;
    try {
      const path = await options.pickImport(kind);
      await scope.assertCurrent();
      if (path == null) return state(scope, await load(scope));
      const content = await readSelection(path, kind);
      await scope.assertCurrent();
      const history = kind === "history" ? parseHistoryJson(content) : undefined;
      const passwords = kind === "passwords" ? parsePasswordCsv(content) : undefined;
      const importId = randomUUID(), count = history?.rows.length ?? passwords!.rows.length;
      const vault = await mutate(scope, data => {
        if (data.imports.length >= MAX_IMPORTS) throw new Error("Remove an older import before adding another export.");
        if (data.history.length + (history?.rows.length ?? 0) > MAX_IMPORTED_HISTORY || data.passwords.length + (passwords?.rows.length ?? 0) > MAX_IMPORTED_PASSWORDS) throw new Error("Imported account data reached its limit. Remove an older import first.");
        data.imports.push({ id: importId, kind, filename: text(basename(path), 250), importedAtMs: now(), count });
        if (history) for (const row of history.rows) data.history.push({ ...row, importId });
        if (passwords) data.passwords.push(...passwords.rows.map(row => ({ ...row, importId, id: randomUUID() })));
        Object.defineProperty(data.grants, scope.ownerAgentId, { value: { ...ownGrants(data, scope.ownerAgentId), [kind]: true }, enumerable: true, configurable: true, writable: true });
      });
      const skipped = history?.skipped ?? passwords?.skipped ?? 0;
      return state(scope, vault, [kind === "passwords" ? "Passwords were encrypted in the local vault. Delete the unencrypted export when you no longer need it. Autofill requires your approval and never submits a form." : "History was imported locally. URL query strings and fragments were removed.", ...(skipped ? [`Skipped ${skipped} duplicate or unsupported entries.`] : [])]);
    } finally { picking = false; }
  }
  async function dispatch(action: string, rawArgs: unknown): Promise<AgentCredentialsState> {
    const args = record(rawArgs), scope = await scopeFor(args?.agentId);
    if (action === "status") return encryptionAvailable() ? state(scope, await load(scope)) : state(scope, undefined, ["Unlock your operating-system keychain or secret store to access imported account data. Plaintext storage is disabled."]);
    if (action === "openPasswordManager") {
      if (!options.openPasswordManager) throw new Error("Opening the system password manager is unavailable on this platform. Export a password CSV from your browser or password manager, then choose Import passwords.");
      await scope.assertCurrent(); await options.openPasswordManager(); await scope.assertCurrent();
      return state(scope, encryptionAvailable() ? await load(scope) : undefined, ["In Passwords, export your selected passwords as CSV, then choose Import passwords. Praxa does not read or bypass the system Keychain directly."]);
    }
    if (action === "importHistory" || action === "importPasswords") return importSelected(scope, action === "importHistory" ? "history" : "passwords");
    if (action === "setGrant") {
      const kind = args?.kind;
      if ((kind !== "history" && kind !== "passwords") || typeof args?.enabled !== "boolean") throw new Error("Choose a valid imported-data permission.");
      const enabled = args.enabled;
      if (!enabled) { abortFills(scope.account, scope.ownerAgentId); options.onAccessRevoked?.(scope.ownerAgentId, scope.account); }
      const vault = await mutate(scope, data => {
        if (enabled && (kind === "history" ? data.history.length : data.passwords.length) === 0) throw new Error(`Import ${kind} before enabling access for this agent.`);
        Object.defineProperty(data.grants, scope.ownerAgentId, { value: { ...ownGrants(data, scope.ownerAgentId), [kind]: enabled }, enumerable: true, configurable: true, writable: true });
      });
      return state(scope, vault);
    }
    if (action === "removeImport") {
      if (!validId(args?.importId)) throw new Error("Choose an imported file to remove.");
      abortFills(scope.account);
      const affectedOwners = new Set<string>();
      const vault = await mutate(scope, data => {
        for (const owner of Object.keys(data.grants)) affectedOwners.add(owner);
        data.imports = data.imports.filter(row => row.id !== args.importId);
        data.history = data.history.filter(row => row.importId !== args.importId);
        data.passwords = data.passwords.filter(row => row.importId !== args.importId);
        for (const grants of Object.values(data.grants)) { if (!data.history.length) grants.history = false; if (!data.passwords.length) grants.passwords = false; }
      });
      for (const owner of affectedOwners) options.onAccessRevoked?.(owner, scope.account);
      return state(scope, vault, ["This import was removed from the local vault and all agents. The original export file was not deleted."]);
    }
    throw new Error("Unsupported imported account data action.");
  }
  async function searchHistory(agentId: string, query: string, limit = 10): Promise<readonly AgentHistoryMatch[]> {
    const scope = await scopeFor(agentId), vault = await load(scope);
    if (!ownGrants(vault, scope.ownerAgentId).history) throw new Error("Enable imported history for this agent in Agent setup first.");
    if (typeof query !== "string" || query.trim().length < 2 || query.length > 200) throw new Error("Search imported history with 2 to 200 characters.");
    const terms = query.toLowerCase().trim().split(/\s+/), count = Number.isFinite(limit) ? Math.min(30, Math.max(1, Math.floor(limit))) : 10;
    const result = vault.history.filter(row => { const haystack = `${row.title} ${row.url}`.toLowerCase(); return terms.every(term => haystack.includes(term)); })
      .sort((left, right) => (right.visitedAtMs ?? 0) - (left.visitedAtMs ?? 0)).slice(0, count)
      .map(row => ({ title: row.title, url: row.url, ...(row.visitedAtMs === undefined ? {} : { visitedAtMs: row.visitedAtMs }) }));
    await scope.assertCurrent();
    return result;
  }
  async function checkedOrigin(scope: Scope, origin: string): Promise<string> {
    const expected = credentialOrigin(origin);
    if (origin !== expected) throw new Error("Provide an exact HTTPS origin, without a path, for password autofill.");
    if (!options.browser) throw new Error("Password autofill is unavailable in this browser. Open the agent's connected Praxa browser first.");
    const current = credentialOrigin(await options.browser.getOrigin(scope.agentId));
    await scope.assertCurrent();
    if (current !== expected) throw new Error("The browser origin changed. Open the matching account website and request autofill again.");
    return expected;
  }
  function claimBrowser(scope: Scope): () => void {
    const key = JSON.stringify([scope.accountKey, scope.agentId]);
    if (browserOperations.has(key)) throw new Error("Finish the current saved-account request in this browser first.");
    browserOperations.add(key);
    return () => { browserOperations.delete(key); };
  }
  async function listAutofillAccounts(agentId: string, origin: string): Promise<readonly AgentAutofillAccount[]> {
    const scope = await scopeFor(agentId), vault = await load(scope);
    if (!ownGrants(vault, scope.ownerAgentId).passwords) throw new Error("Enable passwords for this agent in Agent setup first.");
    const release = claimBrowser(scope);
    try {
      const expected = await checkedOrigin(scope, origin);
      const accounts = new Map<string, AgentAutofillAccount>();
      for (const row of vault.passwords) if (row.origin === expected) accounts.set(row.username, publicAccount(row));
      return [...accounts.values()].slice(0, 50);
    } finally { release(); }
  }
  async function fillCredential(agentId: string, request: { credentialId: string; origin: string }, signal?: AbortSignal): Promise<AgentAutofillResult> {
    const scope = await scopeFor(agentId), vault = await load(scope);
    if (!ownGrants(vault, scope.ownerAgentId).passwords) throw new Error("Enable passwords for this agent in Agent setup first.");
    const credential = vault.passwords.find(row => row.id === request.credentialId);
    if (!credential) throw new Error("This saved account is no longer available.");
    const release = claimBrowser(scope);
    const operation = { account: scope.account, owner: scope.ownerAgentId, controller: new AbortController() };
    activeFills.add(operation);
    const activeSignal = signal ? AbortSignal.any([signal, operation.controller.signal]) : operation.controller.signal;
    try {
      activeSignal.throwIfAborted();
      const origin = await checkedOrigin(scope, request.origin);
      if (credential.origin !== origin) throw new Error("The saved account belongs to a different website.");
      const browser = options.browser!;
      const approved = await browser.approveFill({ agentId, origin, username: credential.username, label: credential.label }, activeSignal);
      activeSignal.throwIfAborted();
      await scope.assertCurrent();
      if (!approved) return { status: "declined", origin, submitted: false };
      const assertCurrent = async () => {
        activeSignal.throwIfAborted(); await scope.assertCurrent();
        const current = await load(scope), saved = current.passwords.find(row => row.id === credential.id);
        if (!ownGrants(current, scope.ownerAgentId).passwords || !saved || saved.password !== credential.password || saved.username !== credential.username || saved.origin !== origin) throw new Error("Saved account access changed. Request autofill again.");
        // The browser adapter retains the pre-approval document lease and checks it at injection.
        activeSignal.throwIfAborted();
      };
      await assertCurrent();
      try { await browser.fill({ agentId, expectedOrigin: origin, username: credential.username, password: credential.password, assertCurrent }, activeSignal); }
      catch { activeSignal.throwIfAborted(); throw new Error("The account could not be filled. Check the active website and try again."); }
      activeSignal.throwIfAborted(); await scope.assertCurrent();
      return { status: "filled", origin, submitted: false };
    } finally { activeFills.delete(operation); release(); }
  }
  function reset(): void { generation++; abortFills(); }
  function dispose(): void { disposed = true; reset(); }
  return { dispatch, searchHistory, listAutofillAccounts, fillCredential, reset, dispose };
}
