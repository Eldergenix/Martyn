import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, open, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { AgentRecord, AgentStep, AgentTask } from "../../shared/agentRun.js";
import type { CostEntry } from "../../shared/sessionCost.js";
import type { TrainingReport } from "../../shared/agentTrainer.js";
import type { SavedRound, ToolCheckpoint } from "./toolCheckpoints.js";

export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const isId = (id: string) => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id);
export const redact = (value: string) => value
  .replace(/-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY-----|$)/gi, "[private key omitted]")
  .replace(/\b(?:sk-[\w-]{18,}|gh[pousr]_[\w-]{20,}|bearer\s+[\w.-]{10,})/gi, "[credential omitted]");

// The append log is authoritative. Run cards and checkpoint state are projections, including on restart.
type Event =
  | { type: "start"; record: AgentRecord; fingerprint: string; scope: string }
  | { type: "status"; status: AgentRecord["status"]; model: string; detail?: string; answer?: string }
  | { type: "step"; step: AgentStep; input?: string }
  | { type: "tool"; node: string; call_id: string; name: string; args: string; truncated: boolean }
  | { type: "result"; node: string; call_id: string; output: string; elapsed: number; truncated: boolean; patch?: string }
  | { type: "round"; node: string; round: SavedRound }
  | { type: "tasks"; tasks: AgentTask[] }
  | { type: "memory"; text: string }
  | { type: "check"; check: AgentRecord["checks"][number]; pinned: boolean; patch?: string }
  | { type: "base"; commit: string }
  | { type: "plan-approved" | "applied" }
  | { type: "feedback"; accepted: boolean }
  | { type: "usage"; node: string; data: CostEntry }
  | { type: "context" | "hook" | "compact"; node: string; data: unknown }
  | { type: "training"; report: TrainingReport };

type Entry = Event & { at: number; id: string; parent: string | null };
const cap = 12_000;
const folder = (home: string, thread: string) => join(home, ".ide-agent", "sessions", digest(thread));
const path = (home: string, thread: string, run: string) => join(folder(home, thread), digest(run) + ".jsonl");

export class AgentJournal {
  record!: AgentRecord;
  fingerprint = "";
  scope = "";
  base = "";
  planApproved = false;
  pinned: AgentRecord["checks"][number] | undefined;
  training: TrainingReport | undefined;
  readonly used = new Set<string>();
  readonly inputs = new Map<string, string>();
  readonly recent = new Map<string, string[]>();
  private readonly rounds = new Map<string, SavedRound[]>();
  private readonly pending = new Map<string, { name: string; node: string }>();
  private readonly openGoals = new Map<string, string>();
  blockedAt(node: string) { return this.openGoals.get(node); }
  canContinue(node: string) {
    return !!this.rounds.get(node)?.length && ![...this.pending.values()].some(item => item.node === node);
  }
  get blocked() { return [...this.openGoals.values()][0]; }
  private inputTokens = 0;
  private reported = 0;
  private estimated = 0;
  private parent: string | null = null;
  private queue = Promise.resolve();

  private constructor(private readonly file: string) {}

  static async load(home: string, thread: string, run: string) {
    const dir = folder(home, thread);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const journal = new AgentJournal(path(home, thread, run));
    await journal.read(true);
    return journal;
  }

  static async list(home: string, thread: string) {
    const dir = folder(home, thread);
    const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    const logs: AgentJournal[] = [];
    for (const name of names) {
      if (!/^[a-f0-9]{64}\.jsonl$/.test(name)) continue;
      const journal = new AgentJournal(join(dir, name));
      await journal.read(false);
      if (journal.record) logs.push(journal);
    }
    return logs.sort((a, b) => b.record.at - a.record.at);
  }

  static remove(home: string, thread: string) {
    return rm(folder(home, thread), { recursive: true, force: true });
  }

