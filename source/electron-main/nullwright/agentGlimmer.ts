import { workerPath } from "./workerPath.js";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { Agent } from "undici";
import { automaticExecuTorch, automaticGlimmer } from "../../shared/agentNight.js";
import { glimmerBatches, acquireDevice } from "./glimmerDevice.js";
import { glimmerContext, glimmerOutput, glimmerRunTime } from "./glimmerWindow.js";
import type { Work } from "./agentQueue.js";
import { currentGlimmerAdapter, trainerConfig } from "./agentTrainer.js";
import { activation, adapterHash } from "./glimmerActivation.js";
import { AgentLearning } from "./agentLearning.js";

export async function openGlimmer(home: string, job: Work, signal: AbortSignal, onStatus?: (text: string) => void) {
  if (!job.trainer || (job.route.id !== automaticGlimmer && job.route.id !== automaticExecuTorch))
    throw new Error("Glimmer changed. Update the schedule.");
  return openLocalGlimmer(home, job.route.id === automaticExecuTorch ? "executorch" : "gguf",
    job.root, job.thread, signal, job.trainer, job.selection, onStatus);
}

/** The app and daemon share the trainer lock. Release the whole server and its
 * worker before allowing any other managed model to allocate unified memory. */
export async function openLocalGlimmer(home: string, kind: "gguf" | "executorch", root: string | undefined,
                                      thread: string, signal: AbortSignal, expectedIdentity?: string, expectedSelection?: string,
                                      onStatus?: (text: string) => void) {
  signal.throwIfAborted();
  const release = await acquireDevice(signal, onStatus, { home, background: expectedIdentity !== undefined });
  let dir: string | undefined, dispatcher: Agent | undefined, stop: (() => Promise<void>) | undefined;
  const closed = new AbortController();
  let closing: Promise<void> | undefined;
  const abort = () => { void close().catch(() => {}); };
  function close() {
    return closing ??= (async () => {
      signal.removeEventListener("abort", abort);
      closed.abort();
      try {
        await stop?.();
        await dispatcher?.destroy();
      } finally {
        release();
        if (dir) await rm(dir, { recursive: true, force: true });
      }
    })();
  }

  try {
    signal.throwIfAborted();
    onStatus?.("Starting Glimmer on this computer…");
    const config = await trainerConfig();
    if (!config?.llama || (expectedIdentity !== undefined && config.identity !== expectedIdentity))
      throw new Error("Glimmer changed. Check the local training model and schedule.");
    const seed = activation(config.identity);
    if (expectedSelection && seed?.version !== expectedSelection) throw new Error("Local LoRA selection changed. Update the schedule.");
    const project = root ? await currentGlimmerAdapter(home, root, config.identity,
      await new AgentLearning(home, root, thread).pins(), seed, kind) : undefined;
    const installed = kind === "executorch" && seed?.pteAdapter ? seed.pteAdapter : seed;
    const adapter = project?.path ?? (installed && join(installed.directory, "adapter.gguf"));
    const pte = seed?.pte;
    const sha256 = adapter && await adapterHash(adapter);
    if (installed && sha256 !== (project?.sha256 ?? installed.sha256)) throw new Error("The approved Glimmer adapter changed.");
    const gguf = kind === "gguf", model = gguf ? "glimmer" : "glimmer_1_5";
    const scale = gguf ? 1 : seed?.pteScale;
    if (!gguf && (!pte || !scale || !adapter || !sha256 || !isAbsolute(pte) || !pte.endsWith(".pte") || /[\r\n]/.test(pte)))
      throw new Error("A verified local Glimmer ExecuTorch export is required.");
    if (adapter !== undefined && !isAbsolute(adapter)) throw new Error("Invalid Glimmer adapter path.");

    dir = await mkdtemp("/tmp/martyn-glimmer-");
    const socketPath = join(dir, "model.sock");
    const origin = "http://localhost";
    dispatcher = new Agent({ connections: 1, socketPath, headersTimeout: glimmerRunTime, bodyTimeout: glimmerRunTime });
    const binary = gguf ? join(dirname(config.llama), "llama-server") : config.python;
    const args = gguf ? [
      "-m", config.model, "--alias", model, "--host", socketPath, "--offline", "--no-webui",
      "--ctx-size", String(glimmerContext), "--parallel", "1", ...glimmerBatches,
      "--no-context-shift", "--predict", String(glimmerOutput), "--timeout", String(glimmerRunTime / 1000),
      "--reasoning-effort", "low", "--jinja",
      ...(adapter ? ["--lora", adapter] : []),
    ] : [
      "-I", workerPath("..", "training", "glimmer_chat.py"), "--context", String(glimmerContext),
      "--model", pte!, "--adapter", adapter!, "--scale", String(scale), "--socket", socketPath,
    ];
    signal.throwIfAborted();
    const child = spawn(binary, args, {
      detached: true, stdio: ["ignore", "ignore", "pipe"], cwd: dir,
      env: { HOME: homedir(), PATH: "/usr/bin:/bin:/usr/sbin:/sbin", TMPDIR: process.env.TMPDIR,
        HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", PYTHONNOUSERSITE: "1", PYTHONUNBUFFERED: "1" },
    });
    let detail = "", loadedPath: string | undefined, started = false, ended = false;
    createInterface({ input: child.stderr }).on("line", line => {
      detail = (detail + "\n" + line).slice(-600);
      if (line.startsWith("Model: ")) loadedPath = line.slice("Model: ".length);
      if (line.endsWith("Application startup complete.")) started = true;
    });
    child.on("error", error => { detail = error.message; });
    child.once("exit", () => closed.abort());
    const exit = new Promise<void>(resolve => child.once("close", () => { ended = true; resolve(); }));
    function kill(name: NodeJS.Signals) {
      if (ended || !child.pid) return;
      try { process.kill(-child.pid, name); }
      catch { if (child.exitCode === null && !child.signalCode) child.kill(name); }
    }
    const force = () => kill("SIGKILL");
    process.once("exit", force);
    stop = async () => {
      kill("SIGTERM");
      const timer = setTimeout(force, 4000);
      try { await exit; }
      finally { clearTimeout(timer); process.off("exit", force); }
    };
    signal.addEventListener("abort", abort, { once: true });

    // Never follow a redirect or use a caller-supplied host. Keep cancellation
    // and streaming intact while the one connection queues parallel roles.
    const transport: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (!(request.method === "POST" && path === "/v1/chat/completions") &&
          !(request.method === "GET" && (path === "/v1/models" || path === "/lora-adapters")))
        throw new Error("Unsupported local Glimmer request.");
      const life = AbortSignal.any([signal, closed.signal, request.signal, AbortSignal.timeout(glimmerRunTime)]);
      life.throwIfAborted();
      return fetch(new Request(origin + path, request), { dispatcher, redirect: "error", signal: life } as RequestInit);
    };

    const start = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
    while (!ended && !closed.signal.aborted) {
      start.throwIfAborted();
      // Check both the original PTE and the sidecar read back by this worker.
      if (gguf || started) {
        if (!gguf && loadedPath !== pte) throw new Error("Muse loaded a different ExecuTorch model.");
        const probe = AbortSignal.any([start, AbortSignal.timeout(3000)]);
        const res = await transport(origin + "/v1/models", { signal: probe }).catch(() => undefined);
        if (res?.ok) {
          const models = await res.json() as { data?: { id?: string }[] };
          if (models.data?.length !== 1 || models.data[0]?.id !== model)
            throw new Error("Unexpected local Glimmer model.");
          const readback = await transport(origin + "/lora-adapters", { signal: probe });
          const loaded = readback.ok ? await readback.json() : undefined;
          if (!Array.isArray(loaded) || (adapter
            ? loaded.length !== 1 || loaded[0]?.scale !== scale || (gguf ? loaded[0]?.path !== adapter
              : loaded[0]?.sha256 !== sha256 || loaded[0]?.pairs !== 417)
            : loaded.length !== 0)) throw new Error("Glimmer did not load the expected LoRA adapter.");
          start.throwIfAborted();
          closed.signal.throwIfAborted();
          const evidence = (gguf ? "GGUF" : "ExecuTorch weights via MLX") +
            (sha256 ? " · LoRA " + sha256.slice(0, 12) + " · scale " + scale : " · base");
          return { transport, close, adapter, model, evidence };
        }
        await res?.body?.cancel();
      }
      await delay(400, undefined, { signal: start });
    }
    throw new Error("Unable to start local Glimmer. " + detail);
  } catch (error) { await close(); throw error; }
}
