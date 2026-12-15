import type {
  ConversationOutlineEventSource,
  ConversationOutlineRequestOptions,
  ConversationOutlineScheduler,
  ConversationOutlineStatus,
  ConversationOutlineSubscription,
} from "./conversation-outline-provider";
import type { ConversationOutlineSubagent } from "./conversation-outline-view";
import { projectConversationOutlineSubagents } from "./subagent-roster-presentation";
import { isCapabilityUnavailableFailure } from "../../../runtime/source-boundary";

export interface SubagentRosterSnapshot {
  readonly accountKey: string | null;
  readonly parentAgentId: string | null;
  readonly generation: number;
  readonly status: ConversationOutlineStatus;
  readonly hasSnapshot: boolean;
  readonly subagents: readonly ConversationOutlineSubagent[];
  readonly error: unknown | null;
}

export interface SubagentRosterCoordinator {
  getSubagents(args: { readonly id: string }, options?: ConversationOutlineRequestOptions): Promise<unknown>;
}

export interface SubagentRosterEventSource {
  subscribe(family: "subagents", listener: (payload: unknown) => void): ConversationOutlineSubscription | (() => void);
  subscribeTransportState: ConversationOutlineEventSource["subscribeTransportState"];
}

export interface SubagentRosterProviderOptions {
  readonly coordinator: SubagentRosterCoordinator;
  readonly events: SubagentRosterEventSource;
  readonly scheduler?: ConversationOutlineScheduler;
  readonly accountKey?: string | null;
}

export interface SubagentRosterSnapshotHandle {
  get(): SubagentRosterSnapshot;
  subscribe(listener: () => void): () => void;
}

export interface SubagentRosterProvider {
  snapshotsFor(parentAgentId: string): SubagentRosterSnapshotHandle;
  retain(parentAgentId: string, options?: { readonly pollIntervalMs?: number }): () => void;
  refresh(parentAgentId: string): Promise<SubagentRosterSnapshot>;
  setAccount(accountKey: string | null): void;
  reset(): void;
  dispose(): void;
}

const DEFAULT_SCHEDULER: ConversationOutlineScheduler = {
  setInterval: (callback, intervalMs) => globalThis.setInterval(callback, intervalMs),
  clearInterval: handle => globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>),
};
const EMPTY_SUBAGENTS: readonly ConversationOutlineSubagent[] = [];

interface Entry {
  readonly accountKey: string | null;
  readonly parentAgentId: string;
  generation: number;
  status: ConversationOutlineStatus;
  hasSnapshot: boolean;
  subagents: readonly ConversationOutlineSubagent[];
  error: unknown | null;
  requestGeneration: number;
  request: {
    readonly controller: AbortController;
    readonly promise: Promise<SubagentRosterSnapshot>;
    receivedEvent: boolean;
  } | null;
  readonly retainers: Map<symbol, number | null>;
  pollIntervalMs: number | null;
  pollHandle: unknown;
  readonly listeners: Set<() => void>;
  snapshot: SubagentRosterSnapshot;
  handle: SubagentRosterSnapshotHandle | null;
}

function scopeKey(accountKey: string | null, parentAgentId: string): string {
  return JSON.stringify([accountKey, parentAgentId]);
}

function makeSnapshot(entry: Entry): SubagentRosterSnapshot {
  return { accountKey: entry.accountKey, parentAgentId: entry.parentAgentId, generation: entry.generation,
    status: entry.status, hasSnapshot: entry.hasSnapshot, subagents: entry.subagents, error: entry.error };
}

function capabilityUnavailable(entry: Entry): boolean {
  return isCapabilityUnavailableFailure(entry.error);
}

function disposeSubscription(subscription: ConversationOutlineSubscription | (() => void) | null): void {
  if (typeof subscription === "function") subscription();
  else subscription?.dispose();
}

