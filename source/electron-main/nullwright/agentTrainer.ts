import { reserveGlimmerDevice } from "./glimmerDevice.js";
import { localRuntimeRoot } from "./localRuntimeRoot.js";
import { workerPath } from "./workerPath.js";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { activation, adapterHash, type Activation, type GlimmerKind, type CodingRun, type Guard } from "./glimmerActivation.js";
import { agentLock } from "./agentLock.js";
import { vmStatus } from "./agentVM.js";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { mkdir, mkdtemp, readFile, readdir, stat, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type { TrainingAction, TrainingReport, TrainingTrace } from "../../shared/agentTrainer.js";
import type { LearningPin } from "../../shared/agentLearning.js";

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const key = (text: string) => digest(text.toLowerCase().trim().replace(/\s+/g, " "));
const jsonl = (rows: unknown[]) => rows.map(row => JSON.stringify(row) + "\n").join("");
const privateFile = { mode: 0o600, flag: "wx" };
const budget = 128;


type Example = {
  kind: "solution" | "route" | "repair"; source: string; group: string; domain: string;
  adapter: string; prompt: string; answer: string;
};
type Seed = Example & { passed: boolean; tools: string[] | undefined };

function adapterName(trace: TrainingTrace) {
  const role = trace.role?.toLowerCase() ?? "";
  if (trace.workflow === "sage") {
    const name = role.match(/planner|solver|challenger|critic/)?.[0];
    if (name) return "sage_" + name;
  }
  if (trace.workflow === "neuromas") {
    if (/aggregat|final/.test(role)) return "graph_output";
    const numbers = role.match(/[0-9]+/g);
    if (numbers?.length === 2 && /^[1-3]$/.test(numbers[0]!) && /^[1-2]$/.test(numbers[1]!))
      return "graph_" + numbers.join("_");
  }
  return "default";
}

// The caller selects task text, attributable answers and tool names. Do not copy tool
// arguments, raw requests or command output. The credential filter is only a backstop.
function seeds(traces: TrainingTrace[]) {
  if (!Array.isArray(traces) || !traces.length || traces.length > 512)
    throw new Error("Select between 1 and 512 runs with verifier outcomes.");
  const rows = new Map<string, Seed>();
  const sensitive = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:bearer\s+|sk-|gh[pousr]_)[\w.-]{12,}|(?:password|api[_-]?key|access[_-]?token)\s*[:=]\s*["']?[\w.-]{8,}/i;
  for (const trace of traces) {
    if (typeof trace?.passed !== "boolean" || typeof trace.task !== "string" || typeof trace.answer !== "string" ||
        typeof trace.id !== "string" || !trace.id || !trace.task.trim() || !trace.answer.trim()) continue;
    const adapter = adapterName(trace);
    const prompt = (adapter === "default" ? trace.task : trace.input?.trim() || trace.task).trim();
    // The verifier executes the file. A single Markdown fence around the same
    // code in chat is presentation, and conflicts with a source-only target.
    const reply = trace.answer.trim();
    const sourceOnly = adapter === "default" && /\b(?:only (?:the )?(?:valid )?(?:\w+ )?(?:implementation|source|code)|no markdown)\b/i.test(prompt);
    const block = sourceOnly && /^`{3}[\w.+#-]*[ \t]*\r?\n([\s\S]+)\r?\n`{3}$/.exec(reply);
    const answer = block && !block[1]!.includes("```") ? block[1]!.trimEnd() : reply;
    if (!answer.trim()) continue;
    if (Math.max(trace.task.length, prompt.length, answer.length) > 32_000 ||
        sensitive.test([trace.task, prompt, answer].join("\n"))) continue;
    // An imported reference solution has no tool telemetry. Only an observed
    // empty list demonstrates that this model solved the task unaided.
    const tools = trace.tools && [...new Set(trace.tools.filter(name => /^[\w.-]{1,72}$/.test(name)))].slice(0, 16);
    const domain = trace.domain && /^[\w./ -]{1,80}$/.test(trace.domain) ? trace.domain.toLowerCase()
      : trace.task.match(/\b[\w-]+\.(ts[x]?|js[x]?|py|swift|rs|go|java|sql|css|json)\b/i)?.[1]?.toLowerCase() ?? "general";
    const group = key(trace.task);
    const id = [group, adapter, key(prompt), digest(answer), trace.passed].join("/");
    if (!rows.has(id)) rows.set(id, {
      kind: "solution", source: digest(trace.id), group, domain, adapter, prompt, answer, passed: trace.passed, tools,
    });
  }
  return [...rows.values()];
}

/** Pick whole tasks before synthesis, keeping every role, retry and correction on the same side. */
function split(rows: Seed[], pins: readonly LearningPin[]) {
  if (pins.length) return pins.map(({ id, prompt, expected }): Example => ({
    kind: "solution", adapter: "default", domain: "pinned", group: key(prompt), source: digest(id),
    prompt: prompt.trim(), answer: expected.trim(),
  }));
  const groups = [...new Set(rows.filter(row => row.passed).map(row => row.group))].sort();
  if (groups.length < 2) return [];
  const held = new Set(groups.slice(0, Math.min(16, Math.ceil(groups.length / 5))));
  const examples = new Map<string, Example>();
  for (const { passed, tools: _, ...row } of rows) {
    const id = row.group + "/" + row.adapter;
    if (passed && held.has(row.group) && !examples.has(id)) examples.set(id, row);
  }
  return [...examples.values()];
}

function align(rows: Seed[], heldOut: Example[]) {
  const reserved = new Set(heldOut.map(item => item.group));
  const train = rows.filter(row => !reserved.has(row.group) && !reserved.has(key(row.prompt)));
  const domains = new Map<string, Seed[]>();
  for (const row of train) {
    if (!domains.has(row.domain)) domains.set(row.domain, []);
    domains.get(row.domain)!.push(row);
  }
  // A weak capability gets first choice, but only one example per domain per sweep.
  // A tool-assisted success cannot be counted toward unaided accuracy.
  const branches = [...domains].map(([domain, items]) => {
    const direct = items.filter(item => item.tools?.length === 0 && item.adapter === "default");
    const correct = direct.filter(item => item.passed).length;
    const failures = items.filter(item => !item.passed);
    const strength = failures.length * 2 >= items.length || correct < direct.length / 2 ? "weak"
      : direct.length >= 3 && correct / direct.length >= 0.8 ? "strong" : "ambiguous";
    const solutions: Example[] = [], synthetic: Example[] = [];
    for (const { passed, tools, ...row } of items) {
      if (!passed) continue;
      solutions.push(row);
      if (row.adapter !== "default") continue;
      // Derive a routing target only when the successful trace demonstrates it.
      const strategy = strength === "strong" && tools?.length === 0 ? "direct" : strength !== "strong" && tools?.length ? "use_tools" : "";
      if (strategy) synthetic.push({ ...row, kind: "route",
        prompt: "Choose direct or use_tools. Return JSON with strategy and tools for this task.\n" + row.prompt,
        answer: JSON.stringify({ strategy, tools }) });
      const prior = failures.find(f => f.group === row.group && f.adapter === row.adapter && f.answer !== row.answer);
      if (prior) synthetic.push({ ...row, kind: "repair", prompt: "Correct the failed attempt for this task.\n" +
        JSON.stringify({ task: row.prompt, failedAttempt: prior.answer }) });
    }
    return { domain, strength, direct: direct.length, correct, failed: failures.length,
      candidates: [...solutions, ...synthetic], retained: 0 };
  }).sort((a, b) => Number(b.strength === "weak") - Number(a.strength === "weak") || b.failed - a.failed);
  // Keep the first verified answer for each prompt and adapter. Report diversity below.
  const kept = new Map<string, Example>();
  for (let i = 0; kept.size < budget && branches.some(node => i < node.candidates.length); i++) {
    for (const node of branches) {
      const item = node.candidates[i];
      if (!item || item.prompt.length > 32_000) continue;
      const id = item.adapter + "/" + key(item.prompt);
      if (kept.has(id)) continue;
      kept.set(id, item);
      node.retained++;
      if (kept.size === budget) break;
    }
  }
  const examples = [...kept.values()];
  if (!examples.length) throw new Error("Select a distinct, verified successful task outside the evaluation set. Empty, sensitive or oversized examples are skipped.");
  const feedback = train.filter(item => !item.passed && item.adapter !== "default" &&
    examples.some(e => e.adapter === item.adapter && e.group === item.group)).slice(0, budget);
  const report = {
    budget, samples: examples.length, heldOut: heldOut.length, negativeSignals: feedback.length,
    synthesized: examples.filter(item => item.kind !== "solution").length,
    distinctAnswers: new Set(examples.map(item => key(item.answer))).size,
    domains: branches.map(({ candidates, ...entry }) => ({ ...entry, generated: candidates.length })),
  };
  return { examples, feedback, report };
}

type Score = { exact: boolean; loss: number };
export function compareCoding(prior: CodingRun, candidate: CodingRun, expectedIds?: readonly string[]) {
  // The desktop uses the ten original tasks. Additional research suites
  // supply their ordered IDs from the frozen cases, never from a model run.
  const required = expectedIds?.length ?? 10;
  const valid = (run: CodingRun) => (run?.runtime === "gguf" || run?.runtime === "pte-mlx") && /^[a-f0-9]{64}$/.test(run.protocol) &&
    (run.adapter === null ? run.loaded?.length === 0 : /^[a-f0-9]{64}$/.test(run.adapter) &&
      run.loaded?.length === 1 && (run.runtime === "gguf" ? run.loaded[0]?.scale === 1 :
        run.loaded[0]?.pairs === 417 && [1, 0.5, 0.25, 0.125].includes(run.loaded[0].scale) &&
        /^[a-f0-9]{64}$/.test(run.loaded[0].sha256 ?? ""))) &&
    required > 0 && run.runs?.length === required && new Set(run.runs.map(item => item.id)).size === required &&
    run.runs.every((item, i) => (!expectedIds || item.id === expectedIds[i]) &&
      typeof item.id === "string" && !!item.id && typeof item.passed === "boolean" &&
      (!item.passed || item.exit === 0 && item.finish === "stop"));
  if (!valid(prior) || !valid(candidate) || !candidate.adapter || candidate.adapter === prior.adapter ||
      (prior.adapter && prior.loaded[0]!.scale !== candidate.loaded[0]!.scale) ||
      prior.runtime !== candidate.runtime || prior.protocol !== candidate.protocol || prior.runs.some((item, i) => item.id !== candidate.runs[i]!.id))
    throw new Error("Missing or mismatched paired coding results. Candidate left inactive.");
  const total = prior.runs.length;
  const count = (run: CodingRun) => run.runs.filter(row => row.passed).length;
  const changes = (success: boolean) => candidate.runs.filter((row, i) =>
    row.passed === success && row.passed !== prior.runs[i]!.passed).map(row => row.id);
  return { total, prior: count(prior), candidate: count(candidate), gained: changes(true), lost: changes(false) };
}

type Evaluation = {
  before: Score[]; after: Score[]; controls?: string[];
  coverage?: { layers: number; rank: number; projections: number; steps: number };
  coding?: ReturnType<typeof compareCoding>;
};

/** Reject missing evidence, any previously solved case lost, empty success or worse mean answer loss. */
export function assessTraining(evaluation: Evaluation, heldOut: number, requireCodingGain = true) {
  const count = heldOut + (evaluation?.controls?.length ?? 0);
  const valid = (rows: Score[]) => Array.isArray(rows) && rows.length === count &&
    rows.every(row => typeof row?.exact === "boolean" && Number.isFinite(row.loss) && row.loss >= 0);
  if (heldOut < 1 || !valid(evaluation?.before) || !valid(evaluation?.after))
    throw new Error("The trainer did not return complete baseline and candidate results.");
  const { before, after } = evaluation;
  const passes = (rows: Score[]) => rows.filter(row => row.exact).length;
  const loss = (rows: Score[]) => rows.reduce((sum, row) => sum + row.loss, 0) / count;
  const { coding } = evaluation;
  const accepted = (!coding || ((!requireCodingGain || coding.gained.length > 0) && !coding.lost.length)) &&
    passes(after.slice(0, heldOut)) > 0 && before.every((row, i) =>
    (!row.exact || after[i]!.exact) && (i < heldOut || row.loss >= after[i]!.loss)) &&
    loss(after) <= loss(before) && (passes(after) > passes(before) || loss(after) < loss(before));
  const c = evaluation.coverage;
  const summary = (c ? `Rank ${c.rank} · ${c.layers} layers · ${c.projections} projections per adapter · ${c.steps} steps. ` : "") + "Exact answers " + passes(before) + "/" + count + " → " + passes(after) + "/" + count +
    ", mean loss " + loss(before).toFixed(4) + " → " + loss(after).toFixed(4) + "." +
    (coding ? ` Coding tasks ${coding.prior}/${coding.total} → ${coding.candidate}/${coding.total}.` +
      (coding.lost.length ? " Lost " + coding.lost.join(", ") + "." : !coding.gained.length ? " No new passes." : "") : "");
  return { accepted, summary };
}

async function optional(path: string) {
  try { return await readFile(path, "utf8"); }
  catch (err) { if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err; }
}

// Never accept trainer executables, libraries or paths from a project, model or renderer.
// Automatic selection is deliberately narrow. Multiple Glimmer backbones need an explicit choice.
export async function trainerConfig() {
  const gguf = join(homedir(), "Library", "Application Support", "Nullwright", "gguf");
  let model = process.env.MARTYN_TRAINER_MODEL;
  if (!model && process.platform === "darwin" && typeof __dirname !== "undefined") {
    const dir = join(gguf, "models");
    const choices: string[] = [];
    for (const folder of await readdir(dir).catch(() => [])) {
      if (!/^[a-f0-9]{64}$/.test(folder)) continue;
      for (const file of await readdir(join(dir, folder)).catch(() => []))
        if (/^Muse-Glimmer-1[.]5-.*[.]gguf$/i.test(file)) choices.push(join(dir, folder, file));
    }
    if (choices.length === 1) model = choices[0];
  }
  if (!model || !isAbsolute(model)) return;
  const glimmer = model.toLowerCase().endsWith(".gguf");
  const build = localRuntimeRoot();
  const python = process.env.MARTYN_TRAINER_PYTHON || (glimmer && build
    ? join(build, "gguf-python", "bin", "python") : "");
  if (!isAbsolute(python) || !(await stat(python).catch(() => undefined))?.isFile()) return;
  const llama = glimmer ? process.env.MARTYN_TRAINER_LLAMA || join(gguf, "llama-b13489", "libllama.dylib") : undefined;
  if (llama && (!isAbsolute(llama) || !(await stat(llama).catch(() => undefined))?.isFile())) return;
  const file = await stat(model).catch(() => undefined);
  if (!file || (glimmer ? !file.isFile() : !file.isDirectory())) return;
  const identity = digest(JSON.stringify([model, file.size, file.mtimeMs, python, llama]));
  return { model, python, llama, identity };
}
type Config = NonNullable<Awaited<ReturnType<typeof trainerConfig>>>;

// Start fresh inference servers sequentially so training and generation never
// hold the same 30B model in unified memory at the same time.
export async function runCodingSuite(config: Config, result: string, adapter?: string, baseline?: string,
                                    signal?: AbortSignal, progress?: (stage: string) => void,
                                    guard?: Guard): Promise<CodingRun> {
  const script = workerPath("..", "training", "benchmark", "run.mjs");
  if (!config.llama) throw new Error("The coding benchmark needs a local Glimmer GGUF.");
  const phase = guard ? guard.runtime + " " + guard.suite : baseline ? "candidate" : "baseline";
  progress?.("Checking coding " + phase + " in offline VMs");
  const worker = promisify(execFile)(process.execPath, [script, "--runtime", guard?.runtime ?? "gguf", "--out", result,
    ...(guard ? ["--suite", guard.suite] : []),
    ...(guard?.runtime === "pte-mlx" ? ["--scale", String(guard.baseline.loaded[0]!.scale)] : []),
    ...(adapter ? ["--adapter", adapter] : []), ...(baseline ? ["--before", baseline] : [])], {
    cwd: dirname(result), timeout: 60 * 60_000, maxBuffer: 512 * 1024, windowsHide: true, ...(signal && { signal }),
    env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", TMPDIR: process.env.TMPDIR,
      ELECTRON_RUN_AS_NODE: "1", MARTYN_BENCHMARK_RUNTIME: "bundled", MARTYN_VM_HOME: process.env.MARTYN_VM_HOME,
      MARTYN_TRAINER_PYTHON: config.python, MARTYN_TRAINER_MODEL: config.model, MARTYN_TRAINER_LLAMA: config.llama },
  });
  if (progress && worker.child.stdout) {
    let completed = 0;
    createInterface({ input: worker.child.stdout }).on("line", line => {
      if (!signal?.aborted && / (PASS|FAIL) /.test(line)) progress(`Coding ${phase} · ${++completed} of ${guard?.baseline.runs.length ?? 10}`);
    });
  }
  await worker.catch(error => {
    signal?.throwIfAborted();
    const detail = /^Error: ([^\r\n]{1,180})/m.exec(String(error.stderr))?.[1];
    throw new Error("Coding " + phase + " failed. " + (detail || "Check llama-server, the Linux VM pool and available memory."));
  });
  return JSON.parse(await readFile(result, "utf8"));
}

