import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { list as listArchive } from "tar";
import yaml from "js-yaml";
import { librarySources, type LibraryCatalog, type LibraryItem, type LibraryPlugin, type LibrarySource } from "../../shared/agentLibrary.js";
import type { Confirm } from "./agentTools.js";
import { githubRevision, lookupSkill, parseSkillSource, skillDocument, skillName as safeName, skillPath, type SkillSource } from "./skillSource.js";

const official = "anthropics/claude-plugins-official";
// This workspace can seed a fresh development profile offline. Ignore any other archive.
const localDigests: Record<LibrarySource, string> = {
  "anthropics/skills": "40077dda3cc7ae42ca91aaff37c6b288f665666c8a5975fd850f0fbe9bf76947",
  "anthropics/claude-plugins-official": "e972b49a5c3d6378866e31297fcb84ad26c83e1da42abc7d23ab7957c155c4ce",
  "obra/superpowers": "fc43971a8ba0f1c8fe54dc21078f24632ba9828091f472be8fc09b82144ba595",
};
const revisions: Record<LibrarySource, string> = {
  "anthropics/skills": "c82f95bc9d46711013adb11f692bcd915f559ce0",
  "anthropics/claude-plugins-official": "c9308d8f85c0dd11919e9c9620743e5246980241",
  "obra/superpowers": "522986dabe61efd8bee711a6ffe30df679cf6195",
};
// Only this exact marketplace can introduce additional pinned plugins.
const marketplaceDigest = "623707ce898b78f2834baf0bd8f93ffbebe9619b876e883d0905dbd428a07c14";
const marketplaceFile = ".claude-plugin/marketplace.json";
const digest = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const maxFile = 512 * 1024;
const maxScripts = 64, maxScriptBytes = 4 * 1024 * 1024;
const excluded = /(?:^|[ /:_-])(?:claude-security|security-auditor|security-scan|pentest|penetration[- ]testing|attack-surface|vulnerability[- ](?:discovery|scanner)|dast|offensive[- ]security|exploit[- ]development|stackhawk-hawkscan|semgrep|nightvision|42crunch-api-security-testing|aikido|ops-appsec)(?:$|[ /:_.-])/i;
type Origin = { source: string; revision: string };
type Pin = Origin & { name: string; description: string; path: string };
type Entry = { item: LibraryItem; file: string; scriptRoot: string; hashes: Map<string, string>; origin: Origin | Pin };
type Metadata = Record<string, unknown>;

function object(value: unknown): Metadata {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Metadata : {};
}
function label(value: unknown) {
  return typeof value === "string" ? value.replace(/[\x00-\x1f\s]+/g, " ").trim().slice(0, 300) : "";
}
function parse(text: string): Metadata {
  try { return object(JSON.parse(text)); }
  catch { return {}; }
}

function markdown(text: string, source: string) {
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!/^---[ \t]*\n/.test(clean)) return { meta: {} as Metadata, body: clean.trim() };
  const header = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(clean);
  if (!header || header[1]!.length > 32_768) return;
  const body = clean.slice(header[0].length).trim();
  try {
    // Display metadata only. No JS tags, tool grants, shell substitutions or plugin lifecycle.
    const meta = object(yaml.safeLoad(header[1]!, { schema: yaml.FAILSAFE_SCHEMA }));
    if (meta["user-invocable"] === "false") return;
    return { meta, body };
  } catch {
    // Two official documents use unquoted CLI arguments or prose that is invalid
    // YAML. Discard the header entirely except for its plain display description.
    if (source !== official || /user-invocable|!!/i.test(header[1]!)) return;
    const description = /^description: +(.+)$/m.exec(header[1]!)?.[1];
    return { meta: object({ description }), body };
  }
}

