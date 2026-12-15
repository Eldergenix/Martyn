import { createCipheriv, createECDH, createHash, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PraxaClient } from "@praxa/agent-sdk";
import { BrowserCookieImportDescriptorSchema, BrowserCookieImportReceiptSchema, BrowserCookieImportRequestSchema,
  BrowserCookieImportUploadSchema, BrowserCookieOriginSchema, BrowserCookiePayloadSchema, BrowserCookiePendingSchema,
  BrowserObservationSchema, ComputerSchema, OperationSchema, VaultItemMetadataSchema,
  BROWSER_COOKIE_IMPORT_HKDF_INFO, BROWSER_COOKIE_IMPORT_MAX_PLAINTEXT_BYTES,
  type BrowserCookieImportDescriptor, type BrowserCookieImportRequest, type BrowserCookieImportUpload,
  type Operation, type OperationResource } from "@praxa/agent-sdk/contracts";
import type { CanonicalVaultArguments, CanonicalVaultState } from "../../shared/canonical-vault.js";
import { withAutomationFileLock } from "../../shared/node/automation-process-lease.js";
import { parseBrowserCookieJson } from "./browser-cookie-import.js";
import { readNativeImportSelection } from "./selected-import-file.js";

type CookieClient = Pick<PraxaClient, "accounts" | "vault"> & Partial<Pick<PraxaClient, "computer" | "operations" | "baseUrl">>;
export interface CanonicalCookieImportContext {
  readonly agentId: string;
  readonly ownerId: string;
  readonly productId: string;
  readonly conversationId: string;
  readonly ownerKey: string;
  readonly client: CookieClient;
  readonly signal: AbortSignal;
  readonly assertCurrent: () => Promise<void>;
}
export interface CanonicalCookieImportDriverOptions {
  readonly dataDir: string;
  readonly pickImport: () => Promise<string | null>;
  readonly approveImport: (request: { agentId: string; conversationId: string; kind: "cookies"; count: number; origins: readonly string[] }, signal: AbortSignal) => Promise<boolean>;
}
type ComputerResource = Extract<OperationResource, { kind: "computer" }>;
type CookieSelection = NonNullable<CanonicalVaultArguments["cookieImport"]>;
type Binding = { resource: ComputerResource; request: BrowserCookieImportRequest; itemId: string; itemRevision: number; keyEpoch: number; takeoverOperationId: string; leaseExpiresAt: string };
type Journal = { version: 1; ownerKey: string; idempotencyKey: string; binding: Binding;
  operationId?: string; challengeId?: string; payloadHash?: string; importedCount?: number;
  state: "preparing" | "prepared" | "upload_requested" | "outcome_unknown" };