async function train(config: Config, directory: string, previous: string, signal?: AbortSignal, progress?: (stage: string) => void): Promise<Evaluation> {
  const { model, python, llama } = config;
  const script = workerPath("..", "training", llama ? "gguf_worker.py" : "worker.py");
  const worker = promisify(execFile)(python, ["-I", script, model, directory, previous], {
    cwd: directory, timeout: 2 * 60 * 60 * 1000, maxBuffer: 512 * 1024, windowsHide: true, ...(signal && { signal }),
    env: { ...(llama && { MARTYN_TRAINER_LLAMA: llama }), HOME: process.env.HOME, SYSTEMROOT: process.env.SYSTEMROOT, TMPDIR: process.env.TMPDIR,
      HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1",
      HF_HUB_DISABLE_IMPLICIT_TOKEN: "1", TOKENIZERS_PARALLELISM: "false" },
  });
  if (progress && worker.child.stderr) {
    const lines = createInterface({ input: worker.child.stderr });
    lines.on("line", line => {
      if (!signal?.aborted && line.startsWith("MARTYN_PROGRESS: ")) progress(line.slice(17, 137));
    });
  }
  const { stdout } = await worker.catch(error => {
    signal?.throwIfAborted();
    const detail = /MARTYN_TRAINER: ([^\r\n]{1,250})/.exec(String(error.stderr))?.[1];
    throw new Error(detail || "Offline training failed. Check the selected runtime, local model files and available memory.");
  });
  const evaluation: Evaluation = JSON.parse(stdout);
  if (llama) {
    const coverage = evaluation.coverage;
    if (!coverage || coverage.layers !== 52 || coverage.rank !== 8 || coverage.projections !== 417 ||
        !Number.isInteger(coverage.steps) || coverage.steps < 1)
      throw new Error("The Glimmer worker did not confirm updates across all 52 layers. Candidate left inactive.");
  }
  return evaluation;
}

