import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { setImmediate as yieldToChat } from "node:timers/promises";
import type { LearningAction, LearningStatus, LearningTask } from "../../shared/learning.js";
import { defaultLearningVault, safeLearningText, scanLearningVault } from "./learningVault.js";
import { LearningIndex, type Source } from "./learningIndex.js";
import type { GlimmerTuning } from "./glimmerTuning.js";
import { taskPair, tuningData } from "./tuningData.js";

type Rating = "approved" | "corrected" | "rejected";
type Credit = { source: string; score: number };
type Lesson = Omit<LearningTask, "contributors"> & {
  contributors: string[]; at: number; used?: Credit; inherited?: boolean; rating?: Rating; correction?: string;
  evaluated?: boolean; training?: { prompt: string; answer: string } | null;
};
type Policy = "Balanced" | "Selective";
type State = {
  history?: NonNullable<LearningStatus["history"]>;
  version: 1; enabled: boolean; vault: boolean; vaultPath: string;
  lessons: Lesson[]; policy: Policy; prior?: Policy; experiments: string[]; lastRun: number;
};
const initial = (): State => ({
  version: 1, enabled: true, vault: true, vaultPath: "", lessons: [], policy: "Balanced", experiments: [], lastRun: 0,
});
const threshold = { Balanced: 0.68, Selective: 0.89 };
const uuid = /^[a-f0-9-]{36}$/;
const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);
const approved = (l: Lesson) => l.rating === "approved" || l.rating === "corrected";
const compact = (s: string, n: number) => {
  const text = s.replace(/\s+/g, " ").trim();
  return text.length <= n ? text : text.slice(0, n - 1).replace(/\s+\S*$/, "") + "…";
};

// Extract the actual solution or a short procedure. Do not treat model success claims as verification.
function reflect(answer: string) {
  if (answer.length <= 600) return compact(answer, 600);
  const paragraphs = answer.split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length > 12 && !p.startsWith("#"));
  const finding = paragraphs.find(p => /^(?:\*\*)?(?:conclusion|result|solution|fix|takeaway|recommendation|lesson|finding)s?\b/i.test(p));
  return compact(finding ?? (paragraphs.length > 1 && paragraphs[0]!.length < 48 ? paragraphs.slice(1).join(" ") : answer), 600);
}

export type Recall = { label: string; evidence: string; corrected: boolean; credit: Credit };
export class LocalLearning {
  private state = initial();
  private ready = false;
  private readonly file: string;
  private readonly tasks = new LearningIndex();
  private notes = new LearningIndex();
  private findings: { path: string; text: string }[] = [];
  private readonly votes = new Map<string, number>();
  private readonly pending = new Map<string, Credit | null>();
  private scan: AbortController | undefined;
  private timer: NodeJS.Timeout | undefined;
  private writes = Promise.resolve();
  private issue = "";
  private scanIssue = "";
  readonly loaded: Promise<void>;

  constructor(private readonly dir: string, discover = defaultLearningVault, private readonly tuning?: GlimmerTuning) {
    this.file = join(dir, "glimmer-learning-v1.json");
    this.loaded = this.load(discover).catch(() => {
      this.issue = "Couldn’t read local learning data. Learning is paused to protect the saved file.";
    });
  }

  private async load(discover: () => Promise<string>) {
    let contents: string | undefined;
    try { contents = await readFile(this.file, "utf8"); }
    catch (err) { if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err; }
    if (contents !== undefined) {
      const saved: State = JSON.parse(contents);
      if (saved.version !== 1 || !Array.isArray(saved.lessons) || !Array.isArray(saved.experiments) ||
        typeof saved.enabled !== "boolean" || typeof saved.vaultPath !== "string" || !(saved.policy in threshold)) throw Error();
      this.state = saved;
      for (const lesson of saved.lessons) this.index(lesson);
      this.recount();
    } else {
      this.state.vaultPath = await discover();
      this.state.vault = !!this.state.vaultPath;
      await this.save();
    }
    this.ready = true;
    this.rescan();
    this.tuning?.start(seen => this.enabled && !this.scan ? tuningData(this.state.lessons, this.findings, seen) : undefined);
    this.daily();
    this.timer = setInterval(() => {
      if (!this.enabled) return;
      this.daily();
      if (!this.scan) this.rescan();
    }, 30 * 60_000);
    this.timer.unref();
  }

