import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readFile, rename, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { DOCUMENT_SEARCH_MAX_FILE_BYTES, DOCUMENT_SEARCH_RETENTION_DAYS, type DocumentSearchState, type RoutedDocumentSearchConfig, type SearchDocument } from "../../shared/document-search.js";
import { withAutomationFileLock } from "../../shared/node/automation-process-lease.js";

const API = "https://api.openai.com/v1";
const MAX_DOCUMENTS = 50;
const MAX_SELECTION = 6;
const RETENTION_MS = DOCUMENT_SEARCH_RETENTION_DAYS * 86_400_000;
const SUPPORTED_EXTENSIONS = new Set([".c", ".cpp", ".cs", ".css", ".doc", ".docx", ".go", ".html", ".java", ".js", ".json", ".md", ".pdf", ".php", ".pptx", ".py", ".rb", ".sh", ".tex", ".ts", ".txt"]);
const STATUSES = new Set(["uploading", "indexing", "ready", "failed", "removal-pending", "removed", "expired"]);
type Credential = { readonly apiKey: string; readonly projectId?: string; readonly organizationId?: string };
type StoredDocument = { -readonly [K in keyof SearchDocument]: SearchDocument[K] } & { fileId?: string; attached?: boolean; sourcePath?: string; sourceIdentity?: string };
type Manifest = { version: 1; scope: string; vectorStoreId?: string; documents: StoredDocument[] };
type Scope = { readonly key: string; readonly accountScope: string; readonly agentId: string; readonly path: string; readonly credential: Credential; readonly assertCurrent: () => Promise<void> };
class DocumentSearchHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export interface DocumentSearchServiceOptions {
  readonly dataDir: string;
  readonly getAccountScope: () => string | null | undefined;
  readonly getCredential: () => Credential | Promise<Credential>;
  /** Must verify the room against the active account's roster. */
  readonly assertRoomAccess: (agentId: string) => Promise<void>;
  /** The only source of filesystem paths is the app's native selection dialog. */
  readonly pickPaths: () => Promise<readonly string[] | null>;
  readonly revealFile?: (path: string) => void;
  readonly onAccessRevoked?: (agentId: string, accountScope: string) => void;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function hash(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function identity(account: string, agentId: string, credential: Credential): string {
  // A key/project change never adopts another credential's stores. No key is persisted.
  return hash(JSON.stringify([account, agentId, credential.projectId ?? "", credential.organizationId ?? "", hash(credential.apiKey)]));
}
function providerId(value: unknown, kind: "file" | "vs"): string {
  if (typeof value !== "string" || !(kind === "file" ? /^file[-_][A-Za-z0-9_-]+$/ : /^vs_[A-Za-z0-9_-]+$/).test(value)) throw new Error("OpenAI returned an invalid document identifier.");
  return value;
}
function errorMessage(error: unknown): string { return (error instanceof Error ? error.message : "Document search failed.").slice(0, 500); }
function fileIdentity(info: { dev: number; ino: number; size: number; mtimeMs: number }): string { return hash(JSON.stringify([info.dev, info.ino, info.size, info.mtimeMs])); }
function publicDocument(row: StoredDocument): SearchDocument {
  const { fileId: _fileId, attached: _attached, sourcePath: _path, sourceIdentity: _identity, ...document } = row;
  return document;
}

/** Explicit selections only; no model-accessible upload, arbitrary path read, or store-ID input. */
export function createDocumentSearchService(options: DocumentSearchServiceOptions) {
  const now = options.now ?? Date.now;
  const fetcher = options.fetch ?? globalThis.fetch;
  const uploads = new Set<string>();
  const refreshes = new Map<string, Promise<void>>();
  const polls = new Map<string, ReturnType<typeof setTimeout>>();
  let picking = false;
  let generation = 0;

  async function scopeFor(rawAgentId: unknown): Promise<Scope> {
    if (typeof rawAgentId !== "string" || !rawAgentId || rawAgentId.length > 250 || /[\0\r\n]/.test(rawAgentId)) throw new Error("Choose a conversation before adding searchable documents.");
    const account = options.getAccountScope();
    if (!account) throw new Error("Sign in before using document search.");
    const credential = await options.getCredential();
    const startedAtGeneration = generation;
    if (!credential.apiKey?.trim()) throw new Error("Add your OpenAI API key in Settings → Router before adding searchable documents.");
    const key = identity(account, rawAgentId, credential);
    const assertCurrent = async () => {
      const currentAccount = options.getAccountScope();
      if (startedAtGeneration !== generation || !currentAccount || identity(currentAccount, rawAgentId, await options.getCredential()) !== key) throw new Error("The account or OpenAI credential changed. Reopen searchable documents in the current conversation.");
    };
    await options.assertRoomAccess(rawAgentId);
    await assertCurrent();
    return { key, accountScope: account, agentId: rawAgentId, path: join(options.dataDir, "document-search", `${key}.json`), credential, assertCurrent };
  }

  async function load(scope: Scope): Promise<Manifest> {
    let raw: unknown;
    try { raw = JSON.parse(await readFile(scope.path, "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, scope: scope.key, documents: [] }; throw new Error("Searchable document records could not be read. No documents were enabled."); }
    const state = record(raw);
    if (state?.version !== 1 || state.scope !== scope.key || !Array.isArray(state.documents) || state.documents.some(value => {
      const row = record(value);
      return row == null || typeof row.id !== "string" || typeof row.filename !== "string" || typeof row.bytes !== "number" || typeof row.createdAtMs !== "number" || typeof row.expiresAtMs !== "number" || !STATUSES.has(String(row.status)) || (row.fileId != null && (typeof row.fileId !== "string" || !/^file[-_][A-Za-z0-9_-]+$/.test(row.fileId)));
    })) throw new Error("Searchable document records are invalid. No documents were enabled.");
    if (state.vectorStoreId != null) providerId(state.vectorStoreId, "vs");
    return state as unknown as Manifest;
  }

  async function mutate(scope: Scope, update: (manifest: Manifest) => void | Promise<void>): Promise<Manifest> {
    return withAutomationFileLock(scope.path, async () => {
      const manifest = await load(scope);
      await update(manifest);
      await mkdir(join(options.dataDir, "document-search"), { recursive: true, mode: 0o700 });
      const temporary = `${scope.path}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(manifest), { mode: 0o600 });
      await rename(temporary, scope.path);
      return manifest;
    });
  }

  async function request(scope: Scope, path: string, init: RequestInit = {}, cleanup = false): Promise<Record<string, unknown>> {
    if (!cleanup) await scope.assertCurrent();
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${scope.credential.apiKey}`);
    headers.set("OpenAI-Beta", "assistants=v2");
    if (scope.credential.projectId) headers.set("OpenAI-Project", scope.credential.projectId);
    if (scope.credential.organizationId) headers.set("OpenAI-Organization", scope.credential.organizationId);
    const response = await fetcher(`${API}${path}`, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(60_000) });
    if (cleanup && response.status === 404) return { deleted: true };
    let body: Record<string, unknown> | undefined;
    try { body = record(await response.json()); } catch { /* Errors without JSON are still surfaced. */ }
    if (!response.ok) throw new DocumentSearchHttpError(response.status, `OpenAI document search (${response.status}): ${String(record(body?.error)?.message ?? response.statusText).slice(0, 350)}`);
    if (!body) throw new Error("OpenAI returned an invalid document search response.");
    return body;
  }
  const jsonRequest = (scope: Scope, path: string, body: unknown) => request(scope, path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  async function ensureStore(scope: Scope): Promise<string> {
    // Only creation holds this scoped lock across a request, preventing duplicate stores.
    return withAutomationFileLock(`${scope.path}.store`, async () => {
      const existing = await load(scope);
      if (existing.vectorStoreId) {
        try {
          const store = await request(scope, `/vector_stores/${existing.vectorStoreId}`);
          if (store.status !== "expired") return existing.vectorStoreId;
        } catch (error) {
          if (!(error instanceof DocumentSearchHttpError) || ![404, 410].includes(error.status)) throw error;
        }
        await mutate(scope, state => {
          delete state.vectorStoreId;
          for (const row of state.documents) if (["indexing", "ready"].includes(row.status)) { row.status = "failed"; row.error = "The search index expired or was deleted. Select this document again to reindex it."; }
        });
        options.onAccessRevoked?.(scope.agentId, scope.accountScope);
      }
      const response = await jsonRequest(scope, "/vector_stores", { name: "Praxa conversation documents", expires_after: { anchor: "last_active_at", days: DOCUMENT_SEARCH_RETENTION_DAYS }, metadata: { praxa_scope: scope.key } });
      const id = providerId(response.id, "vs");
      await mutate(scope, state => { state.vectorStoreId = id; });
      await scope.assertCurrent();
      return id;
    });
  }

  async function cleanup(scope: Scope, documentId: string): Promise<void> {
    const manifest = await load(scope), document = manifest.documents.find(row => row.id === documentId);
    if (!document || !["removal-pending", "expired", "failed"].includes(document.status) || !document.fileId) return;
    try {
      if (manifest.vectorStoreId && document.attached) await request(scope, `/vector_stores/${manifest.vectorStoreId}/files/${document.fileId}`, { method: "DELETE" }, true);
      await request(scope, `/files/${document.fileId}`, { method: "DELETE" }, true);
      await mutate(scope, state => {
        const row = state.documents.find(item => item.id === documentId);
        if (!row) return;
        delete row.fileId; delete row.attached;
        if (row.status === "removal-pending") { row.status = "removed"; delete row.error; }
      });
    } catch (error) {
      await mutate(scope, state => {
        const row = state.documents.find(item => item.id === documentId);
        if (row) row.error = `Excluded from search. Cloud deletion will retry when this panel is opened. ${errorMessage(error)}`;
      });
    }
  }

  async function expire(scope: Scope): Promise<void> {
    const manifest = await load(scope);
    if (!manifest.documents.some(row => row.expiresAtMs <= now() && !["removed", "expired", "removal-pending"].includes(row.status))) return;
    await mutate(scope, state => {
      for (const row of state.documents) if (row.expiresAtMs <= now() && !["removed", "expired", "removal-pending"].includes(row.status)) row.status = "expired";
    });
    options.onAccessRevoked?.(scope.agentId, scope.accountScope);
  }

  async function refresh(scope: Scope): Promise<void> {
    const active = refreshes.get(scope.key);
    if (active) return active;
    const work = (async () => {
      await expire(scope);
      const manifest = await load(scope);
      // A process exit during upload must not leave a permanently busy row. Known
      // uploaded IDs are cleaned; unknown outcomes expire at the provider in 30 days.
      for (const document of manifest.documents) {
        if (document.status === "uploading" && !uploads.has(document.id)) await mutate(scope, state => {
          const row = state.documents.find(item => item.id === document.id);
          if (row?.status === "uploading") { row.status = "failed"; row.error = "Upload was interrupted. Remove this entry and select the document again."; }
        });
        if (["removal-pending", "expired", "failed"].includes(document.status)) { await cleanup(scope, document.id); continue; }
        if (document.status !== "indexing" || !document.fileId || !manifest.vectorStoreId) continue;
        try {
          const result = await request(scope, `/vector_stores/${manifest.vectorStoreId}/files/${document.fileId}`);
          await scope.assertCurrent();
          await mutate(scope, state => {
            const row = state.documents.find(item => item.id === document.id);
            if (row?.status !== "indexing") return;
            if (result.status === "completed") { row.status = "ready"; delete row.error; }
            else if (result.status === "failed" || result.status === "cancelled") { row.status = "failed"; row.error = String(record(result.last_error)?.message ?? "OpenAI could not index this document.").slice(0, 500); }
          });
        } catch (error) {
          await scope.assertCurrent();
          await mutate(scope, state => {
            const row = state.documents.find(item => item.id === document.id);
            if (row?.status !== "indexing") return;
            row.error = errorMessage(error);
            if (error instanceof DocumentSearchHttpError && [404, 410].includes(error.status)) row.status = "failed";
          });
        }
      }
    })();
    refreshes.set(scope.key, work);
    try { await work; } finally { if (refreshes.get(scope.key) === work) refreshes.delete(scope.key); }
  }

  async function stateFor(scope: Scope, notices: string[] = []): Promise<DocumentSearchState> {
    await scope.assertCurrent();
    const manifest = await load(scope);
    return { agentId: scope.agentId, documents: manifest.documents.filter(row => row.status !== "removed").map(publicDocument), notices, retentionDays: DOCUMENT_SEARCH_RETENTION_DAYS };
  }

  function scheduleIndexRefresh(scope: Scope, deadline = Date.now() + 120_000): void {
    if (polls.has(scope.key) || Date.now() >= deadline) return;
    const timer = setTimeout(() => {
      polls.delete(scope.key);
      void (async () => {
        await scope.assertCurrent();
        await refresh(scope);
        await scope.assertCurrent();
        if ((await load(scope)).documents.some(row => row.status === "indexing")) scheduleIndexRefresh(scope, deadline);
      })().catch(() => { /* Durable status remains available for an explicit refresh. */ });
    }, 1_500);
    timer.unref();
    polls.set(scope.key, timer);
  }

  function reset(): void {
    generation += 1;
    for (const timer of polls.values()) clearTimeout(timer);
    polls.clear();
  }

  async function readSelection(path: string): Promise<{ name: string; bytes: Uint8Array; sourcePath: string; sourceIdentity: string }> {
    const name = basename(path).replace(/[\0\r\n]/g, "_").slice(0, 240);
    if (!SUPPORTED_EXTENSIONS.has(extname(name).toLowerCase())) throw new Error(`“${name}” is not a supported searchable document. Choose PDF, Word, PowerPoint, text, Markdown, JSON, or source code.`);
    if ((await lstat(path)).isSymbolicLink()) throw new Error(`“${name}” is a symbolic link. Select the original file.`);
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size < 1 || info.size > DOCUMENT_SEARCH_MAX_FILE_BYTES) throw new Error(`“${name}” must be a nonempty file smaller than 20 MB.`);
      const bytes = Buffer.alloc(info.size + 1);
      let count = 0;
      while (count < bytes.length) { const read = await file.read(bytes, count, bytes.length - count, count); if (!read.bytesRead) break; count += read.bytesRead; }
      if (count !== info.size || fileIdentity(await file.stat()) !== fileIdentity(info)) throw new Error(`“${name}” changed while reading. Select it again.`);
      return { name, bytes: new Uint8Array(bytes.subarray(0, count)), sourcePath: path, sourceIdentity: fileIdentity(info) };
    } finally { await file.close(); }
  }

  async function ingest(scope: Scope, selected: { name: string; bytes: Uint8Array; sourcePath: string; sourceIdentity: string }): Promise<void> {
    const documentId = randomUUID();
    uploads.add(documentId);
    try {
      await mutate(scope, async state => {
        await scope.assertCurrent();
        if (state.documents.filter(row => !["removed", "expired"].includes(row.status)).length >= MAX_DOCUMENTS) throw new Error("This conversation already has 50 searchable documents. Remove one before adding another.");
        state.documents.push({ id: documentId, filename: selected.name, sourcePath: selected.sourcePath, sourceIdentity: selected.sourceIdentity, bytes: selected.bytes.byteLength, status: "uploading", createdAtMs: now(), expiresAtMs: now() + RETENTION_MS });
      });
      const storeId = await ensureStore(scope);
      const form = new FormData();
      form.append("purpose", "assistants");
      form.append("expires_after[anchor]", "created_at");
      form.append("expires_after[seconds]", String(RETENTION_MS / 1_000));
      form.append("file", new Blob([new Uint8Array(selected.bytes)]), selected.name);
      const response = await request(scope, "/files", { method: "POST", body: form });
      const fileId = providerId(response.id, "file");
      const uploaded = await mutate(scope, state => { const row = state.documents.find(item => item.id === documentId); if (row) row.fileId = fileId; });
      if (uploaded.documents.find(row => row.id === documentId)?.status !== "uploading") { await cleanup(scope, documentId); return; }
      await scope.assertCurrent();
      const attached = await jsonRequest(scope, `/vector_stores/${storeId}/files`, { file_id: fileId, attributes: { document_id: documentId, praxa_scope: scope.key } });
      const latest = await mutate(scope, state => {
        const row = state.documents.find(item => item.id === documentId);
        if (!row) return;
        row.attached = true;
        if (row.status === "uploading") row.status = attached.status === "completed" ? "ready" : "indexing";
      });
      await scope.assertCurrent();
      if (["removal-pending", "expired"].includes(latest.documents.find(row => row.id === documentId)?.status ?? "")) await cleanup(scope, documentId);
      if (latest.documents.find(row => row.id === documentId)?.status === "indexing") scheduleIndexRefresh(scope);
    } catch (error) {
      await mutate(scope, state => {
        const row = state.documents.find(item => item.id === documentId);
        if (row && !["removed", "expired", "removal-pending"].includes(row.status)) { row.status = "failed"; row.error = errorMessage(error); }
      });
      await cleanup(scope, documentId);
      throw error;
    } finally { uploads.delete(documentId); }
  }

  async function resolveCitation(agentId: string, fileId: unknown): Promise<{ id: string; filename: string } | undefined> {
    const scope = await scopeFor(agentId);
    await expire(scope);
    const row = (await load(scope)).documents.find(document => document.fileId === fileId && document.status === "ready" && document.expiresAtMs > now());
    await scope.assertCurrent();
    return row ? { id: row.id, filename: row.filename } : undefined;
  }

  return {
    reset,
    dispose: reset,
    resolveCitation,
    async getConfig(agentId: string): Promise<RoutedDocumentSearchConfig> {
      const scope = await scopeFor(agentId);
      await expire(scope);
      const manifest = await load(scope);
      await scope.assertCurrent();
      if (manifest.documents.some(row => row.status === "indexing")) scheduleIndexRefresh(scope);
      const ready = manifest.documents.filter(row => row.status === "ready" && row.fileId && row.expiresAtMs > now());
      const citations = ready.map(row => ({ documentId: row.id, fileId: row.fileId!, filename: row.filename }));
      return {
        revision: hash(JSON.stringify([scope.key, manifest.vectorStoreId, citations])), citations,
        ...(ready.length && manifest.vectorStoreId ? { tool: { type: "file_search" as const, vector_store_ids: [manifest.vectorStoreId], max_num_results: 8, filters: { type: "in" as const, key: "document_id" as const, value: ready.map(row => row.id) } } } : {}),
      };
    },
    async dispatch(action: string, args: unknown): Promise<DocumentSearchState> {
      const input = record(args), scope = await scopeFor(input?.agentId);
      if (action === "list") { await refresh(scope); return stateFor(scope); }
      if (action === "resolveCitation") {
        const document = await resolveCitation(scope.agentId, input?.fileId);
        if (!document) throw new Error("This cited document is no longer available in this conversation.");
        return { ...await stateFor(scope), selectedDocumentId: document.id };
      }
      if (action === "reveal") {
        await expire(scope);
        const document = (await load(scope)).documents.find(row => row.id === input?.documentId);
        if (!document?.sourcePath || ["removed", "expired", "removal-pending"].includes(document.status)) throw new Error("This document is no longer available in this conversation.");
        if (!options.revealFile) throw new Error("Showing original files is unavailable in this runtime.");
        let info;
        try { info = await lstat(document.sourcePath); } catch { throw new Error("The original document has moved or was removed."); }
        if (!info.isFile() || info.isSymbolicLink() || fileIdentity(info) !== document.sourceIdentity) throw new Error("The original document changed after indexing. Select the current file again before using it as a source.");
        await scope.assertCurrent();
        options.revealFile(document.sourcePath);
        return stateFor(scope);
      }
      if (action === "remove") {
        if (typeof input?.documentId !== "string") throw new Error("Choose a searchable document to remove.");
        const id = input.documentId;
        await mutate(scope, async state => {
          await scope.assertCurrent();
          const row = state.documents.find(item => item.id === id);
          if (!row) throw new Error("This document does not belong to the current conversation.");
          row.status = "removal-pending"; delete row.error;
        });
        options.onAccessRevoked?.(scope.agentId, scope.accountScope);
        await cleanup(scope, id);
        await mutate(scope, state => { const row = state.documents.find(item => item.id === id); if (row?.status === "removal-pending" && !row.fileId && !uploads.has(id)) row.status = "removed"; });
        return stateFor(scope);
      }
      if (action === "pickAndIndex") {
        if (picking) throw new Error("A document selection is already open.");
        picking = true;
        const notices: string[] = [];
        try {
          await expire(scope);
          const paths = await options.pickPaths();
          await scope.assertCurrent();
          if (!paths) return stateFor(scope);
          if (paths.length > MAX_SELECTION) notices.push("Only the first six selected documents were added.");
          for (const path of paths.slice(0, MAX_SELECTION)) {
            await scope.assertCurrent();
            try { await ingest(scope, await readSelection(path)); }
            catch (error) { notices.push(errorMessage(error)); }
          }
          return stateFor(scope, notices);
        } finally { picking = false; }
      }
      throw new Error("Unknown document search action.");
    },
  };
}
