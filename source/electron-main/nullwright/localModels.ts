import * as processes from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { readdirSync, readFileSync, realpathSync, statSync, statfsSync } from "node:fs";
import { homedir, totalmem } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { catalogEntry, launchable, runtimeNames, type LocalRuntime, type LocalSystem, type LocalTest } from "../../shared/localModels.js";
import type { Model } from "../../shared/nullwright.js";
import type { LocalEffort } from "../../shared/chatSettings.js";
import { managedModels } from "./hfLocal.js";
import { runtimePath } from "./llamaRuntime.js";
import { glimmerBatches, acquireDevice } from "./glimmerDevice.js";
import { glimmerRepo } from "../../shared/gguf.js";
import type { Route } from "./catalog.js";
import { semaphore } from "./harness.js";
import type { GlimmerTuning } from "./glimmerTuning.js";

/**
 * Models installed on this computer, served by a local runtime over its OpenAI-compatible API on loopback.
 * Martyn finds them on disk, so they show up before their runtime runs, and starts the runtime when a reply needs it.
 */
export type Installed = { runtime: LocalRuntime; model: string; label: string; size?: number; context?: number };

const urls: Record<LocalRuntime, string> = {
  muse: "http://127.0.0.1:8000/v1",
  ollama: "http://127.0.0.1:11434/v1",
  lmstudio: "http://127.0.0.1:1234/v1",
  llamacpp: "http://127.0.0.1:8080/v1",
  // mlx_lm.server defaults to 8080 too. Martyn starts it on 8081 so both can be installed.
  mlx: "http://127.0.0.1:8081/v1",
  vllm: "http://127.0.0.1:8000/v1",
  jan: "http://127.0.0.1:1337/v1",
};
/** A 30B model takes minutes to load into memory. Past this, starting counts as failed. */
const startLimit = 10 * 60000;

export type Environment = {
  home: string;
  managedRoot?: string;
  env: NodeJS.ProcessEnv;
  fetch: typeof fetch;
  spawn: (command: string, args: string[], options: { cwd?: string; env: NodeJS.ProcessEnv }) => ChildProcess;
  /** Runs a short command and returns its standard output. */
  run: (command: string, args: string[]) => Promise<string>;
};

const defaults = (): Environment => ({
  home: homedir(), env: process.env, fetch: globalThis.fetch,
  spawn: (command, args, options) => processes.spawn(command, args, { ...options, stdio: ["ignore", "ignore", "pipe"], windowsHide: true }),
  run: (command, args) => new Promise((resolve, reject) => processes.execFile(command, args, { timeout: 15000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
    (err, stdout) => err ? reject(err) : resolve(stdout))),
});

const file = (path: string) => { try { return statSync(path).isFile(); } catch { return false; } };
const dirs = (path: string) => { try { return readdirSync(path, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name); } catch { return []; } };

function searchPath(env: Environment) {
  const paths = (env.env.PATH ?? "").split(delimiter).filter(dir => isAbsolute(dir) && !dir.endsWith(join("node_modules", ".bin")));
  paths.push(join(env.home, ".local", "bin"));
  if (process.platform !== "win32") paths.push("/opt/homebrew/bin", "/usr/local/bin");
  return [...new Set(paths)];
}
function binary(env: Environment, name: string, extra: string[] = []) {
  // Windows installers put `ollama.exe` and the like on PATH.
  const names = process.platform === "win32" ? [name + ".exe", name] : [name];
  return [...searchPath(env).flatMap(dir => names.map(item => join(dir, item))), ...extra].find(file);
}
/** Rejects with "Stopped." when the signal fires first. The work itself carries on for anyone else waiting on it. */
function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new Error("Stopped."));
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Muse Inference installs into its own folder, such as ~/Applications/Muse Glimmer 1.5, with a launcher in ~/.local/bin. */
function museInstall(env: Environment) {
  const apps = join(env.home, "Applications");
  const folder = dirs(apps).filter(name => /^Muse\b/i.test(name)).sort().reverse()
    .map(name => join(apps, name)).find(path => file(join(path, ".venv", "bin", "muse-inference")));
  const launcher = join(env.home, ".local", "bin", "glimmer");
  const own = file(launcher) && /muse-inference serve/.test(readFileSync(launcher, "utf8")) ? launcher : undefined;
  const server = folder ? join(folder, ".venv", "bin", "muse-inference") : binary(env, "muse-inference");
  return server ? { folder, launcher: own, server } : undefined;
}

