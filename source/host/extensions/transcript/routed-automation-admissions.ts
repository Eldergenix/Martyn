import { randomUUID } from "node:crypto";
import { buildAutomationWakePrompt, describeTriggerEventBatch, MAX_EVENTS_IN_AUTOMATION_WAKE, type AutomationRecord, type AutomationRunTrigger } from "../../automations/automation.js";
import { triggerMatchesEvent } from "../../automations/automation-trigger.js";
import { triggerCronSchedules } from "../../../shared/automations.js";
import { isSafeFolderId } from "../../storage/folder-id.js";

export interface RoutedAutomationRunRequest {
  readonly agentId: string;
  readonly automationId: string;
  readonly runId: string;
  readonly trigger: AutomationRunTrigger;
  readonly scheduledForMs?: number;
  readonly events?: Record<string, unknown>[];
  readonly expectedSignature?: string;
}
export interface RoutedAutomationRunAdmission { readonly runToken: string; readonly prompt: string; readonly automationName: string; readonly timeZone?: string }
interface IssuedRun { readonly agentId: string; readonly automationId: string; readonly runId: string; readonly session: any }

function parseRequest(value: unknown): RoutedAutomationRunRequest {
  if (value == null || typeof value !== "object" || Array.isArray(value)) throw new Error("Malformed routine run request");
  const args = value as RoutedAutomationRunRequest;
  if (!isSafeFolderId(args.agentId) || args.agentId.length > 200 || !isSafeFolderId(args.automationId) || args.automationId.length > 200 || typeof args.runId !== "string" || !args.runId.length || args.runId.length > 200 || /[\x00-\x1f]/.test(args.runId)) throw new Error("Malformed routine run identity");
  if (!["schedule", "manual", "event"].includes(args.trigger)) throw new Error("Unknown routine run trigger");
  if (args.scheduledForMs !== undefined && (!Number.isFinite(args.scheduledForMs) || args.scheduledForMs < 0)) throw new Error("Malformed routine due time");
  if (args.expectedSignature !== undefined && (typeof args.expectedSignature !== "string" || args.expectedSignature.length > 100_000)) throw new Error("Malformed routine definition signature");
  if (args.events !== undefined && (!Array.isArray(args.events) || args.events.length > MAX_EVENTS_IN_AUTOMATION_WAKE || args.events.some(event => event == null || typeof event !== "object" || Array.isArray(event)) || JSON.stringify(args.events).length > 100_000)) throw new Error("Malformed routine event batch");
  if (args.trigger === "event" ? !args.events?.length : args.events?.length) throw new Error("Routine trigger and event batch disagree");
  return args;
}

/** Durable routine admission for the configured API provider, using the host's saved orders and spend guard. */
export class RoutedAutomationAdmissions {
  private readonly issued = new Map<string, IssuedRun>();
  private readonly reserved = new Set<string>();
  private disposed = false;

  constructor(private readonly deps: {
    readonly resolveSession: (agentId: string) => Promise<any>;
    readonly isAgentGone: (agentId: string) => boolean;
    readonly isRemoteSession: (session: any) => boolean;
    readonly isHostRunActive: (agentId: string, automationId: string) => boolean;
    readonly isHostAgentActive: (agentId: string) => boolean;
    readonly setRoutineActive: (agentId: string, automationId: string, active: boolean) => void;
    readonly applySpendGuard: (session: any, automation: AutomationRecord) => Promise<{ paused: boolean; reminder?: string }>;
    readonly mutate: <T>(agentId: string, mutation: () => T | Promise<T>) => Promise<T>;
    readonly publish: (session: any) => void;
    readonly markDelivered?: (session: any) => void;
    readonly getTimeZone: () => string | undefined;
    readonly runLocal: (args: RoutedAutomationRunRequest, automation: AutomationRecord) => Promise<unknown>;
  }) {}

  private key(agentId: string, automationId: string): string { return `${agentId}\0${automationId}`; }
  private ownsRoutine(agentId: string, automationId: string): boolean {
    return [...this.issued.values()].some(run => run.agentId === agentId && run.automationId === automationId);
  }
  private current(session: any, args: RoutedAutomationRunRequest): AutomationRecord | null {
    const automation = session.automations.get(args.automationId) as AutomationRecord | null;
    if (automation == null || (args.trigger !== "manual" && !automation.isEnabled) || automation.runs.some(run => run.id === args.runId)) return null;
    if (args.expectedSignature !== undefined && JSON.stringify({ prompt: automation.prompt, trigger: automation.trigger }) !== args.expectedSignature) return null;
    if (args.trigger === "schedule" && triggerCronSchedules(automation.trigger).length === 0) return null;
    if (args.trigger === "event" && !args.events!.every(event => triggerMatchesEvent(automation.trigger, event))) return null;
    return automation;
  }

  async recoverInterruptedHistories(agentId: string, automationId: string): Promise<void> {
    if (this.disposed || this.deps.isAgentGone(agentId) || this.ownsRoutine(agentId, automationId) || this.deps.isHostRunActive(agentId, automationId) || this.deps.isHostAgentActive(agentId)) return;
    let session: any;
    try { session = await this.deps.resolveSession(agentId); } catch { return; }
    if (session?.id !== agentId || this.deps.isRemoteSession(session)) return;
    await this.deps.mutate(agentId, () => {
      if (this.ownsRoutine(agentId, automationId) || this.deps.isHostRunActive(agentId, automationId) || this.deps.isHostAgentActive(agentId)) return;
      let changed = false;
      for (const run of session.automations.readRuns(automationId)) {
        if (run.status !== "running") continue;
        session.automations.finishRunDefinition({ id: automationId, runId: run.id, status: "error", detail: "Interrupted when the app stopped; this occurrence will not be replayed." });
        changed = true;
      }
      if (changed) this.deps.publish(session);
    });
  }

