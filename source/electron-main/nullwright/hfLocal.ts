import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { hubRepo, type HubInstall, type HubPage, type HubPlan, type HubProgress, type HubResult, type HubSearch } from "../../shared/gguf.js";
import type { LocalSystem } from "../../shared/localModels.js";
import { downloadVerified } from "./modelDownload.js";
import { ensureRuntime, runtimeSupported } from "./llamaRuntime.js";
import { object } from "./models.js";

type Weight = { path: string; size: number; sha256: string };
type Bundle = { files: Weight[]; bytes: number; quant: string };
type Progress = (event: HubProgress) => void;
const hub = "https://huggingface.co";
const context = 8192;
const revisionPattern = /^[0-9a-f]{40}$/;
const hashPattern = /^[0-9a-f]{64}$/;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const directory = (root: string, repo: string) => join(root, "models", digest(repo));
const weightName = (value: unknown): value is string => typeof value === "string" && value.length < 300 &&
  value.split("/").every(part => /^[\w][\w .+-]{0,180}$/.test(part) && !part.endsWith(".")) &&
  /\.gguf$/i.test(value) && !/(?:^|[-_. /])(?:mmproj|imatrix|lora|adapter|projector|mtp|vision)(?:[-_. /]|$)/i.test(value);
const bytesOnDisk = (path: string) => { try { return statSync(path).size; } catch { return 0; } };
// A conversion can include the original precision in its name, e.g. Model-BF16-Q4_K_M.gguf.
function quantization(path: string) {
  const labels = basename(path).matchAll(/(?:^|[. -])((?:I?Q\d|TQ\d|[BM]?F\d+)\w*)(?=[.-]|$)/gi);
  return Array.from(labels).at(-1)?.[1]?.toUpperCase() ?? "GGUF";
}
const preferred = ["Q4_K_M", "Q4_K_S", "Q4_0", "IQ4_XS", "Q5_K_M", "Q6_K", "Q8_0", "Q3_K_M", "IQ3_S", "Q2_K"];

/** Metadata can include projectors, adapters, and several shards of one quantization. Never offer a partial set. */
export function weightBundles(siblings: unknown): Bundle[] {
  if (!Array.isArray(siblings)) return [];
  const groups = new Map<string, Weight[]>();
  for (const row of siblings) {
    const { rfilename: path, size, lfs } = object(row), { sha256 } = object(lfs);
    if (!weightName(path) || typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0 ||
        typeof sha256 !== "string" || !hashPattern.test(sha256)) continue;
    const group = path.replace(/-\d{5}-of-(\d{5})\.gguf$/i, "-part-of-$1.gguf");
    const files = groups.get(group) ?? [];
    files.push({ path, size, sha256 });
    groups.set(group, files);
  }
  const bundles: Bundle[] = [];
  for (const files of groups.values()) {
    files.sort((a, b) => a.path.localeCompare(b.path));
    const first = files[0]!.path;
    const parts = /-(\d{5})-of-(\d{5})\.gguf$/i.exec(first);
    if (parts ? files.length !== Number(parts[2]) ||
        files.some((file, i) => !file.path.endsWith("-" + String(i + 1).padStart(5, "0") + "-of-" + parts[2] + ".gguf"))
      : files.length !== 1) continue;
    bundles.push({ files, quant: quantization(first), bytes: files.reduce((sum, f) => sum + f.size, 0) });
  }
  const priority = (item: Bundle) => { const index = preferred.indexOf(item.quant); return index < 0 ? preferred.length : index; };
  return bundles.sort((a, b) => priority(a) - priority(b) || b.bytes - a.bytes);
}

function fitReason(bytes: number, needed: number, system: LocalSystem, hasRuntime: boolean): string | undefined {
  if (!hasRuntime && !runtimeSupported(system.platform, system.arch)) return "No llama.cpp build for this system. Install llama-server or use inference.";
  // Keep room for an 8K context, runtime buffers, the IDE and the operating system. CPU builds need no discrete GPU.
  const ram = Math.ceil((bytes / 2 ** 30 + 2) / 0.7);
  if (ram > system.memoryGB) return "Needs about " + ram + " GB of memory. This computer has " + Math.round(system.memoryGB) + " GB.";
  if (system.freeDiskGB === undefined) return "Could not check available disk space.";
  if (system.freeDiskGB < needed / 1e9 + 1) return "Needs " + Math.ceil(needed / 1e9 + 1) + " GB of free space including a 1 GB reserve.";
}

