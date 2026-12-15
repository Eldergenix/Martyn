import { constants } from "node:fs";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import path from "node:path";

export interface LocalBridgeRoot { readonly id: string; readonly label: string; readonly path: string }

export class LocalBridgeExecutionError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "LocalBridgeExecutionError"; }
}

export function fail(code: string, message: string): never { throw new LocalBridgeExecutionError(code, message); }
export function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) fail("cancelled", "The local operation was cancelled.");
}

export function localRelativePath(value: unknown, allowRoot = false): string {
  if (typeof value !== "string" || value.length > 4096 || /[\x00-\x1f\x7f<>"|?*]/.test(value) || value.includes("\\") || value.includes(":"))
    fail("invalid_path", "Use a relative path inside an approved folder.");
  if (allowRoot && value === "") return "";
  if (!value || path.posix.isAbsolute(value) || value.split("/").some(segment => !segment || segment === "." || segment === ".." || /[ .]$/.test(segment) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(segment) || segment.startsWith(".praxa-local-bridge-")))
    fail("invalid_path", "Path traversal and reserved bridge paths are not permitted.");
  return value;
}

export async function localRoot(roots: readonly LocalBridgeRoot[], rootId: unknown): Promise<{ root: LocalBridgeRoot; canonical: string }> {
  if (typeof rootId !== "string") fail("root_required", "Select an approved local folder.");
  const root = roots.find(item => item.id === rootId);
  if (!root) fail("root_denied", "This local folder is not approved.");
  const info = await lstat(root.path);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("unsafe_path", "An approved folder must be a real directory.");
  return { root, canonical: await realpath(root.path) };
}

export interface LocalResolvedPath { readonly root: string; readonly relative: string; readonly absolute: string }

// Every existing component is inspected without following links. File handles also
// use O_NOFOLLOW; a shared file inode is refused to avoid editing outside the grant.
export async function resolveLocalPath(root: string, relative: string, options: { createParents?: boolean; allowMissingLeaf?: boolean } = {}): Promise<LocalResolvedPath> {
  const segments = relative === "" ? [] : localRelativePath(relative).split("/");
  let current = root;
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) fail("unsafe_path", "The approved folder changed.");
  for (let index = 0; index < segments.length; index++) {
    current = path.join(current, segments[index]!);
    const leaf = index === segments.length - 1;
    let info;
    try { info = await lstat(current); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      if (!leaf && options.createParents) {
        try { await mkdir(current, { mode: 0o700 }); } catch (mkdirError) { if ((mkdirError as NodeJS.ErrnoException).code !== "EEXIST") throw mkdirError; }
        info = await lstat(current);
      } else if (leaf && options.allowMissingLeaf) return { root, relative, absolute: current };
      else throw error;
    }
    if (info.isSymbolicLink() || (info.isFile() && info.nlink !== 1)) fail("unsafe_path", "Symbolic links and shared file links are not permitted.");
    if ((!leaf && !info.isDirectory()) || (leaf && !info.isDirectory() && !info.isFile())) fail("unsafe_path", "Only regular files and directories are permitted.");
  }
  return { root, relative, absolute: current };
}

export async function openLocalFile(target: LocalResolvedPath, writable = false) {
  await resolveLocalPath(target.root, target.relative);
  const before = await lstat(target.absolute);
  if (!before.isFile() || before.nlink !== 1) fail("unsafe_path", "Only an unlinked regular file is permitted.");
  const handle = await open(target.absolute, (writable ? constants.O_RDWR : constants.O_RDONLY) | (constants.O_NOFOLLOW ?? 0));
  try {
    const after = await handle.stat();
    if (!after.isFile() || after.nlink !== 1 || before.dev !== after.dev || before.ino !== after.ino) fail("unsafe_path", "The file changed while opening it.");
    await resolveLocalPath(target.root, target.relative);
    return handle;
  } catch (error) { await handle.close(); throw error; }
}
