import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

export type AsyncToolTaskScope = {
  readonly accountId: string;
  readonly conversationId: string;
  readonly memberId: string;
};

export type AsyncToolTaskStatus = "running" | "awaiting_user" | "succeeded" | "failed" | "cancelled" | "outcome_unknown";
export type AsyncToolTaskKind = "function" | "custom";
type JsonRecord = Record<string, unknown>;

export type AsyncToolTaskRecord = {
  readonly callId: string;
  readonly taskHandle: string;
  readonly toolName: string;
  readonly kind: AsyncToolTaskKind;
  readonly callItem?: JsonRecord;
  readonly input: unknown;
  readonly status: AsyncToolTaskStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly output?: string;
  readonly interruption?: "cancelled" | "timeout" | "restart" | "result_unserializable";
  readonly deliveredAt?: number;
  readonly replyId?: string;
  /** A cancelled job may still finish. Preserve that evidence without returning a second output for its call. */
  readonly lateOutcome?: { readonly status: "succeeded" | "failed"; readonly output: string; readonly completedAt: number };
};

export type AsyncToolTaskCompletion = {
  readonly taskHandle: string;
  readonly callId: string;
  readonly type: "function_call_output" | "custom_tool_call_output";
  readonly call_id: string;
  readonly output: string;
  readonly callItem?: JsonRecord;
  readonly status: AsyncToolTaskStatus;
};

export type AsyncToolTaskLaunch = {
  readonly callId: string;
  readonly taskHandle: string;
  readonly toolName: string;
  readonly kind?: AsyncToolTaskKind;
  readonly callItem?: JsonRecord;
  readonly input: unknown;
  readonly execute: (signal: AbortSignal) => Promise<unknown>;
  /** Only supply a signal for cancellation of the job itself, not cancellation of a stream consuming it. */
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
};

export type AsyncToolTaskWaitResult = {
  readonly tasks: readonly AsyncToolTaskRecord[];
  readonly completed: readonly AsyncToolTaskCompletion[];
  readonly timedOut: boolean;
};

type TaskDocument = { version: 1; scope: AsyncToolTaskScope; tasks: AsyncToolTaskRecord[] };
type RunningTask = { controller: AbortController; started: boolean; cleanup: () => void };
const registries = new Map<string, AsyncToolTaskRegistry>();
const isPending = (task: AsyncToolTaskRecord): boolean => task.status === "running" || task.status === "awaiting_user";

function identifier(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 1_024) throw new Error(`Async tool ${label} is invalid.`);
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stableJson(value: unknown): string {
  const normalize = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(normalize);
    if (entry != null && typeof entry === "object") return Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, normalize(item)]));
    return entry;
  };
  return JSON.stringify(normalize(clone(value)));
}

function sameScope(left: AsyncToolTaskScope, right: AsyncToolTaskScope): boolean {
  return left.accountId === right.accountId && left.conversationId === right.conversationId && left.memberId === right.memberId;
}

function errorOutput(message: string, status: AsyncToolTaskStatus): string {
  return JSON.stringify({ isError: true, status, error: message, retryable: false });
}

function serializeResult(value: unknown): string {
  // Custom tools and function tools both support a string output. Keep an existing
  // string unchanged; structured local results use JSON rather than [object Object].
  return typeof value === "string" ? value : JSON.stringify(value, (_key, entry) => typeof entry === "bigint" ? entry.toString() : entry) ?? "null";
}

function completion(task: AsyncToolTaskRecord): AsyncToolTaskCompletion {
  if (task.output == null || isPending(task)) throw new Error("An unfinished async task has no tool output.");
  return {
    taskHandle: task.taskHandle,
    callId: task.callId,
    type: task.kind === "custom" ? "custom_tool_call_output" : "function_call_output",
    call_id: task.callId,
    output: task.output,
    ...(task.callItem == null ? {} : { callItem: clone(task.callItem) }),
    status: task.status,
  };
}

