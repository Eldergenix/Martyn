import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { NightQueue, type Work } from "./agentQueue.js";
import { agentLock } from "./agentLock.js";
import { AgentRuntime } from "./agentRuntime.js";
import { AgentJournal, digest, redact } from "./agentJournal.js";
import { trainerConfig } from "./agentTrainer.js";
import { chatFolders } from "./chatFolder.js";
import { allowsNoKey, gatewayOptions } from "./gateways.js";
import { automaticExecuTorch, automaticGlimmer } from "../../shared/agentNight.js";
import { activation } from "./glimmerActivation.js";
import { openGlimmer } from "./agentGlimmer.js";
import { semaphore } from "./harness.js";
import { complete } from "./catalog.js";

async function execute(home: string, job: Work, queue: NightQueue, signal: AbortSignal) {
  const { scope, thread, root, plan, id, route } = job;
  const folders = chatFolders(home, async () => undefined);
  async function grant() {
    signal.throwIfAborted();
    const folder = await folders.grant(scope);
    if (!folder || folder.path !== root || folder.id !== job.grant)
      throw new Error("Folder permission changed. Choose the folder again and update the schedule.");
    return root;
  }
  const managed = route.id === automaticGlimmer || route.id === automaticExecuTorch;
  async function checkModel() {
    if (managed) return;
    const account = JSON.parse(await readFile(join(home, "provider-keys.json"), "utf8"))[route.account];
    if (!account?.gateway || account.encrypted || account.signedIn || account.gateway.endpoint !== route.url ||
        (account.gateway.modelIds?.length && !account.gateway.modelIds.includes(route.model)) ||
        gatewayOptions("custom", { endpoint: route.url }).endpoint !== route.url || !allowsNoKey("custom", route.url))
      throw new Error("The local model connection has changed. Update the schedule.");
  }
  await grant();
  await checkModel();
  // The daemon cannot grant a permission, open a remote tool or apply a patch.
  const isolation = plan.sandbox === "vm" ? "Linux VM" : "Docker";
  // On restart a completed run goes straight to its stored verifier result.
  let local: Awaited<ReturnType<typeof openGlimmer>> | undefined;
  // One local inference slot prevents parallel roles from loading duplicate backbones.
  const slot = semaphore(1);
  const runtime = new AgentRuntime(home, grant, async () => false, request => slot(async () => {
    request.signal.throwIfAborted();
    await grant();
    await checkModel();
    if (request.model !== route.id) throw new Error("Background model changed.");
    if (managed && !local) {
      queue.progress(id, "Starting Glimmer on this Mac");
      local = await openGlimmer(home, job, signal, text => queue.progress(id, text));
      queue.progress(id, local.evidence + " · " + isolation);
    }
    return complete({ ...route, label: route.model, provider: "custom", background: true, ...(local && { model: local.model, url: "http://localhost/v1", transport: local.transport }) }, "",
      [{ role: "system", content: request.instruction }, ...request.messages], request.signal,
      request.tools && { ...request.tools, plainSystem: "No tools are available. Report any unfinished work." },
      undefined, request.onCost, request.reflection ? "reflection" : undefined, request.checkpoint);
  }));
  try {
    try {
      queue.progress(id, "Running locally · " + isolation);
      await runtime.run({ id, thread, scope, background: true, notes: "", model: route.id, signal, read: async () => undefined,
        options: { coding: true, mode: plan.mode ?? "freehand", sandbox: plan.sandbox, extended: true, reflect: true, verifier: plan.verifier },
        messages: [{ role: "user", content: plan.task }] });
    } finally { await local?.close(); }
    await grant();
    const log = await AgentJournal.load(home, thread, id);
    const served = local ? local.evidence + ". " : "";
    if (log.pinned?.exitCode !== 0)
      return queue.finish(id, "unverified", served + "Pinned check failed. Saved the result to memory. Training skipped.");
    if (!plan.train) return queue.finish(id, "completed", served + "Verified. Check Runs for the result and Learning for lessons.");
    const config = await trainerConfig();
    if (!config || config.identity !== job.trainer) throw new Error("Trainer changed. Review the selected local weights.");
    if (job.selection && activation(config.identity)?.version !== job.selection)
      throw new Error("The selected Glimmer adapter changed. Update this schedule before training.");
    const state = await runtime.state(scope, thread);
    if (!state.pins.length || digest(state.pins) !== job.benchmark)
      throw new Error("The evaluation set changed. Update this schedule before training.");
    if (log.record.feedback === "rejected") throw new Error("The user rejected this run. Training skipped.");
    queue.progress(id, "Verified · training and evaluating a local adapter");
    const result = await runtime.state(scope, thread, { type: "train", runs: [id], action: plan.codingEval ? "benchmark" : "train" },
      { id, signal, benchmark: job.benchmark, trainer: config.identity, progress: stage => queue.progress(id, stage) });
    const report = result.training;
    if (report?.id !== id) throw new Error("The training outcome is unavailable. Check Learning.");
    queue.finish(id, "completed", served + "Verified · adapter " + report.status, report);
  } finally { runtime.shutdown(); }
}

export async function serveNight(home: string) {
  if (!home || !isAbsolute(home)) throw new Error("Start the service from Agents.");
  process.umask(0o077);
  const release = agentLock(home, "daemon", "The service is already running.");
  const queue = new NightQueue(home);
  const stop = new AbortController();
  const shutdown = () => stop.abort();
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  const beat = setInterval(() => queue.pulse(), 5000);
  try {
    queue.recover();
    queue.pulse();
    while (!stop.signal.aborted) {
      const job = queue.claim();
      if (!job) {
        await delay(2000, undefined, { signal: stop.signal }).catch(() => {});
        continue;
      }
      const cancel = new AbortController();
      const poll = setInterval(() => { if (queue.cancelled(job.id)) cancel.abort(); }, 500);
      try {
        await execute(home, job, queue, AbortSignal.any([stop.signal, cancel.signal]));
      } catch (error) {
        const detail = redact(error instanceof Error ? error.message : "Background job failed.");
        if (cancel.signal.aborted) queue.finish(job.id, "cancelled", "Cancelled");
        else if (/^Pinned check failed · exit /.test(detail)) queue.finish(job.id, "unverified", detail);
        // An OS shutdown leaves the durable job in progress for the next supervisor.
        else if (!stop.signal.aborted) {
          const defer = job.attempts < 4 && /Could not reach the provider|busy in another window|Glimmer is already in use|Endpoint unavailable/.test(detail);
          queue.finish(job.id, defer ? "queued" : "failed", defer ? detail + " Retrying in a minute." : detail);
        }
      } finally { clearInterval(poll); }
    }
  } finally {
    clearInterval(beat);
    queue.pulse(0);
    queue.close();
    release();
  }
}