// A project tuned on one seed cannot shadow a newer selection. Standalone
// benchmark profiles always start from the raw backbone.
function seedFor(scope: string, identity?: string) {
  return scope === "coding-benchmark" || !identity ? undefined : activation(identity);
}

async function guardUpdate(config: Config, staging: string, prior: readonly Guard[], signal?: AbortSignal,
                           progress?: (stage: string) => void) {
  const next: Guard[] = [];
  const total = { total: 0, prior: 0, candidate: 0, gained: [] as string[], lost: [] as string[] };
  // Check the suites most affected by truncation first. A regression can
  // stop the job early, but an approval still requires every paired run.
  const order = prior.map(({ baseline }, index) => ({
    index, truncated: baseline.runs.filter(row => row.finish === "length").length,
  })).sort((a, b) => b.truncated - a.truncated);
  for (const { index } of order) {
    const guard = prior[index]!;
    signal?.throwIfAborted();
    const name = guard.runtime + "-" + guard.suite;
    const after = await runCodingSuite(config, join(staging, name + ".json"), join(staging, "adapter", "adapter.gguf"),
      undefined, signal, progress, guard);
    const stats = compareCoding(guard.baseline, after, guard.baseline.runs.map(row => row.id));
    for (const key of ["total", "prior", "candidate"] as const) total[key] += stats[key];
    for (const key of ["gained", "lost"] as const) total[key].push(...stats[key].map(id => name + "/" + id));
    next[index] = { ...guard, baseline: after };
    if (stats.lost.length) break; // No aggregate gain can rescue a lost case.
  }
  return { total, next };
}

