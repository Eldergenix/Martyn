import { createHash, randomUUID } from "node:crypto";
import { posix } from "node:path";
import type { Artifact, Computer, Operation, PraxaClient, RequestOptions } from "@praxa/agent-sdk";
import { ArtifactSchema, ComputerSchema, IdSchema, OperationSchema } from "@praxa/agent-sdk/contracts";
import type { WorkspaceDirectory, WorkspaceFileEntry, WorkspaceBytesResult, WorkspaceMedia, WorkspaceTextResult } from "../electron-main/workspace-files/workspace-files.js";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";

const ROOT = "/workspace";
const DIRECTORY_LIMIT = 200;
const TEXT_LIMIT = 512 * 1024;
const DIRECT_TEXT_LIMIT = 24_000;
const BYTES_LIMIT = 25 * 1024 * 1024;
const ARTIFACT_PREFIX = "praxa-artifact:";
const MIME: Readonly<Record<string, string>> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", m4v: "video/mp4", ogv: "video/ogg",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4", flac: "audio/flac", aac: "audio/aac", opus: "audio/ogg",
  pdf: "application/pdf", json: "application/json", csv: "text/csv", tsv: "text/tab-separated-values", xml: "application/xml",
  md: "text/markdown", markdown: "text/markdown", txt: "text/plain", html: "text/html", htm: "text/html", css: "text/css",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const TEXT_EXTENSIONS = new Set("txt text log md markdown mdx rst adoc tex json jsonc json5 ndjson csv tsv xml yaml yml toml ini cfg conf env properties html htm css scss sass less svg js jsx mjs cjs ts tsx mts cts py pyi rb go rs java kt kts c h cc cpp cxx hpp cs php swift scala dart lua sql graphql gql proto vue svelte astro sh bash zsh fish bat ps1 tf diff patch".split(" "));

export interface PraxaWorkspaceOptions {
  readonly client: PraxaClient;
  readonly computerAdapter: { dispatch(method: string, args?: unknown, signal?: AbortSignal): Promise<unknown> };
  readonly resolveConversation: (id: string, signal?: AbortSignal) => Promise<PraxaCatalogAddress>;
  readonly isPlatformConversation?: (id: string, options: RequestOptions) => Promise<boolean>;
  readonly assertCurrent: () => void;
}
type Request = Readonly<Record<string, unknown>>;
type ReadScope = { readonly computer: Computer & { generation: string }; readonly requestKey: string; readonly conversationId?: string; readonly signal?: AbortSignal };
type Stat = { isFile: boolean; isDirectory: boolean; isSymbolicLink: boolean; size: number; mtime: string };