type CookieState = Pick<CanonicalVaultState, "cookieImportAvailable" | "cookieSupportAvailable" | "cookieSessions" | "pendingCookieImport">;
const MAX_JOURNAL_BYTES = 16384;
function record(value: unknown): Record<string, unknown> | undefined { return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined; }
function id(value: unknown): value is string { return typeof value === "string" && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value); }
function canonical(value: unknown): string {
  const sort = (item: unknown): unknown => Array.isArray(item) ? item.map(sort) : item != null && typeof item === "object" ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => left.localeCompare(right)).map(([key, child]) => [key, sort(child)])) : item;
  return JSON.stringify(sort(value));
}
function supported(client: CookieClient): client is CookieClient & Required<Pick<CookieClient, "computer" | "operations">> {
  return typeof client.computer?.prepareCookieImport === "function" && typeof client.computer?.uploadCookies === "function" && typeof client.operations?.byKey === "function";
}
function requireClient(context: CanonicalCookieImportContext) { if (!supported(context.client)) throw new Error("Protected browser cookie import is unavailable in this desktop session."); return context.client; }
function computerResource(raw: unknown): ComputerResource {
  const computer = ComputerSchema.parse(raw);
  if (computer.state !== "running" || !computer.browserAvailable || !computer.generation) throw new Error("Wake your Praxa Computer and take control of its browser before importing cookies.");
  return { kind: "computer", id: computer.id, generation: computer.generation, revision: computer.revision };
}
function takeover(raw: unknown, resource: ComputerResource, conversationId: string) {
  const operation = OperationSchema.parse(raw);
  // These settled receipts are produced only by requireHuman + consumed browser proof in the API.
  // Read them from the captured owner's SDK, never from a renderer-supplied observation or actor flag.
  if (operation.state !== "completed" || operation.capability !== "computer" || !["browserTakeover", "browserHumanInput"].includes(operation.action)
    || operation.resource?.kind !== "computer" || operation.resource.id !== resource.id || operation.resource.generation !== resource.generation
    || operation.confirmation?.source !== "human-browser" || operation.confirmation.reference !== operation.id
    || operation.conversationId !== undefined && operation.conversationId !== conversationId) throw new Error("Choose this conversation's existing human-controlled browser on the current Computer.");
  const observation = BrowserObservationSchema.parse(record(operation.result)?.value);
  if (observation.status === "outcome_unknown" || !observation.private || !observation.leaseId || !observation.sessionId
    || !Number.isSafeInteger(observation.profileRevision) || !observation.expiresAt || !(Date.parse(observation.expiresAt) > Date.now()) || !observation.url) throw new Error("The existing browser control lease is unavailable or expired. Take control again before selecting an import.");
  const origin = BrowserCookieOriginSchema.parse(new URL(observation.url).origin);
  return { operation, observation: { ...observation, leaseId: observation.leaseId, sessionId: observation.sessionId,
    profileRevision: observation.profileRevision!, expiresAt: observation.expiresAt }, origin };
}
function assertOperation(raw: unknown, journal: Journal): Operation {
  const operation = OperationSchema.parse(raw), { resource, request } = journal.binding;
  if (operation.capability !== "computer" || operation.action !== "browserCookieImport" || operation.resource?.kind !== "computer"
    || operation.resource.id !== resource.id || operation.resource.generation !== resource.generation || operation.resource.revision !== resource.revision
    || operation.selectedAccountId !== request.accountId || operation.accountRevision !== request.accountRevision
    || journal.operationId && operation.id !== journal.operationId || operation.idempotencyKey !== undefined && operation.idempotencyKey !== journal.idempotencyKey) throw new Error("The original cookie import operation binding changed. Its outcome remains unconfirmed.");
  return operation;
}
function decode(value: string, bytesExpected?: number): Buffer {
  const bytes = Buffer.from(value, "base64url");
  if (bytes.toString("base64url") !== value || bytesExpected !== undefined && bytes.length !== bytesExpected) { bytes.fill(0); throw new Error("The protected cookie challenge contains invalid key material."); }
  return bytes;
}
function validatedPayload(raw: unknown) {
  const payload = BrowserCookiePayloadSchema.parse(raw), now = Date.now() / 1000;
  if (payload.cookies.some(cookie => cookie.expires !== undefined && (cookie.expires <= now || cookie.expires > now + 400 * 86400) || cookie.name.startsWith("__Host-") && cookie.path !== "/")) {
    for (const cookie of payload.cookies) cookie.value = "";
    throw new Error("Select cookies with current expiries and valid HTTPS host restrictions.");
  }
  if (Buffer.byteLength(JSON.stringify(payload), "utf8") > BROWSER_COOKIE_IMPORT_MAX_PLAINTEXT_BYTES) {
    for (const cookie of payload.cookies) cookie.value = "";
    throw new Error("Export cookies with a combined size up to 32 KB.");
  }
  return payload;
}

