import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PraxaClient } from "@praxa/agent-sdk";
import { VaultItemMetadataSchema, VaultItemMutationSchema, type VaultItemMetadata } from "@praxa/agent-sdk/contracts";
import { CANONICAL_VAULT_IMPORT_FAILURE_CODES, type CanonicalVaultImportFailure, type CanonicalVaultItem, type CanonicalVaultState } from "../../shared/canonical-vault.js";
import { withAutomationFileLock } from "../../shared/node/automation-process-lease.js";
import { credentialOrigin, parsePasswordCsv, type ParsedPassword } from "./import-parsers.js";
import { readNativeImportSelection } from "./selected-import-file.js";
import type { createCanonicalCookieImportDriver } from "./canonical-cookie-import-driver.js";

type VaultClient = Pick<PraxaClient, "accounts" | "vault"> & Partial<Pick<PraxaClient, "computer" | "operations" | "baseUrl">>;
export interface CanonicalVaultContext {
  readonly ownerId: string;
  readonly productId: string;
  readonly conversationId: string;
  readonly client: VaultClient;
  /** Includes the original authenticated account epoch and canonical conversation ownership. */
  readonly assertCurrent: () => Promise<void>;
}
export interface CanonicalVaultServiceOptions {
  readonly dataDir: string;
  readonly getAccountScope: () => string | null | undefined;
  readonly resolveContext: (agentId: string, signal: AbortSignal) => Promise<CanonicalVaultContext>;
  /** Returns only a path selected in a native user dialog. Renderer paths are never accepted. */
  readonly pickImport: (kind: "passwords" | "cookies") => Promise<string | null>;
  readonly approveImport: (request: { agentId: string; conversationId: string; kind: "passwords" | "cookies"; count: number; origins: readonly string[] }, signal: AbortSignal) => Promise<boolean>;
  readonly approveRemove: (request: { agentId: string; item: CanonicalVaultItem }, signal: AbortSignal) => Promise<boolean>;
  readonly cookieImportDriver?: ReturnType<typeof createCanonicalCookieImportDriver>;
}
type PendingImport = {
  enrollmentReference: string;
  origin: string;
  label: string;
  state: "enrolling" | "custody_requested";
  accountId?: string;
  itemId?: string;
  failure?: CanonicalVaultImportFailure;
};
type Intent = { version: 1; ownerKey: string; pending?: PendingImport };
type Scope = CanonicalVaultContext & { agentId: string; signal: AbortSignal; path: string; ownerKey: string };
const MAX_INTENT_BYTES = 8192;
function record(value: unknown): Record<string, unknown> | undefined { return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined; }
function validId(value: unknown): value is string { return typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value); }
function code(cause: unknown): string | undefined { const value = record(cause)?.code; return typeof value === "string" ? value : undefined; }
const importFailureCodes = new Set<string>(CANONICAL_VAULT_IMPORT_FAILURE_CODES);
function importFailure(cause: unknown): CanonicalVaultImportFailure {
  const value = record(cause), rawCode = code(cause), rawStatus = value?.status;
  const status = typeof rawStatus === "number" && Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : undefined;
  const safeCode: CanonicalVaultImportFailure["code"] = rawCode && importFailureCodes.has(rawCode)
    ? rawCode as CanonicalVaultImportFailure["code"] : status !== undefined ? "unrecognized_api_error"
    : cause instanceof Error && cause.name === "ZodError" ? "invalid_contract_response"
    : cause instanceof Error && cause.name === "AbortError" ? "request_aborted"
    : cause instanceof TypeError ? "client_type_error" : "unclassified_failure";
  // Never inspect message, details, issues, stack, request bodies or response entries.
  return { code: safeCode, ...(status !== undefined ? { status } : {}) };
}
function validImportFailure(value: unknown): value is CanonicalVaultImportFailure {
  const failure = record(value);
  return !!failure && typeof failure.code === "string" && importFailureCodes.has(failure.code)
    && (failure.status === undefined || typeof failure.status === "number" && Number.isInteger(failure.status) && failure.status >= 400 && failure.status <= 599)
    && Object.keys(failure).every(key => key === "code" || key === "status");
}
const rejectedBeforeCustody = new Set(["recent_presence_required", "presence_session_denied", "invalid_session_proof", "authentication_required", "vault_locked", "vault_account_unavailable", "vault_account_binding_denied", "vault_account_not_found"]);
function safeFailure(cause: unknown): Error {
  if (["recent_presence_required", "presence_session_denied", "invalid_session_proof"].includes(code(cause) ?? "")) return new Error("Verify this Praxa account with its enrolled sign-in factor before storing hosted passwords. Native import approval does not replace account verification.");
  if (code(cause) === "authentication_required") return new Error("Sign in again before accessing the shared vault.");
  if (code(cause) === "vault_locked") return new Error("The shared vault is locked. Recover it through your account's protected vault controls before importing.");
  return new Error("The shared vault request could not be confirmed. Refresh its status and check any pending import before trying again.");
}
function publicItem(raw: VaultItemMetadata): CanonicalVaultItem {
  const item = VaultItemMetadataSchema.parse(raw);
  return { id: item.id, label: item.label, accountLabel: item.accountLabel, websiteOrigin: item.websiteOrigin,
    selectedAccountId: item.selectedAccountId, itemClass: item.itemClass, storage: item.storage, state: item.state, revision: item.revision };
}
function matches(item: VaultItemMetadata, pending: PendingImport): boolean {
  return item.storage === "hosted" && item.itemClass === "agent_account" && item.websiteOrigin === pending.origin
    && item.selectedAccountId === pending.accountId && item.state === "active" && item.revision === 1
    && (!pending.itemId || item.id === pending.itemId);
}
function clearPasswords(rows: readonly ParsedPassword[]): void { for (const row of rows) { row.password = ""; row.username = ""; } }

