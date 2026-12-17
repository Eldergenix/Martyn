import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { SecurityTarget } from "../../../shared/security.js";
import { guardedFetch, pageText, readLimited } from "../monitors.js";
import { safeRelative } from "./patch.js";

/** Read access to one target, pinned to one revision for repositories. */
export type Reader = {
  revision?: string;
  /** Files, or for a web app the pages it links to on its own origin. */
  list(): Promise<string[]>;
  /** Text of a file or page. Throws a message the model can act on. */
  read(path: string): Promise<string>;
};

export const fileLimit = 512 * 1024;
const listLimit = 5000;
const ignored = new Set([".git", "node_modules", ".build", "dist", "build", ".next", ".cache", "__pycache__", ".venv", "venv",
  "target", "coverage", ".turbo", ".gradle", "Pods", "vendor", ".idea", ".vscode"]);
const binary = /\.(png|jpe?g|gif|webp|ico|icns|bmp|tiff?|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|so|dylib|dll|exe|bin|o|a|wasm|woff2?|ttf|otf|eot|mp[34]|mov|avi|webm|wav|flac|ogg|psd|sketch|fig|sqlite|db|pyc|node)$/i;

export function textPath(path: string) {
  return !binary.test(path);
}

function decode(bytes: Uint8Array, path: string) {
  if (bytes.subarray(0, 8000).includes(0)) throw new Error(path + " is a binary file.");
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function folderReader(root: string): Reader {
  let base: Promise<string> | undefined;
  const home = () => base ??= realpath(root).catch(() => { throw new Error("The folder " + root + " no longer exists."); });
  return {
    async list() {
      const top = await home();
      const files: string[] = [];
      const queue = [top];
      while (queue.length && files.length < listLimit) {
        const folder = queue.shift()!;
        let entries;
        try { entries = await readdir(folder, { withFileTypes: true }); } catch { continue; }
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
          // Never follow symbolic links: they can point outside the folder the user chose.
          if (entry.isSymbolicLink()) continue;
          const full = join(folder, entry.name);
          if (entry.isDirectory()) { if (!ignored.has(entry.name)) queue.push(full); continue; }
          if (entry.isFile()) files.push(relative(top, full).split(sep).join("/"));
          if (files.length >= listLimit) break;
        }
      }
      return files;
    },
    async read(path) {
      const top = await home();
      const name = safeRelative(path);
      const full = join(top, ...name.split("/"));
      const info = await lstat(full).catch(() => undefined);
      if (!info || !info.isFile()) throw new Error(name + " doesn't exist in the folder, or isn't a regular file.");
      // The parent folders may be links even when the file isn't.
      const real = await realpath(full);
      if (real !== top && !real.startsWith(top + sep)) throw new Error(name + " is outside the folder.");
      if ((await stat(real)).size > fileLimit) throw new Error(name + " is larger than 512 KB.");
      return decode(await readFile(real), name);
    },
  };
}

/** One request: stops with the scan, or after 30 seconds. */
const request = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(30_000)]);

async function fetchText(url: string, accept: string, signal: AbortSignal, limit = fileLimit) {
  const res = await fetch(url, { headers: { Accept: accept, "User-Agent": "Nullwright-Security" }, credentials: "omit", redirect: "follow", signal: request(signal) });
  if (res.status === 403 || res.status === 429) throw new Error("The host's rate limit was reached. Try again later.");
  if (res.status === 404) throw new Error("Not found. Check the repository name, branch and path; only public repositories can be read.");
  if (!res.ok) throw new Error("The host answered " + res.status + ".");
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error("The response is larger than " + Math.round(limit / 1024) + " KB."); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out;
}

const json = async (url: string, signal: AbortSignal, limit = 8 * 1024 * 1024) =>
  JSON.parse(new TextDecoder().decode(await fetchText(url, "application/json", signal, limit))) as unknown;

type Cache = Map<string, string>;
const cacheLimit = 40 * 1024 * 1024;

function cached(cache: Cache, path: string, load: () => Promise<string>) {
  const hit = cache.get(path);
  if (hit !== undefined) return Promise.resolve(hit);
  return load().then(text => {
    let total = 0;
    for (const value of cache.values()) total += value.length;
    if (total + text.length < cacheLimit) cache.set(path, text);
    return text;
  });
}

