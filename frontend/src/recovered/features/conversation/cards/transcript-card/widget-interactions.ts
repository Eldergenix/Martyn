import type { TranscriptCardEntry, TranscriptCardScope } from "./protocol";

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=824822 (respondToWidget/dismissWidget interaction provider)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5712387 (transcript action forwarding)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5566260 (coordinator method reply contracts)

export interface RespondToWidgetArgs {
  entryId: string;
  value: string;
  agentId: string;
}

export interface DismissWidgetArgs {
  entryId: string;
  agentId: string;
}

export interface WidgetActionReply {
  accepted: boolean;
}

export interface WidgetInteractionTransport {
  respondToWidget(args: RespondToWidgetArgs): Promise<WidgetActionReply | null>;
  dismissWidget(args: DismissWidgetArgs): Promise<WidgetActionReply>;
}

export interface WidgetInteractionCallSource {
  call(method: string, args?: unknown): Promise<unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function actionReply(value: unknown, method: string): WidgetActionReply | null {
  if (value == null) return null;
  if (!isRecord(value) || typeof value.accepted !== "boolean") throw new Error(`${method} returned a malformed widget reply`);
  return { accepted: value.accepted };
}

export function createWidgetInteractionTransport(source: WidgetInteractionCallSource): WidgetInteractionTransport {
  return {
    async respondToWidget(args) {
      return actionReply(await source.call("respondToWidget", args), "respondToWidget");
    },
    async dismissWidget(args) {
      const reply = actionReply(await source.call("dismissWidget", args), "dismissWidget");
      if (reply == null) throw new Error("dismissWidget returned no reply");
      return reply;
    },
  };
}

export type WidgetActionState = "idle" | "pending" | "unconfirmed" | "answered" | "dismissed" | "skipped";

export interface WidgetActionSnapshot {
  readonly entryId: string;
  readonly replyToId: string | null;
  readonly requestIdentity: string | null;
  readonly scope: TranscriptCardScope;
  readonly state: WidgetActionState;
  readonly action: "respond" | "dismiss" | null;
  readonly value: string | null;
}

export type WidgetActionResult =
  | { kind: "answered"; snapshot: WidgetActionSnapshot }
  | { kind: "dismissed"; snapshot: WidgetActionSnapshot }
  | { kind: "rejected"; snapshot: WidgetActionSnapshot }
  | { kind: "unconfirmed"; snapshot: WidgetActionSnapshot }
  | { kind: "rolled-back"; snapshot: WidgetActionSnapshot }
  | { kind: "stale"; snapshot: WidgetActionSnapshot }
  | { kind: "ignored"; reason: "not-widget" | "settled" | "unavailable" };

export interface WidgetInteractionAdapterOptions {
  scope: TranscriptCardScope;
  transport: WidgetInteractionTransport;
}

export interface WidgetInteractionAdapter {
  getSnapshot(entryId: string): WidgetActionSnapshot;
  subscribe(listener: () => void): () => void;
  replaceEntries(entries: readonly TranscriptCardEntry[]): void;
  respond(entryId: string, value: string): Promise<WidgetActionResult>;
  dismiss(entryId: string): Promise<WidgetActionResult>;
  setScope(scope: TranscriptCardScope): void;
  dispose(): void;
}

function cloneScope(scope: TranscriptCardScope): TranscriptCardScope {
  return { accountSlot: scope.accountSlot, agentId: scope.agentId };
}

/** Labels are presentation; every saved value and question field owns its request. */
export function widgetRequestIdentity(entry: TranscriptCardEntry): string | null {
  if (entry.message.type !== "widget") return null;
  const widget = entry.message.widget;
  const identity = [entry.id, entry.replyToId ?? null, widget.prompt, widget.helpText ?? null,
    widget.options.map(option => [option.label, option.value ?? null, option.description ?? null, option.style ?? null]),
    widget.allowCustom === true, widget.dismissOnMoveOn === true];
  const questionnaire = widget.platformQuestionnaire;
  return JSON.stringify(questionnaire ? [...identity, [questionnaire.revision, questionnaire.questions.map(question => [
    question.id, question.question, question.allowMultiple, question.allowFreeform,
    question.options.map(option => [option.id, option.label]),
  ])]] : identity);
}

function emptySnapshot(entryId: string, scope: TranscriptCardScope, entry?: TranscriptCardEntry): WidgetActionSnapshot {
  return { entryId, replyToId: entry?.replyToId ?? null, requestIdentity: entry == null ? null : widgetRequestIdentity(entry),
    scope: cloneScope(scope), state: "idle", action: null, value: null };
}

function settledSnapshot(entry: TranscriptCardEntry, scope: TranscriptCardScope): WidgetActionSnapshot {
  const before = emptySnapshot(entry.id, scope, entry);
  if (entry.respondedValue != null) {
    return { ...before, state: "answered", value: entry.respondedValue };
  }
  if (entry.widgetDismissed === true) {
    return { ...before, state: "dismissed" };
  }
  if (entry.widgetSkipped === true) return { ...before, state: "skipped" };
  return before;
}

function sameScope(left: TranscriptCardScope, right: TranscriptCardScope): boolean {
  return left.accountSlot === right.accountSlot && left.agentId === right.agentId;
}

export function createWidgetInteractionAdapter(options: WidgetInteractionAdapterOptions): WidgetInteractionAdapter {
  let scope = cloneScope(options.scope);
  let entries = new Map<string, TranscriptCardEntry>();
  let snapshots = new Map<string, WidgetActionSnapshot>();
  let listeners = new Set<() => void>();
  const flights = new Map<string, object>();
  let generation = 0;
  let disposed = false;

  const emit = () => {
    if (disposed) return;
    for (const listener of [...listeners]) listener();
  };
  const current = (entryId: string): WidgetActionSnapshot => snapshots.get(entryId) ?? emptySnapshot(entryId, scope, entries.get(entryId));
  const isWidget = (entryId: string): TranscriptCardEntry | null => {
    const entry = entries.get(entryId);
    return entry?.message.type === "widget" ? entry : null;
  };

  const replaceEntries = (nextEntries: readonly TranscriptCardEntry[]) => {
    if (disposed) return;
    const nextWidgets = new Map(nextEntries.filter((entry) => entry.message.type === "widget").map((entry) => [entry.id, entry]));
    const nextSnapshots = new Map<string, WidgetActionSnapshot>();
    for (const entry of nextWidgets.values()) {
      const authoritative = settledSnapshot(entry, scope), previous = snapshots.get(entry.id);
      const sameRequest = previous != null && previous.requestIdentity === authoritative.requestIdentity;
      // Transcript refreshes cannot erase an in-flight action, its confirmed
      // receipt, or an uncertain outcome for this exact question.
      if (sameRequest && authoritative.state === "idle") nextSnapshots.set(entry.id, previous);
      else { nextSnapshots.set(entry.id, authoritative); flights.delete(entry.id); }
    }
    for (const id of flights.keys()) if (!nextWidgets.has(id)) flights.delete(id);
    entries = nextWidgets;
    snapshots = nextSnapshots;
    emit();
  };

  const begin = (entryId: string, action: "respond" | "dismiss", value: string | null): { entry: TranscriptCardEntry; token: number; flight: object; before: WidgetActionSnapshot } | WidgetActionResult => {
    if (disposed || scope.agentId == null) return { kind: "ignored", reason: "unavailable" };
    const entry = isWidget(entryId);
    if (entry == null) return { kind: "ignored", reason: "not-widget" };
    const before = current(entryId);
    if (before.state !== "idle") return { kind: "ignored", reason: "settled" };
    const token = generation;
    const flight = {};
    flights.set(entryId, flight);
    snapshots.set(entryId, { ...before, state: "pending", action, value });
    emit();
    return { entry, token, flight, before };
  };

  const isCurrent = (entryId: string, token: number, flight: object, actionScope: TranscriptCardScope, requestIdentity: string | null): boolean => {
    const entry = entries.get(entryId);
    return !disposed && token === generation && flights.get(entryId) === flight && sameScope(actionScope, scope)
      && entry != null && widgetRequestIdentity(entry) === requestIdentity;
  };
  const rollback = (entryId: string, before: WidgetActionSnapshot, kind: "rolled-back" | "rejected" = "rolled-back"): WidgetActionResult => {
    flights.delete(entryId);
    snapshots.set(entryId, before);
    emit();
    return { kind, snapshot: before };
  };
  const unconfirmed = (entryId: string): WidgetActionResult => {
    const snapshot: WidgetActionSnapshot = { ...current(entryId), state: "unconfirmed" };
    flights.delete(entryId);
    snapshots.set(entryId, snapshot);
    emit();
    return { kind: "unconfirmed", snapshot };
  };

  return {
    getSnapshot(entryId) {
      return current(entryId);
    },
    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    replaceEntries,
    async respond(entryId, value) {
      const trimmed = value.trim();
      const started = begin(entryId, "respond", trimmed);
      if ("kind" in started) return started;
      const actionScope = cloneScope(started.before.scope);
      if (!isCurrent(entryId, started.token, started.flight, actionScope, started.before.requestIdentity)) return { kind: "stale", snapshot: current(entryId) };
      if (trimmed.length === 0) return rollback(entryId, started.before);
      try {
        const reply = await options.transport.respondToWidget({ entryId, value: trimmed, agentId: actionScope.agentId as string });
        if (!isCurrent(entryId, started.token, started.flight, actionScope, started.before.requestIdentity)) return { kind: "stale", snapshot: current(entryId) };
        if (reply == null) return unconfirmed(entryId);
        if (reply.accepted === false) return rollback(entryId, started.before, "rejected");
        if (reply.accepted !== true) return unconfirmed(entryId);
        const snapshot: WidgetActionSnapshot = { ...started.before, state: "answered", value: trimmed };
        flights.delete(entryId);
        snapshots.set(entryId, snapshot);
        emit();
        return { kind: "answered", snapshot };
      } catch {
        if (!isCurrent(entryId, started.token, started.flight, actionScope, started.before.requestIdentity)) return { kind: "stale", snapshot: current(entryId) };
        return unconfirmed(entryId);
      }
    },
    async dismiss(entryId) {
      const started = begin(entryId, "dismiss", null);
      if ("kind" in started) return started;
      const actionScope = cloneScope(started.before.scope);
      if (!isCurrent(entryId, started.token, started.flight, actionScope, started.before.requestIdentity)) return { kind: "stale", snapshot: current(entryId) };
      try {
        const reply = await options.transport.dismissWidget({ entryId, agentId: actionScope.agentId as string });
        if (!isCurrent(entryId, started.token, started.flight, actionScope, started.before.requestIdentity)) return { kind: "stale", snapshot: current(entryId) };
        if (reply?.accepted === false) return rollback(entryId, started.before, "rejected");
        if (reply?.accepted !== true) return unconfirmed(entryId);
        const snapshot: WidgetActionSnapshot = { ...started.before, state: "dismissed", value: null };
        flights.delete(entryId);
        snapshots.set(entryId, snapshot);
        emit();
        return { kind: "dismissed", snapshot };
      } catch {
        if (!isCurrent(entryId, started.token, started.flight, actionScope, started.before.requestIdentity)) return { kind: "stale", snapshot: current(entryId) };
        return unconfirmed(entryId);
      }
    },
    setScope(nextScope) {
      if (disposed || sameScope(scope, nextScope)) return;
      generation += 1;
      scope = cloneScope(nextScope);
      entries = new Map();
      snapshots = new Map();
      flights.clear();
      emit();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      entries.clear();
      snapshots.clear();
      flights.clear();
      listeners.clear();
    },
  };
}