function lineage(home: string, scope: string, identity: string | undefined, pins: readonly LearningPin[], seed?: Activation) {
  const id = digest(JSON.stringify([scope, identity, pins.map(p => [p.prompt, p.expected]), ...(seed ? [seed.version] : [])]));
  return join(home, ".ide-agent", "training", id);
}

export async function currentGlimmerAdapter(home: string, scope: string, identity: string, pins: readonly LearningPin[],
                                            seed = seedFor(scope, identity), kind: GlimmerKind = "gguf") {
  const root = lineage(home, scope, identity, pins, seed);
  const pointer = await optional(join(root, "current.json"));
  if (!pointer) return;
  const { id } = JSON.parse(pointer);
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid checkpoint reference.");
  const dir = join(root, id);
  const evaluation = JSON.parse(await readFile(join(dir, "evaluation.json"), "utf8"));
  if (!evaluation.accepted || seed && (evaluation.seed !== seed.version || !/^[a-f0-9]{64}$/.test(evaluation.sha256)))
    throw new Error("This checkpoint did not pass evaluation.");
  if (kind === "executorch" && evaluation.transfer !== undefined) {
    if (!seed?.pte || !evaluation.transfer?.accepted || !/^[a-f0-9]{64}$/.test(evaluation.transfer.sha256))
      throw new Error("The approved PTE adapter is unavailable.");
    return { path: join(dir, "adapter-pte", "adapter.gguf"), sha256: evaluation.transfer.sha256 as string };
  }
  return { path: join(dir, "adapter", "adapter.gguf"), sha256: evaluation.sha256 as string | undefined };
}