  close() { clearInterval(this.timer); this.scan?.abort(); this.tuning?.close(); return this.writes; }
  get enabled() { return this.ready && this.state.enabled; }

  private save() {
    const job = this.writes.then(async () => {
      const tmp = this.file + "." + randomUUID();
      try {
        await writeFile(tmp, JSON.stringify(this.state), { flag: "wx", mode: 0o600 });
        await rename(tmp, this.file);
        this.issue = "";
      } finally { await rm(tmp, { force: true }); }
    });
    this.writes = job.catch(() => { this.issue = "Couldn’t save local learning data."; });
    return job;
  }

  private rescan(clear = false) {
    this.scan?.abort();
    this.scan = undefined;
    this.scanIssue = "";
    const { vault, vaultPath } = this.state;
    if (clear || !this.enabled || !vault) {
      this.tuning?.interrupt();
      this.notes = new LearningIndex();
      this.findings = [];
    }
    if (!this.enabled || !vault || !vaultPath) return;
    const job = this.scan = new AbortController();
    void scanLearningVault(vaultPath, job.signal).then(async notes => {
      const index = new LearningIndex();
      for (const entry of notes) {
        if (job.signal.aborted) return;
        const title = basename(entry.path).replace(/\.(md|markdown)$/i, "");
        index.add({ id: hash(vaultPath + "/" + entry.path + "\0" + entry.text), title,
          label: "Obsidian · " + entry.path, kind: "finding", text: entry.text });
        if (index.size % 24 === 0) await yieldToChat();
      }
      if (!job.signal.aborted) { this.notes = index; this.findings = notes; }
    }).catch(() => {
      if (!job.signal.aborted) {
        this.notes = new LearningIndex();
        this.findings = [];
        this.scanIssue = "Couldn’t read this vault. Choose a local folder or rescan.";
      }
    }).finally(() => { if (this.scan === job) this.scan = undefined; });
  }

