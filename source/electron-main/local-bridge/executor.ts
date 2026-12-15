import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readdir, rename, rm, rmdir, unlink } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { applyPatch, parsePatch } from "diff";
import type { LocalBridgeEnvelope } from "@praxa/sdk/contracts";
import { checkAborted, fail, localRelativePath, localRoot, openLocalFile, resolveLocalPath } from "./path-policy.js";
import type { LocalBridgeRoot, LocalResolvedPath } from "./path-policy.js";
import type { LocalBridgeIOSAdapter } from "./ios-executor.js";
export { LocalBridgeExecutionError } from "./path-policy.js";
export type { LocalBridgeRoot } from "./path-policy.js";

export interface LocalBridgeBrowserAdapter { execute(action: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> }
export interface LocalBridgeWakeAdapter { execute(args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> }
export interface LocalBridgeExecutionOptions {
  readonly roots: readonly LocalBridgeRoot[];
  readonly stateDir: string;
  readonly browser?: LocalBridgeBrowserAdapter;
  readonly wake?: LocalBridgeWakeAdapter;
  readonly ios?: LocalBridgeIOSAdapter;
  readonly signal?: AbortSignal;
}
const MAX_READ = 1024 * 1024, MAX_WRITE = 8 * 1024 * 1024, MAX_FILE = 256 * 1024 * 1024;
const MAX_PROJECT = 1024 * 1024 * 1024, MAX_FILES = 2000;
const locks = new Map<string, Promise<void>>();
async function serialized<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>(resolve => { release = resolve; });
  locks.set(key, next);
  await previous;
  try { return await work(); } finally { release(); if (locks.get(key) === next) locks.delete(key); }
}
function integer(value: unknown, fallback: number, max: number, min = 0): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) fail("invalid_argument", "A local operation size or offset is invalid.");
  return value as number;
}
function sha(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) fail("invalid_argument", "Supply the exact SHA-256 hash observed for the file.");
  return value;
}
function bytes(value: unknown, limit: number): Buffer {
  if (typeof value !== "string" || value.length > Math.ceil(limit / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) fail("invalid_argument", "File content must be canonical base64 within the size limit.");
  const decoded = Buffer.from(value, "base64");
  if (decoded.length > limit || decoded.toString("base64") !== value) fail("size_limit", "The local file payload exceeds its size limit.");
  return decoded;
}
async function digest(handle: FileHandle, signal?: AbortSignal): Promise<{ sha256: string; size: number }> {
  const before = await handle.stat();
  if (!before.isFile() || before.nlink !== 1) fail("unsafe_path", "Only an unlinked regular file is permitted.");
  if (before.size > MAX_FILE) fail("size_limit", "This file exceeds the 256 MiB local bridge limit.");
  const hash = createHash("sha256"), buffer = Buffer.alloc(64 * 1024);
  let offset = 0;
  while (offset < before.size) {
    checkAborted(signal);
    const read = await handle.read(buffer, 0, Math.min(buffer.length, before.size - offset), offset);
    if (!read.bytesRead) fail("conflict", "The file changed while reading it.");
    hash.update(buffer.subarray(0, read.bytesRead)); offset += read.bytesRead;
  }
  const after = await handle.stat();
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || after.nlink !== 1) fail("conflict", "The file changed while reading it.");
  return { sha256: hash.digest("hex"), size: before.size };
}
async function hashPath(target: LocalResolvedPath, signal?: AbortSignal) {
  const handle = await openLocalFile(target);
  try { return await digest(handle, signal); } finally { await handle.close(); }
}
async function syncDirectory(directory: string): Promise<void> {
  let handle;
  try { handle = await open(directory, constants.O_RDONLY); await handle.sync(); }
  catch (error) { if (!["EINVAL", "ENOTSUP", "EISDIR", "EPERM", "EBADF"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error; }
  finally { await handle?.close(); }
}
async function atomicFile(target: LocalResolvedPath, data: Buffer, expected: unknown, signal?: AbortSignal): Promise<unknown> {
  checkAborted(signal);
  await resolveLocalPath(target.root, target.relative, { createParents: true, allowMissingLeaf: true });
  let old;
  try { old = await lstat(target.absolute); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  if (old && expected === undefined) fail("conflict", "The file already exists. Read it and supply expectedSha256 before replacing it.");
  if (expected !== undefined) {
    sha(expected);
    if (!old || (await hashPath(target, signal)).sha256 !== expected) fail("conflict", "The file changed since it was read.");
  }
  const temporary = path.join(path.dirname(target.absolute), `.praxa-local-bridge-write-${randomUUID()}`);
  let effect = false;
  try {
    const handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), old ? old.mode & 0o777 : 0o600);
    try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
    checkAborted(signal);
    await resolveLocalPath(target.root, target.relative, { allowMissingLeaf: true });
    if (old) {
      const current = await lstat(target.absolute);
      if (current.ino !== old.ino || current.dev !== old.dev || (await hashPath(target, signal)).sha256 !== expected) fail("conflict", "The file changed before the replacement was committed.");
      await rename(temporary, target.absolute); effect = true;
    } else { await link(temporary, target.absolute); effect = true; await unlink(temporary); }
    await syncDirectory(path.dirname(target.absolute));
    return { path: target.relative, size: data.length, sha256: createHash("sha256").update(data).digest("hex") };
  } catch (error) {
    if (effect) fail("OUTCOME_UNKNOWN", "The file may have been written. Read it before requesting another change.");
    if ((error as NodeJS.ErrnoException).code === "EEXIST") fail("conflict", "A file was created at the destination before the write completed.");
    throw error;
  } finally { await unlink(temporary).catch(() => {}); }
}
interface ManifestFile { path: string; size: number; sha256: string }
function manifestFiles(value: unknown): ManifestFile[] {
  if (!Array.isArray(value) || value.length > MAX_FILES) fail("size_limit", "A project transfer supports at most 2,000 files.");
  const result: ManifestFile[] = [], names = new Set<string>(); let total = 0;
  for (const entry of value) {
    if (!entry || typeof entry !== "object") fail("invalid_argument", "A project file manifest is invalid.");
    const file = entry as Record<string, unknown>, relative = localRelativePath(file.path);
    const folded = relative.toLowerCase();
    if (names.has(folded) || [...names].some(name => name.startsWith(`${folded}/`) || folded.startsWith(`${name}/`))) fail("invalid_argument", "Project manifest paths overlap or differ only in case.");
    names.add(folded);
    const size = integer(file.size, -1, MAX_FILE); if (size < 0) fail("invalid_argument", "A project file size is required.");
    total += size; if (total > MAX_PROJECT) fail("size_limit", "The project exceeds the 1 GiB local bridge limit.");
    result.push({ path: relative, size, sha256: sha(file.sha256) });
  }
  return result.sort((a, b) => a.path.localeCompare(b.path));
}
async function collectManifest(directory: string, signal?: AbortSignal, ignoreInternal = true): Promise<ManifestFile[]> {
  const files: ManifestFile[] = []; let total = 0;
  async function visit(relative: string): Promise<void> {
    checkAborted(signal);
    const target = await resolveLocalPath(directory, relative);
    for (const entry of await readdir(target.absolute, { withFileTypes: true })) {
      if (ignoreInternal && entry.name.startsWith(".praxa-local-bridge-")) continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      const checked = await resolveLocalPath(directory, child), info = await lstat(checked.absolute);
      if (info.isDirectory()) await visit(child);
      else {
        if (files.length >= MAX_FILES) fail("size_limit", "This project contains more than 2,000 files.");
        const hashed = await hashPath(checked, signal); total += hashed.size;
        if (total > MAX_PROJECT) fail("size_limit", "The project exceeds the 1 GiB local bridge limit.");
        files.push({ path: child, size: hashed.size, sha256: hashed.sha256 });
      }
    }
  }
  await visit(""); return files.sort((a, b) => a.path.localeCompare(b.path));
}
interface Transfer {
  version: 1; rootId: string; root: string; target: string; transferId: string; stage: string;
  files: ManifestFile[]; state: "uploading" | "committing" | "completed"; stageDevice: number; stageInode: number;
}
function transferId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,96}$/.test(value)) fail("invalid_argument", "A project transfer identifier is invalid.");
  return value;
}
async function stateLocation(stateDir: string, id: string): Promise<string> {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const info = await lstat(stateDir);
  if (!info.isDirectory() || info.isSymbolicLink()) fail("unsafe_path", "The local bridge state directory is invalid.");
  return path.join(stateDir, `transfer-${id}.json`);
}
async function saveTransfer(location: string, transfer: Transfer): Promise<void> {
  const temporary = `${location}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, "wx", 0o600);
    try { await file.writeFile(JSON.stringify(transfer)); await file.sync(); } finally { await file.close(); }
    await rename(temporary, location); await syncDirectory(path.dirname(location));
  } finally { await unlink(temporary).catch(() => {}); }
}
async function loadTransfer(location: string, rootId: string, root: string, id: string): Promise<Transfer> {
  const info = await lstat(location);
  if (!info.isFile() || info.nlink !== 1 || info.size > 1024 * 1024) fail("unsafe_path", "The project transfer record is invalid.");
  const handle = await open(location, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let record;
  try { record = JSON.parse(await handle.readFile("utf8")) as Transfer; } finally { await handle.close(); }
  if (record.version !== 1 || record.rootId !== rootId || record.root !== root || record.transferId !== id || !["uploading", "committing", "completed"].includes(record.state)) fail("root_denied", "The project transfer belongs to another folder.");
  record.target = localRelativePath(record.target);
  if (typeof record.stage !== "string" || !/^\.praxa-local-bridge-transfer-[a-f0-9-]{36}$/.test(record.stage)) fail("unsafe_path", "The project staging location is invalid.");
  record.files = manifestFiles(record.files);
  return record;
}
async function projectAction(action: string, args: Record<string, unknown>, options: LocalBridgeExecutionOptions): Promise<unknown> {
  const { canonical, root } = await localRoot(options.roots, args.rootId);
  if (action === "projects.manifest") {
    const relative = localRelativePath(args.path ?? "", true), target = await resolveLocalPath(canonical, relative);
    const info = await lstat(target.absolute); if (!info.isDirectory()) fail("invalid_path", "Select a project directory.");
    const files = await collectManifest(target.absolute, options.signal);
    return { rootId: root.id, path: relative, files, totalBytes: files.reduce((sum, file) => sum + file.size, 0) };
  }
  const id = transferId(args.transferId), location = await stateLocation(options.stateDir, id);
  return serialized(location, async () => {
    checkAborted(options.signal);
    if (action === "projects.stage") {
      const target = localRelativePath(args.path), files = manifestFiles(args.files);
      try {
        const previous = await loadTransfer(location, root.id, canonical, id);
        if (previous.target !== target || JSON.stringify(previous.files) !== JSON.stringify(files)) fail("conflict", "This transfer identifier is already bound to another project.");
        return { transferId: id, state: previous.state, files: previous.files.length };
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      const resolved = await resolveLocalPath(canonical, target, { createParents: true, allowMissingLeaf: true });
      try { await lstat(resolved.absolute); fail("conflict", "The project destination already exists."); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      const stage = `.praxa-local-bridge-transfer-${randomUUID()}`, directory = path.join(path.dirname(resolved.absolute), stage);
      await mkdir(directory, { mode: 0o700 });
      try {
        for (const file of files) {
          const destination = await resolveLocalPath(directory, file.path, { createParents: true, allowMissingLeaf: true });
          const handle = await open(destination.absolute, "wx", 0o600); await handle.close();
        }
        const info = await lstat(directory);
        await saveTransfer(location, { version: 1, rootId: root.id, root: canonical, target, transferId: id, stage, files, state: "uploading", stageDevice: info.dev, stageInode: info.ino });
      } catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
      return { transferId: id, state: "uploading", files: files.length };
    }
    const record = await loadTransfer(location, root.id, canonical, id), target = await resolveLocalPath(canonical, record.target, { allowMissingLeaf: true });
    const directory = path.join(path.dirname(target.absolute), record.stage);
    if (action === "projects.commit") {
      let destination;
      try { destination = await lstat(target.absolute); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
      if (destination) {
        if (record.state !== "uploading" && destination.isDirectory() && !destination.isSymbolicLink() && destination.dev === record.stageDevice && destination.ino === record.stageInode) {
          if (JSON.stringify(await collectManifest(target.absolute, options.signal, false)) !== JSON.stringify(record.files)) fail("conflict", "The committed project changed before reconciliation.");
          record.state = "completed"; await saveTransfer(location, record);
          return { transferId: id, state: "completed", rootId: root.id, path: record.target, files: record.files.length };
        }
        fail("conflict", "The project destination already exists.");
      }
      const stageInfo = await lstat(directory);
      if (!stageInfo.isDirectory() || stageInfo.isSymbolicLink() || stageInfo.dev !== record.stageDevice || stageInfo.ino !== record.stageInode) fail("unsafe_path", "The project staging directory changed.");
      if (JSON.stringify(await collectManifest(directory, options.signal, false)) !== JSON.stringify(record.files)) fail("conflict", "Project upload is incomplete or its content does not match the manifest.");
      checkAborted(options.signal);
      record.state = "committing"; await saveTransfer(location, record);
      let reserved;
      try { await mkdir(target.absolute, { mode: 0o700 }); reserved = await lstat(target.absolute); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") fail("conflict", "The project destination was created before commit."); throw error; }
      let effect = false;
      try {
        await resolveLocalPath(canonical, record.target);
        await rename(directory, target.absolute); effect = true;
        await syncDirectory(path.dirname(target.absolute));
        record.state = "completed"; await saveTransfer(location, record);
      } catch (error) {
        if (effect) fail("OUTCOME_UNKNOWN", "The project may have been committed. Reconcile this transfer before retrying.");
        const current = await lstat(target.absolute).catch(() => undefined);
        if (current?.dev === reserved.dev && current.ino === reserved.ino) await rmdir(target.absolute).catch(() => {});
        throw error;
      }
      return { transferId: id, state: "completed", rootId: root.id, path: record.target, files: record.files.length };
    }
    if (action !== "projects.chunk") fail("unsupported_action", "The local project operation is unsupported.");
    if (record.state !== "uploading") fail("conflict", "This project transfer no longer accepts chunks.");
    const relative = localRelativePath(args.path), expected = record.files.find(file => file.path === relative);
    if (!expected) fail("invalid_path", "The file is not in this project manifest.");
    const content = bytes(args.contentBase64, MAX_READ), offset = integer(args.offset, -1, MAX_FILE);
    if (offset < 0 || offset + content.length > expected.size) fail("invalid_argument", "A project chunk exceeds the declared file.");
    const stageInfo = await lstat(directory);
    if (stageInfo.dev !== record.stageDevice || stageInfo.ino !== record.stageInode || stageInfo.isSymbolicLink()) fail("unsafe_path", "The project staging directory changed.");
    const file = await openLocalFile(await resolveLocalPath(directory, relative), true);
    let effect = false;
    try {
      const size = (await file.stat()).size;
      if (offset < size && offset + content.length <= size) {
        const previous = Buffer.alloc(content.length); const read = await file.read(previous, 0, previous.length, offset);
        if (read.bytesRead !== content.length || !previous.equals(content)) fail("conflict", "A repeated project chunk has different content.");
        return { transferId: id, path: relative, receivedBytes: size, duplicate: true };
      }
      if (offset !== size) fail("conflict", "Project chunks must be contiguous; resume at receivedBytes.");
      checkAborted(options.signal);
      let written = 0;
      while (written < content.length) { effect = true; const part = await file.write(content, written, content.length - written, offset + written); if (!part.bytesWritten) fail("OUTCOME_UNKNOWN", "A project chunk write was interrupted. Inspect the transfer before retrying."); written += part.bytesWritten; }
      await file.sync();
      return { transferId: id, path: relative, receivedBytes: offset + written, duplicate: false };
    } catch (error) {
      if (effect) fail("OUTCOME_UNKNOWN", "A project chunk may have been partially stored. Reconcile the transfer before retrying.");
      throw error;
    } finally { await file.close(); }
  });
}
async function runCommand(args: Record<string, unknown>, options: LocalBridgeExecutionOptions): Promise<unknown> {
  const { canonical } = await localRoot(options.roots, args.rootId);
  if (typeof args.command !== "string" || !args.command.trim() || args.command.length > 65536 || args.command.includes("\0")) fail("invalid_argument", "Supply a shell command.");
  const timeoutMs = integer(args.timeoutMs, 30_000, 300_000, 1), limit = integer(args.maxOutputBytes, 256 * 1024, MAX_READ, 1);
  checkAborted(options.signal);
  // A shell grant authorizes the user's whole OS session. cwd is an initial
  // directory, not a filesystem security boundary; the helper admits that grant.
  return new Promise((resolve, reject) => {
    const child = spawn(args.command as string, { cwd: canonical, shell: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const stdout: Buffer[] = [], stderr: Buffer[] = []; let count = 0, truncated = false, timedOut = false, cancelled = false, settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    function terminate() {
      if (settled || !child.pid) return;
      const signalChild = (signal: NodeJS.Signals) => { try { if (process.platform === "win32") child.kill(signal); else process.kill(-child.pid!, signal); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") child.kill(signal); } };
      signalChild("SIGTERM");
      killTimer ??= setTimeout(() => { if (!settled) signalChild("SIGKILL"); }, 1_000); killTimer.unref();
    }
    const abort = () => { cancelled = true; terminate(); };
    const timer = setTimeout(() => { timedOut = true; terminate(); }, timeoutMs); timer.unref();
    options.signal?.addEventListener("abort", abort, { once: true });
    const collect = (target: Buffer[]) => (chunk: Buffer) => { const remaining = limit - count; if (chunk.length > remaining) truncated = true; if (remaining > 0) { const bounded = chunk.subarray(0, remaining); target.push(bounded); count += bounded.length; } };
    child.stdout!.on("data", collect(stdout)); child.stderr!.on("data", collect(stderr));
    function cleanup() { settled = true; clearTimeout(timer); if (killTimer) clearTimeout(killTimer); options.signal?.removeEventListener("abort", abort); }
    child.on("error", error => { cleanup(); reject(error); });
    child.on("close", (exitCode, signal) => { cleanup(); resolve({ exitCode, signal, stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8"), truncated, timedOut, cancelled, scope: "user_session" }); });
    if (options.signal?.aborted) abort();
  });
}

export async function executeLocalBridgeAction(envelope: LocalBridgeEnvelope, options: LocalBridgeExecutionOptions): Promise<unknown> {
  checkAborted(options.signal);
  const action: string = envelope.action, args = envelope.arguments as Record<string, unknown>;
  if (action.startsWith("device.")) { if (!options.ios) fail("capability_unavailable", "No paired iPhone is configured."); return options.ios.execute(envelope, options.signal); }
  if (action === "status") return { state: "online", roots: options.roots.map(({ id, label }) => ({ id, label })), canExecuteWhileAsleep: false, browserAvailable: Boolean(options.browser), wakeAvailable: Boolean(options.wake) };
  if (action.startsWith("browser.")) { if (!options.browser) fail("capability_unavailable", "Local browser access is not enabled."); return options.browser.execute(action, args, options.signal); }
  if (action === "wake") { if (!options.wake) fail("capability_unavailable", "No local wake relay is configured."); return options.wake.execute(args, options.signal); }
  if (typeof args.rootId !== "string" || !envelope.grant.rootIds?.includes(args.rootId)) fail("root_denied", "This task did not grant access to the selected local folder.");
  if (action === "commands.run") return runCommand(args, options);
  if (action.startsWith("projects.")) return projectAction(action, args, options);
  const { canonical, root } = await localRoot(options.roots, args.rootId);
  const relative = localRelativePath(args.path ?? "", action === "files.list");
  const target = await resolveLocalPath(canonical, relative, { createParents: action === "files.write", allowMissingLeaf: action === "files.write" });
  if (action === "files.list") {
    const limit = integer(args.limit, 200, 1000, 1), entries = await readdir(target.absolute, { withFileTypes: true }), result = [];
    for (const entry of entries.filter(item => !item.name.startsWith(".praxa-local-bridge-")).sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit)) {
      const info = await lstat(path.join(target.absolute, entry.name));
      result.push({ name: entry.name, type: info.isSymbolicLink() || (info.isFile() && info.nlink !== 1) ? "blocked_link" : info.isDirectory() ? "directory" : info.isFile() ? "file" : "blocked_special", size: info.size });
    }
    return { rootId: root.id, path: relative, entries: result, truncated: entries.length > limit };
  }
  if (action === "files.read") {
    const offset = integer(args.offset, 0, MAX_FILE), limit = integer(args.limit, MAX_READ, MAX_READ, 1), file = await openLocalFile(target);
    try {
      const hashed = await digest(file, options.signal); if (offset > hashed.size) fail("invalid_argument", "The read offset exceeds the file size.");
      const data = Buffer.alloc(Math.min(limit, hashed.size - offset)); const read = await file.read(data, 0, data.length, offset);
      return { rootId: root.id, path: relative, ...hashed, offset, contentBase64: data.subarray(0, read.bytesRead).toString("base64"), eof: offset + read.bytesRead >= hashed.size };
    } finally { await file.close(); }
  }
  if (action === "files.write") return serialized(target.absolute, () => atomicFile(target, bytes(args.contentBase64, MAX_WRITE), args.expectedSha256, options.signal));
  if (action === "files.apply_patch") return serialized(target.absolute, async () => {
    sha(args.expectedSha256);
    if (typeof args.patch !== "string" || Buffer.byteLength(args.patch) > MAX_WRITE) fail("invalid_argument", "Supply a bounded unified diff for one file.");
    const parsed = parsePatch(args.patch);
    if (parsed.length !== 1 || !parsed[0]!.hunks.length) fail("invalid_argument", "A local patch must modify exactly one file.");
    const file = await openLocalFile(target);
    let data: Buffer;
    try { const hashed = await digest(file, options.signal); if (hashed.size > MAX_WRITE) fail("size_limit", "This file exceeds the patch limit."); if (hashed.sha256 !== args.expectedSha256) fail("conflict", "The file changed since it was read."); data = await file.readFile(); }
    finally { await file.close(); }
    const original = data.toString("utf8"); if (!Buffer.from(original).equals(data)) fail("invalid_argument", "Unified patches require a UTF-8 text file.");
    const result = applyPatch(original, parsed[0]!, { fuzzFactor: 0 });
    if (result === false) fail("conflict", "The patch does not match the current file.");
    const content = Buffer.from(result); if (content.length > MAX_WRITE) fail("size_limit", "The patched file exceeds its size limit.");
    return atomicFile(target, content, args.expectedSha256, options.signal);
  });
  fail("unsupported_action", "The local operation is unsupported.");
}
