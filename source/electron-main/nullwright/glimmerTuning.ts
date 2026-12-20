import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { TuningStatus } from "../../shared/learning.js";
import type { tuningData } from "./tuningData.js";

type Batch = ReturnType<typeof tuningData>;
type Score = { loss: number; correct: number; perCase: number[]; hits: number[] };
type Fit = {
  before: Score; after: Score; changed: number; trainBefore: number; trainAfter: number;
  blocks: number[][]; outputChanged: number;
};
type Measurement = { median: number; taskMedian: number; tasks: { name: string; passed: boolean; ms: number }[] };
type Timing = { parent: Measurement; output: Measurement };
type Version = {
  name: string; tasks: number; notes: number; updates: number; lessons: string[];
  before: number; after: number; latency: number;
  layers?: number; changed?: number;
  teachers?: string[]; performance?: TuningStatus["performance"];
};
type State = {
  declined?: { fingerprint: string; notes: string[] };
  enabled: boolean; last: number; seen: string[]; message: string; active?: Version; previous?: Version;
};
type Host = {
  idle: () => number; busy: () => boolean;
  release: () => Promise<boolean>; rewarm: () => void;
};

const initial = (): State => ({ enabled: true, last: 0, seen: [], message: "Waiting for five idle minutes." });
const versionName = /^v-[0-9a-f-]{36}\.pte$/;
const day = 86_400_000;

// The speed worker spawns its own Muse process and native worker. Exclude only
// those descendants when watching for other models starting during a trial.
async function competingModel(own?: number) {
  const { stdout } = await promisify(execFile)("/bin/ps", ["-axo", "pid=,ppid=,comm="], { maxBuffer: 4 * 1024 * 1024 });
  const rows = [...stdout.matchAll(/^\s*(\d+)\s+(\d+)\s+(.+)$/gm)];
  const parents = new Map(rows.map(row => [Number(row[1]), Number(row[2])]));
  return rows.some(([, pid, parent, command]) => {
    if (!/muse_glimmer.*worker|llama-server|mlx_lm.server|gguf-python\/bin\/python|ollama runner/i.test(command!)) return false;
    return !own || (Number(pid) !== own && Number(parent) !== own && parents.get(Number(parent)) !== own);
  });
}

// These are counts of native values read back after writing. Each block has four
// RMSNorm vectors and group scales for QKV, output, gate/up and down projections.
const capacities = [6656, 6656, 6656, 6656, 226304, 106496, 1038336, 519168];
function allLayers({ blocks, outputChanged, changed }: Fit) {
  if (!Array.isArray(blocks) || blocks.length !== 52 || !Number.isInteger(outputChanged) ||
      outputChanged <= 0 || outputChanged > 6656) return false;
  let total = outputChanged;
  for (const layer of blocks) {
    if (!Array.isArray(layer) || layer.length !== capacities.length) return false;
    for (const [i, n] of layer.entries()) {
      if (!Number.isInteger(n) || n <= 0 || n > capacities[i]!) return false;
      total += n;
    }
  }
  return total === changed;
}

// All held-out examples must retain their token accuracy. A small mean improvement
// cannot conceal a large loss on one answer. Native answer tests follow this gate.
export function better(fit: Fit) {
  const { before, after, trainBefore, trainAfter } = fit;
  return [before.loss, after.loss, trainBefore, trainAfter].every(x => Number.isFinite(x) && x > 0) &&
    allLayers(fit) && trainAfter < trainBefore && after.loss < before.loss &&
    after.correct >= before.correct && after.perCase.length === 4 && after.hits.length === 4 &&
    after.perCase.every((value, i) => value <= before.perCase[i]! + 0.02 && after.hits[i]! >= before.hits[i]!);
}

export function fastEnough(timing: Timing) {
  const a = timing.parent.median, b = timing.output.median;
  return Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0 && b <= a * 1.05;
}

export function taskResults({ parent, output }: Timing) {
  if (!Array.isArray(parent.tasks) || !Array.isArray(output.tasks) || !parent.tasks.length ||
      output.tasks.length !== parent.tasks.length || ![parent, output].every(set =>
        Number.isFinite(set.taskMedian) && set.taskMedian > 0 && set.tasks.every(t =>
          t.name && typeof t.passed === "boolean" && Number.isFinite(t.ms) && t.ms > 0)) ||
      output.taskMedian > parent.taskMedian * 1.05 ||
      parent.tasks.some((t, i) => t.name !== output.tasks[i]?.name || (t.passed && !output.tasks[i]?.passed))) return;
  const before = parent.tasks.filter(t => t.passed).length;
  const after = output.tasks.filter(t => t.passed).length;
  if (after === 0) return;
  return { total: parent.tasks.length, before, after, beforeMs: parent.taskMedian, afterMs: output.taskMedian };
}