function huggingfaceHub(env: Environment) {
  return env.env.HF_HUB_CACHE || (env.env.HF_HOME ? join(env.env.HF_HOME, "hub") : join(env.home, ".cache", "huggingface", "hub"));
}

function museModels(env: Environment): Installed[] {
  if (!museInstall(env)) return [];
  const hub = huggingfaceHub(env);
  return dirs(hub).flatMap(name => {
    const match = /^models--meta-models--Muse-Glimmer-(\d+(?:\.\d+)?)-(\d+B)\b/i.exec(name);
    // A download that never finished has no snapshot.
    if (!match || !dirs(join(hub, name, "snapshots")).length) return [];
    const [, version, size] = match;
    return [{ runtime: "muse" as const, model: "glimmer_" + version!.replace(".", "_"), label: "Muse Glimmer " + version + " (" + size + ")" }];
  });
}

function ollamaBinary(env: Environment) {
  return binary(env, "ollama", process.platform === "darwin" ? ["/Applications/Ollama.app/Contents/Resources/ollama"] : []);
}

/** Ollama's cloud models (tags such as `cloud` or `120b-cloud`) run on ollama.com, not here, so they aren't local models. */
export function ollamaCloud(name: string) {
  const tag = name.slice(name.lastIndexOf(":") + 1).toLowerCase();
  return tag === "cloud" || tag.endsWith("-cloud");
}

function ollamaManifests(env: Environment): Installed[] {
  const root = join(env.env.OLLAMA_MODELS || join(env.home, ".ollama", "models"), "manifests", "registry.ollama.ai");
  return dirs(root).flatMap(namespace => dirs(join(root, namespace)).flatMap(name => {
    let tags: string[] = [];
    try { tags = readdirSync(join(root, namespace, name)); } catch { /* unreadable folder */ }
    return tags.filter(tag => !tag.startsWith(".") && !ollamaCloud(name + ":" + tag)).map(tag => {
      const model = (namespace === "library" ? "" : namespace + "/") + name + ":" + tag;
      return { runtime: "ollama" as const, model, label: model };
    });
  }));
}