export class AgentTrainer {
  constructor(private readonly userData: string) {}

  async rollback(scope: string, pins: readonly LearningPin[], id: string) {
    const config = await trainerConfig();
    if (!config || !/^[a-f0-9-]{36}$/.test(id)) throw new Error("Select a valid local training result.");
    const seed = config.llama ? seedFor(scope, config.identity) : undefined;
    const root = lineage(this.userData, scope, config.identity, pins, seed);
    const release = agentLock(this.userData, "trainer", "A local training job is already running.");
    try {
      const pointer = join(root, "current.json");
      const head = JSON.parse(await optional(pointer) ?? "{}");
      if (head.id !== id) throw new Error("This is no longer the active checkpoint for these evaluation prompts.");
      const previous = head.previous;
      if (!previous) {
        await rm(pointer);
        return seed ? "Restored the installed Glimmer LoRA." : "The next local run will use the original model.";
      }
      if (typeof previous !== "string" || !/^[a-f0-9-]{36}$/.test(previous) ||
          !JSON.parse(await readFile(join(root, previous, "evaluation.json"), "utf8")).accepted)
        throw new Error("Previous checkpoint unavailable. The selection is unchanged.");
      const temp = join(root, randomUUID() + ".json");
      const previousHead = await optional(join(root, previous, "checkpoint.json"));
      await writeFile(temp, previousHead ?? JSON.stringify({ id: previous, previous: "" }), privateFile);
      await rename(temp, pointer);
      return "Restored the previous local checkpoint.";
    } finally { release(); }
  }

