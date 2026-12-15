import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { triggerList, type CalendarTrigger, type EmailTrigger } from "../shared/automations.js";
import type { AutomationRecord } from "../host/automations/automation.js";
import { createEmailCalendarEventSource, parseEmailCalendarEventSnapshot, type EmailCalendarEventSnapshot, type EmailCalendarPollResult, type EmailCalendarSubscription } from "./email-calendar-events.js";
import type { RoutedAutomationResult, RoutedAutomationWake } from "./inference-router.js";
import type { RoutedTimelineEventWake } from "../shared/routed-timeline-events.js";
import { readBackgroundAutomationConfig } from "../shared/background-automations.js";
import { backgroundForegroundIsPresent } from "../shared/node/background-foreground-state.js";
import { tryAcquireAutomationProcessLease, type AutomationProcessLease } from "../shared/node/automation-process-lease.js";

export const LOCAL_AUTOMATION_TICK_MS = 15_000;
export const LOCAL_MAIL_CALENDAR_POLL_MS = 60_000;
const MAX_PENDING_WAKES = 256;
const MAX_PARALLEL_RUNS = 2;
const DAY_MS = 86_400_000;

interface Definition { agentId: string; automation: AutomationRecord }
interface PendingWake extends RoutedAutomationWake { readonly enqueuedAt: number; readonly started?: true }
interface Store { schemaVersion: 1; owner: string; source: EmailCalendarEventSnapshot; pending: readonly PendingWake[] }
interface TriggerStatus { state: "ready" | "baselined" | "partial" | "unavailable"; detail?: string }
interface EventSource { poll(options: { subscriptions: readonly EmailCalendarSubscription[]; state?: unknown; accountScope: string; nowMs?: number; signal?: AbortSignal }): Promise<EmailCalendarPollResult>; dispose(): void }