function describe(text: string, source: string, base: string, plugin: string) {
  if (excluded.test(base + " " + plugin)) return;
  const input = markdown(text, source);
  if (!input?.body) return;
  const localName = typeof input.meta.name === "string" ? input.meta.name.trim().toLowerCase().replace(/\s+/g, "-") : base;
  const name = plugin ? plugin + ":" + localName : localName;
  const description = label(input.meta.description);
  if (!safeName.test(localName) || excluded.test(name + " " + description)) return;
  return { name, description, body: input.body };
}

async function canonical(path: string) {
  return await realpath(path).catch(() => undefined) === path;
}

/** Recheck every read, including supporting files changed since discovery. */
async function readBytes(path: string) {
  if (!await canonical(path)) return;
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(() => undefined);
  if (!handle) return;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.nlink !== 1 || st.size > maxFile) return;
    const bytes = Buffer.alloc(st.size + 1);
    const { bytesRead } = await handle.read(bytes);
    if (bytesRead !== st.size || !await canonical(path)) return;
    const body = bytes.subarray(0, bytesRead);
    if (body.length && !body.includes(0)) return body;
  } catch { return; }
  finally { await handle.close(); }
}

async function read(path: string) {
  return (await readBytes(path))?.toString("utf8") ?? "";
}

function scriptPath(path: string) {
  return path.length <= 220 && /^scripts\/(?:[\w][\w.-]*\/){0,5}[\w][\w.-]*\.(?:py|js|mjs|cjs|sh)$/.test(path) &&
    !/(?:^|\/)(?:hooks|node_modules)\//i.test(path) && !excluded.test(path);
}

async function entries(path: string) {
  if (!await canonical(resolve(path))) return [];
  return (await readdir(path, { withFileTypes: true }).catch(() => []))
    .filter(d => !d.name.startsWith(".") && !/[\x00-\x1f\\:]/.test(d.name)).slice(0, 512);
}

/** Only leaf files within the selected document namespace can be requested later. */
async function documents(root: string, kind: "skill" | "agent" | "command" | "script") {
  const files: string[] = [];
  let budget = 1024;
  async function visit(dir: string, depth: number) {
    const children = await entries(join(root, dir));
    if (kind === "script" && children.some(item => /^SKILL\.md$/i.test(item.name))) return;
    for (const item of children) {
      if (--budget < 0 || (kind === "script" && files.length >= maxScripts)) break;
      const path = dir + item.name;
      if (item.isDirectory() && item.name !== "node_modules" && depth < 6) await visit(path + "/", depth + 1);
      if (item.isFile() && (kind === "script" ? scriptPath(path) :
        (kind === "skill" ? /\.(md|txt)$/i : /\.md$/i).test(item.name))) files.push(path);
    }
  }
  await visit(kind === "script" ? "scripts/" : "", 0);
  return files.sort();
}

function basePin(source: LibrarySource): Pin {
  return { name: "", source, revision: revisions[source], path: "", description: "" };
}

function remotePins(text: string) {
  const pins = new Map<string, Pin>();
  if (digest(text) !== marketplaceDigest) return pins;
  const { plugins } = parse(text);
  if (!Array.isArray(plugins)) return pins;
  for (const entry of plugins) {
    const { name, description, source: value } = object(entry);
    const { source, url, sha, path } = object(value);
    if (typeof name !== "string" || !safeName.test(name) || excluded.test(name + " " + label(description)) ||
        (source !== "git-subdir" && source !== "url") || typeof url !== "string" ||
        typeof sha !== "string" || !/^[a-f\d]{40}$/.test(sha)) continue;
    const repo = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url)?.[1];
    if (!repo || !repo.split("/").every(part => safeName.test(part))) continue;
    const subdir = source === "git-subdir" ? path : "";
    if (typeof subdir !== "string" || (subdir && !subdir.split("/").every(part => /^(?:\.github|[\w-][\w.-]*)$/.test(part)))) continue;
    pins.set(name, { name, description: label(description), source: repo, revision: sha, path: subdir });
  }
  return pins;
}

