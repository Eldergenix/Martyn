import { agentLock } from "./agentLock.js";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  lessonKinds, type LearningContext, type LearningPin, type Lesson, type LessonAction,
  type LessonKind, type LessonVersion,
} from "../../shared/agentLearning.js";

type Run = { run: string; task: string; model: string };
type Sample = { run: string; topic: string; model: string; passed: boolean; check?: string };
type Revision = Omit<Lesson, "history" | "diff">;
type Change = { revision?: Revision; sample?: Sample; pin?: LearningPin; remove?: string };
type Entry = Change & { version: 1; session: string };
type Evaluate = (context: string, prompt: string) => Promise<string>;

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const queues = new Map<string, Promise<unknown>>();

function field(value: string, limit: number, name: string) {
  if (typeof value !== "string" || !value.trim() || value.length > limit || value.includes("\0"))
    throw new Error("Enter " + name + " of 1 to " + limit + " characters.");
  if (/-----BEGIN (?:\w+ )?PRIVATE KEY-----|\b(?:sk-[\w-]{18,}|gh[pousr]_[\w-]{20,}|bearer\s+[\w.-]{10,})/i.test(value))
    throw new Error("Remove credentials before saving a lesson or an evaluation.");
  return value.trim();
}

/** Broad task classes allow matching without retaining the prompt or copying another chat's content. */
function topicOf(task: string) {
  if (/\b(migrat\w*|schema|database|sql)\b/i.test(task)) return "migration";
  if (/\b(race|locking|deadlock|concurren\w*|parallel\w*)\b/i.test(task)) return "concurrency";
  if (/\b(bug|fix|debug\w*|crash\w*|error|regression)\b/i.test(task)) return "debugging";
  if (/\b(refactor\w*|rename|simplify)\b/i.test(task)) return "refactoring";
  if (/\b(tests?|testing|lint|typecheck|verify)\b/i.test(task)) return "testing";
  if (/\b(ui|css|layout|design|styling)\b/i.test(task)) return "interface";
  if (/\b(docs?|readme|documentation|typo|proofread)\b/i.test(task)) return "documentation";
  if (/\b(research|compare|investigate|sources)\b/i.test(task)) return "research";
  if (/\b(implement|add|create|build)\b/i.test(task)) return "implementation";
  return "general";
}

function evidence(run: string, model: string, topic: string) {
  return { run: field(run, 128, "a run identifier"), model: field(model, 1024, "a model identifier"), topic };
}

function difference(previous: Lesson | undefined, next: Revision) {
  const before = previous?.text ?? "";
  const after = next.state === "rejected" || next.state === "rolled-back" ? "" : next.text;
  if (before && before === after) return previous?.diff ?? "";
  return [before && "- " + before.replaceAll("\n", "\n- "), after && "+ " + after.replaceAll("\n", "\n+ ")].filter(Boolean).join("\n");
}

/** One projection of a project's append-only history for the selected chat. */
class Journal {
  readonly lessons = new Map<string, Lesson>();
  readonly pins = new Map<string, LearningPin>();
  readonly samples = new Map<string, Map<string, Sample>>();
  readonly corrections = new Map<string, string>();
  constructor(readonly session: string) {}

  apply(entry: Entry) {
    if (entry.version !== 1 || !entry.session) throw new Error("Unsupported learning history.");
    if (entry.pin) this.pins.set(entry.pin.id, entry.pin);
    if (entry.remove) this.pins.delete(entry.remove);
    if (entry.sample) {
      // A run gets one vote. Rerunning a verifier replaces that check's previous observation.
      const key = entry.session + "/" + entry.sample.run;
      const checks = this.samples.get(key) ?? new Map<string, Sample>();
      checks.set(entry.sample.check ?? "feedback", entry.sample);
      this.samples.set(key, checks);
      if (entry.session === this.session && !entry.sample.check && entry.revision)
        this.corrections.set(entry.sample.run, entry.revision.id);
    }
    const row = entry.revision;
    if (!row) return;
    const previous = this.lessons.get(row.id);
    // Private proposals and corrections stay in the originating session, including their diffs.
    if (entry.session !== this.session && row.state !== "shared" && !previous) return;
    const { id, topic, kind, source, ...version } = row;
    const current: LessonVersion = { ...version, diff: difference(previous, row) };
    const history = previous?.history ?? [];
    history.push(current);
    this.lessons.set(id, { id, topic, kind, source, ...current, history });
  }

