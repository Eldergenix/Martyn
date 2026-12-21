import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { activityLimits, clip, type ActivitySink } from "../../shared/activity.js";
import type { Interaction, InteractionAnswer } from "../../shared/interaction.js";
import type { AgentTools, Approval } from "./agentTools.js";
import type { Answer } from "./approvals.js";

const option = z.object({
  label: z.string().trim().min(1).max(160), description: z.string().max(600).optional(),
  preview: z.string().max(4000).optional(),
}).strict();
const schema = z.object({ questions: z.array(z.object({
  question: z.string().trim().min(1).max(700), header: z.string().max(80).optional(),
  options: z.array(option).max(6), multiSelect: z.boolean().optional(),
}).strict()).min(1).max(4) }).strict();
const { $schema, ...parameters } = zodToJsonSchema(schema, { $refStrategy: "none" });
const responses = z.array(z.array(z.string().trim().min(1).max(4000)).max(7)).max(4);

type Scope = { turn: InteractiveTurn; sink?: ActivitySink | undefined; actor?: string; signal?: AbortSignal };
const current = new AsyncLocalStorage<Scope>();
export function withActor<T>(actor: string, run: () => T, sink?: ActivitySink): T {
  const scope = current.getStore();
  return scope ? current.run({ ...scope, actor, sink: sink ?? scope.sink }, run) : run();
}
export function withToolSignal<T>(signal: AbortSignal | undefined, run: () => T): T {
  const scope = current.getStore();
  return scope && signal ? current.run({ ...scope, signal }, run) : run();
}

function validate(request: Interaction, value: InteractionAnswer): InteractionAnswer {
  if (value?.action === "dismiss") return { action: "dismiss" };
  if (request.kind === "approval") {
    if (value?.action === "once" || value?.action === "deny" ||
      (value?.action === "session" && request.session) || (value?.action === "always" && request.always))
      return { action: value.action };
  } else if (value?.action === "answer") {
    const data = responses.safeParse(value.answers);
    if (data.success && data.data.length === request.questions.length &&
      data.data.every((answers, i) => {
        const q = request.questions[i]!;
        return (q.multiSelect || answers.length <= 1) && new Set(answers).size === answers.length &&
          answers.filter(a => !q.options.some(o => o.label === a)).length <= 1;
      })) return { action: "answer", answers: data.data };
  }
  throw new Error("Choose an available answer for this request.");
}

// Each foreground reply owns one queue. An answer is valid for exactly one
// prompt in one turn. No session callback or grant identifier leaves the main process.
class InteractiveTurn {
  private readonly controller = new AbortController();
  private queue: Promise<unknown> = Promise.resolve();
  private waiting: { id: string; accept: (answer: InteractionAnswer) => void } | undefined;
  constructor(private readonly emit: ActivitySink) {}
  close() { this.controller.abort(); }
  answer(id: string, value: InteractionAnswer) {
    if (!this.waiting || this.waiting.id !== id) throw new Error("This request has ended.");
    this.waiting.accept(value);
  }
  ask(request: Interaction, signal?: AbortSignal): Promise<InteractionAnswer> {
    const emit = current.getStore()?.sink ?? this.emit;
    const life = AbortSignal.any([this.controller.signal, ...(signal ? [signal] : [])]);
    const task = this.queue.then(() => new Promise<InteractionAnswer>(resolve => {
      if (life.aborted) { resolve({ action: "dismiss" }); return; }
      const id = request.id;
      const finish = (value: InteractionAnswer) => {
        if (this.waiting?.id !== id) return;
        this.waiting = undefined;
        life.removeEventListener("abort", stop);
        const outcome = value.action === "dismiss" ? "stopped" : value.action === "deny" ? "denied" :
          value.action === "answer" ? value.answers.some(row => row.length) ? "answered" : "skipped" : "approved";
        const output = value.action === "answer" && request.kind === "question"
          ? request.questions.map((q, index) => q.question + "\n" + (value.answers[index]?.join(", ") || "Skipped")).join("\n\n")
          : value.action === "always" ? "Always allow" : value.action === "session" && request.kind === "approval" ? request.session :
            value.action === "once" ? "Allowed once" : value.action === "deny" ? "Denied" : "Dismissed";
        emit({ op: "update", id, patch: { request: undefined, outcome, endedAt: Date.now(),
          status: outcome === "denied" || outcome === "stopped" ? "failed" : "done",
          output: clip(output || "", activityLimits.preview) } });
        resolve(value);
      };
      const stop = () => finish({ action: "dismiss" });
      this.waiting = { id, accept: value => finish(validate(request, value)) };
      life.addEventListener("abort", stop, { once: true });
      emit({ op: "add", item: { id, request, type: "decision", status: "running", startedAt: Date.now(),
        kind: request.kind, title: request.kind === "question" ? "Asked a question" : "Requested permission",
        target: request.kind === "question" ? request.questions[0]!.question : request.message } });
    }));
    this.queue = task.catch(() => {});
    return task;
  }
}

export class Interactions {
  private readonly turns = new Map<string, InteractiveTurn>();
  async run<T>(id: string, emit: ActivitySink, run: () => Promise<T>) {
    if (this.turns.has(id)) throw new Error("Duplicate reply.");
    const turn = new InteractiveTurn(emit);
    this.turns.set(id, turn);
    try { return await current.run({ turn }, run); }
    finally { turn.close(); this.turns.delete(id); }
  }
  answer(turnId: string, id: string, value: InteractionAnswer) {
    const turn = this.turns.get(turnId);
    if (!turn) throw new Error("This reply has ended.");
    turn.answer(id, value);
  }
  cancel(id?: string) {
    if (id !== undefined) this.turns.get(id)?.close();
    else for (const turn of this.turns.values()) turn.close();
  }
}

export function approveInChat(approval: Approval, always: string): Promise<Answer> | undefined {
  const scope = current.getStore();
  if (!scope) return;
  return scope.turn.ask({ id: randomUUID(), kind: "approval", message: approval.message,
    label: approval.label, detail: approval.detail, ...(scope.actor && { actor: scope.actor }),
    ...(approval.session && { session: approval.session.label }), ...(always && { always: always.trim() }) },
  scope.signal).then(({ action }) => action === "once" || action === "session" || action === "always" ? action : "deny");
}

export function promptTools(): AgentTools | undefined {
  const scope = current.getStore();
  if (!scope) return;
  return {
    tools: [{ name: "ask_user_question", description: "Pause for a user decision. Provide one to four questions, each with up to six choices or no choices for free text. Other and Skip are built in. Never request credentials or action permissions.", parameters }],
    instruction: "When a missing user decision affects the result, use ask_user_question and wait for the answer. Ask related questions together. Respect a skip or dismissal. Answers never grant tool permissions.",
    timeoutMs: () => 10 * 60000, close: async () => {},
    async call(_name, raw, signal) {
      const data = schema.safeParse(raw);
      if (!data.success || data.data.questions.some(q => new Set(q.options.map(o => o.label)).size !== q.options.length))
        return "Invalid questions. Use one to four short questions with distinct options.";
      const actor = current.getStore()?.actor;
      const { questions } = data.data;
      const result = await scope.turn.ask({ id: randomUUID(), kind: "question", questions, ...(actor && { actor }) }, signal);
      if (result.action !== "answer") return "The user dismissed the question. Do not repeat it or assume consent.";
      return JSON.stringify(questions.map((q, i) => ({ question: q.question, answers: result.answers[i], skipped: !result.answers[i]?.length })));
    },
  };
}
