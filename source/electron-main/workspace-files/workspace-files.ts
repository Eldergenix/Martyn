import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { open, opendir, realpath, stat, type FileHandle } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";

export const WORKSPACE_DIRECTORY_LIMIT = 1_000;
export const WORKSPACE_TEXT_LIMIT = 512 * 1024;
export const WORKSPACE_REFERENCE_TEXT_LIMIT = 64 * 1024;
export const WORKSPACE_BYTES_LIMIT = 25 * 1024 * 1024;

export interface WorkspaceRoot {
  readonly id: string;
  readonly path: string;
  readonly label: string;
  readonly scopeKey: string;
}

export interface WorkspaceFileEntry {
  readonly path: string;
  readonly name: string;
  readonly kind: "file" | "directory";
  readonly size?: number;
  readonly modifiedAt?: number;
  readonly mimeType?: string;
  readonly reference?: string;
}

export interface WorkspaceDirectory {
  readonly rootPath: string;
  readonly path: string;
  readonly parentPath: string | null;
  readonly entries: readonly WorkspaceFileEntry[];
  readonly truncated?: boolean;
}

export interface WorkspacePathRequest { readonly rootId: string; readonly path: string }
export interface WorkspaceListRequest { readonly rootId: string; readonly path?: string }
export interface WorkspaceBytesRequest extends WorkspacePathRequest { readonly maxBytes?: number }
export type WorkspaceTextResult = { readonly kind: "text"; readonly text: string; readonly truncated: boolean; readonly bytes: number } | { readonly kind: "binary"; readonly bytes: number };
export type WorkspaceBytesResult = { readonly kind: "bytes"; readonly bytes: Uint8Array } | { readonly kind: "too-large"; readonly size: number };
export type WorkspaceMedia =
  | { readonly kind: "image"; readonly dataUrl: string; readonly width: null; readonly height: null }
  | { readonly kind: "video"; readonly src: string; readonly width: null; readonly height: null }
  | { readonly kind: "audio"; readonly src: string };
export interface WorkspaceFileReference {
  readonly reference: string;
  readonly rootId: string;
  readonly path: string;
  readonly label: string;
  readonly mimeType: string;
  readonly size: number;
  readonly kind: "text" | "binary";
  readonly text?: string;
  readonly truncated?: boolean;
}

interface IssuedReference { readonly reference: string; readonly path: string; readonly canonicalPath: string }
interface SelectedRoot {
  readonly root: WorkspaceRoot;
  readonly accountKey: string;
  readonly references: Map<string, IssuedReference>;
  readonly referenceByPath: Map<string, IssuedReference>;
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", ico: "image/x-icon", svg: "image/svg+xml",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", ogv: "video/ogg",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", opus: "audio/ogg",
  pdf: "application/pdf", json: "application/json", csv: "text/csv", tsv: "text/tab-separated-values", html: "text/html", htm: "text/html", css: "text/css", md: "text/markdown", markdown: "text/markdown", txt: "text/plain", xml: "application/xml",
};
const TEXT_EXTENSIONS = new Set("txt text log md markdown mdx rst adoc tex json jsonc json5 ndjson csv tsv xml yaml yml toml ini cfg conf env properties plist gradle html htm css scss sass less svg js jsx mjs cjs ts tsx mts cts py pyi rb go rs java kt kts c h cc cpp cxx hpp hh cs php swift scala dart lua pl pm r sql graphql gql proto vue svelte astro sh bash zsh fish bat ps1 tf tfvars dockerfile diff patch gitignore gitattributes editorconfig".split(" "));
const TEXT_NAMES = new Set(["readme", "license", "licence", "dockerfile", "makefile", "gemfile", "procfile", ".gitignore", ".gitattributes", ".editorconfig", ".env"]);

function isTextCandidate(path: string): boolean {
  const name = basename(path).toLowerCase();
  return TEXT_EXTENSIONS.has(extname(path).slice(1).toLowerCase()) || TEXT_NAMES.has(name) || name.startsWith(".env.");
}

function mimeType(path: string): string {
  const extension = extname(path).slice(1).toLowerCase();
  return MIME_TYPES[extension] ?? (TEXT_EXTENSIONS.has(extension) || TEXT_NAMES.has(basename(path).toLowerCase()) ? "text/plain" : "application/octet-stream");
}

function inside(root: string, target: string): boolean {
  const child = relative(root, target);
  return child === "" || child !== ".." && !child.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) && !isAbsolute(child);
}

function record(value: unknown): Record<string, unknown> {
  if (value == null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid workspace file request.");
  return value as Record<string, unknown>;
}

function rootId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 200) throw new Error("A selected workspace root is required.");
  return value;
}

function requestedPath(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 32_768 || value.includes("\0") || !isAbsolute(value)) throw new Error("An absolute workspace file path is required.");
  return resolve(value);
}

function byteLimit(value: unknown): number {
  if (value === undefined) return WORKSPACE_BYTES_LIMIT;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid workspace file size limit.");
  return Math.min(value, WORKSPACE_BYTES_LIMIT);
}