export class GlimmerTuning {
  private state = initial();
  private readonly dir: string;
  private readonly file: string;
  private readonly python: string;
  private readonly server: string;
  private readonly tokenizer: string;
  private readonly base: string;
  private timer?: NodeJS.Timeout;
  private job: AbortController | undefined;
  private message = "";
  private retry = 0;
  private closed = false;
  private source?: (seen: string[]) => Batch | undefined;

  constructor(folder: string, private readonly scripts: string, private readonly host: Host, home = homedir()) {
    this.dir = join(folder, "glimmer-tuning");
    this.file = join(this.dir, "current.json");
    this.python = join(this.dir, "env/bin/python");
    const venv = join(home, "Applications/Muse Glimmer 1.5/.venv");
    this.server = join(venv, "bin/muse-inference");
    this.tokenizer = join(venv, "lib/python3.12/site-packages/muse_inference/tokenizers/glimmer_1_5");
    this.base = join(home, ".cache/huggingface/hub/models--meta-models--Muse-Glimmer-1.5-30B-ExecuTorch/snapshots",
      "e290bb1556dce9ffc4d90b19ee819ea3b5ad89f9/metal-int4-text/model.pte");
    if (existsSync(this.file)) {
      const saved: State = JSON.parse(readFileSync(this.file, "utf8"));
      if (!Array.isArray(saved.seen) || typeof saved.enabled !== "boolean" || !Number.isFinite(saved.last)) throw Error();
      for (const version of [saved.active, saved.previous]) {
        if (version && (!versionName.test(version.name) || !Array.isArray(version.lessons))) throw Error();
      }
      this.state = saved;
      if (saved.active && !this.valid(saved.active.name)) this.restore();
    }
  }

  private valid(name: string) {
    try {
      const file = lstatSync(join(this.dir, name));
      return file.isFile() && file.size === 16239454976;
    } catch { return false; }
  }

  get path() { return this.state.active && join(this.dir, this.state.active.name); }

  status(): TuningStatus {
    const { active, enabled, message } = this.state;
    return { enabled, message: this.message || message, running: !!this.job, active: !!active, canRollback: !!active,
      tasks: active?.tasks ?? 0, notes: active?.notes ?? 0, updates: active?.updates ?? 0,
      ...(active?.layers && active.changed && { layers: active.layers, changed: active.changed }),
      ...(active?.teachers && { teachers: active.teachers }),
      ...(active?.performance && { performance: active.performance }),
      ...(active && { before: active.before, after: active.after, latency: active.latency }) };
  }