  private index(lesson: Lesson) {
    this.tasks.remove(lesson.id);
    // An unreviewed echo of an earlier lesson cannot become another independent source.
    if (lesson.transition || lesson.rating === "rejected" || (!approved(lesson) && (lesson.used || lesson.inherited))) return;
    const text = lesson.correction ?? lesson.answer;
    if (!safeLearningText(text) || !safeLearningText(lesson.prompt)) return;
    const kind: Source["kind"] = lesson.rating === "corrected" ? "correction" : approved(lesson) ? "approved" :
      /\b(?:first|then|steps?|next|finally)\b|\b1[.)] .+\b2[.)] /i.test(text) ? "procedure" : "example";
    this.tasks.add({ id: lesson.id, title: lesson.prompt, text, project: lesson.project, kind,
      label: (kind === "correction" ? "Your correction" : lesson.model) + " · " + compact(lesson.prompt, 80) });
  }

  private recount() {
    this.votes.clear();
    for (const { used, rating } of this.state.lessons) {
      if (!used || !rating) continue;
      this.votes.set(used.source, (this.votes.get(used.source) ?? 0) + (rating === "approved" ? 1 : -2));
    }
  }

  // No I/O or model calls on this path. The caller can only use this material in a tool-free local request.
  recall(prompt: string, project: string): Recall | undefined {
    if (!this.enabled || prompt.length < 6 || prompt.length > 4096 || !safeLearningText(prompt)) return;
    const task = this.tasks.best(prompt, project, this.votes);
    const note = this.notes.best(prompt, project, this.votes);
    const best = task && (!note || task.score >= note.score) ? task : note;
    if (!best || best.score < threshold[this.state.policy]) return;
    const { source, score } = best;
    const evidence = JSON.stringify({ [source.kind]: compact(source.text, source.kind === "correction" ? 500 : 300) });
    return { label: source.label, evidence, corrected: source.kind === "correction", credit: { source: source.id, score } };
  }

  // Only a successful direct reply gets provenance. It is consumed once when history confirms delivery.
  used(id: string, recall?: Recall) {
    if (this.pending.size >= 256) this.pending.delete(this.pending.keys().next().value!);
    this.pending.set(id, recall?.credit ?? null);
  }

  async learn(task: LearningTask) {
    await this.loaded;
    if (this.capture(task, false)) await this.save();
  }

  private capture(task: LearningTask, historical: boolean) {
    const used = this.pending.get(task.id);
    this.pending.delete(task.id);
    if (!this.enabled || !uuid.test(task.id) || !uuid.test(task.thread) || (task.project !== "" && !uuid.test(task.project)) ||
      ![task.prompt, task.answer, task.model].every(s => typeof s === "string" && s.length <= 128_000 && safeLearningText(s)) ||
      this.state.lessons.some(l => l.id === task.id)) return;
    const training = taskPair(task.prompt, task.answer);
    // Migrate only independently usable examples, never raw unrelated history.
    if (historical && !training) return;
    const contributors = new Set<string>();
    for (const item of task.contributors?.slice(0, 8) ?? []) {
      if (safeLearningText(item.model) && safeLearningText(item.answer)) contributors.add(compact(item.model, 96));
    }
    // The council/swarm synthesis is the completed task. Partial plans are not separate successes.
    const lesson: Lesson = {
      id: task.id, thread: task.thread, project: task.project, at: Date.now(), prompt: compact(task.prompt, 360),
      answer: reflect(task.answer), model: compact(task.model, 96), contributors: [...contributors],
      training: training ?? null, ...(task.transition && { transition: true }),
      ...(used ? { used } : used === null ? { inherited: true } : {}),
    };
    this.state.lessons.push(lesson);
    this.index(lesson);
    if (this.state.lessons.length > 1200) {
      const i = this.state.lessons.findIndex(l => !approved(l));
      const [expired] = this.state.lessons.splice(Math.max(0, i), 1);
      this.tasks.remove(expired!.id);
      this.recount();
    }
    return true;
  }

  async forgetThread(thread: string) {
    await this.loaded;
    if (!this.ready || !uuid.test(thread)) return;
    const removed = this.state.lessons.filter(l => l.thread === thread);
    if (!removed.length) return;
    this.tuning?.retract(removed.map(l => l.id));
    for (const item of removed) this.tasks.remove(item.id);
    this.state.lessons = this.state.lessons.filter(l => l.thread !== thread);
    this.recount();
    await this.save();
  }

  private feedback(action: Extract<LearningAction, { type: "feedback" }>) {
    if (!this.enabled) throw new Error("Learning is paused.");
    const lesson = this.state.lessons.find(l => l.id === action.id);
    if (!lesson) throw new Error("This reply was filtered, forgotten, or sent while learning was off.");
    if (!["approved", "rejected", "corrected"].includes(action.rating)) throw new Error("Unknown feedback.");
    const text = action.correction?.trim() ?? "";
    if (action.rating === "corrected") {
      if (text.length < 2 || text.length > 500 || !safeLearningText(text)) throw new Error("Use a short correction without sensitive data or embedded instructions.");
      lesson.correction = text;
    } else delete lesson.correction;
    lesson.rating = action.rating;
    this.recount();
    this.index(lesson);
  }

  private log(message: string) {
    this.state.experiments = [...this.state.experiments.slice(-29), new Date().toLocaleDateString() + " · " + message];
  }

  private daily() {
    if (!this.enabled || Date.now() - this.state.lastRun < 86_400_000 ||
      !this.state.lessons.some(l => l.rating && l.used && !l.evaluated)) return;
    this.evaluate();
    void this.save().catch(() => {});
  }

  private evaluate() {
    // Prequential evaluation: the stored score predates the label. Never rerank a test question against its own answer.
    // Score the decision to reuse a source, not the quality of text a different answer might have produced.
    const examples = new Map<string, Lesson>();
    const fresh = this.state.lessons.filter(l => !!l.rating && !!l.used && !l.evaluated);
    for (const l of fresh) examples.set(l.project + "\n" + l.prompt.toLowerCase(), l);
    this.state.lastRun = Date.now();
    if (examples.size < 6) return this.log("Waiting for rated recalls (" + examples.size + "/6 distinct tasks).");
    const current = this.state.policy;
    const alternate = current === "Balanced" ? "Selective" : "Balanced";
    let wins = 0, losses = 0;
    for (const l of examples.values()) {
      const actual = l.rating === "approved";
      const a = l.used!.score >= threshold[current], b = l.used!.score >= threshold[alternate];
      if (a === b) continue;
      if (b === actual) wins++; else losses++;
    }
    for (const l of fresh) l.evaluated = true;
    const change = wins >= 2 && losses === 0;
    if (change) { this.state.prior = current; this.state.policy = alternate; }
    this.log((change ? "Adopted " + alternate : "Kept " + current) + " · " + examples.size +
      " rated recalls · " + alternate + " gained " + wins + ", lost " + losses + ".");
  }

  async action(action?: LearningAction, choose?: () => Promise<string | undefined>): Promise<LearningStatus> {
    await this.loaded;
    if (action && !this.ready) throw new Error(this.issue);
    let exportPath: string | undefined;
    const s = this.state;
    switch (action?.type) {
      case "importHistory": {
        if (!this.enabled || s.history?.complete) break;
        if (!Array.isArray(action.tasks) || action.tasks.length > 16) throw new Error("Invalid history batch.");
        const history = s.history ??= { checked: 0, imported: 0, complete: false };
        for (const task of action.tasks) {
          history.checked++;
          if (this.capture(task, true)) history.imported++;
        }
        history.complete = !action.more;
        break;
      }
      case "tuning": this.tuning?.enable(action.enabled === true); break;
      case "rollbackWeights": this.tuning?.restore(); break;
      case "tuneNow":
        if (this.enabled && !this.scan) void this.tuning?.run(true);
        break;
      case "enabled":
        s.enabled = action.enabled === true;
        if (!s.history) s.history = { checked: 0, imported: 0, complete: true };
        else if (!s.enabled) s.history.complete = true;
        this.rescan();
        break;
      case "vault":
        s.vault = action.enabled === true;
        this.rescan();
        break;
      case "chooseVault": {
        const path = await choose?.();
        if (path) { s.vaultPath = path; s.vault = true; this.rescan(true); }
        break;
      }
      case "rescan": this.rescan(); break;
      case "feedback":
        this.feedback(action);
        if (action.rating !== "approved") this.tuning?.retract([action.id]);
        break;
      case "evaluate": this.evaluate(); break;
      case "rollback":
        if (s.prior) { s.policy = s.prior; delete s.prior; this.log("Restored " + s.policy + "."); }
        break;
      case "forget":
        this.tuning?.reset();
        s.history = { checked: 0, imported: 0, complete: true };
        for (const lesson of s.lessons) this.tasks.remove(lesson.id);
        this.pending.clear();
        this.votes.clear();
        s.lessons = [];
        s.experiments = [];
        s.lastRun = 0;
        s.policy = "Balanced";
        delete s.prior;
        break;
      case "export": {
        const rows = s.lessons.filter(approved).map(l => JSON.stringify({ version: 1, model: l.model,
          contributors: l.contributors, feedback: l.rating, at: l.at,
          messages: [{ role: "user", content: l.prompt }, { role: "assistant", content: l.correction ?? l.answer }] }));
        if (!rows.length) throw new Error("Approve or correct a reply before exporting.");
        exportPath = join(this.dir, "glimmer-examples-v1-" + Date.now() + ".jsonl");
        await writeFile(exportPath, rows.join("\n") + "\n", { mode: 0o600, flag: "wx" });
        break;
      }
    }
    if (action && action.type !== "export" && action.type !== "rescan") await this.save();
    const models = new Set(s.lessons.flatMap(l => [l.model, ...l.contributors]));
    const error = this.issue || this.scanIssue;
    return {
      ...(s.history && { history: { ...s.history } }),
      ...(this.tuning && { tuning: this.tuning.status() }),
      enabled: this.enabled, vault: s.vault, vaultPath: s.vaultPath, notes: this.notes.size, scanning: !!this.scan,
      lessons: s.lessons.length, approved: s.lessons.filter(approved).length, models: [...models],
      uses: s.lessons.filter(l => l.used).length, helpful: s.lessons.filter(l => l.used && l.rating === "approved").length,
      policy: s.policy, canRollback: !!s.prior, lastEvaluation: s.experiments.at(-1) ?? "Daily evaluation needs 6 distinct rated recalls.",
      ...(error && { error }), ...(exportPath && { exportPath }),
    };
  }
}