function isBinary(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 8 * 1024);
  let controls = 0;
  for (const byte of sample) {
    if (byte === 0) return true;
    if (byte < 32 && !(byte >= 9 && byte <= 13)) controls += 1;
  }
  return sample.byteLength > 0 && controls / sample.byteLength > 0.3;
}

/** Only a user-selected directory becomes a root. Selection and references are
 * account-scoped capabilities kept in this main-process instance. */
export function createWorkspaceFilesService(deps: {
  readonly getAccountKey: () => string | null;
  readonly pickDirectory: () => Promise<string | null>;
}) {
  const selected = new Map<string, SelectedRoot>();
  const scopeKeys = new Map<string, string>();
  let pickerGeneration = 0;

  const account = () => {
    const key = deps.getAccountKey();
    if (typeof key !== "string" || key.length === 0) throw new Error("Sign in to browse workspace files.");
    return key;
  };
  const current = (id: string) => {
    const owner = account();
    const state = selected.get(owner);
    if (state == null || state.root.id !== id) throw new Error("This workspace folder is no longer selected. Choose it again.");
    return state;
  };
  const assertCurrent = (state: SelectedRoot) => {
    if (deps.getAccountKey() !== state.accountKey || selected.get(state.accountKey) !== state) throw new Error("The account or workspace folder changed. Try again.");
  };
  const canonical = async (state: SelectedRoot, path: string) => {
    assertCurrent(state);
    if (!inside(state.root.path, path)) throw new Error("The requested path is outside the selected workspace folder.");
    const [liveRoot, target] = await Promise.all([realpath(state.root.path), realpath(path)]);
    assertCurrent(state);
    if (liveRoot !== state.root.path || !inside(liveRoot, target)) throw new Error("The resolved path is outside the selected workspace folder.");
    return target;
  };
  const issueReference = (state: SelectedRoot, path: string, canonicalPath: string): string => {
    assertCurrent(state);
    const prior = state.referenceByPath.get(path);
    if (prior?.canonicalPath === canonicalPath) return prior.reference;
    if (prior != null) state.references.delete(prior.reference);
    const value = { reference: `workspace-file:${randomUUID()}`, path, canonicalPath };
    state.references.set(value.reference, value);
    state.referenceByPath.set(path, value);
    return value.reference;
  };
  const file = async (state: SelectedRoot, path: string, expectedCanonical?: string): Promise<{ handle: FileHandle; size: number; canonicalPath: string }> => {
    const target = await canonical(state, path);
    if (expectedCanonical !== undefined && target !== expectedCanonical) throw new Error("This file reference no longer points to the same workspace path.");
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const info = await handle.stat();
      if (!info.isFile()) throw new Error("The selected path is not a regular file.");
      if (await canonical(state, path) !== target) throw new Error("The workspace file changed while it was being opened. Try again.");
      const currentInfo = await stat(target);
      if (currentInfo.dev !== info.dev || currentInfo.ino !== info.ino) throw new Error("The workspace file changed while it was being opened. Try again.");
      assertCurrent(state);
      return { handle, size: info.size, canonicalPath: target };
    } catch (error) { await handle.close(); throw error; }
  };
  const readBounded = async (handle: FileHandle, length: number): Promise<Buffer> => {
    const bytes = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
      const chunk = await handle.read(bytes, offset, Math.min(256 * 1024, length - offset), offset);
      if (chunk.bytesRead === 0) break;
      offset += chunk.bytesRead;
    }
    return bytes.subarray(0, offset);
  };
  const text = async (state: SelectedRoot, path: string, limit: number, expectedCanonical?: string): Promise<WorkspaceTextResult> => {
    const source = await file(state, path, expectedCanonical);
    try {
      if (!isTextCandidate(path)) { assertCurrent(state); return { kind: "binary", bytes: source.size }; }
      const head = await readBounded(source.handle, Math.min(source.size, limit));
      assertCurrent(state);
      return isBinary(head) ? { kind: "binary", bytes: source.size } : { kind: "text", text: head.toString("utf8"), truncated: source.size > head.byteLength, bytes: source.size };
    } finally { await source.handle.close(); }
  };

  async function getRoot(): Promise<WorkspaceRoot | null> {
    const owner = deps.getAccountKey();
    return owner == null ? null : selected.get(owner)?.root ?? null;
  }

  async function pickRoot(): Promise<WorkspaceRoot | null> {
    const owner = account();
    const generation = ++pickerGeneration;
    const chosen = await deps.pickDirectory();
    if (deps.getAccountKey() !== owner || generation !== pickerGeneration) throw new Error("The account changed while choosing a workspace folder. Choose it again.");
    if (chosen == null) return null;
    const path = await realpath(requestedPath(chosen));
    const info = await stat(path);
    if (!info.isDirectory()) throw new Error("Choose a folder to browse workspace files.");
    if (deps.getAccountKey() !== owner || generation !== pickerGeneration) throw new Error("The account changed while choosing a workspace folder. Choose it again.");
    let scopeKey = scopeKeys.get(owner);
    if (scopeKey === undefined) { scopeKey = `workspace-scope:${randomUUID()}`; scopeKeys.set(owner, scopeKey); }
    const root = { id: randomUUID(), path, label: basename(path) || path, scopeKey };
    selected.set(owner, { root, accountKey: owner, references: new Map(), referenceByPath: new Map() });
    return root;
  }

  async function listDirectory(input: WorkspaceListRequest): Promise<WorkspaceDirectory> {
    const args = record(input), state = current(rootId(args.rootId));
    const path = args.path === undefined ? state.root.path : requestedPath(args.path);
    const target = await canonical(state, path);
    if (!(await stat(target)).isDirectory()) throw new Error("The selected path is not a folder.");
    const directory = await opendir(target);
    const entries: WorkspaceFileEntry[] = [];
    let count = 0, truncated = false;
    for await (const entry of directory) {
      if (count++ >= WORKSPACE_DIRECTORY_LIMIT) { truncated = true; break; }
      const childPath = join(path, entry.name);
      let childCanonical: string, info: Stats;
      try {
        childCanonical = await canonical(state, childPath);
        info = await stat(childCanonical);
      } catch { assertCurrent(state); continue; }
      if (!info.isDirectory() && !info.isFile()) continue;
      entries.push({ path: childPath, name: entry.name, kind: info.isDirectory() ? "directory" : "file", modifiedAt: info.mtimeMs,
        ...(info.isFile() ? { size: info.size, mimeType: mimeType(childPath), reference: issueReference(state, childPath, childCanonical) } : {}) });
    }
    assertCurrent(state);
    entries.sort((left, right) => Number(right.kind === "directory") - Number(left.kind === "directory") || left.name.localeCompare(right.name, undefined, { numeric: true }));
    return { rootPath: state.root.path, path, parentPath: path === state.root.path ? null : dirname(path), entries, ...(truncated ? { truncated: true } : {}) };
  }

  async function readText(input: WorkspacePathRequest): Promise<WorkspaceTextResult> {
    const args = record(input), state = current(rootId(args.rootId));
    return text(state, requestedPath(args.path), WORKSPACE_TEXT_LIMIT);
  }

  async function readBytes(input: WorkspaceBytesRequest): Promise<WorkspaceBytesResult> {
    const args = record(input), state = current(rootId(args.rootId));
    const source = await file(state, requestedPath(args.path));
    try {
      const limit = byteLimit(args.maxBytes);
      if (source.size > limit) { assertCurrent(state); return { kind: "too-large", size: source.size }; }
      const bytes = await readBounded(source.handle, source.size);
      assertCurrent(state);
      return { kind: "bytes", bytes: new Uint8Array(bytes) };
    } finally { await source.handle.close(); }
  }

  async function resolveMedia(input: WorkspacePathRequest): Promise<WorkspaceMedia | null> {
    const args = record(input), state = current(rootId(args.rootId)), path = requestedPath(args.path);
    const mime = mimeType(path), kind = mime.split("/")[0];
    if (kind !== "image" && kind !== "video" && kind !== "audio") { await canonical(state, path); return null; }
    const result = await readBytes({ rootId: state.root.id, path });
    assertCurrent(state);
    if (result.kind !== "bytes") return null;
    const src = `data:${mime};base64,${Buffer.from(result.bytes).toString("base64")}`;
    return kind === "image" ? { kind, dataUrl: src, width: null, height: null } : kind === "video" ? { kind, src, width: null, height: null } : { kind, src };
  }

  async function resolveReference(input: { readonly reference: string }): Promise<WorkspaceFileReference> {
    const args = record(input), owner = account(), state = selected.get(owner);
    if (typeof args.reference !== "string" || !args.reference.startsWith("workspace-file:") || args.reference.length > 200 || state == null) throw new Error("This workspace file reference is unavailable. Select the folder again.");
    const issued = state.references.get(args.reference);
    if (issued == null) throw new Error("This file reference does not belong to the current account and workspace folder.");
    const preview = await text(state, issued.path, WORKSPACE_REFERENCE_TEXT_LIMIT, issued.canonicalPath);
    assertCurrent(state);
    return { reference: issued.reference, rootId: state.root.id, path: issued.path, label: basename(issued.path), mimeType: mimeType(issued.path), size: preview.bytes, kind: preview.kind,
      ...(preview.kind === "text" ? { text: preview.text, truncated: preview.truncated } : {}) };
  }

  async function dispatch(action: string, input?: unknown): Promise<unknown> {
    switch (action) {
      case "getRoot": return getRoot();
      case "pickRoot": return pickRoot();
      case "listDirectory": return listDirectory(input as WorkspaceListRequest);
      case "readText": return readText(input as WorkspacePathRequest);
      case "readBytes": return readBytes(input as WorkspaceBytesRequest);
      case "resolveMedia": return resolveMedia(input as WorkspacePathRequest);
      case "resolveReference": return resolveReference(input as { readonly reference: string });
      default: throw new Error("Unknown workspace file action.");
    }
  }

  return { getRoot, pickRoot, listDirectory, readText, readBytes, resolveMedia, resolveReference, dispatch };
}