  lesson(id: string) {
    const item = this.lessons.get(id);
    if (!item) throw new Error("Choose a lesson from this chat or project.");
    return item;
  }
}

function revision(lesson: Lesson): Revision {
  const { diff, history, exitCode, ...row } = lesson;
  return { ...row, at: Date.now() };
}

/** Render the same bounded advisory material for inference and for the paired evaluation. */
function hints(lessons: Lesson[], topic: string, model: string) {
  const rank = (item: Lesson) => Number(item.topic === topic) * 4 + Number(item.model === model) * 2 + Number(item.source !== "verifier");
  const ranked = lessons.filter(item => item.state === "session" || item.state === "shared")
    .sort((a, b) => rank(b) - rank(a) || b.at - a.at);
  const rows: string[] = [];
  let budget = 4000;
  for (const item of ranked) {
    if (item.source === "verifier" && item.topic !== topic) continue;
    const row = JSON.stringify({ kind: item.kind, source: item.source, topic: item.topic, model: item.model, text: item.text, reason: item.reason });
    if (row.length > budget) continue;
    rows.push(row);
    budget -= row.length + 1;
    if (rows.length === 8) break;
  }
  return rows.join("\n");
}

export class AgentLearning {
  private readonly directory: string;
  private readonly file: string;
  private readonly session: string;

  /** The caller resolves scope from the approved canonical folder, or a project/thread ID. */
  constructor(private readonly userData: string, scope: string, session: string) {
    if (!scope || !session) throw new Error("Learning needs a project or chat and a session.");
    this.directory = join(userData, ".ide-agent", "learning");
    this.file = join(this.directory, hash(scope) + ".jsonl");
    this.session = hash(session);
  }