async function hubResponse(path: string, token: string | undefined, signal: AbortSignal) {
  const read = () => fetch(hub + "/api/models" + path, { redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    headers: token ? { Authorization: "Bearer " + token } : {} });
  let response: Response;
  try { response = await read().catch(() => { signal.throwIfAborted(); return read(); }); }
  catch { throw new Error("Could not reach Hugging Face. Check your connection and try again."); }
  if ([401, 403].includes(response.status)) throw new Error("Check your Hugging Face sign-in and access to these weights.");
  if (response.status === 429) throw new Error("Hugging Face rate limit reached. Try again in a few minutes.");
  if (!response.ok) throw new Error("Could not read the Hugging Face repository (HTTP " + response.status + ").");
  return response;
}

const chatTask = (task: unknown) => !task || ["text-generation", "image-text-to-text", "conversational", "any-to-any"].includes(String(task));

async function readModel(repo: string, token: string | undefined, signal: AbortSignal) {
  const data = object(await (await hubResponse("/" + repo + "?blobs=true", token, signal)).json());
  if (hubRepo(data.id).toLowerCase() !== repo.toLowerCase() || typeof data.sha !== "string" || !revisionPattern.test(data.sha))
    throw new Error("Hugging Face returned a different or incomplete repository. Check the model ID.");
  const chat = chatTask(data.pipeline_tag);
  const max = object(data.gguf).context_length;
  return { repo: hubRepo(data.id), revision: data.sha, chat, bundles: chat ? weightBundles(data.siblings) : [],
    context: typeof max === "number" && Number.isSafeInteger(max) && max > 0 ? Math.min(max, context) : context };
}

/** Only use an explicitly linked quantization with the same model name. Show the publisher before downloading. */
async function conversion(repo: string, signal: AbortSignal) {
  const tag = "base_model:quantized:" + repo;
  const rows = await (await hubResponse("?filter=" + encodeURIComponent(tag) + "&library=gguf&sort=downloads&direction=-1&limit=30", undefined, signal)).json();
  if (!Array.isArray(rows)) return;
  const target = repo.split("/")[1]!.toLowerCase();
  for (const row of rows) {
    const { id, tags } = object(row), candidate = hubRepo(id);
    if (candidate && Array.isArray(tags) && tags.includes("gguf") && tags.includes(tag) &&
        candidate.split("/")[1]!.toLowerCase() === target + "-gguf") return candidate;
  }
}

async function resolveWeights(repo: string, token: string | undefined, signal: AbortSignal) {
  const original = await readModel(repo, token, signal);
  if (original.chat && !original.bundles.length && !/-gguf$/i.test(repo)) {
    const other = await conversion(original.repo, signal);
    if (other) return readModel(other, token, signal);
  }
  return original;
}
type Weights = Awaited<ReturnType<typeof readModel>>;

// Never accept a next-page URL from the renderer. Keep the cursor opaque and rebuild every Hub request.
async function listModels(input: HubSearch, token: string | undefined, signal: AbortSignal) {
  if (typeof input?.query !== "string" || input.query.length > 256 ||
      (input.cursor !== undefined && (typeof input.cursor !== "string" || input.cursor.length > 4096)))
    throw new Error("Invalid model search.");
  const text = input.query.trim(), query = hubRepo(text) || text;
  const params = new URLSearchParams({ limit: "10", sort: input.sort === "downloads" ? "downloads" : "createdAt", direction: "-1" });
  const slash = query.indexOf("/");
  if (slash > 0 && /^[\w.-]+$/.test(query.slice(0, slash))) {
    params.set("author", query.slice(0, slash));
    if (query.slice(slash + 1)) params.set("search", query.slice(slash + 1));
  } else if (query) params.set("search", query);
  for (const field of ["sha", "createdAt", "downloads", "pipeline_tag", "gated"]) params.append("expand", field);
  if (input.cursor) params.set("cursor", input.cursor);
  const response = await hubResponse("?" + params, token, signal);
  const data: unknown = await response.json();
  if (!Array.isArray(data)) throw new Error("Hugging Face returned an invalid model list.");
  const link = /<([^>]+)>;\s*rel="?next"?/i.exec(response.headers.get("link") ?? "")?.[1];
  const cursor = link && URL.parse(link, hub)?.searchParams.get("cursor");
  return { data, cursor };
}