/** Uses the host's original AAD bytes and never returns cookie plaintext to the renderer or API. */
export function sealCanonicalBrowserCookies(raw: unknown, context: { ownerId: string; productId: string; binding: Binding; operationId: string }, payload: unknown) {
  const descriptor = BrowserCookieImportDescriptorSchema.parse(raw), { request, resource, keyEpoch } = context.binding;
  if (descriptor.userId !== context.ownerId || descriptor.productId !== context.productId || descriptor.computerId !== resource.id
    || descriptor.generation !== resource.generation || descriptor.operationId !== context.operationId || descriptor.leaseId !== request.leaseId
    || descriptor.reference.accountId !== request.accountId || descriptor.reference.accountRevision !== request.accountRevision
    || descriptor.reference.origin !== request.origin || descriptor.reference.keyEpoch !== keyEpoch || descriptor.target.sessionId !== request.sessionId
    || descriptor.target.profileRevision !== request.profileRevision || !(Date.parse(descriptor.expiresAt) > Date.now())
    || Date.parse(descriptor.expiresAt) > Date.now() + 60000 || !(Date.parse(context.binding.leaseExpiresAt) > Date.now())) throw new Error("The protected cookie challenge no longer matches the reviewed account, browser or Computer.");
  const buffers: Buffer[] = [], keyPair = createECDH("prime256v1");
  let parsed: ReturnType<typeof BrowserCookiePayloadSchema.parse> | undefined;
  try {
    const aad = decode(descriptor.aadBase64url); buffers.push(aad);
    const { aadBase64url: _aad, ...associated } = descriptor;
    if (canonical(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(aad))) !== canonical(associated)) throw new Error("The protected cookie challenge authentication data changed.");
    const publicKey = decode(descriptor.publicKey, 65), salt = decode(descriptor.salt, 32), nonce = decode(descriptor.nonce, 12); buffers.push(publicKey, salt, nonce);
    if (publicKey[0] !== 4) throw new Error("The protected cookie challenge contains invalid key material.");
    const clientPublic = keyPair.generateKeys(); buffers.push(clientPublic);
    const shared = keyPair.computeSecret(publicKey); buffers.push(shared);
    const key = Buffer.from(hkdfSync("sha256", shared, salt, Buffer.from(BROWSER_COOKIE_IMPORT_HKDF_INFO, "utf8"), 32)); buffers.push(key);
    parsed = validatedPayload(payload);
    const plaintext = Buffer.from(JSON.stringify(parsed), "utf8"); buffers.push(plaintext);
    if (plaintext.length > BROWSER_COOKIE_IMPORT_MAX_PLAINTEXT_BYTES) throw new Error("Export cookies with a combined size up to 32 KB.");
    const cipher = createCipheriv("aes-256-gcm", key, nonce); cipher.setAAD(aad);
    const first = cipher.update(plaintext), last = cipher.final(), tag = cipher.getAuthTag(); buffers.push(first, last, tag);
    const combined = Buffer.concat([nonce, first, last, tag]); buffers.push(combined);
    const upload = BrowserCookieImportUploadSchema.parse({ challengeId: descriptor.challengeId, clientPublicKey: clientPublic.toString("base64url"), sealedCombined: combined.toString("base64url") });
    return { descriptor, upload, payloadHash: createHash("sha256").update(canonical(upload)).digest("hex"), importedCount: parsed.cookies.length };
  } finally {
    for (const bytes of buffers) bytes.fill(0);
    if (parsed) for (const cookie of parsed.cookies) cookie.value = "";
    const replacement = randomBytes(32); try { keyPair.setPrivateKey(replacement); } catch { /* Best effort disposal of native ephemeral material. */ } finally { replacement.fill(0); }
  }
}