async function githubReader(target: SecurityTarget, signal: AbortSignal): Promise<Reader> {
  const repo = target.target;
  const base = "https://api.github.com/repos/" + repo;
  // Pin one commit so a scan never mixes revisions.
  const commit = await json(base + "/commits/" + encodeURIComponent(target.ref || "HEAD"), signal) as { sha?: unknown };
  const sha = typeof commit.sha === "string" && /^[a-f0-9]{40}$/.test(commit.sha) ? commit.sha : "";
  if (!sha) throw new Error("GitHub did not return a commit for " + repo + ".");
  let files: { path: string; size: number }[] | undefined;
  const cache: Cache = new Map();
  return {
    revision: sha,
    async list() {
      if (!files) {
        const tree = await json(base + "/git/trees/" + sha + "?recursive=1", signal) as { tree?: { path?: unknown; type?: unknown; size?: unknown }[] };
        if (!Array.isArray(tree.tree)) throw new Error("GitHub did not return a file list.");
        files = tree.tree.filter(e => e.type === "blob" && typeof e.path === "string" && !e.path.split("/").some(p => ignored.has(p)))
          .map(e => ({ path: e.path as string, size: Number(e.size) || 0 })).slice(0, listLimit);
      }
      return files.map(f => f.path);
    },
    async read(path) {
      const name = safeRelative(path);
      const known = files?.find(f => f.path === name);
      if (known && known.size > fileLimit) throw new Error(name + " is larger than 512 KB.");
      return cached(cache, name, async () => decode(await fetchText("https://raw.githubusercontent.com/" + repo + "/" + sha + "/" +
        name.split("/").map(encodeURIComponent).join("/"), "*/*", signal), name));
    },
  };
}

async function gitlabReader(target: SecurityTarget, signal: AbortSignal): Promise<Reader> {
  const base = "https://gitlab.com/api/v4/projects/" + encodeURIComponent(target.target);
  let ref = target.ref;
  if (!ref) {
    const project = await json(base, signal) as { default_branch?: unknown };
    ref = typeof project.default_branch === "string" ? project.default_branch : "";
    if (!ref) throw new Error("GitLab did not return a default branch. The project may be empty or private.");
  }
  const commit = await json(base + "/repository/commits/" + encodeURIComponent(ref), signal) as { id?: unknown };
  const sha = typeof commit.id === "string" && /^[a-f0-9]{40}$/.test(commit.id) ? commit.id : "";
  if (!sha) throw new Error("GitLab did not return a commit for " + target.target + ".");
  let files: string[] | undefined;
  const cache: Cache = new Map();
  return {
    revision: sha,
    async list() {
      if (!files) {
        files = [];
        for (let page = 1; page <= 50 && files.length < listLimit; page++) {
          const items = await json(base + "/repository/tree?recursive=true&per_page=100&page=" + page + "&ref=" + sha, signal);
          if (!Array.isArray(items) || !items.length) break;
          for (const item of items as { path?: unknown; type?: unknown }[])
            if (item.type === "blob" && typeof item.path === "string" && !item.path.split("/").some(p => ignored.has(p))) files.push(item.path);
          if (items.length < 100) break;
        }
      }
      return files;
    },
    async read(path) {
      const name = safeRelative(path);
      return cached(cache, name, async () => decode(await fetchText(base + "/repository/files/" + encodeURIComponent(name) +
        "/raw?ref=" + sha, "*/*", signal), name));
    },
  };
}

/** Same-origin links on a page, as absolute URLs without fragments. */
export function sameOriginLinks(html: string, page: URL, limit = 100) {
  const out = new Set<string>();
  for (const match of html.matchAll(/\b(?:href|src|action)\s*=\s*["']([^"'#][^"']*)["']/gi)) {
    let url: URL;
    try { url = new URL(match[1]!.replace(/&amp;/g, "&"), page); } catch { continue; }
    if (url.origin !== page.origin) continue;
    url.hash = "";
    out.add(url.toString());
    if (out.size >= limit) break;
  }
  return [...out];
}

function webReader(target: SecurityTarget, signal: AbortSignal): Reader {
  const origin = new URL(target.target).origin;
  const cache: Cache = new Map();
  async function get(address: string) {
    let url: URL;
    try { url = new URL(address, target.target); } catch { throw new Error("Give a URL on " + origin + "."); }
    if (url.origin !== origin) throw new Error("Only pages on " + origin + " can be read in this scan.");
    url.hash = "";
    const { response, url: final } = await guardedFetch(url.toString(), target.target, { Accept: "text/html,application/json,*/*;q=0.5" }, request(signal));
    const headers = [...response.headers.entries()].map(([k, v]) => k + ": " + (k === "set-cookie" ? v.replace(/=([^;]{4})[^;]*/g, "=$1…") : v));
    const type = response.headers.get("content-type") ?? "";
    const body = await readLimited(response).catch(err => "[" + (err instanceof Error ? err.message : String(err)) + "]");
    return { status: response.status, final, headers, type, body };
  }
  return {
    async list() {
      const page = await get(target.target);
      return [target.target, ...sameOriginLinks(page.body, page.final).filter(link => link !== target.target)];
    },
    async read(path) {
      return cached(cache, path, async () => {
        const page = await get(path);
        const text = /html/i.test(page.type) ? page.body.slice(0, fileLimit) : pageText(page.body, page.type).slice(0, fileLimit);
        return "HTTP " + page.status + " " + page.final + "\n" + page.headers.join("\n") + "\n\n" + text;
      });
    },
  };
}

export async function openReader(target: SecurityTarget, signal: AbortSignal): Promise<Reader> {
  if (target.kind === "folder") return folderReader(target.target);
  if (target.kind === "github") return githubReader(target, signal);
  if (target.kind === "gitlab") return gitlabReader(target, signal);
  return webReader(target, signal);
}