/**
 * One registry owns one account/conversation/member file. Job intents and results
 * are persisted before dispatch and exposure respectively. Reopening an interrupted
 * registry never retries work: a tool side effect may already have happened.
 */
export class AsyncToolTaskRegistry {
  readonly scope: AsyncToolTaskScope;
  readonly storePath: string;
  private tasks = new Map<string, AsyncToolTaskRecord>();
  private readonly running = new Map<string, RunningTask>();
  private readonly listeners = new Set<() => void>();
  private closed = false;
  private persistenceFailure: Error | undefined;

  constructor(options: { readonly storePath: string; readonly scope: AsyncToolTaskScope }) {
    if (!isAbsolute(options.storePath)) throw new Error("Async tool storage requires an absolute application-owned path.");
    for (const key of ["accountId", "conversationId", "memberId"] as const) identifier(options.scope[key], key);
    this.scope = Object.freeze({ ...options.scope });
    this.storePath = resolve(options.storePath);
    if (!existsSync(this.storePath)) return;
    const info = lstatSync(this.storePath);
    if (!info.isFile() || info.isSymbolicLink() || (process.platform !== "win32" && (info.mode & 0o077) !== 0)) throw new Error("Async tool storage must be a private direct regular file.");
    const document = JSON.parse(readFileSync(this.storePath, "utf8")) as TaskDocument;
    if (document.version !== 1 || document.scope == null || !sameScope(document.scope, this.scope) || !Array.isArray(document.tasks)) throw new Error("Async tool storage does not match this account, conversation and member.");
    const callIds = new Set<string>();
    for (const task of document.tasks) {
      identifier(task.taskHandle, "task handle");
      identifier(task.callId, "call ID");
      identifier(task.toolName, "tool name");
      if (this.tasks.has(task.taskHandle) || callIds.has(task.callId) || !["function", "custom"].includes(task.kind) || !["running", "awaiting_user", "succeeded", "failed", "cancelled", "outcome_unknown"].includes(task.status) || !Number.isFinite(task.createdAt) || !Number.isFinite(task.updatedAt) || (!isPending(task) && typeof task.output !== "string")) throw new Error("Async tool storage contains an invalid or duplicate task.");
      callIds.add(task.callId);
      this.tasks.set(task.taskHandle, clone(task));
    }
    let recovered = false;
    for (const task of this.tasks.values()) {
      // An unanswered user question remains unanswered across a restart. A display
      // acknowledgement is never converted into a reply or an execution result.
      if (task.status !== "running") continue;
      recovered = true;
      this.tasks.set(task.taskHandle, { ...task, status: "outcome_unknown", interruption: "restart", updatedAt: Date.now(), output: errorOutput("The application restarted while this tool was running. Its outcome is unknown; do not replay the action automatically.", "outcome_unknown") });
    }
    if (recovered) this.persist(this.tasks);
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Async tool registry is closed.");
    if (this.persistenceFailure != null) throw this.persistenceFailure;
  }