export function createCanonicalCookieImportDriver(options: CanonicalCookieImportDriverOptions) {
  const pathFor = (context: CanonicalCookieImportContext) => join(options.dataDir, "canonical-vault-imports", `${context.ownerKey}.cookies.json`);
  async function load(context: CanonicalCookieImportContext): Promise<Journal | undefined> {
    const path = pathFor(context);
    try {
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_JOURNAL_BYTES) throw new Error("Invalid journal.");
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const current = await handle.stat(); if (!current.isFile() || current.ino !== info.ino || current.dev !== info.dev || current.size > MAX_JOURNAL_BYTES) throw new Error("Invalid journal.");
        const bytes = await handle.readFile();
        try {
          if (bytes.length > MAX_JOURNAL_BYTES) throw new Error("Invalid journal.");
          const value = JSON.parse(bytes.toString("utf8")) as Journal, binding = value?.binding;
          if (value?.version !== 1 || value.ownerKey !== context.ownerKey || !id(value.idempotencyKey) || !binding
            || binding.resource.kind !== "computer" || !id(binding.resource.id) || !id(binding.resource.generation) || !Number.isSafeInteger(binding.resource.revision)
            || !id(binding.itemId) || !Number.isSafeInteger(binding.itemRevision) || !Number.isSafeInteger(binding.keyEpoch) || !id(binding.takeoverOperationId)
            || !Number.isFinite(Date.parse(binding.leaseExpiresAt)) || !["preparing", "prepared", "upload_requested", "outcome_unknown"].includes(value.state)
            || value.operationId !== undefined && !id(value.operationId) || value.challengeId !== undefined && !/^[0-9a-f-]{36}$/i.test(value.challengeId)
            || value.payloadHash !== undefined && !/^[a-f0-9]{64}$/.test(value.payloadHash) || value.importedCount !== undefined && (!Number.isInteger(value.importedCount) || value.importedCount < 1 || value.importedCount > 64)
            || Object.keys(value).some(key => !["version", "ownerKey", "idempotencyKey", "binding", "operationId", "challengeId", "payloadHash", "importedCount", "state"].includes(key))) throw new Error("Invalid journal.");
          BrowserCookieImportRequestSchema.parse(binding.request);
          await context.assertCurrent(); return value;
        } finally { bytes.fill(0); }
      } finally { await handle.close(); }
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw new Error("The original cookie import journal could not be read. New cookie imports remain blocked.");
    }
  }
  async function save(context: CanonicalCookieImportContext, journal: Journal): Promise<void> {
    const path = pathFor(context); await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      const handle = await open(temporary, "wx", 0o600);
      try { await handle.writeFile(JSON.stringify(journal)); await handle.sync(); } finally { await handle.close(); }
      await rename(temporary, path);
    } finally { await unlink(temporary).catch(() => undefined); }
  }
  async function clear(context: CanonicalCookieImportContext) { await unlink(pathFor(context)).catch(cause => { if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("The confirmed cookie import journal could not be cleared."); }); }
  async function bindingFor(context: CanonicalCookieImportContext, selection: CookieSelection): Promise<Binding> {
    const client = requireClient(context); await context.assertCurrent();
    if (!id(selection?.takeoverOperationId) || !id(selection.itemId) || !Number.isSafeInteger(selection.expectedItemRevision) || selection.expectedItemRevision < 1) throw new Error("Choose a live controlled browser and the exact saved website account before importing cookies.");
    const [computer, operation, rawItem, lock] = await Promise.all([client.computer.get({ signal: context.signal }), client.operations.get(selection.takeoverOperationId, { signal: context.signal }),
      client.vault.get(selection.itemId, { signal: context.signal }), client.vault.lockState({ signal: context.signal })]);
    await context.assertCurrent();
    const resource = computerResource(computer), current = takeover(operation, resource, context.conversationId), item = VaultItemMetadataSchema.parse(rawItem);
    if (item.id !== selection.itemId || item.revision !== selection.expectedItemRevision || item.state !== "active" || item.itemClass === "payment_method"
      || item.websiteOrigin !== current.origin || lock.state !== "unlocked") throw new Error("The chosen account, vault revision or controlled browser origin changed. Refresh before importing cookies.");
    const account = await client.accounts.get(item.selectedAccountId, { signal: context.signal }); await context.assertCurrent();
    if (account.id !== item.selectedAccountId || account.toolkit !== "website" || account.status !== "connected" || account.scopeState !== "known") throw new Error("Select a current canonical website account for this exact browser origin.");
    return { resource, itemId: item.id, itemRevision: item.revision, keyEpoch: lock.keyEpoch, takeoverOperationId: operation.id,
      leaseExpiresAt: current.observation.expiresAt,
      request: BrowserCookieImportRequestSchema.parse({ leaseId: current.observation.leaseId, sessionId: current.observation.sessionId,
        profileRevision: current.observation.profileRevision, origin: current.origin, accountId: account.id, accountRevision: account.revision }) };
  }
  async function assertBinding(context: CanonicalCookieImportContext, binding: Binding) {
    const current = await bindingFor(context, { takeoverOperationId: binding.takeoverOperationId, itemId: binding.itemId, expectedItemRevision: binding.itemRevision });
    if (canonical(current) !== canonical(binding)) throw new Error("The reviewed browser, account, vault or Computer binding changed during approval.");
  }
  function receipt(operation: Operation, journal: Journal) {
    const value = BrowserCookieImportReceiptSchema.parse(record(operation.result)?.receipt), request = journal.binding.request;
    if (value.operationId !== operation.id || value.challengeId !== journal.challengeId || value.accountId !== request.accountId
      || value.accountRevision !== request.accountRevision || value.origin !== request.origin || value.sessionId !== request.sessionId
      || value.profileRevision !== request.profileRevision || value.payloadHash !== journal.payloadHash || value.status !== "imported"
      || value.importedCount !== journal.importedCount || value.resultProfileRevision !== request.profileRevision + 1) throw new Error("The cookie import receipt is incomplete or belongs to another exact target. Its outcome remains unconfirmed.");
    return value;
  }
  async function readState(context: CanonicalCookieImportContext): Promise<CookieState> {
    if (!supported(context.client)) return { cookieSupportAvailable: false, cookieImportAvailable: false, cookieSessions: [] };
    const pending = await load(context);
    await context.assertCurrent();
    const [computer, operations] = await Promise.all([context.client.computer.get({ signal: context.signal }), context.client.operations.list(undefined, { signal: context.signal })]);
    await context.assertCurrent();
    let sessions: NonNullable<CanonicalVaultState["cookieSessions"]> = [];
    try {
      const resource = computerResource(computer);
      sessions = operations.items.flatMap(raw => {
        try { const value = takeover(raw, resource, context.conversationId); return [{ operationId: value.operation.id, origin: value.origin, expiresAt: value.observation.expiresAt }]; } catch { return []; }
      }).slice(0, 20);
    } catch { /* An unavailable or paused Computer cannot accept a cookie import. */ }
    return { cookieSupportAvailable: true, cookieImportAvailable: !pending && sessions.length > 0, cookieSessions: sessions,
      ...(pending ? { pendingCookieImport: { ...(pending.operationId ? { operationId: pending.operationId } : {}), origin: pending.binding.request.origin, state: pending.state } } : {}) };
  }
  async function importCookies(context: CanonicalCookieImportContext, selection: CookieSelection): Promise<readonly string[]> {
    return withAutomationFileLock(pathFor(context), async () => {
      if (await load(context)) throw new Error("Check the original cookie import before selecting another export. No uncertain cookie operation will be replayed.");
      const client = requireClient(context), binding = await bindingFor(context, selection);
      const path = await options.pickImport(); await context.assertCurrent();
      if (!path) return ["Cookie import was cancelled."];
      let content = await readNativeImportSelection(path, "cookies"); await context.assertCurrent();
      const parsed = parseBrowserCookieJson(content, binding.request.origin); content = "";
      let payload: ReturnType<typeof BrowserCookiePayloadSchema.parse> | undefined;
      let journal: Journal | undefined;
      let sealed: { descriptor: BrowserCookieImportDescriptor; upload: BrowserCookieImportUpload; payloadHash: string; importedCount: number } | undefined;
      try {
        try { payload = validatedPayload({ version: 1, cookies: parsed.rows.map(({ url: _url, ...cookie }) => cookie) }); }
        catch { throw new Error("Export up to 64 supported HTTPS cookies, within 32 KB and with expiries no later than 400 days, for the selected website."); }
        const approved = await options.approveImport({ agentId: context.agentId, conversationId: context.conversationId, kind: "cookies", count: payload.cookies.length, origins: [binding.request.origin] }, context.signal);
        await context.assertCurrent();
        if (!approved) return ["Cookie import was cancelled."];
        await assertBinding(context, binding);
        journal = { version: 1, ownerKey: context.ownerKey, idempotencyKey: randomUUID(), binding, state: "preparing" };
        await save(context, journal); await context.assertCurrent();
        const prepared = assertOperation(await client.computer.prepareCookieImport(binding.resource, binding.request,
          { idempotencyKey: journal.idempotencyKey }, { signal: context.signal }), journal);
        journal = { ...journal, operationId: prepared.id, state: "prepared" }; await save(context, journal); await context.assertCurrent();
        if (prepared.state !== "waiting_for_device") return ["The original cookie import is awaiting the shared service's approval or outcome. Check it before continuing."];
        const descriptor = BrowserCookiePendingSchema.parse(prepared.result).challenge;
        sealed = sealCanonicalBrowserCookies(descriptor, { ownerId: context.ownerId, productId: context.productId, binding, operationId: prepared.id }, payload);
        await assertBinding(context, binding); await context.assertCurrent();
        if (!(Date.parse(sealed.descriptor.expiresAt) > Date.now())) throw new Error("The cookie challenge expired before upload. Check the original operation; no upload was sent.");
        journal = { ...journal, challengeId: sealed.descriptor.challengeId, payloadHash: sealed.payloadHash, importedCount: sealed.importedCount, state: "upload_requested" };
        await save(context, journal); await context.assertCurrent();
        const result = assertOperation(await client.computer.uploadCookies(prepared.id, sealed.upload, prepared.revision, { signal: context.signal }), journal);
        await context.assertCurrent();
        if (result.state !== "completed") { journal = { ...journal, state: "outcome_unknown" }; await save(context, journal); return ["The original cookie import is unconfirmed. Its sealed upload will not be repeated; check the operation's outcome."]; }
        const confirmed = receipt(result, journal); await clear(context);
        return [`${confirmed.importedCount} cookies were confirmed in the selected Praxa Computer browser for ${confirmed.origin}. Its account identity must be confirmed again before agent use.`,
          ...(parsed.narrowedDomainCount ? ["Imported cookies were restricted to this exact host."] : [])];
      } catch {
        if (journal) { await save(context, { ...journal, state: "outcome_unknown" }); await context.assertCurrent(); return ["The original cookie import could not be confirmed. No cookie data or sealed upload will be replayed. Check its outcome before starting another import."]; }
        throw new Error("Cookies could not be imported. Refresh the current account and controlled browser before selecting an export.");
      } finally {
        for (const cookie of parsed.rows) cookie.value = "";
        if (payload) for (const cookie of payload.cookies) cookie.value = "";
        if (sealed) sealed.upload.sealedCombined = "";
      }
    }, { signal: context.signal });
  }
  async function reconcile(context: CanonicalCookieImportContext): Promise<readonly string[]> {
    return withAutomationFileLock(pathFor(context), async () => {
      const journal = await load(context); if (!journal) return [];
      const client = requireClient(context); await context.assertCurrent();
      const original = journal.operationId ? await client.operations.get(journal.operationId, { signal: context.signal }) : await client.operations.byKey(journal.idempotencyKey, { signal: context.signal });
      await context.assertCurrent();
      if (!original) return ["The original cookie import has no confirmed operation receipt yet. Its request and sealed upload will not be replayed."];
      let operation = assertOperation(original, journal);
      if (["needs_reconciliation", "outcome_unknown"].includes(operation.state)) {
        operation = assertOperation(await client.operations.reconcile(operation.id, { signal: context.signal }), journal); await context.assertCurrent();
      }
      if (operation.state === "completed") { const confirmed = receipt(operation, journal); await clear(context); return [`The original import of ${confirmed.importedCount} cookies was confirmed without resubmitting its sealed payload.`]; }
      if (["failed", "cancelled"].includes(operation.state) && journal.state !== "upload_requested" && !journal.payloadHash) { await clear(context); return ["The service confirmed that the original preparation did not complete. No cookie upload was sent."]; }
      return ["The original cookie import remains unconfirmed. New imports stay blocked; no cookie data or sealed payload was resubmitted."];
    }, { signal: context.signal }).catch(async () => { await context.assertCurrent(); return ["The original cookie import could not be reconciled. Its binding and unknown outcome are retained; no payload was replayed."]; });
  }
  return { readState, importCookies, reconcile };
}
