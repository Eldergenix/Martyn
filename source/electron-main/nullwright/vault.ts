import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, opendir } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import type { VaultDocument, VaultImport } from "../../shared/vault.js";

const maxFile = 512 * 1024;
const maxBytes = 12 * 1024 * 1024;
const maxDocuments = 500;
const maxEntries = 20_000;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const decoder = new TextDecoder("utf-8", { fatal: true });
const skip = (part: string) => !part || part.startsWith(".") || /^(node_modules|vendor|dist|build|coverage|__pycache__)$/i.test(part);
const documentPath = (name: string) => /\.(md|markdown|txt)$/i.test(name) && !name.split("/").some(skip)
  && !/(^|[._ /-])(secrets?|credentials?|passwords?|private[-_ ]?keys?|access[-_ ]?tokens?)([._ /-]|$)/i.test(name);

function batch() {
  const result: VaultImport = { documents: [], skipped: 0, truncated: false };
  let bytes = 0, count = 0;
  function reserve(size: number) {
    if (size < 1 || size > maxFile) { result.skipped++; return false; }
    if (count >= maxDocuments || bytes + size > maxBytes) { result.truncated = true; return false; }
    count++;
    bytes += size;
    return true;
  }
  function add(file: Omit<VaultDocument, "text" | "id">, data: Uint8Array) {
    try {
      const text = decoder.decode(data);
      if (!text.trim() || text.includes("\0") || text.startsWith("version https://git-lfs.github.com/spec/v1")) result.skipped++;
      else result.documents.push({ ...file, text, id: hash(file.library + "/" + file.path) });
    } catch { result.skipped++; }
  }
  return { result, reserve, add };
}

// Only paths returned by the native chooser enter here. Never take a local path over IPC.
export async function readLocalDocuments(paths: string[]) {
  const { result, reserve, add } = batch();
  let visited = 0;
  async function visit(path: string, root: string, depth: number) {
    if (++visited > maxEntries || depth > 32) { result.truncated = true; return; }
    if (skip(basename(path))) return;
    try {
      const stat = await lstat(path);
      if (stat.isDirectory()) {
        for await (const item of await opendir(path)) {
          if (visited >= maxEntries || result.documents.length >= maxDocuments) { result.truncated = true; break; }
          if (item.isSymbolicLink() || !(item.isDirectory() || documentPath(item.name))) { visited++; continue; }
          await visit(join(path, item.name), root || path, depth + 1);
        }
      } else if (stat.isFile()) {
        root ||= dirname(path);
        const name = relative(root, path).split(sep).join("/");
        if (!documentPath(name) || !reserve(stat.size)) return;
        const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        try {
          const content = Buffer.alloc(stat.size);
          const { bytesRead } = await file.read(content);
          if (bytesRead === stat.size && (await file.stat()).size === stat.size) {
            add({ library: hash(root), source: basename(root), path: name }, content);
          } else result.skipped++;
        } finally { await file.close(); }
      }
    } catch { result.skipped++; }
  }
  for (const path of paths) await visit(path, "", 0);
  return result;
}

async function get(url: string, limit: number, accept: string, signal: AbortSignal) {
  const response = await fetch(url, {
    headers: { Accept: accept }, redirect: "error", credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  if (!response.ok || !response.body) throw new Error(
    response.status === 404 ? "No public repository found. Check its URL." :
      [403, 429].includes(response.status) ? "GitHub limited this request. Try again later." : "GitHub could not return the document."
  );
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return Buffer.concat(chunks);
    if ((size += value.byteLength) > limit) {
      await reader.cancel();
      throw new Error("This repository is too large to import. Choose a local documentation folder.");
    }
    chunks.push(value);
  }
}

type Entry = { path: string; mode: string; type: string; size: number };

export async function readRepository(input: string) {
  const url = typeof input === "string" && /^https:\/\/github\.com\/([a-z0-9-]+\/[a-z0-9._-]+)\/?$/i.exec(input.trim());
  const repo = (url && url[1]?.replace(/\.git$/i, "")) || "";
  if (!repo || /^\.+$/.test(repo.split("/")[1] ?? "")) throw new Error("Enter a public repository URL like https://github.com/owner/repo.");
  const base = "https://api.github.com/repos/" + repo;
  const signal = AbortSignal.timeout(60_000);
  // Pin the default branch once so moving branches cannot mix revisions within a snapshot.
  const revision = (await get(base + "/commits/HEAD", 128, "application/vnd.github.sha", signal)).toString().trim();
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error("GitHub did not return a revision.");
  const tree = JSON.parse((await get(base + "/git/trees/" + revision + "?recursive=1", 8 * 1024 * 1024, "application/vnd.github+json", signal)).toString());
  if (!Array.isArray(tree.tree)) throw new Error("GitHub did not return a file list.");
  const { result, reserve, add } = batch();
  result.truncated = !!tree.truncated;
  const files = (tree.tree as Entry[]).filter(f => f.type === "blob" && /^100(644|755)$/.test(f.mode) &&
    Number.isSafeInteger(f.size) && typeof f.path === "string" && documentPath(f.path)).slice(0, maxEntries);
  // Prefer the root README and docs directory when the file count limit applies.
  const priority = (path: string) => /^readme\./i.test(path) ? 0 : /^(docs?|wiki)\//i.test(path) ? 1 : 2;
  files.sort((a, b) => priority(a.path) - priority(b.path));
  const queue = files.filter(f => reserve(f.size));
  const library = hash("github:" + repo.toLowerCase());
  let next = 0;
  async function worker() {
    while (next < queue.length && !signal.aborted) {
      const entry = queue[next++]!;
      const path = entry.path.split("/").map(encodeURIComponent).join("/");
      try {
        const data = await get("https://raw.githubusercontent.com/" + repo + "/" + revision + "/" + path, entry.size, "text/plain", signal);
        if (data.byteLength !== entry.size) { result.skipped++; continue; }
        add({ library, source: repo, path: entry.path, url: "https://github.com/" + repo + "/blob/" + revision + "/" + path }, data);
      } catch { result.skipped++; }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  if (next < queue.length) result.truncated = true;
  return result;
}

export async function importVault(repo?: string): Promise<VaultImport> {
  if (repo !== undefined) {
    try { return await readRepository(repo); }
    catch (e) {
      if (e instanceof TypeError || e instanceof SyntaxError || (e instanceof Error && e.name === "TimeoutError")) {
        throw new Error("Could not read the repository. Check GitHub availability and the URL.");
      }
      throw e;
    }
  }
  const { dialog } = require("electron") as typeof import("electron");
  const choice = await dialog.showOpenDialog({
    title: "Import an Obsidian vault or text documents",
    properties: ["openDirectory", "openFile", "multiSelections", "dontAddToRecent"],
    filters: [{ name: "Notes", extensions: ["md", "markdown", "txt"] }],
  });
  return choice.canceled ? { documents: [], skipped: 0, truncated: false, canceled: true } : readLocalDocuments(choice.filePaths);
}