  /** Serialize read-modify-append across concurrent instances, never across a model call. */
  private access<T>(operation: (journal: Journal, save: (change: Change) => void) => T): Promise<T> {
    const run = async () => {
      const journal = new Journal(this.session);
      const body = await readFile(this.file, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return "";
      });
      // Skipping a damaged revision could resurrect a lesson the user revoked.
      if (body && !body.endsWith("\n")) throw new Error("Learning history is incomplete. No lessons were loaded.");
      for (const line of body.split("\n")) if (line) journal.apply(JSON.parse(line));
      const entries: Entry[] = [];
      const result = operation(journal, change => {
        const entry: Entry = { version: 1, session: this.session, ...change };
        journal.apply(entry);
        entries.push(entry);
      });
      if (entries.length) {
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        await appendFile(this.file, entries.map(entry => JSON.stringify(entry) + "\n").join(""), { mode: 0o600, flush: true });
      }
      return result;
    };
    const locked = async () => {
      // Only serialize the short read/append step across the desktop and the service.
      for (let attempt = 0; ; attempt++) {
        let release;
        try { release = agentLock(this.userData, this.file, "Learning history is busy."); }
        catch (error) {
          if (attempt >= 40 || !(error instanceof Error) || error.message !== "Learning history is busy.") throw error;
          await delay(25);
          continue;
        }
        try { return await run(); } finally { release(); }
      }
    };
    const pending = (queues.get(this.file) ?? Promise.resolve()).then(locked, locked);
    queues.set(this.file, pending);
    return pending.finally(() => { if (queues.get(this.file) === pending) queues.delete(this.file); });
  }

  list() {
    return this.access(j => [...j.lessons.values()].sort((a, b) => b.at - a.at));
  }

  context(task: string, model: string): Promise<LearningContext> {
    return this.access(j => {
      const topic = topicOf(task);
      const runs = [...j.samples.values()].map(checks =>
        [...checks.values()].filter(item => item.topic === topic && item.model === model)).filter(run => run.length).slice(-20);
      const samples = runs.length;
      const failures = runs.filter(run => run.some(item => !item.passed)).length;
      const struggling = failures >= 2 && failures / samples >= 0.3;
      const hard = struggling || topic === "migration" || topic === "concurrency" || task.length > 1600;
      const easy = !failures && (samples >= 3 || topic === "documentation");
      return {
        text: hints([...j.lessons.values()], topic, model), topic,
        difficulty: hard ? "hard" : easy ? "easy" : "normal", samples, failures,
        verify: hard || failures > 0 || /\b(verify|tests?|check|lint|typecheck)\b/i.test(task),
        advisor: struggling || /(?:^|\s)\/advisor\b/.test(task),
      };
    });
  }

  /** An agent can propose a small change. Only a user decision can enable its text. */
  propose(input: Run & { kind: LessonKind; text: string; reason: string }) {
    if (!lessonKinds.includes(input.kind)) throw new Error("Unknown lesson kind.");
    const source = evidence(input.run, input.model, topicOf(input.task));
    const text = field(input.text, 1000, "a lesson"), reason = field(input.reason, 500, "a rationale");
    return this.access((j, save) => {
      const id = hash(JSON.stringify([this.session, source.run, input.kind, text]));
      const duplicate = [...j.lessons.values()].find(item => item.topic === source.topic && item.kind === input.kind && item.text === text);
      if (duplicate && duplicate.id !== id) {
        if (duplicate.state !== "rejected" && duplicate.state !== "rolled-back") return duplicate;
        if (duplicate.reason === reason) throw new Error("This approach was declined or rolled back. Propose a revision based on new evidence.");
      }
      if (!j.lessons.has(id)) save({ revision: { ...source, id, at: Date.now(), kind: input.kind, source: "agent",
        state: "pending", text, reason, outcome: "Proposed for review" } });
      return j.lesson(id);
    });
  }

  /** Called only by the real verifier. Never persist the command, its arguments or the output. */
  observe(input: Run & { command: string; exitCode: number }) {
    if (!Number.isInteger(input.exitCode) || !input.command?.trim()) throw new Error("Invalid verification result.");
    const source = evidence(input.run, input.model, topicOf(input.task));
    const command = input.command.trim(), check = hash(JSON.stringify([source.model, command])), passed = input.exitCode === 0;
    const tool = command.replace(/^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?/, "");
    const category = /^(typecheck|tsc)\b/.test(tool) ? "type check" : /^(lint|eslint)\b/.test(tool) ? "lint check"
      : /^(test|pytest|vitest|jest)\b/.test(tool) ? "test command" : "verification command";
    return this.access((j, save) => {
      const id = hash(JSON.stringify([this.session, source.topic, source.model, check]));
      const previous = j.lessons.get(id);
      const sample = { ...source, check, passed };
      if (previous && (previous.state !== "session" || previous.source !== "verifier")) {
        save({ sample });
        return;
      }
      const recent = previous?.history.filter(item => item.exitCode !== undefined).slice(-9) ?? [];
      const failed = recent.filter(item => item.exitCode !== 0).length + Number(!passed);
      const reason = passed && recent.at(-1)?.exitCode ? "The same check passed after a failure."
        : recent.length ? "This check failed in " + failed + " of the last " + (recent.length + 1) + " attempts."
        : "Observed in the isolated verifier.";
      const text = "The last " + category + " for " + source.topic + " returned exit code " + input.exitCode + ". " +
        (passed ? "That result applies only to the work checked at the time." : "Investigate this failure before treating related work as verified.");
      save({ sample, revision: { ...source, id, at: Date.now(), kind: "memory", source: "verifier", state: "session", text,
        reason, exitCode: input.exitCode,
        outcome: (passed ? "Passed" : "Failed") + " · exit " + input.exitCode } });
    });
  }

  feedback(run: string, accepted: boolean, correction?: string, task?: string, model?: string) {
    if (typeof accepted !== "boolean") throw new Error("Choose whether to accept this run.");
    return this.access((j, save) => {
      const prior = j.samples.get(this.session + "/" + run)?.values().next().value ??
        [...j.lessons.values()].find(item => item.run === run);
      const source = evidence(run, model ?? prior?.model ?? "unknown", task ? topicOf(task) : prior?.topic ?? "general");
      const sample = { ...source, passed: accepted };
      if (!correction?.trim()) return save({ sample });
      const text = field(correction, 1000, "a correction");
      const earlier = j.lessons.get(j.corrections.get(run) ?? "");
      save({ sample, revision: { ...source, at: Date.now(), id: earlier?.state === "session" ? earlier.id : randomUUID(), kind: "memory", source: "user", text,
        reason: "User correction to this run.", state: "session", outcome: accepted ? "Accepted with feedback" : "Rejected with feedback" } });
    });
  }

  pins() { return this.access(j => [...j.pins.values()]); }

  pin(prompt: string, expected: string) {
    const pin = { id: randomUUID(), prompt: field(prompt, 2000, "a prompt"), expected: field(expected, 1000, "an exact answer") };
    return this.access((j, save) => {
      if (j.pins.size >= 5) throw new Error("A project can have up to five pinned checks.");
      if ([...j.pins.values()].some(p => p.prompt === pin.prompt)) throw new Error("This prompt is already pinned.");
      save({ pin });
      return [...j.pins.values()];
    });
  }

  unpin(id: string) {
    return this.access((j, save) => {
      if (!j.pins.has(id)) throw new Error("Choose a pinned check.");
      if ([...j.lessons.values()].some(item => item.state === "shared" && item.evaluation?.pins.includes(id)))
        throw new Error("Roll back lessons that depend on this check before removing it.");
      save({ remove: id });
      return [...j.pins.values()];
    });
  }

  async review(id: string, action: LessonAction, correction?: string, evaluate?: Evaluate, model?: string): Promise<Lesson> {
    if (correction?.trim() && action !== "accept") throw new Error("Accept the corrected lesson in this session before sharing it.");
    if (action !== "promote" && action !== "recheck") return this.access((j, save) => {
      const item = j.lesson(id);
      const local = item.state === "pending" || item.state === "session";
      const next = revision(item);
      if (action === "accept" && local) {
        next.state = "session";
        next.outcome = "Accepted in this session";
        if (correction?.trim()) {
          next.text = field(correction, 1000, "a correction");
          next.reason = "Edited by the user.";
          next.source = "user";
          delete next.evaluation;
        }
      } else if (action === "reject" && local) {
        next.state = "rejected";
        next.outcome = "Rejected by the user";
      } else if (action === "rollback" && (item.state === "shared" || item.state === "session")) {
        next.state = "rolled-back";
        next.outcome = "Rolled back by the user";
      } else throw new Error("This lesson has changed. Refresh before reviewing it.");
      save({ revision: next });
      return j.lesson(id);
    });

    if (!evaluate || !model) throw new Error("Choose an evaluation model.");
    const evaluationModel = field(model, 1024, "an evaluation model");
    const prepare = (j: Journal) => {
      const item = j.lesson(id);
      if (action === "recheck" ? item.state !== "shared" : item.state !== "session" && item.state !== "pending")
        throw new Error("Refresh the lesson before evaluating it.");
      if (!j.pins.size) throw new Error("Pin a regression check before sharing a lesson.");
      const base = [...j.lessons.values()].filter(other => other.state === "shared" && other.id !== id);
      const candidate: Lesson = { ...item, state: "shared", at: Number.MAX_SAFE_INTEGER };
      const cases = [...j.pins.values()].map(pin => {
        const topic = topicOf(pin.prompt);
        return { ...pin, before: hints(base, topic, model), after: hints([...base, candidate], topic, model) };
      });
      if (!cases.some(c => c.before !== c.after)) throw new Error("Pin a prompt that exercises this lesson's task type.");
      return { cases, version: item.history.length };
    };
    const snapshot = await this.access(prepare);
    let before = 0, after = 0;
    for (const test of snapshot.cases) {
      if ((await evaluate(test.before, test.prompt)).trim() === test.expected) before++;
      if ((await evaluate(test.after, test.prompt)).trim() === test.expected) after++;
    }
    return this.access((j, save) => {
      if (JSON.stringify(prepare(j)) !== JSON.stringify(snapshot)) throw new Error("The lesson or checks changed during evaluation. Run it again.");
      const next = revision(j.lesson(id));
      const total = snapshot.cases.length;
      next.evaluation = { model: evaluationModel, before, after, total, pins: snapshot.cases.map(c => c.id) };
      if (after === total) next.state = "shared";
      else if (action === "recheck" || (next.state === "session" && after < before)) next.state = "rolled-back";
      const outcome = next.state === "shared" ? "Shared" : next.state === "rolled-back" ? "Regression, rolled back" : "Promotion blocked";
      next.outcome = outcome + " · " + before + "/" + total + " → " + after + "/" + total;
      save({ revision: next });
      return j.lesson(id);
    });
  }
}