  async run(scope: string, traces: TrainingTrace[], action: TrainingAction = "prepare", signal?: AbortSignal,
            pins: readonly LearningPin[] = [], cycle?: { id: string; trainer: string; current: () => Promise<boolean>; progress: (stage: string) => void }): Promise<TrainingReport> {
    if (!scope || !["prepare", "train", "benchmark"].includes(action)) throw new Error("Invalid training request.");
    // Changing the evaluation set or backbone starts a fresh lineage. Never inherit an
    // adapter that could already have been trained on a newly pinned test case.
    signal?.throwIfAborted();
    const config = await trainerConfig();
    const cycleId = cycle?.id;
    if (cycle && config?.identity !== cycle.trainer) throw new Error("Training configuration has changed.");
    const seed = config?.llama ? seedFor(scope, config.identity) : undefined;
    const root = lineage(this.userData, scope, config?.identity ?? process.env.MARTYN_TRAINER_MODEL, pins, seed);
    const release = agentLock(this.userData, "trainer", "A local training job is already running.");
    let releaseDevice: (() => void) | undefined;
    let staging: string | undefined;
    try {
      signal?.throwIfAborted();
      if (cycleId && !/^[a-f0-9-]{36}$/.test(cycleId)) throw new Error("Invalid training cycle.");
      const id = cycleId ?? randomUUID(), directory = join(root, id);
      const pointer = join(root, "current.json");
      // Publish a completed directory in one rename. A crash before that point can only
      // leave an inactive scratch directory. A crash afterwards can complete promotion
      // without training again or replacing a newer adapter from a different job.
      const publish = async (report: TrainingReport) => {
        if (report.status !== "promoted") return report;
        const pending = join(directory, "promotion.json");
        const next = await optional(pending);
        if (!next) return report;
        const head = await optional(pointer);
        if ((head ? JSON.parse(head).id : "") !== JSON.parse(next).previous)
          throw new Error("A different checkpoint became active. Candidate left inactive.");
        if (seed && seedFor(scope, config?.identity)?.version !== seed.version)
          throw new Error("The selected LoRA changed. Candidate left inactive.");
        if (cycle && (!await cycle.current() || (await trainerConfig())?.identity !== cycle.trainer))
          throw new Error("Training inputs changed. Candidate left inactive.");
        signal?.throwIfAborted();
        await rename(pending, pointer);
        return report;
      };
      if (cycleId) {
        const done = await optional(join(directory, "outcome.json"));
        if (done) return await publish(JSON.parse(done));
        // A worker from an earlier version may have written the inputs in place.
        // Retain those files for inspection. Never replay an evaluated update.
        if (await optional(join(directory, "report.json"))) {
          if (await optional(join(directory, "evaluation.json")) || JSON.parse(await optional(pointer) ?? "{}").id === id)
            throw new Error("Review the existing evaluation in Learning before training again.");
          await rename(directory, join(root, ".interrupted-" + id + "-" + randomUUID()));
        }
      }
      const rows = seeds(traces);
      const pinned = await optional(join(root, "benchmark.jsonl"));
      const heldOut: Example[] = pinned === undefined ? split(rows, pins) : pinned.trim().split("\n").map(row => JSON.parse(row));
      if (action !== "prepare" && !heldOut.length) throw new Error("Training requires two distinct verified tasks to reserve an evaluation set.");
      const { examples, feedback, report } = align(rows, heldOut);
      await mkdir(root, { recursive: true, mode: 0o700 });
      staging = await mkdtemp(join(root, ".candidate-" + id + "-"));
      await Promise.all([
        writeFile(join(staging, "samples.jsonl"), jsonl(examples), privateFile),
        writeFile(join(staging, "feedback.jsonl"), jsonl(feedback), privateFile),
        writeFile(join(staging, "holdout.jsonl"), jsonl(heldOut), privateFile),
        writeFile(join(staging, "report.json"), JSON.stringify(report, null, 2), privateFile),
      ]);
      const summary = examples.length + " training examples (" + report.synthesized + " synthesized), " + heldOut.length +
        " held out, " + report.domains.length + (report.domains.length === 1 ? " domain." : " domains.");
      const result = { id, directory, samples: examples.length, heldOut: heldOut.length, domains: report.domains.length };
      if (action === "prepare") {
        await rename(staging, directory);
        staging = undefined;
        return { ...result, status: "prepared", summary };
      }
      signal?.throwIfAborted();
      const current = await optional(pointer);
      const previous = current === undefined ? "" : JSON.parse(current).id;
      if (current !== undefined && (!pinned || typeof previous !== "string" || !/^[0-9a-f-]{36}$/.test(previous)))
        throw new Error("The previous adapter or its benchmark is unavailable.");
      if (!config) throw new Error("Choose a local Python environment and a supported Glimmer GGUF or safetensors model. See training/README.md.");
      if (config.llama) releaseDevice = reserveGlimmerDevice();
      const prior = previous ? join(root, previous, "adapter") : seed?.directory ?? "";
      let guards: Guard[] = [];
      let parent: string | undefined;
      if (seed) {
        if (heldOut.some(row => seed.trained.includes(key(row.prompt))) ||
            [...examples, ...feedback].some(row => seed.protected.includes(row.group) || seed.protected.includes(key(row.prompt))))
          throw new Error("Training and protected Glimmer checks must use separate tasks.");
        parent = await adapterHash(join(prior, "adapter.gguf"));
        if (previous) {
          const accepted = JSON.parse(await readFile(join(root, previous, "evaluation.json"), "utf8"));
          if (!accepted.accepted || accepted.seed !== seed.version || accepted.sha256 !== parent)
            throw new Error("The approved project adapter changed.");
          guards = JSON.parse(await readFile(join(root, previous, "guards.json"), "utf8"));
        } else {
          if (parent !== seed.sha256) throw new Error("The installed Glimmer adapter changed.");
          guards = seed.guards;
        }
        if (guards.length !== seed.guards.length || guards.some((g, i) =>
            g.baseline.protocol !== seed.guards[i]!.baseline.protocol || g.runtime !== seed.guards[i]!.runtime ||
            g.suite !== seed.guards[i]!.suite || g.baseline.runs.length !== seed.guards[i]!.baseline.runs.length))
          throw new Error("The protected coding suites changed.");
        cycle?.progress("Continuing LoRA " + parent.slice(0, 12));
      }
      const baseline = join(staging, "coding-before.json");
      let before: CodingRun | undefined;
      if (action === "benchmark" && !seed) {
        const vm = await vmStatus();
        if (!vm.ready) throw new Error(vm.detail);
        before = await runCodingSuite(config, baseline, prior ? join(prior, "adapter.gguf") : undefined, undefined, signal, cycle?.progress);
      }
      const evaluation = await train(config, staging, prior, signal, cycle?.progress);
      if (before) {
        const after = await runCodingSuite(config, join(staging, "coding-after.json"),
          join(staging, "adapter", "adapter.gguf"), baseline, signal, cycle?.progress);
        evaluation.coding = compareCoding(before, after);
      }
      let verdict = assessTraining(evaluation, heldOut.length);
      const weights = seed ? { seed: seed.version, parent, requireCodingGain: action === "benchmark", sha256: await adapterHash(join(staging, "adapter", "adapter.gguf")) } : {};
      if (seed && verdict.accepted) {
        const { total, next } = await guardUpdate(config, staging, guards, signal, cycle?.progress);
        evaluation.coding = total;
        verdict = assessTraining(evaluation, heldOut.length, action === "benchmark");
        if (verdict.accepted) await writeFile(join(staging, "guards.json"), JSON.stringify(next), privateFile);
      }
      await writeFile(join(staging, "evaluation.json"), JSON.stringify({ ...verdict, ...evaluation, ...weights }, null, 2), privateFile);
      signal?.throwIfAborted();
      if (!pinned) {
        const benchmark = join(staging, "benchmark.jsonl");
        await writeFile(benchmark, jsonl(heldOut), privateFile);
        await rename(benchmark, join(root, "benchmark.jsonl"));
      }
      // Candidate is staged. Rejection, cancellation or a crash leaves the last approved pointer unchanged.
      const outcome: TrainingReport = verdict.accepted
        ? { ...result, checkpoint: join(directory, "adapter"), status: "promoted",
          summary: summary + " " + verdict.summary + (seed ? " Selected for this project’s next managed Glimmer run." : " Saved for local review. Your active model is unchanged.") }
        : { ...result, status: "rejected", summary: summary + " Rejected. " + verdict.summary };
      if (verdict.accepted) {
        const head = JSON.stringify({ id, previous });
        await writeFile(join(staging, "checkpoint.json"), head, privateFile);
        await writeFile(join(staging, "promotion.json"), head, privateFile);
      }
      await writeFile(join(staging, "outcome.json"), JSON.stringify(outcome), privateFile);
      await rename(staging, directory);
      staging = undefined;
      return await publish(outcome);
    } finally {
      releaseDevice?.();
      release();
      if (staging) await rm(staging, { recursive: true, force: true });
    }
  }
}