function record(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function requestOptions(signal?: AbortSignal): RequestOptions { return signal ? { signal } : {}; }
function mime(path: string): string { return MIME[posix.extname(path).slice(1).toLowerCase()] ?? "application/octet-stream"; }
function textCandidate(path: string): boolean {
  const name = posix.basename(path).toLowerCase();
  return TEXT_EXTENSIONS.has(posix.extname(path).slice(1).toLowerCase()) || /^(readme|license|licence|dockerfile|makefile|\.gitignore|\.gitattributes|\.editorconfig|\.env)(\.|$)/i.test(name);
}

export function praxaSharedWorkspacePath(value: unknown = ROOT): string {
  if (typeof value !== "string" || !value || value.length > 4096 || /[\0\\]/.test(value)) throw new Error("Choose a valid path in your Praxa workspace.");
  const path = posix.resolve(ROOT, value);
  if (path !== ROOT && !path.startsWith(`${ROOT}/`)) throw new Error("Choose a path inside your Praxa workspace.");
  return path;
}
function maxBytes(value: unknown): number {
  if (value === undefined) return BYTES_LIMIT;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid workspace preview size limit.");
  return Math.min(value, BYTES_LIMIT);
}
function statValue(value: unknown): Stat {
  const result = record(value);
  if (!result || typeof result.isFile !== "boolean" || typeof result.isDirectory !== "boolean" || typeof result.isSymbolicLink !== "boolean"
    || typeof result.size !== "number" || !Number.isSafeInteger(result.size) || result.size < 0 || typeof result.mtime !== "string" || !Number.isFinite(Date.parse(result.mtime))) {
    throw new Error("The Computer returned an invalid workspace file stat.");
  }
  return result as unknown as Stat;
}

/** Public file previews consume confirmed governed results and authenticated artifacts. */
export function createPraxaWorkspace(options: PraxaWorkspaceOptions) {
  let disposed = false;
  const methods = new Set(["listPraxaWorkspace", "readPraxaWorkspaceText", "readPraxaWorkspaceBytes", "resolvePraxaWorkspaceMedia"]);
  const artifactMethods = new Set(["listPraxaWorkspaceArtifacts", "readPraxaWorkspaceArtifactText", "readPraxaWorkspaceArtifactBytes", "resolvePraxaWorkspaceArtifactMedia"]);
  function fence(signal?: AbortSignal): void {
    if (disposed) throw new Error("The Praxa workspace account changed.");
    signal?.throwIfAborted(); options.assertCurrent();
  }
  async function call<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    fence(signal); const value = await work(); fence(signal); return value;
  }
  async function scope(request: Request, signal?: AbortSignal): Promise<ReadScope> {
    let computer = ComputerSchema.parse(await call(() => options.computerAdapter.dispatch("getPraxaComputerStatus", {}, signal), signal));
    const assertComputer = () => {
      if (request.computerId !== undefined && request.computerId !== computer.id
        || request.generation !== undefined && request.generation !== computer.generation) throw new Error("The shared workspace Computer changed. Refresh Files before opening this file.");
    };
    assertComputer();
    if (computer.state === "paused" || computer.state === "stopped") {
      computer = ComputerSchema.parse(await call(() => options.computerAdapter.dispatch("wakePraxaComputer", {}, signal), signal));
      assertComputer();
    }
    if (computer.state !== "running" || !computer.generation) throw new Error(`Your Praxa Computer is ${computer.state}. Open Computer to wake it before browsing the shared workspace.`);
    const address = typeof request.agentId === "string" && request.agentId
      ? await call(() => options.resolveConversation(request.agentId as string, signal), signal) : undefined;
    const accountOwned = address && options.isPlatformConversation
      ? await call(() => options.isPlatformConversation!(address.conversationId, requestOptions(signal)), signal) : false;
    const nonce = typeof request.requestId === "string" && request.requestId.length > 0 && request.requestId.length <= 256 ? request.requestId : randomUUID();
    return { computer: { ...computer, generation: computer.generation }, requestKey: nonce,
      ...(address && !accountOwned ? { conversationId: address.conversationId } : {}), ...(signal ? { signal } : {}) };
  }
  async function execute(scope: ReadScope, action: string, input: Record<string, string>): Promise<unknown> {
    const idempotencyKey = `desktop:workspace:${createHash("sha256").update(JSON.stringify([scope.requestKey, scope.computer.id, scope.computer.generation, action, input])).digest("hex")}`;
    const context = { idempotencyKey, ...(scope.conversationId ? { conversationId: scope.conversationId } : {}) };
    const raw = action === "artifactExport"
      ? await call(() => options.client.operations.execute({ resource: { kind: "computer", id: scope.computer.id,
        revision: scope.computer.revision, generation: scope.computer.generation }, capability: "computer", action, arguments: input, ...context }, requestOptions(scope.signal)), scope.signal)
      : await call(() => options.computerAdapter.dispatch("executePraxaComputerAction", { computer: scope.computer, context, action, input }, scope.signal), scope.signal);
    const operation = OperationSchema.parse(raw);
    if (operation.resource?.kind !== "computer" || operation.resource.id !== scope.computer.id
      || operation.resource.generation !== scope.computer.generation || operation.action !== action || operation.capability !== "computer") {
      throw new Error("The file result belongs to another Computer operation or generation.");
    }
    return completedValue(operation);
  }
  function completedValue(operation: Operation): unknown {
    if (operation.state !== "completed") {
      throw new Error(`Workspace operation ${operation.id} is ${operation.state.replaceAll("_", " ")}${operation.approvalId ? ` (approval ${operation.approvalId})` : ""}. Open Activity to inspect its saved state.`);
    }
    const result = record(operation.result);
    if (!result || !Object.hasOwn(result, "value")) throw new Error(`Workspace operation ${operation.id} has no confirmed file result.`);
    const value = record(result.value);
    if (value?.hostFileResult === true) throw new Error(value.needsArtifact === true
      ? `Workspace operation ${operation.id} completed, but its file result exceeds the inline limit. Export this result as an artifact.`
      : `Workspace operation ${operation.id} completed, but the server has not exposed its saved file result. Update the protected file result endpoint.`);
    return result.value;
  }
  async function stat(scope: ReadScope, path: string): Promise<Stat> { return statValue(await execute(scope, "stat", { path })); }
  async function list(scope: ReadScope, path: string): Promise<WorkspaceDirectory> {
    const value = await execute(scope, "readdir", { path });
    if (!Array.isArray(value) || value.length > 5000 || value.some(name => typeof name !== "string" || !name || name === "." || name === ".." || /[\0/\\]/.test(name))) {
      throw new Error("The Computer returned an invalid workspace directory listing.");
    }
    const names = value.slice(0, DIRECTORY_LIMIT) as string[];
    const entries: WorkspaceFileEntry[] = [];
    for (let offset = 0; offset < names.length; offset += 8) {
      const batch = await Promise.all(names.slice(offset, offset + 8).map(async name => {
        const child = praxaSharedWorkspacePath(posix.join(path, name));
        const info = await stat(scope, child);
        // The protected file host decides whether links remain inside its root.
        if (!info.isFile && !info.isDirectory) throw new Error(`The workspace entry ${name} is not a regular file or folder.`);
        return { path: child, name, kind: info.isDirectory ? "directory" as const : "file" as const,
          modifiedAt: Date.parse(info.mtime), ...(info.isFile ? { size: info.size, mimeType: mime(child) } : {}) };
      }));
      entries.push(...batch);
    }
    fence(scope.signal);
    entries.sort((left, right) => Number(right.kind === "directory") - Number(left.kind === "directory") || left.name.localeCompare(right.name));
    return { rootPath: ROOT, path, parentPath: path === ROOT ? null : posix.dirname(path), entries, ...(value.length > names.length ? { truncated: true } : {}) };
  }
  async function bytes(scope: ReadScope, path: string, limit: number, known?: Stat): Promise<WorkspaceBytesResult> {
    const info = known ?? await stat(scope, path);
    if (!info.isFile) throw new Error("Choose a regular workspace file to preview.");
    if (info.size > limit) return { kind: "too-large", size: info.size };
    if (info.size === 0) return { kind: "bytes", bytes: new Uint8Array() };
    const artifact = ArtifactSchema.parse(await execute(scope, "artifactExport", { path: path.slice(`${ROOT}/`.length), name: posix.basename(path), mediaType: mime(path) }));
    return artifactBytes(artifact, limit, scope.signal);
  }
  async function artifactBytes(artifact: Artifact, limit: number, signal?: AbortSignal): Promise<WorkspaceBytesResult> {
    if (artifact.state !== "available") throw new Error(`The workspace preview artifact is ${artifact.state}.`);
    if (artifact.size > limit) return { kind: "too-large", size: artifact.size };
    const response = await call(() => options.client.artifacts.download(artifact.id, requestOptions(signal)), signal);
    if (response.redirected) throw new Error("The workspace artifact download redirected outside the authenticated API.");
    const stated = Number(response.headers.get("content-length"));
    if (Number.isFinite(stated) && stated > limit) { await response.body?.cancel(); return { kind: "too-large", size: stated }; }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body?.getReader();
    if (reader) {
      try {
        for (;;) {
          fence(signal);
          const part = await reader.read();
          fence(signal);
          if (part.done) break;
          size += part.value.byteLength;
          if (size > limit) { await reader.cancel(); return { kind: "too-large", size: Math.max(size, artifact.size) }; }
          chunks.push(part.value);
        }
      } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
      } finally { reader.releaseLock(); }
    }
    const value = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { value.set(chunk, offset); offset += chunk.byteLength; }
    if (value.byteLength !== artifact.size || artifact.sha256 && createHash("sha256").update(value).digest("hex") !== artifact.sha256.toLowerCase()) throw new Error("The workspace artifact failed its size or integrity check.");
    fence(signal); return { kind: "bytes", bytes: value };
  }
  async function text(scope: ReadScope, path: string): Promise<WorkspaceTextResult> {
    const info = await stat(scope, path);
    if (!info.isFile) throw new Error("Choose a regular workspace file to preview.");
    if (!textCandidate(path)) return { kind: "binary", bytes: info.size };
    if (info.size <= DIRECT_TEXT_LIMIT) {
      const value = await execute(scope, "readFile", { path });
      if (typeof value !== "string") throw new Error("The Computer returned an invalid text preview.");
      return { kind: "text", text: value.slice(0, TEXT_LIMIT), truncated: value.length > TEXT_LIMIT, bytes: info.size };
    }
    const value = await bytes(scope, path, BYTES_LIMIT, info);
    if (value.kind !== "bytes") throw new Error(`The file is ${value.size} bytes and exceeds the shared workspace preview limit.`);
    const truncated = value.bytes.byteLength > TEXT_LIMIT;
    return { kind: "text", text: new TextDecoder().decode(value.bytes.subarray(0, TEXT_LIMIT)), truncated, bytes: value.bytes.byteLength };
  }
  async function media(scope: ReadScope, path: string): Promise<WorkspaceMedia | null> {
    const type = mime(path), kind = type.split("/")[0];
    if (kind !== "image" && kind !== "video" && kind !== "audio") { await stat(scope, path); return null; }
    const value = await bytes(scope, path, BYTES_LIMIT);
    if (value.kind !== "bytes") throw new Error(`This media file is ${value.size} bytes and exceeds the shared workspace preview limit.`);
    const src = `data:${type};base64,${Buffer.from(value.bytes).toString("base64")}`;
    return kind === "image" ? { kind, dataUrl: src, width: null, height: null } : kind === "video" ? { kind, src, width: null, height: null } : { kind, src };
  }
  async function artifactDispatch(method: string, request: Request, signal?: AbortSignal): Promise<unknown> {
    if (typeof request.agentId !== "string" || !request.agentId) throw new Error("Select a chat to browse its files.");
    const address = await call(() => options.resolveConversation(request.agentId as string, signal), signal);
    if (method === "listPraxaWorkspaceArtifacts") {
      if (request.cursor !== undefined && (typeof request.cursor !== "string" || request.cursor.length > 512)) throw new Error("The file page cursor is invalid.");
      const page = await call(() => options.client.artifacts.list({ conversationId: address.conversationId, limit: 50,
        ...(typeof request.cursor === "string" ? { cursor: request.cursor } : {}) }, requestOptions(signal)), signal);
      return { items: page.items.map(raw => {
        const artifact = ArtifactSchema.parse(raw);
        if (artifact.conversationId !== address.conversationId || artifact.state !== "available") throw new Error("The file list contains an artifact from another chat.");
        return { id: artifact.id, agentId: request.agentId, entryId: artifact.submissionId ?? artifact.operationId ?? artifact.id,
          timestampMs: Date.parse(artifact.createdAt), modifiedAt: Date.parse(artifact.createdAt), kind: "file", path: `${ARTIFACT_PREFIX}${artifact.id}`,
          name: artifact.name, size: artifact.size, mimeType: artifact.mediaType };
      }), ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) };
    }
    if (typeof request.path !== "string" || !request.path.startsWith(ARTIFACT_PREFIX)) throw new Error("Choose a saved Praxa artifact.");
    const artifactId = IdSchema.parse(request.path.slice(ARTIFACT_PREFIX.length));
    const artifact = ArtifactSchema.parse(await call(() => options.client.artifacts.get(artifactId, requestOptions(signal)), signal));
    if (artifact.id !== artifactId) throw new Error("The saved file result belongs to another artifact.");
    if (artifact.conversationId !== address.conversationId) throw new Error("The file belongs to another chat.");
    if (artifact.state !== "available") throw new Error(`The workspace preview artifact is ${artifact.state}.`);
    if (method === "readPraxaWorkspaceArtifactBytes") return artifactBytes(artifact, maxBytes(request.maxBytes), signal);
    if (method === "readPraxaWorkspaceArtifactText") {
      if (!textCandidate(artifact.name) && !artifact.mediaType.startsWith("text/") && !["application/json", "application/xml"].includes(artifact.mediaType)) return { kind: "binary", bytes: artifact.size };
      const value = await artifactBytes(artifact, BYTES_LIMIT, signal);
      if (value.kind !== "bytes") throw new Error(`The file is ${value.size} bytes and exceeds the shared workspace preview limit.`);
      return { kind: "text", text: new TextDecoder().decode(value.bytes.subarray(0, TEXT_LIMIT)), truncated: value.bytes.byteLength > TEXT_LIMIT, bytes: value.bytes.byteLength };
    }
    const kind = artifact.mediaType.split("/")[0];
    if (kind !== "image" && kind !== "video" && kind !== "audio") return null;
    const value = await artifactBytes(artifact, BYTES_LIMIT, signal);
    if (value.kind !== "bytes") throw new Error(`This media file is ${value.size} bytes and exceeds the shared workspace preview limit.`);
    const src = `data:${artifact.mediaType};base64,${Buffer.from(value.bytes).toString("base64")}`;
    return kind === "image" ? { kind, dataUrl: src, width: null, height: null } : kind === "video" ? { kind, src, width: null, height: null } : { kind, src };
  }
  return {
    async dispatch(method: string, raw?: unknown, signal?: AbortSignal): Promise<{ handled: boolean; value?: unknown }> {
      if (artifactMethods.has(method)) {
        const value = await artifactDispatch(method, record(raw) ?? {}, signal);
        fence(signal); return { handled: true, value };
      }
      if (!methods.has(method)) return { handled: false };
      const request = record(raw) ?? {};
      const path = praxaSharedWorkspacePath(request.path);
      const current = await scope(request, signal);
      const value = method === "listPraxaWorkspace" ? await list(current, path)
        : method === "readPraxaWorkspaceText" ? await text(current, path)
          : method === "readPraxaWorkspaceBytes" ? await bytes(current, path, maxBytes(request.maxBytes)) : await media(current, path);
      fence(signal); return { handled: true, value };
    },
    dispose() { disposed = true; },
  };
}

export type PraxaWorkspace = ReturnType<typeof createPraxaWorkspace>;