  // Only the main process writes the pointer. A partial candidate never becomes a serving model.
  private save(next: State) {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = this.file + "." + randomUUID();
    try {
      writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.file);
      this.state = next;
      this.message = "";
    } finally { rmSync(tmp, { force: true }); }
    for (const item of readdirSync(this.dir)) {
      if (versionName.test(item) && item !== next.active?.name && item !== next.previous?.name) {
        rmSync(join(this.dir, item), { force: true });
      }
    }
  }

  start(source: (seen: string[]) => Batch | undefined) {
    if (this.closed) return;
    this.source = source;
    this.timer = setInterval(() => { void this.run(false); }, 60_000);
    this.timer.unref();
  }

  interrupt() {
    if (!this.job) return;
    this.job.abort();
    this.retry = Date.now() + 5 * 60_000;
    this.message = "Interrupted. Will retry when idle.";
  }
  close() { this.closed = true; clearInterval(this.timer); this.interrupt(); }
  enable(enabled: boolean) {
    this.interrupt();
    this.save({ ...this.state, enabled });
  }
  restore() {
    this.interrupt();
    const { active, previous, ...next } = this.state;
    if (previous && this.valid(previous.name)) Object.assign(next, { active: previous });
    this.save({ ...next, last: Date.now(), message: "Restored weights will load on the next native chat." });
  }
  reset() {
    this.interrupt();
    this.save({ ...initial(), enabled: this.state.enabled });
  }
  retract(ids: string[]) {
    this.interrupt();
    // A previous contribution cannot be removed from a gradient in isolation.
    if (ids.some(id => this.state.active?.lessons.includes(id))) this.reset();
  }

  private async worker<T>(name: string, spec: object, signal: AbortSignal): Promise<T> {
    // Electron can read these two fixed resources from its signed ASAR. No code
    // or commands are assembled from examples. Input exists only on a pipe.
    const script = await readFile(join(this.scripts, name), "utf8");
    signal.throwIfAborted();
    return new Promise<T>((resolve, reject) => {
      const child = spawn(this.python, ["-I", "-B", "-c", script], {
        cwd: this.dir, signal, timeout: 480_000,
        env: { HOME: homedir(), PATH: "/usr/bin:/bin", HF_HUB_OFFLINE: "1", TOKENIZERS_PARALLELISM: "false" },
        stdio: ["pipe", "pipe", "ignore"],
      });
      let pending = "", result: T | undefined;
      const watch = setInterval(() => {
        if (signal.aborted) return;
        void competingModel(child.pid).then(busy => {
          if (busy && this.job?.signal === signal) this.interrupt();
        }).catch(() => {});
      }, 5000);
      watch.unref();
      child.once("close", () => clearInterval(watch));
      child.stdout.setEncoding("utf8").on("data", (data: string) => {
        const lines = (pending + data).split("\n");
        pending = lines.pop()!;
        for (const line of lines) {
          try {
            const row = JSON.parse(line);
            if (row.stage && !signal.aborted) this.message = row.stage;
            if (row.result) result = row.result;
          } catch { /* native diagnostic */ }
        }
      });
      child.stdin.on("error", () => {});
      child.on("error", err => { if (!signal.aborted) reject(err); });
      child.on("close", code => code === 0 && result && !signal.aborted ? resolve(result) : reject(Error()));
      child.stdin.end(JSON.stringify(spec));
    });
  }

  private record(batch: Batch, message: string, version?: Version) {
    const next: State = { ...this.state, last: Date.now(), message };
    if (version) {
      delete next.declined;
      next.seen = [...this.state.seen, ...batch.train.map(r => r.id)].slice(-20000);
      if (next.active) next.previous = next.active;
      next.active = version;
    } else {
      next.declined = { fingerprint: batch.fingerprint, notes: batch.train.filter(r => r.kind === "note").map(r => r.id) };
    }
    this.save(next);
  }

  private accept(batch: Batch, name: string, fit: Fit, timing: Timing) {
    const performance = taskResults(timing);
    if (!this.valid(name) || !better(fit) || !fastEnough(timing) || !performance) throw Error();
    const prior = this.state.active;
    this.record(batch, "Passed held-out and speed checks. Checks for new examples daily while idle.", {
      name, updates: (prior?.updates ?? 0) + 1,
      layers: fit.blocks.length, changed: fit.changed,
      performance, teachers: [...new Set([...(prior?.teachers ?? []), ...batch.train.flatMap(r => r.teacher ? [r.teacher] : [])])],
      tasks: (prior?.tasks ?? 0) + batch.train.filter(r => r.kind === "task").length,
      notes: (prior?.notes ?? 0) + batch.train.filter(r => r.kind === "note").length,
      lessons: [...(prior?.lessons ?? []), ...batch.train.flatMap(r => r.lesson ? [r.lesson] : [])],
      before: fit.before.loss, after: fit.after.loss, latency: 100 * (timing.output.median / timing.parent.median - 1),
    });
  }

  async run(manual: boolean) {
    if (this.closed || this.job || !this.state.enabled || !this.source) return;
    if (!manual && (Date.now() < Math.max(this.retry, this.state.last + day) || this.host.idle() < 300)) return;
    const job = this.job = new AbortController();
    const name = "v-" + randomUUID() + ".pte", output = join(this.dir, name);
    let warm = false;
    try {
      if (this.host.busy()) { this.message = "Waiting for active requests to finish."; return; }
      let batch = this.source(this.state.seen);
      if (!batch) return;
      // A rejected batch taught nothing. Keep the teacher replies pending
      // and try different vault examples on the next idle day.
      const declined = this.state.declined;
      if (!manual && declined?.fingerprint === batch.fingerprint) {
        const alternate = this.source([...this.state.seen, ...declined.notes]);
        if (!alternate?.train.length || alternate.fingerprint === batch.fingerprint) {
          this.retry = Date.now() + 30 * 60_000;
          return;
        }
        batch = alternate;
      }
      if (!batch.train.length) {
        this.message = "Waiting for new eligible examples.";
        this.retry = Date.now() + 30 * 60_000;
        return;
      }
      this.message = "Preparing a private copy of Glimmer.";
      warm = await this.host.release();
      job.signal.throwIfAborted();
      const competing = await competingModel();
      job.signal.throwIfAborted();
      if (this.host.busy() || competing) {
        this.message = "Waiting for other local models to finish.";
        return;
      }
      const parent = this.path ?? this.base;
      const fit = await this.worker<Fit>("glimmer.py", { ...batch, parent, output, base: this.base, tokenizer: this.tokenizer }, job.signal);
      job.signal.throwIfAborted();
      if (!better(fit)) return this.record(batch, "Kept existing weights after the held-out tests.");
      const timing = await this.worker<Timing>("speed.py", { parent, output, server: this.server }, job.signal);
      job.signal.throwIfAborted();
      if (!fastEnough(timing)) return this.record(batch, "Kept existing weights after the response time test.");
      if (!taskResults(timing)) return this.record(batch, "Kept existing weights after checking task accuracy and response times.");
      this.accept(batch, name, fit, timing);
    } catch {
      if (!job.signal.aborted) {
        this.message = "Local training or validation failed. Current weights retained. Will retry when idle.";
        this.retry = Date.now() + 60 * 60_000;
      }
    } finally {
      this.job = undefined;
      if (this.path !== output) { try { rmSync(output, { force: true }); } catch { /* retry on next save */ } }
      if (warm && !this.closed && !job.signal.aborted && !this.host.busy()) this.host.rewarm();
    }
  }
}