const partial = (folder: string, file: Weight) => join(folder, file.sha256 + ".part");
function remaining(folder: string, files: Weight[]) {
  return files.reduce((sum, file) => {
    const existing = bytesOnDisk(partial(folder, file));
    return sum + file.size - (existing <= file.size ? existing : 0);
  }, 0);
}
const finalFile = (folder: string, file: Weight) => join(folder, basename(file.path));

/** A completed manifest is the commit point. Discovery reads it offline and ignores incomplete downloads. */
export function managedModels(root: string) {
  let names: string[];
  try { names = readdirSync(join(root, "models")); } catch { return []; }
  return names.filter(name => hashPattern.test(name)).flatMap(name => {
    const folder = join(root, "models", name);
    try {
      const info = object(JSON.parse(readFileSync(join(folder, "installed.json"), "utf8")));
      const repo = hubRepo(info.repo), ctx = info.context;
      if (!repo || digest(repo) !== name || !Array.isArray(info.files) || !info.files.length) return [];
      for (const item of info.files) {
        const { path, size } = object(item);
        if (!weightName(path) || typeof size !== "number" || size <= 0 || bytesOnDisk(join(folder, basename(path))) !== size) return [];
      }
      const first = String(object(info.files[0]).path);
      return [{ id: repo, path: join(folder, basename(first)), quant: quantization(first),
        context: typeof ctx === "number" && Number.isInteger(ctx) && ctx > 0 && ctx <= context ? ctx : context }];
    } catch { return []; }
  });
}

export class HubModels {
  private active?: AbortController;
  private searchController?: AbortController;
  private readonly weights = new Map<string, { expires: number; model: Weights }>();
  constructor(private readonly root: string, private readonly system: () => LocalSystem, private readonly token: () => Promise<string | undefined>,
    private readonly hasRuntime: () => boolean) {}

  async inspect(input: string): Promise<HubPlan> {
    const repo = hubRepo(input);
    if (!repo) throw new Error("Enter a Hugging Face model URL or owner/model.");
    const signal = AbortSignal.timeout(45000), token = await this.token();
    return this.plan(repo, await resolveWeights(repo, token, signal), this.system(), this.hasRuntime());
  }

  private plan(repo: string, model: Weights, system: LocalSystem, hasRuntime: boolean): HubPlan {
    const folder = directory(this.root, model.repo);
    const choices = model.bundles.map(({ files, bytes, quant }) => {
      const needed = remaining(folder, files);
      const reason = fitReason(bytes, needed, system, hasRuntime);
      return { file: files[0]!.path, bytes, quant, ...(reason && { reason }) };
    });
    return { repo, source: model.repo, revision: model.revision, choices, memoryGB: system.memoryGB, freeDiskGB: system.freeDiskGB,
      ...(!choices.length && { reason: "No compatible GGUF chat weights found for this repository." }) };
  }

  cancelSearch() { this.searchController?.abort(); }