function record(value: unknown): Record<string, unknown> | undefined { return value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined; }
function hash(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function signature(automation: Pick<AutomationRecord, "prompt" | "trigger">): string { return JSON.stringify({ prompt: automation.prompt, trigger: automation.trigger }); }
function routineKey(agentId: string, automationId: string): string { return `${agentId}\0${automationId}`; }
function blankStore(scope: string): Store { return { schemaVersion: 1, owner: hash(scope), source: parseEmailCalendarEventSnapshot(undefined, scope), pending: [] }; }

export function parseLocalAutomationStore(value: unknown, scope: string): Store {
  const raw = record(value), clean = blankStore(scope);
  if (raw?.schemaVersion !== 1 || raw.owner !== clean.owner) return clean;
  const pending = Array.isArray(raw.pending) ? raw.pending.flatMap(value => {
    const wake = record(value);
    if (wake == null || wake.started === true || typeof wake.agentId !== "string" || !wake.agentId || typeof wake.automationId !== "string" || !wake.automationId || typeof wake.runId !== "string" || !wake.runId || !["schedule", "event"].includes(String(wake.trigger)) || typeof wake.enqueuedAt !== "number" || !Number.isFinite(wake.enqueuedAt) || typeof wake.expectedSignature !== "string") return [];
    const events = Array.isArray(wake.events) ? wake.events.flatMap(event => record(event) == null ? [] : [event as Record<string, unknown>]).slice(0, 25) : undefined;
    return [{ agentId: wake.agentId, automationId: wake.automationId, runId: wake.runId, trigger: wake.trigger as "schedule" | "event", enqueuedAt: wake.enqueuedAt, expectedSignature: wake.expectedSignature, ...(typeof wake.scheduledForMs === "number" && Number.isFinite(wake.scheduledForMs) ? { scheduledForMs: wake.scheduledForMs } : {}), ...(events == null ? {} : { events }) }];
  }).slice(-MAX_PENDING_WAKES) : [];
  // A started wake may already have made a provider action before the app quit.
  // Its durable host history is the authority; never replay it on restart.
  return { ...clean, source: parseEmailCalendarEventSnapshot(raw.source, scope), pending };
}

export function createCoordinatorLocalAutomations(options: {
  readonly dataDir: string;
  readonly dispatchRemote: (method: string, args: unknown) => Promise<unknown>;
  readonly runAutomation: (wake: RoutedAutomationWake, options?: { signal?: AbortSignal; onStarted?: () => Promise<void> }) => Promise<RoutedAutomationResult>;
  readonly runTimelineEvent?: (wake: RoutedTimelineEventWake, options?: { signal?: AbortSignal }) => Promise<RoutedAutomationResult>;
  readonly isAgentBusy: (agentId: string) => boolean;
  readonly getBusyAgentIds?: () => readonly string[];
  readonly getAccountScope: () => string | undefined;
  readonly isReady: () => boolean;
  readonly postEvent?: (family: string, payload: unknown) => void;
  readonly now?: () => number;
  readonly eventSource?: EventSource;
  readonly runnerMode?: "foreground" | "background";
}) {
  const now = options.now ?? Date.now;
  const path = join(options.dataDir, "local-automation-events.json");
  const source = options.eventSource ?? createEmailCalendarEventSource({ dispatchRemote: options.dispatchRemote, now });
  const active = new Map<string, AbortController>();
  const timelineAgents = new Map<string, string>();
  const activeTasks = new Set<Promise<unknown>>();
  const statuses = new Map<string, TriggerStatus>();
  let accountScope: string | undefined, store: Store | undefined;
  let needsWrite = true;
  let writes: Promise<void> = Promise.resolve();
  let ticking: Promise<void> | undefined;
  let sourcePolling: Promise<void> | undefined;
  let timelineClaiming: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let disposed = false, paused = false, nextSourcePoll = 0, lastWarning = 0;
  let pollController: AbortController | undefined;
  let lease: AutomationProcessLease | undefined;
  let releasing: Promise<void> | undefined;

  const releaseLease = (): Promise<void> => {
    if (releasing != null) return releasing;
    pollController?.abort();
    for (const controller of active.values()) controller.abort();
    const work = (async () => {
      // Keep the claim until in-flight provider work and checkpoint writes have
      // settled. A handoff must not let a second process overlap these actions.
      // A pause can race the host's consume-once reply; wait for its late token
      // to enter activeTasks before taking the settlement snapshot.
      await timelineClaiming?.catch(() => undefined);
      await Promise.allSettled([...activeTasks, ...(sourcePolling == null ? [] : [sourcePolling]), writes]);
      await lease?.release();
      lease = undefined; accountScope = undefined; store = undefined; needsWrite = true;
    })();
    releasing = work;
    void work.finally(() => { if (releasing === work) releasing = undefined; });
    return work;
  };

  const checkScope = (scope: string) => {
    if (disposed || paused || releasing != null || !lease?.isHeld() || scope !== options.getAccountScope()) throw new Error("Local automation polling stopped or changed account.");
  };
  const mutate = (scope: string, update: (current: Store) => Store): Promise<void> => {
    const write = writes.then(async () => {
      checkScope(scope);
      const current = store?.owner === hash(scope) ? store : blankStore(scope);
      const next = update(current);
      if (next === current && !needsWrite) return;
      await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporary, `${JSON.stringify(next)}\n`, { mode: 0o600 });
      checkScope(scope);
      await rename(temporary, path);
      store = next;
      needsWrite = false;
    });
    writes = write.catch(() => undefined);
    return write;
  };
  const warn = (error: unknown) => {
    if (disposed || paused || releasing != null || now() - lastWarning < 60_000) return;
    lastWarning = now();
    console.warn(`[local-automations] ${error instanceof Error ? error.message : String(error)}`);
  };
  const definitions = (value: unknown): Definition[] => Array.isArray(value) ? value.flatMap(raw => {
    const row = record(raw), automation = record(row?.automation);
    return typeof row?.agentId === "string" && typeof automation?.id === "string" && typeof automation.prompt === "string" && record(automation.trigger) != null ? [row as unknown as Definition] : [];
  }) : [];
  const subscriptionsFor = (rows: readonly Definition[]): EmailCalendarSubscription[] => rows.flatMap(({ agentId, automation }) => automation.isEnabled ? triggerList(automation.trigger).flatMap(trigger => {
    if (trigger.type !== "email" && trigger.type !== "calendar") return [];
    return [{ key: hash(`${routineKey(agentId, automation.id)}\0${JSON.stringify(trigger)}`), agentId, trigger: trigger as EmailTrigger | CalendarTrigger }];
  }) : []);
  const expired = (wake: PendingWake, at: number) => {
    if (wake.trigger === "schedule") return at - (wake.scheduledForMs ?? wake.enqueuedAt) > 2 * 60_000;
    if (at - wake.enqueuedAt > DAY_MS) return true;
    return wake.events?.every(event => event.source === "calendar" && event.kind === "upcoming" && typeof event.startAtMs === "number" && event.startAtMs < at) === true;
  };
  const launch = (wake: PendingWake, scope: string) => {
    const controller = new AbortController();
    active.set(wake.runId, controller);
    const work = options.runAutomation(wake, {
      signal: controller.signal,
      onStarted: () => mutate(scope, current => ({ ...current, pending: current.pending.map(row => row.runId === wake.runId ? { ...row, started: true } : row) })),
    });
    activeTasks.add(work);
    void work.catch(warn).finally(async () => {
      active.delete(wake.runId);
      activeTasks.delete(work);
      if (disposed || releasing != null || scope !== options.getAccountScope()) return;
      // Finish state must still be saved when the computer is paused. Resume
      // will consume an interrupted started row if this write is deferred.
      if (!paused) await mutate(scope, current => ({ ...current, pending: current.pending.filter(row => row.runId !== wake.runId) })).catch(warn);
    });
  };
  const launchPending = (scope: string) => {
    if (disposed || paused || scope !== options.getAccountScope() || store == null) return;
    const activeAgents = new Set([...store.pending.filter(wake => active.has(wake.runId)).map(wake => wake.agentId), ...timelineAgents.values()]);
    for (const wake of store.pending) {
      if (active.size >= MAX_PARALLEL_RUNS) break;
      if (wake.started || active.has(wake.runId) || activeAgents.has(wake.agentId) || options.isAgentBusy(wake.agentId)) continue;
      activeAgents.add(wake.agentId);
      launch(wake, scope);
    }
  };
  const drainTimelineEvents = async (scope: string) => {
    if (options.runTimelineEvent == null || active.size >= MAX_PARALLEL_RUNS) return;
    const excluded = new Set([...timelineAgents.values(), ...(options.getBusyAgentIds?.() ?? []), ...store!.pending.filter(wake => active.has(wake.runId)).map(wake => wake.agentId)]);
    const claimed = await options.dispatchRemote("takeRoutedTimelineEventWakes", { limit: MAX_PARALLEL_RUNS - active.size, excludeAgentIds: [...excluded] });
    if (!Array.isArray(claimed)) return;
    for (const raw of claimed) {
      const row = record(raw);
      if (typeof row?.agentId !== "string" || !row.agentId || typeof row.wakeId !== "string" || !row.wakeId || typeof row.prompt !== "string" || !row.prompt || typeof row.runToken !== "string" || !row.runToken) continue;
      const wake = row as unknown as RoutedTimelineEventWake, controller = new AbortController();
      // Settle an already consumed claim if pause/logout won the request race.
      // It must never be returned to the queue or replayed after a lost result.
      try { checkScope(scope); } catch { controller.abort(); }
      active.set(wake.wakeId, controller); timelineAgents.set(wake.wakeId, wake.agentId);
      const work = options.runTimelineEvent(wake, { signal: controller.signal });
      activeTasks.add(work);
      void work.catch(warn).finally(() => {
        active.delete(wake.wakeId); timelineAgents.delete(wake.wakeId); activeTasks.delete(work);
      });
    }
  };
  const collectTimelineEvents = (scope: string): Promise<void> => {
    const work = drainTimelineEvents(scope);
    timelineClaiming = work;
    return work.finally(() => { if (timelineClaiming === work) timelineClaiming = undefined; });
  };
  const pollEvents = async (scope: string, subscriptions: readonly EmailCalendarSubscription[], bySubscription: ReadonlyMap<string, Definition | undefined>, at: number, controller: AbortController) => {
    const result = await source.poll({ subscriptions, state: store!.source, accountScope: scope, nowMs: at, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]) });
    checkScope(scope);
    const beforeStatuses = new Map(statuses);
    const severity = { ready: 0, baselined: 1, partial: 2, unavailable: 3 };
    statuses.clear();
    for (const status of result.statuses) {
      const row = bySubscription.get(status.key);
      if (row == null) continue;
      const key = routineKey(row.agentId, row.automation.id), previous = statuses.get(key);
      if (previous == null || severity[status.state] >= severity[previous.state]) statuses.set(key, { state: status.state, ...(status.detail == null ? {} : { detail: status.detail.slice(0, 300) }) });
    }
    const batches = new Map<string, { row: Definition; events: Record<string, unknown>[] }>();
    for (const candidate of result.events) {
      const row = bySubscription.get(candidate.key);
      if (row == null || row.agentId !== candidate.agentId) continue;
      const key = routineKey(row.agentId, row.automation.id), batch = batches.get(key) ?? { row, events: [] };
      batch.events.push(candidate.event);
      batches.set(key, batch);
    }
    const newWakes: PendingWake[] = [];
    for (const { row, events } of batches.values()) {
      for (let index = 0; index < events.length; index += 25) {
        const batch = events.slice(index, index + 25);
        const runId = `local-event-${hash(`${routineKey(row.agentId, row.automation.id)}\0${batch.map(event => String(event.eventId ?? hash(JSON.stringify(event)))).sort().join("\0")}`).slice(0, 32)}`;
        newWakes.push({ agentId: row.agentId, automationId: row.automation.id, runId, trigger: "event", events: batch, expectedSignature: signature(row.automation), enqueuedAt: at });
      }
    }
    // Checkpoints and event candidates are one atomic write. Provider work and
    // clock polling continue independently of a slow connected-app read.
    await mutate(scope, current => {
      const pending = [...current.pending];
      for (const wake of newWakes) if (!pending.some(row => row.runId === wake.runId)) pending.push(wake);
      if (pending.length > MAX_PENDING_WAKES) throw new Error("Too many pending routine events. Processing existing work before reading more.");
      return { ...current, source: result.state, pending };
    });
    launchPending(scope);
    if (options.postEvent != null) {
      const changedAgents = new Set<string>();
      for (const row of bySubscription.values()) if (row != null) {
        const key = routineKey(row.agentId, row.automation.id);
        if (JSON.stringify(beforeStatuses.get(key)) !== JSON.stringify(statuses.get(key))) changedAgents.add(row.agentId);
      }
      for (const agentId of changedAgents) {
        const automations = await options.dispatchRemote("getAgentAutomations", { id: agentId });
        checkScope(scope);
        if (Array.isArray(automations)) options.postEvent("automations", { agentId, automations: automations.map(automation => annotate(agentId, automation)) });
      }
    }
  };
  const collect = async (): Promise<void> => {
    const scope = options.getAccountScope();
    if (disposed || paused || releasing != null || !options.isReady() || !scope) return;
    const background = await readBackgroundAutomationConfig(options.dataDir);
    // The desktop owns built-in Calendar and other interactive local tools.
    // Prefer it while open (including an unfocused window). The heartbeat only
    // selects the runner; the kernel claim still fences the entire handoff.
    const ownedByBackground = background?.enabled === true && background.accountScope === scope && !await backgroundForegroundIsPresent(options.dataDir, scope);
    if (options.runnerMode === "background" ? !ownedByBackground : ownedByBackground) {
      await releaseLease();
      return;
    }
    if (accountScope != null && accountScope !== scope) await releaseLease();
    if (lease == null) lease = await tryAcquireAutomationProcessLease(join(options.dataDir, `.automation-runner-${scope}`));
    if (lease == null) return;
    if (scope !== accountScope) {
      pollController?.abort();
      for (const controller of active.values()) controller.abort();
      active.clear(); statuses.clear(); nextSourcePoll = 0;
      accountScope = scope;
      needsWrite = true;
      try { store = parseLocalAutomationStore(JSON.parse(await readFile(path, "utf8")), scope); }
      catch { store = blankStore(scope); }
    }
    checkScope(scope);
    const rows = definitions(await options.dispatchRemote("listAllAutomationDefinitions", {}));
    checkScope(scope);
    const byRoutine = new Map(rows.map(row => [routineKey(row.agentId, row.automation.id), row]));
    const allSubscriptions = subscriptionsFor(rows);
    const subscriptions = allSubscriptions.slice(0, 128);
    const bySubscription = new Map(allSubscriptions.map(subscription => {
      const row = rows.find(row => row.agentId === subscription.agentId && triggerList(row.automation.trigger).some(trigger => hash(`${routineKey(row.agentId, row.automation.id)}\0${JSON.stringify(trigger)}`) === subscription.key));
      return [subscription.key, row] as const;
    }));
    const at = now();
    const newWakes: PendingWake[] = [];
    const due = await options.dispatchRemote("pollDueScheduledAutomations", {});
    checkScope(scope);
    if (Array.isArray(due)) for (const raw of due) {
      const value = record(raw);
      const automation = record(value?.automation);
      const row = typeof value?.agentId === "string" && typeof automation?.id === "string" ? byRoutine.get(routineKey(value.agentId, automation.id)) : undefined;
      if (row == null || typeof value?.runId !== "string" || typeof value.scheduledForMs !== "number") continue;
      newWakes.push({ agentId: row.agentId, automationId: row.automation.id, runId: value.runId, trigger: "schedule", scheduledForMs: value.scheduledForMs, expectedSignature: signature(row.automation), enqueuedAt: at });
    }
    await mutate(scope, current => {
      const pending = current.pending.filter(wake => {
        if (wake.started && !active.has(wake.runId)) return false;
        const row = byRoutine.get(routineKey(wake.agentId, wake.automationId));
        return row?.automation.isEnabled === true && wake.expectedSignature === signature(row.automation) && (!expired(wake, at) || active.has(wake.runId));
      });
      for (const wake of newWakes) if (!pending.some(row => row.runId === wake.runId)) pending.push(wake);
      if (pending.length === current.pending.length && pending.every((wake, index) => wake === current.pending[index])) return current;
      return { ...current, pending: pending.slice(0, MAX_PENDING_WAKES) };
    });
    checkScope(scope);
    launchPending(scope);
    await collectTimelineEvents(scope).catch(warn);
    checkScope(scope);
    if (at >= nextSourcePoll && subscriptions.length > 0 && sourcePolling == null && store!.pending.length < MAX_PENDING_WAKES - 32) {
      nextSourcePoll = at + LOCAL_MAIL_CALENDAR_POLL_MS;
      const controller = new AbortController();
      pollController = controller;
      const work = pollEvents(scope, subscriptions, bySubscription, at, controller).catch(warn).finally(() => {
        if (sourcePolling === work) sourcePolling = undefined;
        if (pollController === controller) pollController = undefined;
      });
      sourcePolling = work;
    }
    for (const subscription of allSubscriptions.slice(128)) {
      const row = bySubscription.get(subscription.key);
      if (row != null) statuses.set(routineKey(row.agentId, row.automation.id), { state: "unavailable", detail: "Up to 128 active email/calendar listeners can be checked locally. Pause another listener to enable this one." });
    }
  };
  const tick = (): Promise<void> => {
    if (ticking != null) return ticking;
    ticking = collect().catch(warn).finally(() => { ticking = undefined; });
    return ticking;
  };
  const annotate = (agentId: string, value: unknown) => {
    const automation = record(value);
    if (typeof automation?.id !== "string") return value;
    const status = statuses.get(routineKey(agentId, automation.id));
    return { ...automation, schedulerAuthority: "local", ...(status == null ? {} : { localTriggerStatus: status.state, localTriggerDetail: status.detail }) };
  };
  return {
    tick,
    projectAutomationEvent(payload: unknown): unknown {
      const event = record(payload);
      return typeof event?.agentId === "string" && Array.isArray(event.automations) ? { ...event, automations: event.automations.map(automation => annotate(event.agentId as string, automation)) } : payload;
    },
    start(): void {
      if (timer != null || disposed) return;
      timer = setInterval(() => { void tick(); }, LOCAL_AUTOMATION_TICK_MS);
      timer.unref();
      void tick();
    },
    setPaused(value: boolean): void {
      if (paused === value) return;
      paused = value;
      if (value) { void releaseLease(); }
      else { nextSourcePoll = 0; void tick(); }
    },
    dispose(): void {
      disposed = true;
      if (timer != null) clearInterval(timer);
      pollController?.abort(); for (const controller of active.values()) controller.abort();
      source.dispose();
      void releaseLease();
    },
    async stop(): Promise<void> {
      disposed = true;
      if (timer != null) clearInterval(timer);
      source.dispose();
      await releaseLease();
    },
    isRunning(): boolean { return lease?.isHeld() === true && !paused && !disposed && releasing == null; },
    getTriggerStatuses(): Readonly<Record<string, TriggerStatus>> { return Object.fromEntries(statuses); },
    async dispatch(method: string, args: unknown): Promise<{ handled: boolean; value?: unknown }> {
      if (method !== "getAgentAutomations" && method !== "listAllAutomations") return { handled: false };
      const value = await options.dispatchRemote(method, args);
      if (!Array.isArray(value)) return { handled: true, value };
      const agentId = record(args)?.id;
      return { handled: true, value: method === "getAgentAutomations" && typeof agentId === "string" ? value.map(automation => annotate(agentId, automation)) : value.map(raw => {
        const row = record(raw);
        return typeof row?.agentId === "string" ? { ...row, automation: annotate(row.agentId, row.automation) } : raw;
      }) };
    },
  };
}