async function ollamaModels(env: Environment): Promise<Installed[]> {
  if (!ollamaBinary(env)) return [];
  try {
    const response = await env.fetch("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(1500) });
    const data = await response.json() as { models?: { name?: unknown; size?: unknown; remote_host?: unknown; remote_model?: unknown }[] };
    if (Array.isArray(data.models)) return data.models.flatMap(row => typeof row.name === "string" && row.name.length <= 200
      && !ollamaCloud(row.name) && row.remote_host === undefined && row.remote_model === undefined
      ? [{ runtime: "ollama" as const, model: row.name, label: row.name, ...(typeof row.size === "number" && { size: row.size }) }] : []);
  } catch { /* Not running: read what is on disk. */ }
  return ollamaManifests(env);
}

function lmsBinary(env: Environment) {
  return [join(env.home, ".lmstudio", "bin", "lms"), join(env.home, ".cache", "lm-studio", "bin", "lms")].find(file);
}

async function lmstudioModels(env: Environment): Promise<Installed[]> {
  const lms = lmsBinary(env);
  if (!lms) return [];
  try {
    const rows = JSON.parse(await env.run(lms, ["ls", "--json"])) as { type?: unknown; modelKey?: unknown; displayName?: unknown; sizeBytes?: unknown; maxContextLength?: unknown }[];
    if (!Array.isArray(rows)) return [];
    return rows.flatMap(row => row.type === "llm" && typeof row.modelKey === "string" && row.modelKey.length <= 300 ? [{
      runtime: "lmstudio" as const, model: row.modelKey,
      label: typeof row.displayName === "string" && row.displayName.length <= 200 ? row.displayName : row.modelKey,
      ...(typeof row.sizeBytes === "number" && { size: row.sizeBytes }),
      ...(typeof row.maxContextLength === "number" && { context: row.maxContextLength }),
    }] : []);
  } catch { return []; }
}

/** llama.cpp keeps the GGUF files `llama-server -hf` downloads in its cache folder. */
function llamaBinary(env: Environment) {
  const managed = env.managedRoot && runtimePath(env.managedRoot);
  return managed && file(managed) ? managed : binary(env, "llama-server");
}
function llamaCache(env: Environment) {
  return env.env.LLAMA_CACHE || (process.platform === "darwin" ? join(env.home, "Library", "Caches", "llama.cpp") : join(env.home, ".cache", "llama.cpp"));
}
function ggufFiles(env: Environment): Array<{ id: string; path: string; quant?: string; context?: number }> {
  const folder = llamaCache(env);
  let names: string[] = [];
  try { names = readdirSync(folder); } catch { /* No cache yet. */ }
  const managed = env.managedRoot ? managedModels(env.managedRoot) : [];
  const paths = new Set(managed.map(item => realpathSync(item.path)));
  // Vision projectors aren't chat models, and a split model loads from its first part.
  const cached = names.filter(name => /\.gguf$/i.test(name) && !/mmproj/i.test(name) && !/-0000[2-9]-of-|-000[1-9]\d-of-/.test(name))
    .map(name => ({ id: name.replace(/\.gguf$/i, "").slice(0, 200), path: join(folder, name) })).filter(item => {
      try { return file(item.path) && !paths.has(realpathSync(item.path)); } catch { return false; }
    });
  return [...managed, ...cached];
}
function llamaModels(env: Environment): Installed[] {
  if (!llamaBinary(env)) return [];
  return ggufFiles(env).map(item => {
    if (!item.quant || !item.context) return { runtime: "llamacpp" as const, model: item.id, label: item.id };
    const name = item.id === glimmerRepo ? "Muse Glimmer 1.5 30B Uncensored" : item.id.split("/").at(-1)!.replace(/-GGUF$/i, "");
    return { runtime: "llamacpp" as const, model: item.id, label: name + " · " + item.quant, context: item.context };
  });
}

/** MLX runs on Apple silicon. mlx_lm.server loads the model a request names from the Hugging Face cache. */
function mlxBinary(env: Environment) { return binary(env, "mlx_lm.server"); }
function mlxModels(env: Environment): Installed[] {
  if (!mlxBinary(env)) return [];
  const hub = huggingfaceHub(env);
  return dirs(hub).flatMap(name => {
    const match = /^models--mlx-community--(.{1,150})$/.exec(name);
    if (!match || !dirs(join(hub, name, "snapshots")).length) return [];
    return [{ runtime: "mlx" as const, model: "mlx-community/" + match[1], label: match[1]! }];
  });
}

/** The models a running server lists, or undefined when nothing answers there. */
async function served(env: Environment, runtime: LocalRuntime) {
  try {
    const response = await env.fetch(urls[runtime] + "/models", { signal: AbortSignal.timeout(1500) });
    if (!response.ok) return undefined;
    const { data } = await response.json() as { data?: { id?: unknown; owned_by?: unknown }[] };
    return Array.isArray(data) ? data.flatMap(row => typeof row.id === "string" && row.id.length <= 300
      ? [{ id: row.id, owner: typeof row.owned_by === "string" ? row.owned_by : "" }] : []) : [];
  } catch { return undefined; }
}
/** Jan also forwards to cloud providers (OpenAI, Anthropic, Groq…). Only models on its own local engines count. */
const janLocalEngines = new Set(["llamacpp", "llama.cpp", "llama-cpp", "cortex", "cortex.llamacpp", "mlx"]);
/** vLLM and Jan are found while they serve. vLLM shares port 8000 with Muse Inference, so it's told apart by its models' owner. */
async function runningModels(env: Environment, runtime: "vllm" | "jan"): Promise<Installed[]> {
  const rows = await served(env, runtime);
  return (rows ?? []).filter(row => runtime === "jan" ? janLocalEngines.has(row.owner.toLowerCase()) : row.owner === "vllm")
    .map(row => ({ runtime, model: row.id, label: row.id }));
}

export type LocalConnection = { routes: Route[]; runtimes: LocalRuntime[] };

export function routeOf(item: Installed): Route {
  const managed = item.runtime === "llamacpp" && item.context !== undefined;
  const known = managed ? undefined : catalogEntry(item.label) ?? catalogEntry(item.model);
  return {
    id: "local:" + item.runtime + ":" + item.model, provider: "local", model: item.model, modelId: item.model, url: urls[item.runtime],
    label: known && item.runtime !== "muse" ? known.name + " · " + item.model : item.label,
    description: (known ? known.bestFor + ". " : "") + "Runs on this computer with " + runtimeNames[item.runtime] + ". " +
      (launchable.includes(item.runtime) ? "Martyn starts it when you select it." : "Keep " + runtimeNames[item.runtime] + " running to use it."),
    ...(item.context !== undefined && { context: item.context }),
    inputPrice: 0, outputPrice: 0, features: ["tools"],
  };
}

export class LocalModels {
  tuning: GlimmerTuning | undefined;
  private servingWeights: string | undefined;
  get startingModel() { return this.starting.size > 0; }
  /** Released before switching from a persistent base model to the private LoRA worker.
   * Never stop a server this app did not start. The caller guards in-flight replies. */
  async releaseForGlimmer() {
    return this.exclusive(() => this.releaseManaged());
  }
  private async releaseManaged() {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    for (const runtime of ["llamacpp", "muse"] as const) {
      if (this.started.has(runtime)) await this.replace(runtime);
      if (await this.answers(runtime)) throw new Error("A separate local server is using " + runtimeNames[runtime] +
        ". Stop it before loading Glimmer so both models do not occupy memory.");
    }
    this.warmSession = undefined;
  }
  async releaseIdleMuse() {
    if (!this.started.has("muse") || this.startingModel) return false;
    this.warmSession = undefined;
    await this.replace("muse");
    return true;
  }
  private readonly env: Environment;
  private routes: Route[] = [];
  /** The model each runtime is starting. A request for another model on the same runtime waits, then switches. */
  private readonly starting = new Map<LocalRuntime, { model: string; done: Promise<void> }>();
  /** Runtimes Martyn started, which it stops when it quits so a 20 GB model doesn't stay in memory. */
  private readonly started = new Map<LocalRuntime, ChildProcess>();
  constructor(env: Partial<Environment> = {}) { this.env = { ...defaults(), ...env }; }

  hasLlamaServer() { return !!llamaBinary(this.env); }

  /** Finds the models installed on this computer. */
  async detect(): Promise<LocalConnection> {
    const [vllm, jan, ...rest] = await Promise.all([runningModels(this.env, "vllm"), runningModels(this.env, "jan"),
      museModels(this.env), ollamaModels(this.env), lmstudioModels(this.env), llamaModels(this.env), mlxModels(this.env)]);
    const installed: Record<LocalRuntime, boolean> = {
      muse: !!museInstall(this.env), ollama: !!ollamaBinary(this.env), lmstudio: !!lmsBinary(this.env),
      llamacpp: !!llamaBinary(this.env), mlx: !!mlxBinary(this.env), vllm: vllm!.length > 0, jan: jan!.length > 0,
    };
    const runtimes = (Object.keys(runtimeNames) as LocalRuntime[]).filter(runtime => installed[runtime]);
    this.routes = [...vllm!, ...jan!, ...rest.flat()].map(routeOf).sort((a, b) => a.label.localeCompare(b.label));
    return { routes: this.routes, runtimes };
  }

  // One managed runtime can replace another. Protect the whole inference
  // step (including its stream), then release before tool calls and approvals
  // so a coordinator can wait for a worker using a different local model.
  private readonly exclusive = semaphore(1);
  private idleTimer: NodeJS.Timeout | undefined;
  private deviceSlot<T>(work: () => Promise<T>) {
    return this.exclusive(async () => {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
      try { return await work(); }
      finally {
        // A selection can prewarm a 30B model without ever submitting a turn.
        // Never unload during a stream or stop a server owned by another app.
        if (this.started.has("muse") || this.started.has("llamacpp")) {
          const timer = setTimeout(() => {
            void this.exclusive(async () => {
              if (this.idleTimer !== timer) return;
              this.idleTimer = undefined;
              for (const runtime of ["muse", "llamacpp"] as const)
                if (this.started.has(runtime)) await this.stop(runtime);
            });
          }, 45_000);
          this.idleTimer = timer;
          timer.unref();
        }
      }
    });
  }
  private warmSession: string | undefined;
  private async withMuseSession<T>(session: unknown, signal: AbortSignal | undefined, send: () => Promise<T>): Promise<T> {
    signal?.throwIfAborted();
    if (this.warmSession && this.warmSession !== session) {
      // Release only our previous inference cache. The chat transcript stays in Martyn.
      const url = urls.muse + "/sessions/" + encodeURIComponent(this.warmSession);
      const timeout = AbortSignal.timeout(3000);
      const release = signal ? AbortSignal.any([signal, timeout]) : timeout;
      // The last stream can finish just before Muse frees its sole transaction slot.
      // Retry only the idempotent close on busy/capacity errors. Never replay the chat.
      for (let attempt = 0; ; attempt++) {
        const result = await this.env.fetch(url, { method: "DELETE", redirect: "error", signal: release });
        if (result.ok || result.status === 404) break;
        if (attempt >= 4 || (result.status !== 409 && result.status !== 429))
          throw new Error("Muse could not release the previous conversation's cache (HTTP " + result.status + ").");
        await result.body?.cancel();
        await delay(30 * 2 ** attempt, undefined, { signal: release });
      }
      this.warmSession = undefined;
    }
    signal?.throwIfAborted();
    this.warmSession = typeof session === "string" ? session : undefined;
    return send();
  }

  route(id: string): Route | undefined {
    const route = this.routes.find(route => route.id === id);
    if (!route || !launchable.includes(id.split(":")[1] as LocalRuntime)) return route;
    return { ...route, withSession: (session, signal, send) => abortable(this.deviceSlot(async () => {
      signal?.throwIfAborted();
      // Another thread may have switched servers while this one used tools.
      await this.ensureReady(route, signal);
      signal?.throwIfAborted();
      return route.id === "local:muse:glimmer_1_5" ? this.withMuseSession(session, signal, send) : send();
    }), signal) };
  }
  models(): Model[] { return this.routes.map(({ url: _url, model: _model, managed: _managed, ...model }) => model); }

  private async ready(runtime: LocalRuntime, model: string) {
    try {
      if (runtime === "muse") {
        const health = await this.env.fetch("http://127.0.0.1:8000/health", { signal: AbortSignal.timeout(2000) });
        if (!health.ok) return false;
      }
      const response = await this.env.fetch(urls[runtime] + "/models", { signal: AbortSignal.timeout(2000) });
      if (!response.ok) return false;
      // Ollama, LM Studio and MLX load the model a request names. The others serve the one they started with.
      if (runtime === "ollama" || runtime === "lmstudio" || runtime === "mlx") return true;
      const { data } = await response.json() as { data?: { id?: unknown }[] };
      const ids = Array.isArray(data) ? data.map(row => row.id) : [];
      if (ids.includes(model)) return true;
      if (runtime === "vllm" || runtime === "jan") return false;
      throw new Error("Another program is using port " + new URL(urls[runtime]).port + (ids.length ? ", serving " + String(ids[0]).slice(0, 80) : "") +
        ". Stop it so Martyn can start " + model + ".");
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Another program")) throw err;
      return false;
    }
  }

  private launch(runtime: LocalRuntime, model: string): ChildProcess {
    const env = { ...this.env.env, PATH: searchPath(this.env).join(delimiter) };
    if (runtime === "muse") {
      const install = museInstall(this.env);
      if (!install) throw new Error("Muse Inference is no longer installed. Refresh Local in Settings.");
      this.servingWeights = model === "glimmer_1_5" ? this.tuning?.path : undefined;
      if (this.servingWeights) {
        return this.env.spawn(install.server, ["serve", "--host", "127.0.0.1", "--port", "8000", "--concurrency", "1",
          "--prefix-cache-entries", "0", "--kv-storage", "q4_gs32_zpf16", "--context", "32768", "--model", this.servingWeights],
          { ...(install.folder && { cwd: install.folder }), env: { ...env, HF_HUB_OFFLINE: "1" } });
      }
      // The installer's launcher carries settings tuned for this computer's memory.
      if (install.launcher) return this.env.spawn(install.launcher, ["--server"], { env });
      return this.env.spawn(install.server, ["serve", "--host", "127.0.0.1", "--port", "8000", "--concurrency", "1", "--context", "32768"],
        { ...(install.folder && { cwd: install.folder }), env: { ...env, HF_HUB_OFFLINE: "1" } });
    }
    if (runtime === "ollama") {
      const ollama = ollamaBinary(this.env);
      if (!ollama) throw new Error("Ollama is no longer installed. Refresh Local in Settings.");
      return this.env.spawn(ollama, ["serve"], { env });
    }
    if (runtime === "llamacpp") {
      const server = llamaBinary(this.env), gguf = ggufFiles(this.env).find(item => item.id === model);
      if (!server || !gguf) throw new Error("This llama.cpp model is no longer installed. Refresh Local in Settings.");
      // --jinja applies the model's own chat template, which tool calls need. The alias names the model as Martyn does.
      return this.env.spawn(server, ["-m", gguf.path, "--alias", model, "--host", "127.0.0.1", "--port", "8080", "--jinja",
        ...("context" in gguf ? ["--ctx-size", String(gguf.context), "--parallel", "1", "--offline", "--no-webui"] : []),
        ...(model === glimmerRepo && this.env.managedRoot && server === runtimePath(this.env.managedRoot) ? glimmerBatches : [])], { env });
    }
    if (runtime === "mlx") {
      const server = mlxBinary(this.env);
      if (!server) throw new Error("MLX is no longer installed. Refresh Local in Settings.");
      return this.env.spawn(server, ["--host", "127.0.0.1", "--port", "8081"], { env: { ...env, HF_HUB_OFFLINE: "1" } });
    }
    const lms = lmsBinary(this.env);
    if (!lms) throw new Error("LM Studio is no longer installed. Refresh Local in Settings.");
    // LM Studio loads a requested model on demand once its server runs.
    return this.env.spawn(lms, ["server", "start"], { env });
  }

  /** Makes sure the model's runtime is serving, starting it if needed. Resolves once it answers. */
  async ensure(route: Route, signal?: AbortSignal, onStatus?: (text: string) => void) {
    this.tuning?.interrupt();
    return abortable(this.deviceSlot(async () => {
      signal?.throwIfAborted();
      await this.ensureReady(route, signal, onStatus);
    }), signal);
  }

  private async ensureReady(route: Route, signal?: AbortSignal, onStatus?: (text: string) => void) {
    const runtime = route.id.split(":")[1] as LocalRuntime;
    if (!(runtime in urls)) throw new Error("Select an available local model.");
    for (;;) {
      let job = this.starting.get(runtime);
      // Another model is starting on this runtime: let it finish, then check again and switch.
      if (job && job.model !== route.model) { await job.done.catch(() => undefined); continue; }
      if (!job) {
        if (runtime === "muse" && route.model === "glimmer_1_5" && this.started.has("muse") && this.servingWeights !== this.tuning?.path)
          await this.releaseIdleMuse();
        try {
          if (await this.ready(runtime, route.model)) return;
        } catch (err) {
          // Martyn's own server is running another model: replace it. One the user started is theirs to stop.
          if (!this.started.has(runtime)) throw err;
          await this.replace(runtime);
        }
        // Someone else began a start while this one checked.
        if (this.starting.has(runtime)) continue;
        const done = this.start(runtime, route.model, signal, onStatus).catch(async err => {
          // Fail over only while loading our own tuned model, before sending any request.
          if (runtime !== "muse" || !this.servingWeights || this.servingWeights !== this.tuning?.path) throw err;
          await this.replace("muse");
          this.tuning.restore();
          await this.start(runtime, route.model, signal, onStatus);
        }).finally(() => { if (this.starting.get(runtime) === job) this.starting.delete(runtime); });
        job = { model: route.model, done };
        this.starting.set(runtime, job);
      }
      onStatus?.("Starting " + route.label + " on this computer…");
      return job.done;
    }
  }

  /** Whether something already answers on the runtime's port, such as a server the user started that is still loading. */
  private async answers(runtime: LocalRuntime) {
    try {
      await this.env.fetch(runtime === "muse" ? "http://127.0.0.1:8000/health" : urls[runtime] + "/models", { signal: AbortSignal.timeout(2000) });
      return true;
    } catch { return false; }
  }

  /** Stops the server Martyn started for a runtime and waits for its port to free. */
  private async replace(runtime: LocalRuntime) {
    await this.stop(runtime);
    for (let tries = 0; tries < 20 && await this.answers(runtime); tries++) await new Promise(resolve => setTimeout(resolve, 500));
  }

  private async start(runtime: LocalRuntime, model: string, signal?: AbortSignal, onStatus?: (text: string) => void) {
    const persistent = runtime !== "lmstudio";
    const name = runtimeNames[runtime];
    let tail = "", exited: number | null | undefined, failed: Error | undefined, child: ChildProcess | undefined;
    if (!launchable.includes(runtime)) {
      throw new Error(await this.answers(runtime) ? name + " isn't serving " + model + " now. Load it in " + name + ", then send again."
        : name + " isn't running. Start it, then send again.");
    }
    if (!await this.answers(runtime)) {
      // One local model at a time: two large models at once would crowd the computer's memory.
      // Waits for them to exit, so the new model doesn't load while the old one still holds its memory.
      await Promise.all([...this.started.keys()].filter(other => other !== runtime).map(other => this.stop(other)));
      let waited = false;
      const device = runtime === "llamacpp" || runtime === "muse" ? await acquireDevice(signal, text => {
        waited = true;
        onStatus?.(text);
      }) : undefined;
      let launched: ChildProcess;
      try {
        signal?.throwIfAborted();
        if (waited) onStatus?.("Starting " + name + " on this computer…");
        launched = child = this.launch(runtime, model);
      }
      catch (error) { device?.(); throw error; }
      if (device) launched.once("close", device);
      if (persistent) this.started.set(runtime, launched);
      launched.stderr?.setEncoding("utf8").on("data", (text: string) => {
        tail = (tail + text).slice(-2000);
        // /models continues to answer even when Metal has permanently failed.
        // Evict only our failed child. Never replay a request or an agent action.
        if (runtime === "llamacpp" && this.started.get(runtime) === launched &&
            /kIOGPUCommandBufferCallbackErrorOutOfMemory|backend is in error state from a previous command buffer failure/.test(tail))
          void this.stop(runtime);
      });
      launched.on("error", err => { failed = err; });
      launched.on("exit", code => { exited = code; if (this.started.get(runtime) === launched) this.started.delete(runtime); });
    }
    const until = Date.now() + startLimit;
    while (Date.now() < until) {
      if (failed) throw new Error("Could not start " + name + ": " + failed.message);
      // `lms server start` exits once the server is up; the others keep running while they serve.
      if (exited !== undefined && (persistent || exited !== 0))
        throw new Error(name + " stopped while starting" + (tail.trim() ? ": " + tail.trim().split("\n").at(-1)!.slice(0, 300) : "."));
      if (await this.ready(runtime, model)) return;
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    if (child) void this.stop(runtime);
    throw new Error(name + " did not finish loading in " + startLimit / 60000 + " minutes.");
  }

  /** Stops a runtime Martyn started. Resolves once it exits, or after a few seconds if it doesn't. */
  private stop(runtime: LocalRuntime): Promise<void> {
    const child = this.started.get(runtime);
    this.started.delete(runtime);
    if (runtime === "muse") this.warmSession = undefined;
    if (!child || child.exitCode !== null || child.signalCode) return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(resolve, 8000);
      timer.unref?.();
      child.once("close", () => { clearTimeout(timer); resolve(); });
      child.kill("SIGTERM");
    });
  }

  /**
   * Test model: starts the model if needed, then sends a short made-up chat that asks for one tool call.
   * The tool is never run and no conversation is sent, so the check shows whether this model can do Martyn's tool work.
   */
  async test(route: Route, signal?: AbortSignal, onStatus?: (text: string) => void): Promise<LocalTest> {
    const began = Date.now();
    await this.ensure(route, signal, onStatus);
    const loaded = Date.now();
    const seconds = (from: number) => Math.round((Date.now() - from) / 100) / 10;
    const startSeconds = Math.round((loaded - began) / 100) / 10;
    onStatus?.("Asking " + route.label + " to call a test tool…");
    let response: { ok: boolean; status: number; body: string };
    const limit = AbortSignal.timeout(5 * 60000);
    // A Stop while a body is still arriving is a Stop, not a failed check.
    const stopped = () => { if (signal?.aborted) throw new Error("Stopped."); };
    try {
      const send = async () => {
        const result = await this.env.fetch(route.url + "/chat/completions", {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: signal ? AbortSignal.any([signal, limit]) : limit,
          body: JSON.stringify({
            model: route.model, stream: false, max_tokens: 400, tool_choice: "auto",
            ...effortFields(route, "default"),
            messages: [
              { role: "system", content: "You are being checked by Martyn. Use the tool you are given when asked." },
              { role: "user", content: "Call the report_status tool with status set to \"ready\". Don't answer in text." },
            ],
            tools: [{ type: "function", function: {
              name: "report_status", description: "Reports that the model can call tools.",
              parameters: { type: "object", properties: { status: { type: "string", enum: ["ready"] } }, required: ["status"] },
            } }],
          }),
        });
        return { ok: result.ok, status: result.status, body: await result.text() };
      };
      response = await (route.withSession ? route.withSession(undefined, signal, send) : send());
    } catch {
      stopped();
      return { answered: false, tools: false, startSeconds, replySeconds: seconds(loaded),
        detail: limit.aborted ? "The model didn't answer within 5 minutes." : "Lost the connection to " + runtimeNames[route.id.split(":")[1] as LocalRuntime] + " while it answered." };
    }
    if (!response.ok) {
      const text = response.body.replace(/\s+/g, " ").slice(0, 200);
      stopped();
      return { answered: false, tools: false, startSeconds, replySeconds: seconds(loaded),
        detail: "The server returned HTTP " + response.status + (text ? ": " + text : ".") };
    }
    let message: { content?: unknown; tool_calls?: { function?: { name?: unknown; arguments?: unknown } }[] } = {};
    try {
      const data = JSON.parse(response.body) as { choices?: { message?: typeof message }[] };
      message = data.choices?.[0]?.message ?? {};
    } catch { stopped(); return { answered: false, tools: false, startSeconds, replySeconds: seconds(loaded), detail: "The server returned unreadable data." }; }
    const call = message.tool_calls?.find(item => item.function?.name === "report_status");
    let args: unknown;
    try { args = JSON.parse(String(call?.function?.arguments ?? "")); } catch { /* Checked below. */ }
    const tools = !!call && (args as { status?: unknown } | undefined)?.status === "ready";
    const replySeconds = seconds(loaded);
    if (tools) return { answered: true, tools, startSeconds, replySeconds, detail: "Chat and tool calls work." };
    if (call) return { answered: true, tools: false, startSeconds, replySeconds, detail: "It called the tool with the wrong arguments, so tool work may be unreliable." };
    const said = typeof message.content === "string" ? message.content.replace(/\s+/g, " ").trim().slice(0, 160) : "";
    return { answered: !!said, tools: false, startSeconds, replySeconds,
      detail: said ? "It answered in text instead of calling the tool. Chat works; tool work may not. It said: " + said
        : "It returned an empty reply." };
  }

  /** Stops the runtimes Martyn started. Ones the user started themselves keep running. */
  stopStarted() { for (const runtime of [...this.started.keys()]) void this.stop(runtime); }
}