  private persist(tasks: ReadonlyMap<string, AsyncToolTaskRecord>): void {
    mkdirSync(dirname(this.storePath), { recursive: true, mode: 0o700 });
    const temporary = `${this.storePath}.${process.pid}.${randomUUID()}.tmp`;
    let descriptor: number | undefined;
    try {
      descriptor = openSync(temporary, "wx", 0o600);
      writeFileSync(descriptor, JSON.stringify({ version: 1, scope: this.scope, tasks: [...tasks.values()] } satisfies TaskDocument), "utf8");
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;
      renameSync(temporary, this.storePath);
      if (process.platform !== "win32") {
        const directory = openSync(dirname(this.storePath), "r");
        try { fsyncSync(directory); } finally { closeSync(directory); }
      }
    } finally {
      if (descriptor != null) closeSync(descriptor);
      try { unlinkSync(temporary); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  private failPersistence(error: unknown): void {
    this.persistenceFailure = new Error(`Async tool result could not be persisted: ${error instanceof Error ? error.message : "storage failure"}`);
    this.notify();
  }

  private save(task: AsyncToolTaskRecord): void {
    const next = new Map(this.tasks).set(task.taskHandle, task);
    this.persist(next);
    this.tasks = next;
    this.notify();
  }

  private identity(input: Omit<AsyncToolTaskLaunch, "execute">): AsyncToolTaskRecord | undefined {
    this.assertOpen();
    identifier(input.callId, "call ID");
    identifier(input.taskHandle, "task handle");
    identifier(input.toolName, "tool name");
    const kind = input.kind ?? "function";
    if (kind !== "function" && kind !== "custom") throw new Error("Only function and custom tools can be asynchronous.");
    if (input.callItem != null && (input.callItem.call_id !== input.callId || input.callItem.type !== (kind === "custom" ? "custom_tool_call" : "function_call"))) throw new Error("Async tool call item does not match its original call ID and type.");
    const existing = this.tasks.get(input.taskHandle) ?? [...this.tasks.values()].find(task => task.callId === input.callId);
    if (existing != null && (existing.callId !== input.callId || existing.taskHandle !== input.taskHandle || existing.toolName !== input.toolName || existing.kind !== kind || stableJson(existing.input) !== stableJson(input.input) || stableJson(existing.callItem ?? null) !== stableJson(input.callItem ?? null))) throw new Error("Async tool handles and call IDs cannot be reused for different work.");
    return existing;
  }

  launch(input: AsyncToolTaskLaunch): AsyncToolTaskRecord {
    const existing = this.identity(input);
    if (existing != null) return clone(existing);
    if (input.timeoutMs != null && (!Number.isFinite(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > 2_147_483_647)) throw new Error("Async job timeout is invalid.");
    input.signal?.throwIfAborted();
    const now = Date.now();
    const task: AsyncToolTaskRecord = { callId: input.callId, taskHandle: input.taskHandle, toolName: input.toolName, kind: input.kind ?? "function", ...(input.callItem == null ? {} : { callItem: clone(input.callItem) }), input: clone(input.input), status: "running", createdAt: now, updatedAt: now };
    this.save(task);
    const controller = new AbortController();
    const interrupt = (reason: "cancelled" | "timeout") => {
      try { this.cancel(input.taskHandle, reason); }
      catch (error) { this.failPersistence(error); controller.abort(new Error("Async tool storage failed during cancellation.")); }
    };
    const abort = () => interrupt("cancelled");
    const timer = input.timeoutMs == null ? undefined : setTimeout(() => interrupt("timeout"), input.timeoutMs);
    timer?.unref();
    input.signal?.addEventListener("abort", abort, { once: true });
    const running: RunningTask = { controller, started: false, cleanup: () => { if (timer != null) clearTimeout(timer); input.signal?.removeEventListener("abort", abort); } };
    this.running.set(input.taskHandle, running);
    // Defer invocation until after the durable intent exists, including for a
    // synchronously throwing executor. Duplicate launches return that same intent.
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return;
      running.started = true;
      let status: "succeeded" | "failed" = "succeeded";
      let output: string;
      let result: unknown;
      try { result = await input.execute(controller.signal); }
      catch (error) {
        status = "failed";
        result = { isError: true, status: "failed", error: error instanceof Error ? error.message.slice(0, 2_048) : "Async tool execution failed.", retryable: false };
      }
      if (this.closed) return;
      const current = this.tasks.get(input.taskHandle)!;
      try { output = serializeResult(result); }
      catch {
        if (isPending(current)) this.save({ ...current, status: "outcome_unknown", interruption: "result_unserializable", output: errorOutput("The tool returned a result that could not be serialized. The action may have completed; do not replay it automatically.", "outcome_unknown"), updatedAt: Date.now() });
        return;
      }
      if (isPending(current)) this.save({ ...current, status, output, updatedAt: Date.now() });
      else this.save({ ...current, lateOutcome: { status, output, completedAt: Date.now() }, updatedAt: Date.now() });
    }).catch((error: unknown) => {
      // Never expose a result that could not be committed, nor retry its tool.
      this.failPersistence(error);
    }).finally(() => { running.cleanup(); this.running.delete(input.taskHandle); });
    return clone(task);
  }

  /** Register a question separately from the UI request that merely displays it. */
  requestUserInput(input: Omit<AsyncToolTaskLaunch, "execute" | "signal" | "timeoutMs">): AsyncToolTaskRecord {
    const existing = this.identity(input);
    if (existing != null) return clone(existing);
    const now = Date.now();
    const task: AsyncToolTaskRecord = { callId: input.callId, taskHandle: input.taskHandle, toolName: input.toolName, kind: input.kind ?? "function", ...(input.callItem == null ? {} : { callItem: clone(input.callItem) }), input: clone(input.input), status: "awaiting_user", createdAt: now, updatedAt: now };
    this.save(task);
    return clone(task);
  }

  /** Call only from a trusted incoming human-message handler, never a UI display acknowledgement. */
  answerUserInput(input: { readonly taskHandle: string; readonly replyId: string; readonly reply: string }): AsyncToolTaskRecord {
    this.assertOpen();
    identifier(input.replyId, "user reply ID");
    if (typeof input.reply !== "string" || input.reply.trim().length === 0) throw new Error("A user question requires an actual nonempty reply.");
    const task = this.tasks.get(input.taskHandle);
    if (task == null) throw new Error("Unknown async user question.");
    if (task.replyId === input.replyId && task.output === input.reply) return clone(task);
    if (task.status !== "awaiting_user") throw new Error("This async task is not awaiting a user reply.");
    const answered = { ...task, status: "succeeded" as const, replyId: input.replyId, output: input.reply, updatedAt: Date.now() };
    this.save(answered);
    return clone(answered);
  }

  read(taskHandle: string): AsyncToolTaskRecord | undefined {
    this.assertOpen();
    const task = this.tasks.get(taskHandle);
    return task == null ? undefined : clone(task);
  }

  list(): readonly AsyncToolTaskRecord[] {
    this.assertOpen();
    return [...this.tasks.values()].map(clone);
  }

  peekCompleted(taskHandles?: readonly string[]): readonly AsyncToolTaskCompletion[] {
    this.assertOpen();
    const selected = taskHandles == null ? undefined : new Set(taskHandles);
    return [...this.tasks.values()].filter(task => !isPending(task) && task.deliveredAt == null && (selected == null || selected.has(task.taskHandle))).map(completion);
  }

  /** Non-consuming by design. Acknowledge only once the caller persists/accepts continuation. */
  takeCompleted(taskHandles?: readonly string[]): readonly AsyncToolTaskCompletion[] {
    return this.peekCompleted(taskHandles);
  }

  markDelivered(callIds: readonly string[]): void {
    this.assertOpen();
    const selected = new Set(callIds);
    const matched = [...this.tasks.values()].filter(task => selected.has(task.callId));
    if (matched.length !== selected.size || matched.some(isPending)) throw new Error("Cannot acknowledge an unknown or unfinished async call.");
    const next = new Map(this.tasks);
    for (const task of matched) if (task.deliveredAt == null) next.set(task.taskHandle, { ...task, deliveredAt: Date.now() });
    this.persist(next);
    this.tasks = next;
  }

  wait(taskHandles: readonly string[], options: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {}): Promise<AsyncToolTaskWaitResult> {
    this.assertOpen();
    options.signal?.throwIfAborted();
    const timeoutMs = options.timeoutMs ?? 30_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647) throw new Error("Async wait timeout is invalid.");
    const handles = [...new Set(taskHandles)];
    if (handles.some(handle => !this.tasks.has(handle))) throw new Error("Cannot wait for an unknown async task handle.");
    const snapshot = (timedOut: boolean): AsyncToolTaskWaitResult => ({ tasks: handles.map(handle => clone(this.tasks.get(handle)!)), completed: this.peekCompleted(handles), timedOut });
    if (handles.length === 0 || this.peekCompleted(handles).length > 0 || handles.every(handle => !isPending(this.tasks.get(handle)!))) return Promise.resolve(snapshot(false));
    if (timeoutMs === 0) return Promise.resolve(snapshot(true));
    return new Promise((resolveWait, reject) => {
      const cleanup = () => { clearTimeout(timer); this.listeners.delete(changed); options.signal?.removeEventListener("abort", aborted); };
      const changed = () => {
        try {
          this.assertOpen();
          if (this.peekCompleted(handles).length === 0 && handles.some(handle => isPending(this.tasks.get(handle)!))) return;
          const result = snapshot(false);
          cleanup();
          resolveWait(result);
        } catch (error) { cleanup(); reject(error); }
      };
      const aborted = () => { cleanup(); reject(options.signal?.reason ?? new DOMException("Async tool wait was aborted.", "AbortError")); };
      const timer = setTimeout(() => { cleanup(); try { resolveWait(snapshot(true)); } catch (error) { reject(error); } }, timeoutMs);
      this.listeners.add(changed);
      options.signal?.addEventListener("abort", aborted, { once: true });
      // A waiter's cancellation does not imply its jobs were cancelled.
    });
  }

  cancel(taskHandle: string, reason: "cancelled" | "timeout" = "cancelled"): AsyncToolTaskRecord {
    this.assertOpen();
    const task = this.tasks.get(taskHandle);
    if (task == null) throw new Error("Unknown async tool task.");
    if (!isPending(task)) return clone(task);
    const running = this.running.get(taskHandle);
    const status = task.status === "awaiting_user" || running?.started === false ? "cancelled" : "outcome_unknown";
    const cancelled: AsyncToolTaskRecord = { ...task, status, interruption: reason, updatedAt: Date.now(), output: errorOutput(status === "cancelled" ? "The task was cancelled before execution or before a user reply." : `The task was ${reason === "timeout" ? "timed out" : "cancelled"} after dispatch. Its outcome is unknown; do not replay the action automatically.`, status) };
    this.save(cancelled);
    running?.controller.abort(new Error(reason === "timeout" ? "Async tool job timed out." : "Async tool job cancelled."));
    running?.cleanup();
    return clone(cancelled);
  }

  close(): void {
    if (this.closed) return;
    for (const task of this.tasks.values()) if (task.status === "running") this.cancel(task.taskHandle);
    this.closed = true;
    this.notify();
    if (registries.get(this.storePath) === this) registries.delete(this.storePath);
  }
}

/** Safe cache for callers that reopen the same registry on each conversational turn. */
export function openAsyncToolTaskRegistry(options: { readonly storePath: string; readonly scope: AsyncToolTaskScope }): AsyncToolTaskRegistry {
  const existing = registries.get(resolve(options.storePath));
  if (existing != null) {
    if (!sameScope(existing.scope, options.scope)) throw new Error("Async tool storage is already owned by another account, conversation or member.");
    return existing;
  }
  const registry = new AsyncToolTaskRegistry(options);
  registries.set(registry.storePath, registry);
  return registry;
}

/** Only hashes scope identifiers; callers supply the trusted private storage root. */
export function asyncToolTaskScopeKey(scope: AsyncToolTaskScope): string {
  for (const key of ["accountId", "conversationId", "memberId"] as const) identifier(scope[key], key);
  return createHash("sha256").update(JSON.stringify([scope.accountId, scope.conversationId, scope.memberId])).digest("hex");
}