  private async read(recover: boolean) {
    const data = await readFile(this.file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return Buffer.alloc(0);
    });
    const end = data.lastIndexOf(10) + 1;
    // A process kill can leave the last line torn. Only an exclusive resumer repairs it.
    if (recover && end < data.length) {
      const handle = await open(this.file, "r+");
      try { await handle.truncate(end); } finally { await handle.close(); }
    }
    for (const line of data.toString("utf8", 0, end).split("\n")) {
      if (!line) continue;
      const entry: Entry = JSON.parse(line);
      if (entry.parent !== this.parent) throw new Error("Agent history is incomplete. No tools were replayed.");
      this.project(entry, recover);
    }
  }

  private project(entry: Entry, resume: boolean) {
    this.parent = entry.id;
    const record = this.record;
    switch (entry.type) {
      case "start":
        this.record = entry.record;
        this.record.recentTools ??= [];
        this.scope = entry.scope;
        this.fingerprint = entry.fingerprint;
        break;
      case "status":
        if (entry.status === "running") {
          for (const [node, reason] of this.openGoals) if (reason === "Goal blocked.") this.openGoals.delete(node);
        }
        record.status = entry.status;
        record.model = entry.model;
        if (entry.detail) record.detail = entry.detail; else delete record.detail;
        if (entry.answer) record.answer = entry.answer;
        break;
      case "usage":
        this.inputTokens += entry.data.tokens?.input ?? 0;
        if (entry.data.kind === "reported") this.reported += entry.data.usd;
        if (entry.data.kind === "estimated") this.estimated += entry.data.usd;
        break;
      case "step": {
        const i = record.steps.findIndex(s => s.id === entry.step.id);
        if (i < 0) record.steps.push(entry.step); else record.steps[i] = entry.step;
        if (entry.input) this.inputs.set(entry.step.id, entry.input);
        break;
      }
      case "base": this.base = entry.commit; break;
      case "tool":
        record.toolCalls++;
        record.recentTools.push({ node: entry.node, name: entry.name, id: entry.call_id, args: entry.args.slice(0, 500),
          truncated: entry.truncated || entry.args.length > 500 });
        if (record.recentTools.length > 60) record.recentTools.shift();
        this.used.add(entry.name);
        this.pending.set(entry.call_id, { node: entry.node, name: entry.name });
        break;
      case "result": {
        const entryView = record.recentTools.find(tool => tool.id === entry.call_id);
        if (entryView) {
          entryView.output = entry.output.slice(0, 1000);
          entryView.elapsed = entry.elapsed;
          entryView.truncated ||= entry.truncated || entry.output.length > 1000;
        }
        const name = this.pending.get(entry.call_id)?.name;
        if (name === "set_goal" && entry.output.startsWith("Goal set")) this.openGoals.set(entry.node, "Goal still open.");
        if (name === "complete_goal" && entry.output.startsWith("Goal closed")) {
          if (entry.output.startsWith("Goal closed as blocked")) this.openGoals.set(entry.node, "Goal blocked.");
          else this.openGoals.delete(entry.node);
        }
        if (resume) {
          const log = this.recent.get(entry.node) ?? [];
          log.push(name + " → " + entry.output.slice(0, 600));
          this.recent.set(entry.node, log.slice(-12));
        }
        this.pending.delete(entry.call_id);
        if (entry.patch !== undefined) {
          record.diff = entry.patch;
          this.pinned = undefined;
        }
        break;
      }
      case "compact": {
        if (resume && (entry.data as { reset?: boolean })?.reset) this.rounds.delete(entry.node);
        break;
      }
      case "round": {
        if (!resume) break;
        const list = this.rounds.get(entry.node) ?? [];
        list.push(entry.round);
        this.rounds.set(entry.node, list);
        break;
      }
      case "tasks": record.tasks = entry.tasks; break;
      case "memory": record.memory = entry.text; break;
      case "check":
        record.checks.push(entry.check);
        if (entry.pinned) this.pinned = entry.check;
        break;
      case "plan-approved": this.planApproved = true; break;
      case "applied": record.applied = true; break;
      case "feedback": record.feedback = entry.accepted ? "accepted" : "rejected"; break;
      case "training": this.training = entry.report; break;
    }
  }

  append(event: Event) {
    this.queue = this.queue.then(async () => {
      const entry = { ...event, id: randomUUID(), parent: this.parent, at: Date.now() };
      const line = JSON.stringify(entry);
      await appendFile(this.file, line + "\n", { mode: 0o600, flush: true });
      this.project(entry, true);
    });
    return this.queue;
  }

  checkpoint(node: string): ToolCheckpoint {
    return {
      load: async () => structuredClone(this.rounds.get(node) ?? []),
      save: async rows => {
        const last = rows.at(-1);
        if (!last) return;
        // Newest only. Earlier rounds are never rewritten by provider context trimming.
        const round = structuredClone(last);
        if (typeof round.assistant.content === "string") round.assistant.content = redact(round.assistant.content);
        for (const call of round.assistant.tool_calls as { function: { arguments: string } }[])
          call.function.arguments = redact(call.function.arguments);
        for (const tool of round.tools) {
          const body = String(tool.content);
          tool.content = redact(body.slice(0, cap)) + (body.length > cap ? "\n[Excerpt from previous run]" : "");
        }
        await this.append({ type: "round", node, round });
      },
      // The completed step supersedes the checkpoint. Retain its evidence for later branches.
      clear: async () => {},
    };
  }

  meter() {
    return (this.inputTokens ? " · " + this.inputTokens + " reported input tokens" : "") +
      (this.reported ? " · $" + this.reported.toFixed(4) + " reported" : "") +
      (this.estimated ? " · $" + this.estimated.toFixed(4) + " estimated" : "");
  }

  recovery(node: string) {
    const unknown = [...this.pending.values()].filter(call => call.node === node).map(call => call.name);
    const recent = this.recent.get(node);
    if (!unknown.length && !recent?.length) return "";
    return "Restored from disk. Previous kernel variables are gone. Inspect state before repeating any operation. " +
      "Incomplete calls with unknown outcomes: " + JSON.stringify(unknown) + ". Recent results: " + JSON.stringify(recent ?? []);
  }
}