/** Uses only the shared SDK's public vault/account APIs. The local file is a secret-free mutation fence. */
export function createCanonicalVaultService(options: CanonicalVaultServiceOptions) {
  let generation = 0, disposed = false, busy = false;
  const active = new Set<AbortController>();
  async function withScope<T>(rawAgentId: unknown, action: (scope: Scope) => Promise<T>): Promise<T> {
    if (!validId(rawAgentId)) throw new Error("Choose a current conversation before accessing the shared vault.");
    const account = options.getAccountScope(), startedGeneration = generation, controller = new AbortController();
    if (!account || disposed) throw new Error("Sign in before accessing the shared vault.");
    active.add(controller);
    try {
      const context = await options.resolveContext(rawAgentId, controller.signal);
      if (![context.ownerId, context.productId, context.conversationId].every(validId)) throw new Error("The current account's canonical vault context is unavailable.");
      const assertCurrent = async () => {
        controller.signal.throwIfAborted();
        if (disposed || generation !== startedGeneration || options.getAccountScope() !== account) throw new Error("The active account changed. Reopen the shared vault.");
        await context.assertCurrent();
        controller.signal.throwIfAborted();
        if (disposed || generation !== startedGeneration || options.getAccountScope() !== account) throw new Error("The active account changed. Reopen the shared vault.");
      };
      await assertCurrent();
      const ownerKey = createHash("sha256").update(JSON.stringify([account, context.ownerId, context.productId, context.client.baseUrl ?? null])).digest("hex");
      return await action({ ...context, agentId: rawAgentId, signal: controller.signal, assertCurrent, ownerKey,
        path: join(options.dataDir, "canonical-vault-imports", `${ownerKey}.json`) });
    } finally { active.delete(controller); }
  }
  async function loadIntent(scope: Scope): Promise<Intent> {
    let bytes: Buffer;
    try {
      const info = await lstat(scope.path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_INTENT_BYTES) throw new Error("Invalid import intent.");
      const handle = await open(scope.path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try { const current = await handle.stat(); if (current.ino !== info.ino || current.dev !== info.dev || !current.isFile() || current.size > MAX_INTENT_BYTES) throw new Error("Invalid import intent."); bytes = await handle.readFile(); }
      finally { await handle.close(); }
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, ownerKey: scope.ownerKey };
      throw new Error("The pending vault import could not be read. New imports remain blocked.");
    }
    try {
      if (bytes.length > MAX_INTENT_BYTES) throw new Error("Invalid import intent.");
      const value = record(JSON.parse(bytes.toString("utf8"))), pending = value?.pending === undefined ? undefined : record(value.pending);
      if (value?.version !== 1 || value.ownerKey !== scope.ownerKey || Object.keys(value).some(key => !["version", "ownerKey", "pending"].includes(key)) || value.pending !== undefined && !pending) throw new Error("Invalid import intent.");
      if (pending && (!validId(pending.enrollmentReference) || typeof pending.origin !== "string" || credentialOrigin(pending.origin) !== pending.origin || typeof pending.label !== "string" || !pending.label.length || pending.label.length > 160 || !["enrolling", "custody_requested"].includes(String(pending.state)) || pending.accountId !== undefined && !validId(pending.accountId) || pending.itemId !== undefined && !validId(pending.itemId) || pending.state === "custody_requested" && !validId(pending.accountId) || pending.failure !== undefined && (pending.state !== "custody_requested" || !validImportFailure(pending.failure)) || Object.keys(pending).some(key => !["enrollmentReference", "origin", "label", "state", "accountId", "itemId", "failure"].includes(key)))) throw new Error("Invalid import intent.");
      await scope.assertCurrent();
      return value as unknown as Intent;
    } catch { throw new Error("The pending vault import is unavailable. New imports remain blocked."); }
    finally { bytes.fill(0); }
  }
  async function saveIntent(scope: Scope, pending?: PendingImport): Promise<void> {
    await mkdir(dirname(scope.path), { recursive: true, mode: 0o700 });
    const temporary = `${scope.path}.${randomUUID()}.tmp`, handle = await open(temporary, "wx", 0o600);
    try { await handle.writeFile(JSON.stringify({ version: 1, ownerKey: scope.ownerKey, ...(pending ? { pending } : {}) })); await handle.sync(); }
    finally { await handle.close(); }
    try { await rename(temporary, scope.path); }
    finally { await unlink(temporary).catch(() => undefined); }
  }
  async function readState(scope: Scope, notices: readonly string[] = []): Promise<CanonicalVaultState> {
    await scope.assertCurrent();
    const [list, lock, intent, cookies] = await Promise.all([scope.client.vault.list(undefined, { signal: scope.signal }), scope.client.vault.lockState({ signal: scope.signal }), loadIntent(scope),
      options.cookieImportDriver?.readState(scope) ?? Promise.resolve({ cookieImportAvailable: false, cookieSupportAvailable: false, cookieSessions: [] })]).catch(cause => { throw safeFailure(cause); });
    await scope.assertCurrent();
    return { agentId: scope.agentId, conversationId: scope.conversationId, items: list.items.map(publicItem),
      lock: { state: lock.state, recoveryRequired: lock.recoveryRequired }, passwordImportAvailable: lock.state === "unlocked" && !intent.pending,
      ...cookies, cookieImportAvailable: lock.state === "unlocked" && cookies.cookieImportAvailable,
      pendingImports: intent.pending ? [{ origin: intent.pending.origin, label: intent.pending.label, state: intent.pending.state,
        ...(intent.pending.failure ? { failure: { ...intent.pending.failure } } : {}) }] : [], notices };
  }
  async function importPasswords(scope: Scope): Promise<CanonicalVaultState> {
    const intent = await loadIntent(scope);
    if (intent.pending) throw new Error("Check the original pending import before selecting another export. An uncertain password request will not be replayed.");
    const lock = await scope.client.vault.lockState({ signal: scope.signal }).catch(cause => { throw safeFailure(cause); });
    await scope.assertCurrent();
    if (lock.state !== "unlocked") throw new Error("Recover the shared vault before importing passwords.");
    const path = await options.pickImport("passwords");
    await scope.assertCurrent();
    if (!path) return readState(scope);
    let content = await readNativeImportSelection(path, "passwords");
    await scope.assertCurrent();
    const parsed = parsePasswordCsv(content); content = "";
    const rows = parsed.rows.filter(row => row.username.length <= 320 && row.password.length <= 4096 && row.origin.length <= 512);
    const unsupported = parsed.rows.length - rows.length + parsed.skipped;
    let confirmed = 0;
    try {
      if (!rows.length) throw new Error("This export has no HTTPS passwords supported by the shared vault (username up to 320 characters, password up to 4,096). Select a smaller supported export.");
      const approved = await options.approveImport({ agentId: scope.agentId, conversationId: scope.conversationId, kind: "passwords", count: rows.length,
        origins: [...new Set(rows.map(row => row.origin))] }, scope.signal);
      await scope.assertCurrent();
      if (!approved) return readState(scope, ["Password import was cancelled."]);
      for (const row of rows) {
        await scope.assertCurrent();
        const label = row.label.slice(0, 160), enrollmentReference = randomUUID();
        let pending: PendingImport = { enrollmentReference, origin: row.origin, label, state: "enrolling" };
        await saveIntent(scope, pending); await scope.assertCurrent();
        const enrolled = await scope.client.accounts.enroll({ provider: "website", origin: row.origin, label,
          enrollmentReference }, { signal: scope.signal }).catch(cause => { throw safeFailure(cause); });
        await scope.assertCurrent();
        if (enrolled.account.toolkit !== "website" || !validId(enrolled.account.id) || !["unknown", "connected", "disconnected"].includes(enrolled.account.status)) throw new Error("The shared account enrollment did not match this website. Check the pending import.");
        pending = { ...pending, accountId: enrolled.account.id, itemId: randomUUID(), state: "custody_requested" };
        const mutation = VaultItemMutationSchema.parse({ itemClass: "agent_account", storage: "hosted", label,
          websiteOrigin: row.origin, selectedAccountId: enrolled.account.id, clientItemId: pending.itemId,
          accountLabel: row.username.slice(0, 160), secret: { username: row.username, password: row.password } });
        if (Buffer.byteLength(JSON.stringify(mutation), "utf8") > 16384) { if (mutation.secret) { mutation.secret.username = ""; mutation.secret.password = ""; } await saveIntent(scope); throw new Error("A password exceeds the hosted request size limit. Export that account separately with shorter metadata."); }
        await saveIntent(scope, pending); await scope.assertCurrent();
        let item: VaultItemMetadata;
        try { item = VaultItemMetadataSchema.parse(await scope.client.vault.create(mutation, { signal: scope.signal })); }
        catch (cause) {
          if (rejectedBeforeCustody.has(code(cause) ?? "")) await saveIntent(scope);
          else {
            // A diagnostic cannot establish rejection, even for an HTTP error. Preserve the same fence.
            pending = { ...pending, failure: importFailure(cause) };
            await saveIntent(scope, pending);
          }
          await scope.assertCurrent();
          return readState(scope, [`${confirmed} password${confirmed === 1 ? "" : "s"} confirmed in the shared vault.`, safeFailure(cause).message]);
        } finally { row.password = ""; row.username = ""; if (mutation.secret) { mutation.secret.username = ""; mutation.secret.password = ""; } }
        if (!matches(item, pending)) throw new Error("The stored credential did not match the reviewed account and origin. Check the pending import before retrying.");
        // The exact item ID was saved before dispatch, even if the response or account epoch changes.
        await scope.assertCurrent();
        await saveIntent(scope); confirmed++;
      }
      return readState(scope, [`${confirmed} password${confirmed === 1 ? "" : "s"} stored in your shared Praxa vault. Filling a website still requires its exact protected approval; this import creates no unattended-use grant.`,
        ...(unsupported ? [`Skipped ${unsupported} duplicate or unsupported entries.`] : []), "Delete the plaintext export when you no longer need it."]);
    } finally { clearPasswords(parsed.rows); }
  }
  async function reconcile(scope: Scope): Promise<CanonicalVaultState> {
    const intent = await loadIntent(scope), pending = intent.pending;
    if (!pending) return readState(scope);
    await scope.assertCurrent();
    if (pending.state === "enrolling") {
      // EnrollmentReference is the API's existing idempotency identity; this never resends a password.
      const account = (await scope.client.accounts.enroll({ provider: "website", origin: pending.origin, label: pending.label,
        enrollmentReference: pending.enrollmentReference }, { signal: scope.signal }).catch(cause => { throw safeFailure(cause); })).account;
      await scope.assertCurrent();
      if (account.toolkit !== "website" || !validId(account.id)) throw new Error("The original account enrollment could not be confirmed.");
      await saveIntent(scope);
      return readState(scope, ["The account enrollment was confirmed. Its password was never submitted; choose the export again if you want to store it."]);
    }
    // A conflicting create may refer to a pre-existing item with different credentials.
    if (pending.failure?.code === "record_conflict" || pending.failure?.status === 409) {
      return readState(scope, ["The original import reported an item conflict. Existing metadata cannot confirm that password was stored; no password was resubmitted."]);
    }
    const original = pending.itemId ? await scope.client.vault.get(pending.itemId, { signal: scope.signal }).then(raw => VaultItemMetadataSchema.parse(raw)).catch(cause => {
      if (record(cause)?.status === 404) return undefined;
      throw safeFailure(cause);
    }) : undefined;
    const candidates = pending.itemId ? (original ? [original] : [])
      : (await scope.client.vault.list({ search: pending.origin.slice(0, 160) }, { signal: scope.signal }).catch(cause => { throw safeFailure(cause); })).items;
    await scope.assertCurrent();
    const matchesOriginal = candidates.filter(item => matches(item, pending));
    if (matchesOriginal.length !== 1) return readState(scope, ["The original password request is still unconfirmed. No password was resubmitted and new imports remain blocked."]);
    await saveIntent(scope);
    return readState(scope, ["The original shared-vault password import was confirmed without resubmitting its secret."]);
  }
  async function removeItem(scope: Scope, args: Record<string, unknown>): Promise<CanonicalVaultState> {
    if (!validId(args.itemId) || !Number.isSafeInteger(args.expectedRevision) || (args.expectedRevision as number) < 1) throw new Error("Refresh the vault item before removing it.");
    const item = publicItem(await scope.client.vault.get(args.itemId, { signal: scope.signal }).catch(cause => { throw safeFailure(cause); }));
    await scope.assertCurrent();
    if (item.id !== args.itemId || item.revision !== args.expectedRevision) throw new Error("The vault item changed. Refresh its current revision before removing it.");
    const approved = await options.approveRemove({ agentId: scope.agentId, item }, scope.signal);
    await scope.assertCurrent();
    if (!approved) return readState(scope);
    const current = publicItem(await scope.client.vault.get(item.id, { signal: scope.signal }).catch(cause => { throw safeFailure(cause); }));
    await scope.assertCurrent();
    if (current.revision !== item.revision || current.selectedAccountId !== item.selectedAccountId || current.websiteOrigin !== item.websiteOrigin) throw new Error("The vault item changed during approval. Refresh it before removing it.");
    const result = await scope.client.vault.remove(item.id, { expectedRevision: item.revision }, { signal: scope.signal }).catch(cause => { throw safeFailure(cause); });
    await scope.assertCurrent();
    if (!result.removed) throw new Error("Vault removal was not confirmed. Refresh the current item before taking another action.");
    return readState(scope, ["The shared vault confirmed removal of this item."]);
  }
  async function dispatch(action: string, rawArgs: unknown): Promise<CanonicalVaultState> {
    const args = record(rawArgs);
    return withScope(args?.agentId, async scope => {
      if (action === "status") return readState(scope);
      if (action === "importCookies" && !options.cookieImportDriver) throw new Error("Cookie transfer is unavailable until the shared Agent API provides a protected browser-session import. No cookie file was read or stored.");
      if (!["importPasswords", "importCookies", "reconcileImports", "removeItem"].includes(action)) throw new Error("Choose a supported shared-vault action.");
      if (busy) throw new Error("Finish the current shared-vault action first.");
      busy = true;
      try { return await withAutomationFileLock(scope.path, async () => {
        await scope.assertCurrent();
        if (action === "importPasswords") return importPasswords(scope);
        if (action === "importCookies") return readState(scope, await options.cookieImportDriver!.importCookies(scope, args?.cookieImport as Parameters<ReturnType<typeof createCanonicalCookieImportDriver>["importCookies"]>[1]));
        if (action === "reconcileImports") {
          const passwords = await reconcile(scope);
          const cookies = await options.cookieImportDriver?.reconcile(scope) ?? [];
          return cookies.length ? readState(scope, [...passwords.notices, ...cookies]) : passwords;
        }
        return removeItem(scope, args!);
      }, { signal: scope.signal }); }
      finally { busy = false; }
    });
  }
  function reset(): void { generation++; for (const controller of active) controller.abort(new Error("The active account changed. Reopen the shared vault.")); }
  function dispose(): void { disposed = true; reset(); }
  return { dispatch, reset, dispose };
}