/** This computer's memory, in the binary GB Apple and PC makers advertise, free space in the home folder (where models download) and platform. */
export function localSystem(home = homedir()): LocalSystem {
  let freeDiskGB: number | undefined;
  try { const disk = statfsSync(home); freeDiskGB = disk.bavail * disk.bsize / 1e9; } catch { /* Unknown: only memory decides. */ }
  // The NVIDIA kernel driver publishes its version here when a GPU is usable.
  const cuda = process.platform === "linux" ? file("/proc/driver/nvidia/version") : undefined;
  return { memoryGB: totalmem() / 2 ** 30, freeDiskGB, platform: process.platform, arch: process.arch, cuda };
}

export const isGlimmer15 = (route: Route) =>
  route.provider === "local" && catalogEntry(route.model)?.id === "muse-glimmer-1.5-30b";

/** Glimmer 1.5 otherwise defaults to xhigh, even for greetings. Keep an explicit model default available. */
export function effortFields(route: Route, effort: LocalEffort): Record<string, unknown> | undefined {
  if (effort === "default" && isGlimmer15(route)) effort = "low";
  if (effort === "default" || effort === "model") return undefined;
  const runtime = route.id.split(":")[1];
  return runtime === "llamacpp" || runtime === "mlx" ? { chat_template_kwargs: { reasoning_effort: effort } } : { reasoning_effort: effort };
}

export const isLocalModel = (id: string) => typeof id === "string" && id.startsWith("local:");