  async begin(value: unknown): Promise<RoutedAutomationRunAdmission | null> {
    const args = parseRequest(value), key = this.key(args.agentId, args.automationId);
    if (this.disposed || this.reserved.has(key) || this.ownsRoutine(args.agentId, args.automationId) || this.deps.isAgentGone(args.agentId) || this.deps.isHostRunActive(args.agentId, args.automationId)) return null;
    this.reserved.add(key);
    try {
      const session = await this.deps.resolveSession(args.agentId);
      if (this.disposed || session?.id !== args.agentId || this.deps.isAgentGone(args.agentId) || this.deps.isRemoteSession(session)) return null;
      await this.recoverInterruptedHistories(args.agentId, args.automationId);
      let current = this.current(session, args);
      if (current == null || current.runs.some(run => run.status === "running")) return null;
      const guard = args.trigger === "manual" ? { paused: false } : await this.deps.applySpendGuard(session, current);
      if (guard.paused) return null;
      return await this.deps.mutate(args.agentId, () => {
        if (this.disposed || this.deps.isAgentGone(args.agentId) || this.deps.isHostRunActive(args.agentId, args.automationId)) return null;
        current = this.current(session, args);
        if (current == null || current.runs.some(run => run.status === "running")) return null;
        const run = session.automations.beginRun({ id: args.automationId, runId: args.runId, trigger: args.trigger, ...(args.events?.length ? { event: describeTriggerEventBatch(args.events) } : {}) });
        if (run == null) return null;
        const runToken = randomUUID();
        this.issued.set(runToken, { agentId: args.agentId, automationId: args.automationId, runId: args.runId, session });
        this.deps.setRoutineActive(args.agentId, args.automationId, true);
        try {
          session.automations.recordRunDefinition(args.automationId);
          const timeZone = this.deps.getTimeZone();
          const prompt = `${buildAutomationWakePrompt(current, { timeZone, ...(args.trigger === "manual" ? { trigger: "manual" as const } : {}), ...(args.events?.length ? { events: args.events } : {}) })}${guard.reminder == null ? "" : `\n\n${guard.reminder}`}`;
          this.deps.publish(session);
          return { runToken, automationName: current.name, ...(timeZone == null ? {} : { timeZone }), prompt };
        } catch (error) {
          // Admission did not return a token: release its lease and retain the attempted
          // run ID, even if writing its final error must wait for history recovery.
          this.issued.delete(runToken);
          this.deps.setRoutineActive(args.agentId, args.automationId, false);
          try { session.automations.finishRunDefinition({ id: args.automationId, runId: args.runId, status: "error", detail: "Routine admission failed before execution; this occurrence will not be replayed." }); } catch {}
          throw error;
        }
      });
    } finally { this.reserved.delete(key); }
  }

  async finish(value: unknown): Promise<void> {
    const args = value as { runToken?: unknown; status?: unknown; detail?: unknown; delivered?: unknown };
    if (args == null || typeof args !== "object" || typeof args.runToken !== "string" || !["ok", "error"].includes(String(args.status)) || (args.detail !== undefined && typeof args.detail !== "string") || (args.delivered !== undefined && typeof args.delivered !== "boolean")) throw new Error("Malformed routine completion");
    const run = this.issued.get(args.runToken);
    if (run == null) throw new Error("Routine completion token was not issued by this host");
    const runToken = args.runToken;
    await this.deps.mutate(run.agentId, () => {
      if (this.issued.get(runToken) !== run) throw new Error("Routine completion token has already settled");
      run.session.automations.finishRunDefinition({ id: run.automationId, runId: run.runId, status: args.status as "ok" | "error", detail: args.detail as string | undefined });
      this.issued.delete(runToken);
      this.deps.setRoutineActive(run.agentId, run.automationId, false);
      if (args.delivered === true) this.deps.markDelivered?.(run.session);
      this.deps.publish(run.session);
    });
  }

  async runLocal(value: unknown): Promise<void> {
    const args = parseRequest(value), key = this.key(args.agentId, args.automationId);
    if (this.disposed || this.reserved.has(key) || this.ownsRoutine(args.agentId, args.automationId) || this.deps.isAgentGone(args.agentId) || this.deps.isHostRunActive(args.agentId, args.automationId)) return;
    this.reserved.add(key);
    try {
      const session = await this.deps.resolveSession(args.agentId);
      if (this.disposed || session?.id !== args.agentId || this.deps.isAgentGone(args.agentId) || this.deps.isRemoteSession(session)) return;
      await this.recoverInterruptedHistories(args.agentId, args.automationId);
      const automation = this.current(session, args);
      if (automation == null || automation.runs.some(run => run.status === "running")) return;
      // The existing path owns approvals, spend guard, background lanes and its run ID.
      await this.deps.runLocal(args, automation);
    } finally { this.reserved.delete(key); }
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await Promise.allSettled([...this.issued.keys()].map(runToken => this.finish({ runToken, status: "error", detail: "Interrupted when the app stopped; this occurrence will not be replayed." })));
  }
}
