import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import type { BranchSource, ChatFolder, Commit, ChangedFile } from "../../shared/nullwright.js";

const exec = promisify(execFile);
/** `agents` marks a folder chosen since agents could work in it; older links only browse branches. */
type Location = Pick<ChatFolder, "id" | "path"> & { agents?: boolean };

// Use plumbing commands on committed objects only. Do not consult remote
// sources for missing objects, run checkout filters, or change the index.
async function git(cwd: string, args: string[], maxBuffer = 8 * 1024 * 1024) {
  const { stdout } = await exec("git", ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs", ...args], {
    cwd, maxBuffer, timeout: 8000, windowsHide: true, encoding: "buffer",
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1" },
  });
  return new TextDecoder("utf-8", { fatal: true }).decode(stdout);
}

async function heads(cwd: string) {
  const refs = await git(cwd, ["for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads/"]);
  return refs.split("\n").filter(Boolean);
}

function textPath(path: string) {
  return /\.(md|markdown|txt)$/i.test(path) && !/[\x00-\x1f\\]/.test(path) &&
    path.split("/").every(name => name && !name.startsWith("."));
}

export function chatFolders(userData: string, choose: () => Promise<string | undefined>) {
  const root = join(userData, "chat-folders");
  function record(scope: string) {
    if (typeof scope !== "string" || !/^(project|thread)-[a-f0-9-]{36}$/.test(scope)) throw new Error("Invalid chat folder.");
    return join(root, scope + ".json");
  }
  async function load(scope: string): Promise<Location | undefined> {
    try {
      return JSON.parse(await readFile(record(scope), "utf8"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      throw new Error("Couldn’t load this folder. Choose it again.");
    }
  }
  async function folder(scope: string, action?: "choose" | "forget"): Promise<ChatFolder | undefined> {
    const key = record(scope);
    if (action === "forget") { await rm(key, { force: true }); return; }
    let saved: Location | undefined;
    if (action === "choose") {
      const selected = await choose();
      if (selected) {
        saved = { id: randomUUID(), path: await realpath(selected), agents: true };
        await mkdir(root, { recursive: true, mode: 0o700 });
        await writeFile(key, JSON.stringify(saved), { mode: 0o600 });
      }
    }
    saved ??= await load(scope);
    if (!saved) return;
    const result: ChatFolder = { id: saved.id, path: saved.path, name: basename(saved.path) || saved.path, branches: [], agents: saved.agents === true };
    if (await realpath(saved.path).catch(() => null) !== saved.path)
      return { ...result, agents: false, issue: "Folder unavailable. Choose it again." };
    try {
      result.branches = await heads(saved.path);
      const current = (await git(saved.path, ["branch", "--show-current"])).trim();
      if (current) result.current = current;
      if (!result.branches.length) result.issue = "No local branches with commits";
    } catch (e) {
      const message = (e as Error).message;
      const unsupported = /unknown (?:option|switch)[^\n]*no-lazy-fetch/i.test(message);
      result.issue = unsupported || (e as NodeJS.ErrnoException).code === "ENOENT"
        ? "Local branch browsing requires Git 2.45 or later"
        : /not a git repository/i.test(message) ? "Not a Git repository" : "Couldn’t read local branches";
    }
    return result;
  }

  // The renderer supplies a scope and a relative display name, never an
  // absolute filename, revision expression or blob ID. Exclude symlinks and
  // submodules, even when a branch changed between listing and selecting.
  async function branchFolder(source: BranchSource) {
    const saved = await load(source.scope);
    if (!saved || source.folderId !== saved.id || await realpath(saved.path) !== saved.path ||
        !(await heads(saved.path)).includes(source.branch)) throw new Error("Folder or branch changed. Refresh the list.");
    return saved.path;
  }
  async function entries(source: BranchSource, path?: string) {
    const cwd = await branchFolder(source);
    const tree = await git(cwd, ["ls-tree", "-r", "-z", "refs/heads/" + source.branch, "--", path ?? "."]);
    const files = new Map<string, string>();
    for (const line of tree.split("\0")) {
      const item = /^100(?:644|755) blob ([a-f0-9]{40,64})\t(.+)$/.exec(line);
      if (item && textPath(item[2]!)) files.set(item[2]!, item[1]!);
    }
    return { cwd, files };
  }
  return {
    folder,
    /** The folder a chat's agents work in, or undefined when none is chosen or it moved. */
    async grant(scope: string) {
      const saved = await load(scope);
      if (saved?.agents && await realpath(saved.path).catch(() => null) === saved.path) return saved;
    },
    async path(scope: string): Promise<string | undefined> {
      const saved = await load(scope).catch(() => undefined);
      if (!saved || saved.agents !== true) return;
      return await realpath(saved.path).catch(() => null) === saved.path ? saved.path : undefined;
    },
    async commits(source: BranchSource): Promise<Commit[]> {
      const cwd = await branchFolder(source);
      const log = await git(cwd, ["log", "-10", "--no-ext-diff", "--no-textconv", "--no-show-signature",
        "--relative", "--no-renames", "--diff-merges=first-parent", "--numstat", "-z", "--format=%x00%H%x00%ct%x00%s",
        "refs/heads/" + source.branch, "--", "."]);
      const fields = log.split("\0");
      const commits: Commit[] = [];
      for (let i = 0; i < fields.length - 1;) {
        const separator = fields[i++], sha = fields[i++], date = Number(fields[i++]) * 1000, title = fields[i++];
        if (separator !== "" || !sha || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) ||
            !Number.isFinite(date) || title === undefined) throw new Error("Invalid Git history.");
        const files: ChangedFile[] = [];
        while (fields[i]) {
          const stat = /^\n?(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(fields[i++]!);
          if (!stat?.[3]) throw new Error("Invalid Git change counts.");
          files.push({ path: stat[3], added: Number(stat[1]) || 0, removed: Number(stat[2]) || 0, binary: stat[1] === "-" });
        }
        commits.push({ sha, title, date, files });
      }
      return commits;
    },
    async files(source: BranchSource) {
      return Array.from((await entries(source)).files.keys());
    },
    async file(source: BranchSource, path: string) {
      if (typeof path !== "string" || !textPath(path)) throw new Error("Choose a Markdown or text file.");
      const { cwd, files } = await entries(source, path);
      const oid = files.get(path);
      if (!oid) throw new Error("File unavailable. Refresh the list.");
      const text = await git(cwd, ["cat-file", "blob", oid], 48000);
      if (text.includes("\0")) throw new Error("Choose a plain text file.");
      return text;
    },
  };
}