/** Parent roster reads never retain or request any child's transcript. */
export function createSubagentRosterProvider(options: SubagentRosterProviderOptions): SubagentRosterProvider {
  const scheduler = options.scheduler ?? DEFAULT_SCHEDULER;
  const entries = new Map<string, Entry>();
  let accountKey = options.accountKey ?? null;
  let generation = 0;
  let disposed = false;
  let transportState: "connected" | "down" | null = null;
  let transportError: Error | null = null;
  let rosterSubscription: ConversationOutlineSubscription | (() => void) | null = null;
  let transportSubscription: ConversationOutlineSubscription | (() => void) | null = null;

  const publish = (entry: Entry): void => {
    entry.snapshot = makeSnapshot(entry);
    if (!disposed) for (const listener of [...entry.listeners]) listener();
  };
  const isRetainedOwner = (entry: Entry): boolean => !disposed && entry.accountKey != null && entry.accountKey === accountKey
    && entry.generation === generation && entries.get(scopeKey(accountKey, entry.parentAgentId)) === entry
    && entry.retainers.size > 0;
  const entryFor = (parentAgentId: string): Entry => {
    const key = scopeKey(accountKey, parentAgentId);
    const existing = entries.get(key);
    if (existing != null) return existing;
    const snapshot: SubagentRosterSnapshot = { accountKey, parentAgentId, generation, status: "idle",
      hasSnapshot: false, subagents: EMPTY_SUBAGENTS, error: null };
    const entry: Entry = { accountKey, parentAgentId, generation, status: "idle", hasSnapshot: false,
      subagents: EMPTY_SUBAGENTS, error: null, requestGeneration: 0, request: null, retainers: new Map(),
      pollIntervalMs: null, pollHandle: null, listeners: new Set(), snapshot, handle: null };
    if (!disposed) entries.set(key, entry);
    return entry;
  };
  const cancelRequest = (entry: Entry): void => {
    entry.requestGeneration += 1;
    entry.request?.controller.abort();
    entry.request = null;
  };
  const clearPoll = (entry: Entry): void => {
    if (entry.pollHandle != null) scheduler.clearInterval(entry.pollHandle);
    entry.pollHandle = null;
    entry.pollIntervalMs = null;
  };
  const invalidateEntry = (entry: Entry): void => {
    cancelRequest(entry);
    clearPoll(entry);
    entry.retainers.clear();
    entry.generation = generation;
    entry.status = "idle";
    entry.hasSnapshot = false;
    entry.subagents = EMPTY_SUBAGENTS;
    entry.error = null;
    publish(entry);
  };
  const refreshEntry = (entry: Entry): Promise<SubagentRosterSnapshot> => {
    if (!isRetainedOwner(entry)) return Promise.resolve(entry.snapshot);
    // An unsupported contract cannot recover by polling or reopening the same
    // owner. Reconnection, a real roster event, or an owner reset clears it.
    if (capabilityUnavailable(entry)) return Promise.resolve(entry.snapshot);
    if (transportState === "down") {
      if (entry.status !== "error" || entry.error !== transportError) {
        entry.status = "error";
        entry.error = transportError;
        publish(entry);
      }
      return Promise.resolve(entry.snapshot);
    }
    if (entry.request != null) return entry.request.promise;
    const requestGeneration = ++entry.requestGeneration;
    const controller = new AbortController();
    const isCurrent = () => isRetainedOwner(entry) && entry.requestGeneration === requestGeneration
      && entry.request?.controller === controller && !controller.signal.aborted;
    // Install ownership before dispatch/notification: a lifecycle receipt can
    // arrive synchronously from either the coordinator or a snapshot listener.
    const promise = Promise.resolve().then(async (): Promise<SubagentRosterSnapshot> => {
      const request = entry.request;
      try {
        if (request == null || !isCurrent() || request.receivedEvent) return entry.snapshot;
        const raw = await options.coordinator.getSubagents({ id: entry.parentAgentId }, { signal: controller.signal });
        if (!isCurrent() || request.receivedEvent) return entry.snapshot;
        if (!Array.isArray(raw)) throw new Error("malformed subagent roster reply");
        entry.subagents = projectConversationOutlineSubagents(raw);
        entry.hasSnapshot = true;
        entry.status = "ready";
        entry.error = null;
        publish(entry);
        return entry.snapshot;
      } catch (error) {
        if (!isCurrent() || request?.receivedEvent) return entry.snapshot;
        entry.status = "error";
        entry.error = error;
        if (capabilityUnavailable(entry)) clearPoll(entry);
        publish(entry);
        throw error;
      } finally {
        if (entry.request?.controller === controller) entry.request = null;
      }
    });
    entry.request = { controller, promise, receivedEvent: false };
    entry.status = "loading";
    // Keep the last failure visible while its exact retry is in flight.
    // A successful roster/event or an owner reset clears it.
    publish(entry);
    return promise;
  };
  const reconcilePoll = (entry: Entry): void => {
    let interval: number | null = null;
    if (isRetainedOwner(entry) && transportState !== "down" && !capabilityUnavailable(entry)) {
      for (const requested of entry.retainers.values()) {
        if (requested != null) interval = interval == null ? requested : Math.min(interval, requested);
      }
    }
    if (entry.pollIntervalMs === interval) return;
    clearPoll(entry);
    if (interval != null) {
      entry.pollIntervalMs = interval;
      entry.pollHandle = scheduler.setInterval(() => { void refreshEntry(entry).catch(() => {}); }, interval);
    }
  };
  const refreshRetained = (): void => {
    for (const entry of entries.values()) if (isRetainedOwner(entry)) void refreshEntry(entry).catch(() => {});
  };
  const onEvent = (payload: unknown): void => {
    if (disposed || transportState === "down" || typeof payload !== "object" || payload == null || Array.isArray(payload)) return;
    const event = payload as Record<string, unknown>;
    if (typeof event.parentAgentId !== "string" || event.parentAgentId.length === 0) return;
    const entry = entries.get(scopeKey(accountKey, event.parentAgentId));
    if (entry == null || !isRetainedOwner(entry)) return;
    const subagents = event.subagents;
    if (!Array.isArray(subagents)) {
      entry.status = "error";
      entry.error = new Error("malformed subagent roster event");
      publish(entry);
      return;
    }
    if (entry.request != null) entry.request.receivedEvent = true;
    entry.subagents = projectConversationOutlineSubagents(subagents);
    entry.hasSnapshot = true;
    entry.status = "ready";
    entry.error = null;
    reconcilePoll(entry);
    publish(entry);
  };
  const onTransportState = (state: "connected" | "down"): void => {
    transportState = state;
    if (state === "connected") {
      transportError = null;
      for (const entry of entries.values()) if (isRetainedOwner(entry)) reconcilePoll(entry);
      refreshRetained();
      return;
    }
    transportError = new Error("coordinator transport unavailable");
    for (const entry of entries.values()) {
      if (!isRetainedOwner(entry)) continue;
      reconcilePoll(entry);
      cancelRequest(entry);
      entry.status = "error";
      entry.error = transportError;
      publish(entry);
    }
  };
  const bindSubscriptions = (): void => {
    disposeSubscription(rosterSubscription);
    disposeSubscription(transportSubscription);
    const subscribedGeneration = generation;
    rosterSubscription = options.events.subscribe("subagents", payload => {
      if (!disposed && subscribedGeneration === generation) onEvent(payload);
    });
    transportSubscription = options.events.subscribeTransportState(state => {
      if (!disposed && subscribedGeneration === generation) onTransportState(state);
    });
  };
  const resetEntries = (nextAccountKey: string | null): void => {
    generation += 1;
    accountKey = nextAccountKey;
    const previous = [...entries.values()];
    entries.clear();
    bindSubscriptions();
    for (const entry of previous) invalidateEntry(entry);
  };
  bindSubscriptions();

  return {
    snapshotsFor(parentAgentId) {
      const entry = entryFor(parentAgentId);
      if (entry.handle == null) {
        entry.handle = { get: () => entry.snapshot, subscribe(listener) {
          if (disposed) return () => {};
          entry.listeners.add(listener);
          return () => entry.listeners.delete(listener);
        } };
      }
      return entry.handle;
    },
    retain(parentAgentId, retainOptions) {
      if (disposed) return () => {};
      const entry = entryFor(parentAgentId);
      const lease = Symbol();
      const requested = retainOptions?.pollIntervalMs;
      entry.retainers.set(lease, Number.isSafeInteger(requested) && (requested ?? 0) > 0 ? requested as number : null);
      reconcilePoll(entry);
      void refreshEntry(entry).catch(() => {});
      let released = false;
      return () => {
        if (released || disposed) return;
        released = true;
        if (!entry.retainers.delete(lease)) return;
        reconcilePoll(entry);
        if (entry.retainers.size === 0) {
          cancelRequest(entry);
          if (entry.status === "loading") {
            entry.status = entry.hasSnapshot ? "ready" : "idle";
            publish(entry);
          }
        }
      };
    },
    refresh(parentAgentId) { return refreshEntry(entryFor(parentAgentId)); },
    setAccount(nextAccountKey) {
      if (!disposed && nextAccountKey !== accountKey) resetEntries(nextAccountKey);
    },
    reset() { if (!disposed) resetEntries(accountKey); },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      disposeSubscription(rosterSubscription);
      disposeSubscription(transportSubscription);
      const previous = [...entries.values()];
      entries.clear();
      for (const entry of previous) {
        invalidateEntry(entry);
        entry.listeners.clear();
      }
    },
  };
}