  async search(input: HubSearch): Promise<HubPage> {
    this.cancelSearch();
    const controller = this.searchController = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]);
    try {
      const token = await this.token(), scope = token ? digest(token) : "public";
      const { data, cursor } = await listModels(input, token, signal);
      const system = this.system(), hasRuntime = this.hasRuntime();
      const rows: HubResult[] = [];
      const queue: Array<{ row: HubResult; key: string }> = [];
      for (const item of data) {
        const { id, sha, pipeline_tag, downloads, createdAt, gated } = object(item);
        const repo = hubRepo(id);
        if (!repo || rows.some(row => row.repo === repo)) continue;
        const row: HubResult = { repo, task: typeof pipeline_tag === "string" ? pipeline_tag : "",
          downloads: typeof downloads === "number" ? downloads : 0, createdAt: typeof createdAt === "string" ? createdAt : "", gated: !!gated };
        rows.push(row);
        if (!chatTask(row.task) || !sha) {
          row.plan = { repo, source: repo, revision: "", choices: [], memoryGB: system.memoryGB,
            reason: !sha ? "No weights published yet." : "Local inference supports GGUF chat models." };
        } else queue.push({ row, key: scope + ":" + repo + ":" + sha });
      }
      // List results omit sizes and checksums. Limit parallel requests and reuse only unchanged
      // repository metadata. Always re-evaluate available disk space and runtime on this machine.
      const worker = async () => {
        for (let job; (job = queue.shift());) {
          signal.throwIfAborted();
          const { row, key } = job;
          try {
            let entry = this.weights.get(key);
            if (!entry || entry.expires <= Date.now()) {
              const model = await resolveWeights(row.repo, token, signal);
              signal.throwIfAborted();
              entry = { model, expires: Date.now() + 180000 };
              if (this.weights.size >= 100) this.weights.delete(this.weights.keys().next().value!);
              this.weights.set(key, entry);
            }
            row.plan = this.plan(row.repo, entry.model, system, hasRuntime);
          } catch (err) {
            signal.throwIfAborted();
            row.error = err instanceof Error ? err.message : "Could not check local compatibility.";
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
      return { rows, ...(cursor && { cursor }), memoryGB: system.memoryGB, freeDiskGB: system.freeDiskGB };
    } finally {
      if (this.searchController === controller) delete this.searchController;
    }
  }

  cancel() { this.active?.abort(); }

  async install(request: HubInstall, progress: Progress) {
    if (this.active) throw new Error("Another model is downloading.");
    const source = hubRepo(request?.source);
    if (!source || !hubRepo(request.repo) || !weightName(request.file)) throw new Error("Choose a Hugging Face model first.");
    const controller = this.active = new AbortController(), { signal } = controller;
    try {
      const token = await this.token();
      const model = await readModel(source, token, signal);
      const choice = model.bundles.find(b => b.files[0]!.path === request.file);
      if (!choice || model.revision !== request.revision) throw new Error("Weights changed. Check the model again before downloading.");
      const folder = directory(this.root, model.repo);
      const { files, bytes: total } = choice;
      const needed = remaining(folder, files);
      const reason = fitReason(total, needed, this.system(), this.hasRuntime());
      if (reason) throw new Error(reason);
      if (!this.hasRuntime()) {
        progress({ phase: "runtime", bytes: 0, total });
        await ensureRuntime(this.root, signal, (bytes, total) => progress({ phase: "runtime", bytes, total }));
      }
      await mkdir(folder, { recursive: true, mode: 0o700 });
      let completed = 0;
      for (const file of files) {
        const path = partial(folder, file);
        const url = hub + "/" + model.repo + "/resolve/" + model.revision + "/" + file.path.split("/").map(encodeURIComponent).join("/");
        await downloadVerified({ ...file, path, url, token, signal,
          progress: bytes => progress({ phase: "download", bytes: completed + bytes, total }),
          verifying: () => progress({ phase: "verify", bytes: completed + file.size, total }) });
        const handle = await open(path, "r");
        const magic = Buffer.alloc(4);
        try { await handle.read(magic); } finally { await handle.close(); }
        if (magic.toString("ascii") !== "GGUF") {
          await rm(path);
          throw new Error("Hugging Face returned an invalid GGUF file.");
        }
        completed += file.size;
      }
      signal.throwIfAborted();
      for (const file of files) await rename(partial(folder, file), finalFile(folder, file));
      const temp = join(folder, "installed.json.tmp");
      await writeFile(temp, JSON.stringify({ repo: model.repo, revision: model.revision, files, context: model.context }), { mode: 0o600 });
      await rename(temp, join(folder, "installed.json"));
    } catch (err) {
      if (signal.aborted) throw new Error("Download stopped. Install again to resume.");
      throw err;
    } finally { delete this.active; }
  }
}