// Never unpack arbitrary archive paths. Retain only the chosen plugin's
// documentation, licenses and manifests. Runtime components get empty presence markers.
function documentPath(name: string) {
  if (name.length > 380 || name.split("/").some(part => !/^(?:[a-zA-Z0-9_][\w .()+-]*|\.claude-plugin|\.mcp\.json|\.lsp\.json)$/.test(part))) return;
  if (excluded.test(name)) return;
  if (/(?:^|\/)(?:hooks\/hooks\.json|\.mcp\.json|\.lsp\.json)$/.test(name)) return "marker";
  if (/(?:^|\/)(?:LICENSE(?:\.[\w-]+)?|NOTICE(?:\.[\w-]+)?|THIRD_PARTY_NOTICES\.md|\.claude-plugin\/(?:marketplace|plugin)\.json)$/i.test(name) ||
      /^(?:(?:plugins|external_plugins)\/[^/]+\/)?(?:skills|agents|commands)\/.+\.(md|txt)$/i.test(name)) return "text";
}

async function download(pin: Origin, signal?: AbortSignal) {
  // Do not follow redirects or send ambient cookies. Include DNS and connection time
  // in the download deadline, even on slower networks.
  const url = "https://codeload.github.com/" + pin.source + "/tar.gz/" + pin.revision;
  const timeout = AbortSignal.timeout(120_000);
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    https.get(url, { agent: false, signal: signal ? AbortSignal.any([timeout, signal]) : timeout }, resolve).on("error", reject);
  }).catch(() => { throw new Error("Could not connect to GitHub to download " + pin.source + "."); });
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error("GitHub returned HTTP " + response.statusCode + ".");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response) {
    if ((size += chunk.length) > 32 * 1024 * 1024) throw new Error("Plugin archive exceeds 32 MB.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function unpack(pin: Origin & { path: string }, archive: Buffer, select = documentPath) {
  const raw = await promisify(gunzip)(archive, { maxOutputLength: 128 * 1024 * 1024 });
  const prefix = (pin.source.split("/")[1] + "-" + pin.revision + "/").toLowerCase();
  const path = pin.path ? pin.path + "/" : "";
  const files = new Map<string, Buffer>();
  let count = 0, bytes = 0;
  await new Promise<void>((done, reject) => {
    const parser = listArchive({ strict: true, onReadEntry(entry) {
      if (entry.type !== "File" || entry.size > maxFile || entry.path.slice(0, prefix.length).toLowerCase() !== prefix ||
          !entry.path.startsWith(path, prefix.length)) return;
      const name = entry.path.slice(prefix.length + path.length);
      const type = select(name);
      if (!type) return;
      if (++count > 4096 || (bytes += entry.size) > 16 * 1024 * 1024) {
        reject(new Error("Plugin documentation exceeds the import limit."));
        return;
      }
      const data: Buffer[] = [];
      if (type === "text") entry.on("data", chunk => data.push(chunk));
      entry.on("end", () => files.set(name, Buffer.concat(data)));
    } });
    parser.once("error", reject);
    parser.once("end", done);
    parser.end(raw);
  });
  if (!files.size) throw new Error("The selected source has no supported documents.");
  return files;
}

const notice = /^(?:(?:LICENSE|NOTICE)(?:\.(?:md|txt))?|THIRD_PARTY_NOTICES\.md)$/i;
const skillFolder = (source: string, name: string) => "skill-" + digest(source + "\0" + name);

/** Resolve a GitHub reference once, then inspect only the text in that exact snapshot.
 * A URL naming a single SKILL.md cannot select its siblings, even on an invalid file. */
async function collectSkill(target: SkillSource, signal: AbortSignal) {
  const { source, repo, path, selector } = target;
  let files: Map<string, Buffer>, revision: string;
  if (repo) {
    revision = await githubRevision(target, signal);
    const pin = { source: repo, revision, path };
    files = await unpack(pin, await download(pin, signal), name =>
      skillPath(name) && !excluded.test(name) && (/\.(md|txt)$/i.test(name) || notice.test(name) ||
        /(?:^|\/)scripts\/.+\.(?:py|js|mjs|cjs|sh)$/.test(name)) ? "text" : undefined);
  } else {
    const bytes = await skillDocument(source, signal, maxFile);
    revision = createHash("sha256").update(bytes).digest("hex");
    files = new Map([["SKILL.md", bytes]]);
  }
  signal.throwIfAborted();
  const roots = [...files.keys()].filter(file => /(^|\/)SKILL\.md$/i.test(file));
  const exact = target.file || (path && !selector && roots.some(file => !file.includes("/")));
  const candidates = [];
  for (const file of roots) {
    const prefix = file.slice(0, -"SKILL.md".length);
    if (exact && prefix) continue;
    const bytes = files.get(file)!;
    if (!isUtf8(bytes) || bytes.includes(0)) continue;
    const base = basename(prefix || path || repo || dirname(new URL(source).pathname)).toLowerCase() || new URL(source).hostname;
    const item = describe(bytes.toString("utf8"), source, base, "");
    if (!item || /^\s*<(?:!doctype|html|script)\b/i.test(item.body) || (selector && selector !== item.name)) continue;
    candidates.push({ name: item.name, prefix, bytes });
  }
  if (!candidates.length) throw new Error("No usable SKILL.md matched the requested skill in this source.");
  if (candidates.length > 1) throw new Error("Choose a skill by name or provide its directory URL.\n" +
    candidates.slice(0, 12).map(row => row.name).join(", "));
  const { name, prefix, bytes } = candidates[0]!;
  const directory = "skills/" + name + "/";
  const bundle = new Map<string, Buffer>([
    ["origin.json", Buffer.from(JSON.stringify({ source, revision, name, indexedScripts: true }))],
    [directory + "SKILL.md", bytes],
  ]);
  const nested = roots.map(file => file.slice(0, -"SKILL.md".length)).filter(dir => dir !== prefix && dir.startsWith(prefix));
  let scriptCount = 0, scriptBytes = 0;
  for (const [file, data] of files) {
    if (!isUtf8(data) || data.includes(0)) continue;
    if (notice.test(file)) bundle.set(file, data);
    if (!file.startsWith(prefix) || nested.some(dir => file.startsWith(dir))) continue;
    const relative = file.slice(prefix.length);
    if (scriptPath(relative)) {
      if (!data.length || scriptCount >= maxScripts || scriptBytes + data.length > maxScriptBytes) continue;
      scriptCount++;
      scriptBytes += data.length;
    } else if (/^SKILL\.md$/i.test(relative) || !/\.(md|txt)$/i.test(relative) || documentPath(directory + relative) !== "text") continue;
    bundle.set(directory + relative, data);
  }
  return { name, revision, bundle };
}

/** Script files are inert until a separate, approved execution. No plugin hooks are loaded. */
export class AgentLibrary {
  private readonly store: string;
  private readonly root: string | undefined;
  private readonly home: string;
  private index: Map<string, Entry> | undefined;

  constructor(userData: string, root?: string, home = homedir(), private readonly assets?: string) {
    this.store = join(userData, "agent-library");
    this.root = root;
    this.home = home;
  }

  private folder(pin: Pin) {
    return join(this.store, digest([pin.source, pin.revision, pin.path, pin.name].join("\n")));
  }

  private async remote() {
    return remotePins(await read(join(this.folder(basePin(official)), marketplaceFile)));
  }

  async install(source: LibrarySource, plugin?: string): Promise<LibraryCatalog> {
    if (!librarySources.includes(source)) throw new Error("Choose a listed library.");
    const pin = plugin === undefined ? basePin(source) : source === official && (await this.remote()).get(plugin);
    if (!pin) throw new Error("Choose a pinned plugin from the official library.");
    await this.importPin(pin);
    return this.list();
  }

  /** Only an explicit request can activate a skill. Resolve installed documents locally
   * before contacting a catalog, and never treat a search result as user consent. */
  async useSkill(source: string, confirm: Confirm, signal: AbortSignal, skill?: string): Promise<LibraryItem> {
    signal.throwIfAborted();
    if (typeof source !== "string" || source.length > 1024 || /[\x00-\x1f\\]/.test(source) ||
        (skill !== undefined && (typeof skill !== "string" || !safeName.test(skill))) || excluded.test(source + " " + (skill ?? "")))
      throw new Error("Invalid skill name or URL.");
    const input = source.trim();
    const qualified = input.replace(/^(?:\/?skill:|\/|\$)/i, "").toLowerCase().replace(/ +/g, "-");
    const parts = qualified.split(":");
    const byName = parts.length <= 2 && parts.every(part => safeName.test(part));
    const selected = skill?.toLowerCase();
    let target = byName ? undefined : parseSkillSource(input);
    if (target && selected) {
      if (target.selector && target.selector !== selected) throw new Error("Skill name and URL disagree.");
      target.selector = selected;
    }
    const { items } = await this.list();
    signal.throwIfAborted();
    const local = items.filter(item => item.kind === "skill" && (target ?
      item.source === target.source && (!target.selector || item.name === target.selector) :
      item.id === qualified || item.name.toLowerCase() === qualified || item.name.toLowerCase().endsWith(":" + qualified)));
    if (local.length > 1) throw new Error("Ask the user which installed skill to use, then retry with its ID.\n" +
      local.slice(0, 8).map(item => item.name + " · " + item.source + " · " + item.id).join("\n"));
    const existing = local[0];
    if (existing) {
      if (!await confirm({ message: "Use the installed skill " + existing.name + "?",
        detail: existing.source + "\n\nShare the instructions and requested references with the model. No plugin code will run.",
        label: "Use skill" })) throw new Error("Skill use declined. Do not retry unless the user asks.");
      signal.throwIfAborted();
      return existing;
    }
    if (!target) {
      if (qualified.includes(":") || /^[a-f\d]{64}$/.test(qualified)) throw new Error("This installed skill is unavailable.");
      target = await lookupSkill(qualified, confirm, signal);
    }
    if (excluded.test(target.source + " " + target.path)) throw new Error("Unsupported skill source.");
    if (!await confirm({ message: "Install and use this skill?",
      detail: target.source + (target.selector ? "\nSelected skill · " + target.selector : "") + "\n\n" +
        (target.repo ? "Download the public GitHub repository " + target.repo + " and save the selected skill's documents and supported scripts. " :
          "Download this Markdown document. ") +
        "Share the instructions with the model. Script execution needs separate approval. No hooks will run.",
      label: "Install and use" })) throw new Error("Skill installation declined. Do not retry unless the user asks.");
    signal.throwIfAborted();
    const { name, revision, bundle } = await collectSkill(target, signal);
    await this.storeFiles(join(this.store, skillFolder(target.source, name)), bundle, signal);
    const item = (await this.list()).items.find(row => row.source === target.source && row.revision === revision && row.name === name);
    if (!item) throw new Error("The installed skill changed or could not be loaded. Refresh the library.");
    return item;
  }

  private async importPin(pin: Pin, archive?: Buffer) {
    const destination = this.folder(pin);
    await mkdir(this.store, { recursive: true, mode: 0o700 });
    if (!await canonical(this.store)) throw new Error("The library location changed.");
    if (!await canonical(destination)) {
      const files = await unpack(pin, archive ?? await download(pin));
      if (pin.source === official && !pin.name && digest(files.get(marketplaceFile)?.toString() ?? "") !== marketplaceDigest)
        throw new Error("The marketplace did not match its expected revision.");
      await this.storeFiles(destination, files);
    }
  }

  private async storeFiles(destination: string, files: Map<string, Buffer>, signal?: AbortSignal) {
    await mkdir(this.store, { recursive: true, mode: 0o700 });
    if (!await canonical(this.store)) throw new Error("The library location changed.");
    const staging = await mkdtemp(join(this.store, ".import-"));
    try {
      for (const [name, bytes] of files) {
        signal?.throwIfAborted();
        const path = resolve(staging, name);
        if (!path.startsWith(staging + sep)) throw new Error("Invalid plugin file.");
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
      }
      signal?.throwIfAborted();
      await rename(staging, destination).catch(async error => {
        if (!(["ENOTEMPTY", "EEXIST"].includes(error.code) && await canonical(destination))) throw error;
      });
    } finally { await rm(staging, { recursive: true, force: true }); }
  }

  async list(): Promise<LibraryCatalog> {
    const plugins: LibraryPlugin[] = [], installed: LibrarySource[] = [];
    const index = new Map<string, Entry>();
    const add = async (file: string, origin: Origin | Pin, plugin: string, kind: LibraryItem["kind"], indexedScripts = false) => {
      const base = kind === "skill" ? basename(dirname(file)) : basename(file).replace(/\.md$/i, "");
      const input = describe(await read(file), origin.source, base, plugin);
      if (!input) return;
      const { name, description } = input;
      const references = kind === "skill" ? (await documents(dirname(file), kind)).filter(path =>
        !/^SKILL\.md$/i.test(path) && !excluded.test(path)) : [];
      // A replaced instruction cannot silently take over an old selection.
      const id = digest([origin.source, origin.revision, file, input.body].join("\0"));
      const item: LibraryItem = { id, name, description, kind, source: origin.source, revision: origin.revision, references, plugin };
      // Keep text-only pinned installations immutable. An approved script download
      // lives beside the catalog and is bound to this exact instruction ID.
      const separate = !indexedScripts && file.startsWith(this.store + sep) && /^[a-f\d]{40}$/.test(origin.revision);
      const scriptRoot = separate ? join(this.store, ".scripts-" + id) : dirname(file);
      const hashes = new Map<string, string>();
      if (kind === "skill" && (!separate || await canonical(scriptRoot))) {
        let total = 0;
        for (const path of await documents(scriptRoot, "script")) {
          const bytes = await readBytes(join(scriptRoot, path));
          if (!bytes || !isUtf8(bytes) || total + bytes.length > maxScriptBytes) continue;
          total += bytes.length;
          hashes.set(path, digest(bytes));
        }
        item.scripts = [...hashes.keys()];
      }
      index.set(id, { item, file, scriptRoot, hashes, origin });
    };
    const scan = async (dir: string, origin: Origin, name = "", description = "", skills?: string[], linked = false) => {
      if (!await canonical(dir) || (name && !safeName.test(name)) || excluded.test(name)) return;
      const before = index.size;
      const skillRoot = join(dir, "skills");
      for (const child of await entries(skillRoot)) {
        if (skills && !skills.includes("./skills/" + child.name)) continue;
        let folder = join(skillRoot, child.name);
        if (linked && child.isSymbolicLink()) {
          // Claude's user-level installer also creates links to ~/.agents/skills/<name>.
          const expected = join(this.home, ".agents", "skills", child.name);
          if (await realpath(folder).catch(() => "") !== expected) continue;
          folder = expected;
        } else if (!child.isDirectory()) continue;
        await add(join(folder, "SKILL.md"), origin, name, "skill");
      }
      if (!skills) {
        for (const kind of ["agent", "command"] as const) {
          const folder = join(dir, kind + "s");
          for (const path of await documents(folder, kind)) await add(join(folder, path), origin, name, kind);
        }
      }
      if (!name) return;
      const manifest = parse(await read(join(dir, ".claude-plugin/plugin.json")));
      const components: string[] = [];
      for (const [key, path, title] of [["mcpServers", ".mcp.json", "MCP"], ["lspServers", ".lsp.json", "LSP"],
          ["hooks", "hooks/hooks.json", "Hooks"]] as const) {
        if (manifest[key] || await canonical(join(dir, path))) components.push(title);
      }
      plugins.push({ name, source: origin.source, revision: origin.revision, description: label(manifest.description) || description,
        components, items: index.size - before });
    };

    // User, project and installed plugin scopes remain separate, even on a name collision.
    const user = join(this.home, ".claude");
    await scan(user, { source: "Claude · user", revision: "" }, "", "", undefined, true);
    if (this.root) await scan(join(this.root, ".claude"), { source: "Claude · project", revision: "" });
    const indexed = new Set([...index.values()].map(entry => entry.file));
    for (const [root, scope] of [[this.home, "user"], [this.root, "project"]] as const) {
      if (!root) continue;
      const dir = join(root, ".agents/skills");
      for (const child of await entries(dir)) {
        const file = join(dir, child.name, "SKILL.md");
        if (!child.isDirectory() || indexed.has(file)) continue;
        await add(file, { source: "Agents · " + scope, revision: "" }, "", "skill");
        indexed.add(file);
      }
    }
    for (const child of await entries(this.store)) {
      if (!child.isDirectory() || !/^skill-[a-f\d]{64}$/.test(child.name)) continue;
      const dir = join(this.store, child.name);
      const { source, revision, name, indexedScripts } = parse(await read(join(dir, "origin.json")));
      if (typeof source !== "string" || typeof name !== "string" || !safeName.test(name) ||
          typeof revision !== "string" || !/^(?:[a-f\d]{40}|[a-f\d]{64})$/.test(revision) ||
          child.name !== skillFolder(source, name)) continue;
      try { if (parseSkillSource(source).source !== source) continue; } catch { continue; }
      await add(join(dir, "skills", name, "SKILL.md"), { source, revision }, "", "skill", indexedScripts === true);
    }
    const cache = join(user, "plugins/cache");
    const local = object(parse(await read(join(user, "plugins/installed_plugins.json"))).plugins);
    for (const [key, variants] of Object.entries(local).slice(0, 512)) {
      if (!Array.isArray(variants)) continue;
      const [name, market] = key.split("@");
      if (!name || !market || !safeName.test(name) || !safeName.test(market)) continue;
      for (const value of variants) {
        const { scope, projectPath, installPath, version, gitCommitSha } = object(value);
        if (scope !== "user" && !(this.root && projectPath === this.root && (scope === "project" || scope === "local"))) continue;
        if (typeof installPath !== "string" || dirname(installPath) !== join(cache, market, name)) continue;
        await scan(installPath, { source: "Claude · " + market, revision: label(gitCommitSha) || label(version) }, name);
      }
    }

    for (const source of librarySources) {
      const pin = basePin(source), root = this.folder(pin);
      if (this.assets && !await canonical(root)) {
        const bytes = await readFile(join(this.assets, basename(source) + ".tgz")).catch(() => undefined);
        if (bytes && createHash("sha256").update(bytes).digest("hex") === localDigests[source])
          await this.importPin(pin, bytes);
      }
      if (!await canonical(root)) continue;
      installed.push(source);
      if (source === "anthropics/skills") {
        const { plugins: groups } = parse(await read(join(root, marketplaceFile)));
        if (Array.isArray(groups)) for (const group of groups) {
          const { name, description, skills } = object(group);
          if (typeof name === "string" && Array.isArray(skills)) await scan(root, pin, name, label(description), skills);
        }
      } else if (source === "obra/superpowers") {
        await scan(root, pin, "superpowers");
      } else {
        for (const section of ["plugins", "external_plugins"]) {
          for (const item of await entries(join(root, section))) {
            if (item.isDirectory()) await scan(join(root, section, item.name), pin, item.name);
          }
        }
        for (const remote of (await this.remote()).values()) {
          const dir = this.folder(remote);
          if (await canonical(dir)) await scan(dir, remote, remote.name, remote.description);
          else plugins.push({ name: remote.name, source: remote.source, revision: remote.revision, description: remote.description,
            components: [], items: 0, installable: true });
        }
      }
    }
    this.index = index;
    return { installed, plugins: plugins.sort((a, b) => a.name.localeCompare(b.name)),
      items: Array.from(index.values(), entry => entry.item).sort((a, b) => a.name.localeCompare(b.name)) };
  }

  /** Extend an existing text-only GitHub installation only on a separate request.
   * Never resolve a moving branch or replace the original catalog. */
  async loadScripts(id: string, confirm: Confirm, signal: AbortSignal): Promise<LibraryItem> {
    signal.throwIfAborted();
    if (!this.index) await this.list();
    const entry = this.index?.get(id);
    if (!entry || entry.item.kind !== "skill") throw new Error("Choose a listed skill.");
    const { origin, item, file, scriptRoot } = entry;
    if (item.scripts) return item;
    if (scriptRoot !== join(this.store, ".scripts-" + id) || !/^[a-f\d]{40}$/.test(origin.revision))
      throw new Error("This skill has no pinned GitHub source.");
    const selector = item.name.split(":").at(-1)!;
    let target: SkillSource;
    if ("path" in origin) {
      const root = this.folder(origin) + sep;
      if (!file.startsWith(root)) throw new Error("The skill location changed.");
      const folder = dirname(file).slice(root.length).split(sep).join("/");
      target = { source: origin.source, repo: origin.source, ref: origin.revision, file: true,
        path: [origin.path, folder].filter(Boolean).join("/"), selector };
    } else {
      target = { ...parseSkillSource(origin.source), ref: origin.revision, selector };
    }
    if (!target.repo) throw new Error("This skill has no pinned GitHub source.");
    signal.throwIfAborted();
    if (!await confirm({ message: "Download scripts for " + item.name + "?",
      detail: target.repo + " · " + target.ref + "\n\nSave this skill’s supported scripts from the original GitHub revision. " +
        "Running a script requires separate approval.", label: "Download scripts" }))
      throw new Error("Script download declined. Do not retry unless the user asks.");
    signal.throwIfAborted();
    const { name, bundle } = await collectSkill(target, signal);
    const prefix = "skills/" + name + "/";
    const original = await readBytes(file);
    if (!original || !bundle.get(prefix + "SKILL.md")?.equals(original))
      throw new Error("The downloaded instruction differs from this installation. No scripts were saved.");
    const scripts = new Map<string, Buffer>();
    for (const [path, bytes] of bundle) {
      if (path.startsWith(prefix) && scriptPath(path.slice(prefix.length))) scripts.set(path.slice(prefix.length), bytes);
    }
    await this.storeFiles(scriptRoot, scripts, signal);
    const result = (await this.list()).items.find(row => row.id === id);
    if (!result?.scripts) throw new Error("The installed skill changed. Refresh the library.");
    return result;
  }

  /** Return only the exact script bytes previously indexed for this instruction.
   * No execution, automatic downloads or arbitrary filesystem paths. */
  async script(id: string, path: string): Promise<Buffer> {
    if (!this.index) await this.list();
    const entry = this.index?.get(id);
    if (!entry?.hashes.has(path)) throw new Error("Choose a listed skill script.");
    await this.read(id);
    const bytes = await readBytes(join(entry.scriptRoot, path));
    if (!bytes || digest(bytes) !== entry.hashes.get(path)) throw new Error("Script changed or unavailable. Refresh the library.");
    return bytes;
  }

  async read(id: string, reference?: string): Promise<string> {
    if (!this.index) await this.list();
    const entry = this.index?.get(id);
    if (!entry) throw new Error("Refresh the library and select an available instruction.");
    if (reference !== undefined) {
      if (!entry.item.references.includes(reference)) throw new Error("Choose a listed reference.");
      const text = await read(join(dirname(entry.file), reference));
      if (!text) throw new Error("Reference unavailable. Refresh the library.");
      return text;
    }
    const { source, revision } = entry.item;
    const body = markdown(await read(entry.file), source)?.body;
    if (!body || digest([source, revision, entry.file, body].join("\0")) !== id)
      throw new Error("Instruction changed. Refresh the library.");
    return body;
  }
}
