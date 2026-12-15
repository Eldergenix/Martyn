import type { AdmissionReceipt, AgentConversationObservation, FlueConversationSettlement,
  HistoricalMessage, Participant, PraxaClient, Submission } from "@praxa/agent-sdk";
import type { CoordinatorTranscriptEntry } from "../shared/rpc/coordinator.js";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";
import { mergePraxaTranscript, projectPraxaHistorical, projectPraxaMessages, praxaTranscriptOutline } from "./praxa-transcript-projection.js";
import { praxaImageMimeType, readPraxaAttachmentBytes } from "./praxa-transcript-attachments.js";
import type { PraxaTranscriptLatency } from "./praxa-transcript-latency.js";
import type { PraxaTranscriptPresentationStore } from "./praxa-transcript-presentation.js";
import { classifyChatConnectionFailure, chatConnectionFailureCopy, type ChatConnectionFailure } from "../shared/chat-connection.js";

type Source = { agentId: string; participant?: Participant | undefined; handle: AgentConversationObservation;
  unsubscribe: () => void; receivedMessageIds?: Set<string>; lastObservationError?: string; connectionFailureAtMs?: number; connectionFailure?: ChatConnectionFailure };
export interface PraxaTranscriptView {
  address: PraxaCatalogAddress;
  sources: Map<string, Source>;
  historical: HistoricalMessage[];
  submissions: Submission[];
  clientNonces: Map<string, string>;
  confirmedComposedAtMs: Map<string, number>;
  admittedSubmissionIds: Set<string>;
  submissionReads: Map<string, Promise<void>>;
  submissionReadTriggers: Map<string, string>;
  reconciledSubmissions: Map<string, Submission>;
  entries: CoordinatorTranscriptEntry[];
  images: Map<string, { url: string; alt?: string }>;
  imageLoads: Set<string>;
  abort: AbortController;
  roomTimer?: ReturnType<typeof setInterval>;
  metadata: Promise<void>;
  metadataEpoch: number;
  metadataFailed: boolean;
}
export interface PraxaObservationOptions {
  readonly latency?: PraxaTranscriptLatency;
  readonly client: PraxaClient;
  readonly presentations?: PraxaTranscriptPresentationStore;
  readonly assertCurrent: () => void;
  readonly postEvent: (family: string, payload: unknown) => void;
  readonly onAssistantMessage?: (address: PraxaCatalogAddress) => void;
  readonly onBusyChange?: (desktopId: string, state: { isBusy: boolean; currentActivity?: string | ChatConnectionFailure | undefined;
    waitingReason?: string | undefined; unconfirmedClientNonces?: readonly string[]; awaitingUserResponse?: boolean }) => void;
}

async function allPages<T>(read: (cursor?: string) => Promise<{ items: T[]; nextCursor?: string | undefined }>, fence: () => void): Promise<T[]> {
  const items: T[] = [], seen = new Set<string>();
  let cursor: string | undefined;
  do {
    fence();
    const page = await read(cursor);
    fence(); items.push(...page.items); cursor = page.nextCursor;
    if (cursor && (seen.has(cursor) || seen.size >= 100)) throw new Error("This chat could not finish loading its saved records.");
    if (cursor) seen.add(cursor);
  } while (cursor);
  return items;
}

function waitForHydration(source: Source, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {}, finished = false;
    const finish = (error?: unknown) => { if (finished) return; finished = true;
      unsubscribe(); signal?.removeEventListener("abort", aborted); error ? reject(error) : resolve(); };
    const aborted = () => finish(signal?.reason ?? new Error("Chat loading was cancelled."));
    const ready = () => {
      const snapshot = source.handle.getSnapshot();
      if (snapshot.conversation || snapshot.phase === "absent") finish();
      else if (snapshot.phase === "error" || snapshot.phase === "closed") finish(snapshot.error ?? new Error("This chat could not be observed."));
    };
    if (signal?.aborted) return aborted();
    unsubscribe = source.handle.subscribe(ready);
    if (finished) { unsubscribe(); return; }
    signal?.addEventListener("abort", aborted, { once: true });
    ready();
  });
}

function waitForRead<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new Error("Chat loading was cancelled."));
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/** Native SDK observations retain the canonical state and offsets. This owns only desktop projections. */
export function createPraxaTranscriptObservation(options: PraxaObservationOptions) {
  const views = new Map<string, PraxaTranscriptView>();
  let disposed = false;
  const fence = (view?: PraxaTranscriptView) => {
    if (disposed) throw new Error("The chat observation was closed.");
    view?.abort.signal.throwIfAborted(); options.assertCurrent();
  };
  const current = (view: PraxaTranscriptView) => { try { fence(view); return true; } catch { return false; } };
  function logObservationError(view: PraxaTranscriptView, source: Source): void {
    const snapshot = source.handle.getSnapshot();
    if (!snapshot.error) { delete source.lastObservationError; return; }
    const object = (value: unknown): Record<string, unknown> | undefined => value !== null
      && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
    const error = object(snapshot.error), bodyError = object(object(error?.body)?.error);
    const rawCode = error?.code ?? bodyError?.code, rawRef = error?.ref ?? bodyError?.ref;
    const code = typeof rawCode === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,99}$/.test(rawCode) ? rawCode : "unclassified";
    const status = typeof error?.status === "number" && Number.isInteger(error.status)
      && error.status >= 400 && error.status <= 599 ? error.status : undefined;
    // Only opaque UUID/hex correlation references; never retain error prose, bodies, URLs or headers.
    const ref = typeof rawRef === "string" && /^(?:[a-f0-9]{16,64}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(rawRef) ? rawRef : undefined;
    const classified = JSON.stringify({ code, status, ref });
    if (classified === source.lastObservationError) return;
    source.lastObservationError = classified;
    console.warn(`[praxa-native-observation-error] ${JSON.stringify({ epochMs: Date.now(), conversationId: view.address.conversationId,
      agentId: source.agentId, phase: snapshot.phase, code, ...(status === undefined ? {} : { status }), ...(ref ? { ref } : {}) })}`);
  }

  function close(view: PraxaTranscriptView): void {
    view.abort.abort(); clearInterval(view.roomTimer);
    for (const source of view.sources.values()) { source.unsubscribe(); source.handle.close(); }
    view.sources.clear(); view.images.clear(); view.imageLoads.clear(); view.clientNonces.clear(); view.confirmedComposedAtMs.clear(); view.admittedSubmissionIds.clear();
    view.submissionReads.clear(); view.submissionReadTriggers.clear(); view.reconciledSubmissions.clear();
    view.entries = []; view.historical = []; view.submissions = [];
  }
  function settlements(view: PraxaTranscriptView, source: Source): FlueConversationSettlement[] {
    const native = source.handle.getSnapshot().conversation?.settlements ?? [];
    const result = new Map(native.map(item => [item.submissionId, item]));
    for (const row of view.submissions) {
      if (row.productId !== view.address.productId || row.conversationId !== view.address.conversationId
        || row.agentId !== source.agentId || !row.nativeSubmissionId || result.has(row.nativeSubmissionId)) continue;
      const outcome = row.state === "cancelled" ? "aborted" : row.state === "completed" || row.state === "failed" ? row.state : undefined;
      if (outcome) result.set(row.nativeSubmissionId, { submissionId: row.nativeSubmissionId, outcome });
    }
    return [...result.values()];
  }
  function reconcileSubmissions(view: PraxaTranscriptView, force = false): void {
    if (!current(view)) return;
    for (const row of view.submissions) {
      const source = view.sources.get(row.agentId), snapshot = source?.handle.getSnapshot();
      if (!source || row.conversationId !== view.address.conversationId || row.productId !== view.address.productId
        || !row.nativeSubmissionId || !row.nativeUid && !view.admittedSubmissionIds.has(row.id)
          && !snapshot?.conversation?.messages.some(message => message.submissionId === row.nativeSubmissionId)
        || ["completed", "cancelled", "failed"].includes(row.state)) continue;
      const terminal = snapshot?.conversation?.settlements.find(item => item.submissionId === row.nativeSubmissionId);
      const trigger = terminal ? `terminal:${terminal.outcome}` : snapshot?.phase === "error" || snapshot?.phase === "closed" ? snapshot.phase : undefined;
      if (!trigger && !force) { view.submissionReadTriggers.delete(row.id); continue; }
      if (view.submissionReads.has(row.id) || !force && view.submissionReadTriggers.get(row.id) === trigger) continue;
      view.submissionReadTriggers.set(row.id, trigger ?? "refresh");
      // A bounded, event-driven read reconciles only the original admitted receipt. Never resend or cancel it.
      const read = (async () => {
        try {
          fence(view);
          const updated = await options.client.submissions.get(row.id, { signal: view.abort.signal });
          fence(view);
          if (view.sources.get(row.agentId) !== source || updated.id !== row.id || updated.productId !== row.productId
            || updated.conversationId !== row.conversationId || updated.agentId !== row.agentId
            || updated.nativeSubmissionId !== row.nativeSubmissionId || row.nativeUid && updated.nativeUid !== row.nativeUid
            || updated.idempotencyKey !== row.idempotencyKey) throw new Error("The saved submission identity changed.");
          const latest = view.submissions.find(item => item.id === row.id);
          if (!latest || Date.parse(latest.updatedAt) > Date.parse(updated.updatedAt)) return;
          view.reconciledSubmissions.set(row.id, updated);
          view.submissions = view.submissions.map(item => item.id === row.id ? updated : item);
          publish(view);
        } catch {
          if (current(view)) options.postEvent("praxa-chat-observation", { agentId: view.address.desktopId,
            phase: "submission-unavailable", message: "The original response status could not be refreshed. Its saved state remains unconfirmed." });
        }
      })();
      view.submissionReads.set(row.id, read);
      void read.finally(() => { if (view.submissionReads.get(row.id) === read) view.submissionReads.delete(row.id); });
    }
  }
  function project(view: PraxaTranscriptView): CoordinatorTranscriptEntry[] {
    const groups = [projectPraxaHistorical(view.historical), ...[...view.sources.values()].map((source): CoordinatorTranscriptEntry[] => {
      const snapshot = source.handle.getSnapshot(), state = snapshot.conversation;
      const entries = projectPraxaMessages(state?.messages ?? [], { agentId: source.agentId, ...(source.participant ? { participant: source.participant } : {}),
        submissions: view.submissions.filter(row => row.productId === view.address.productId && row.conversationId === view.address.conversationId),
        settlements: settlements(view, source), images: view.images, clientNonces: view.clientNonces,
        confirmedComposedAtMs: view.confirmedComposedAtMs,
        ...(options.presentations == null ? {} : { userRichText: (input: { agentId: string; clientNonce: string; body: string }) =>
          options.presentations!.read({ productId: view.address.productId, conversationId: view.address.conversationId, agentId: input.agentId }, input.clientNonce, input.body) }) });
      if (!state && entries.length) entries.unshift({ id: `history-unavailable:${source.agentId}`, kind: "notice",
        content: "Conversation history is unavailable. Showing the saved response status.", timestampMs: entries[0]!.timestampMs });
      if (snapshot.phase === "error" || snapshot.phase === "closed") {
        source.connectionFailure = classifyChatConnectionFailure(snapshot.error, source.agentId);
        source.connectionFailureAtMs ??= Date.now();
      } else if (snapshot.phase === "live" || snapshot.phase === "absent") {
        delete source.connectionFailure; delete source.connectionFailureAtMs;
      }
      if (source.connectionFailure) {
        const connectionFailure = snapshot.phase === "loading" || snapshot.phase === "connecting"
          ? { ...source.connectionFailure, retrying: true as const } : source.connectionFailure;
        entries.push({ id: `connection-unavailable:${source.agentId}`, kind: "notice", connectionFailure,
          content: chatConnectionFailureCopy(connectionFailure).detail,
          timestampMs: Math.max(source.connectionFailureAtMs ?? Date.now(), Number(entries.at(-1)?.timestampMs ?? 0) + 1) });
      }
      return entries;
    })];
    return mergePraxaTranscript(groups);
  }
  function activity(view: PraxaTranscriptView): void {
    const snapshots = [...view.sources.values()].map(source => ({ source, snapshot: source.handle.getSnapshot() }));
    const settled = new Set(snapshots.flatMap(({ source }) =>
      settlements(view, source).map(item => `${source.agentId}:${item.submissionId}`)));
    const observed = new Set(snapshots.flatMap(({ source, snapshot }) =>
      snapshot.conversation?.messages.filter(item => item.submissionId).map(item => `${source.agentId}:${item.submissionId}`) ?? []));
    const pending = view.submissions.filter(item => item.conversationId === view.address.conversationId
      && item.productId === view.address.productId && view.sources.has(item.agentId) && !["completed", "cancelled", "failed"].includes(item.state)
      && (!item.nativeSubmissionId || !settled.has(`${item.agentId}:${item.nativeSubmissionId}`)));
    // Native IDs are reserved before dispatch; a receipt, UID, or native message proves admission.
    const hasAdmission = (item: Submission) => view.admittedSubmissionIds.has(item.id)
      || Boolean(item.nativeSubmissionId && item.nativeUid)
      || Boolean(item.nativeSubmissionId && observed.has(`${item.agentId}:${item.nativeSubmissionId}`));
    const unconfirmed = pending.filter(item => !hasAdmission(item));
    const unconfirmedClientNonces = [...new Set(unconfirmed.map(item => item.idempotencyKey))];
    const working = pending.some(hasAdmission);
    const statusUnconfirmed = pending.some(item => hasAdmission(item) && item.state === "needs_reconciliation");
    const streaming = snapshots.some(({ source, snapshot }) => snapshot.conversation?.messages.some(message =>
      !settled.has(`${source.agentId}:${message.submissionId}`)
      && message.parts.some(part => (part.type === "text" || part.type === "reasoning") && part.state === "streaming"
        || part.type === "dynamic-tool" && part.state === "input-available")));
    const unavailable = snapshots.find(({ snapshot }) => snapshot.phase === "error" || snapshot.phase === "closed");
    const retrying = snapshots.find(({ source, snapshot }) => source.connectionFailure && ["connecting", "loading"].includes(snapshot.phase));
    const reconnecting = snapshots.some(({ snapshot }) => snapshot.phase === "connecting");
    options.onBusyChange?.(view.address.desktopId, { isBusy: streaming || working,
      waitingReason: unconfirmed.length ? "Delivery unconfirmed" : undefined, unconfirmedClientNonces,
      currentActivity: unconfirmed.length ? "Delivery unconfirmed" : statusUnconfirmed ? "Response status unconfirmed"
        : unavailable ? classifyChatConnectionFailure(unavailable.snapshot.error, unavailable.source.agentId)
          : retrying ? { ...retrying.source.connectionFailure!, retrying: true }
          : reconnecting ? "Reconnecting to your shared chat" : working || streaming ? "Working" : undefined,
      awaitingUserResponse: pending.some(item => ["waiting_for_approval", "waiting_for_device", "waiting_for_input"].includes(item.state)) });
  }
  function publish(view: PraxaTranscriptView, reset = false): void {
    if (!current(view)) return;
    for (const source of view.sources.values()) logObservationError(view, source);
    const entries = project(view), previous = view.entries;
    const samePrefix = previous.length <= entries.length && previous.every((entry, index) => entry.id === entries[index]?.id);
    view.entries = entries;
    if (reset || !samePrefix || previous.length === 0) options.postEvent("transcript", {
      type: "snapshot", activeAgentId: view.address.desktopId, agentId: view.address.desktopId, entries });
    else for (let index = 0; index < entries.length; index++) {
      const entry = entries[index]!;
      if (index >= previous.length) options.postEvent("transcript", { type: "appended", agentId: view.address.desktopId, entry });
      else if (JSON.stringify(previous[index]) !== JSON.stringify(entry)) options.postEvent("transcript", {
        type: "updated", agentId: view.address.desktopId, entry, before: previous[index] });
    }
    options.postEvent("outline", { type: "snapshot", agentId: view.address.desktopId, items: praxaTranscriptOutline(entries) });
    activity(view); void hydrateImages(view); reconcileSubmissions(view);
  }
  async function hydrateImages(view: PraxaTranscriptView): Promise<void> {
    for (const source of view.sources.values()) for (const message of source.handle.getSnapshot().conversation?.messages ?? []) {
      if (message.display !== "visible") continue;
      for (const part of message.parts) {
        if (part.type !== "file" || !part.id || !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(part.mediaType)) continue;
        const key = `${source.agentId}:${part.id}`;
        if (view.imageLoads.has(key) || view.images.has(key)) continue;
        view.imageLoads.add(key);
        try {
          fence(view);
          if (part.size !== undefined && part.size > 10_000_000) throw new Error("This chat image is too large.");
          const response = await options.client.conversation({ agentId: source.agentId, conversationId: view.address.conversationId })
            .attachment(part.id, { signal: view.abort.signal });
          const bytes = await readPraxaAttachmentBytes(response, () => fence(view), view.abort.signal); fence(view);
          if (praxaImageMimeType(bytes) !== part.mediaType || part.size !== undefined && bytes.byteLength !== part.size) throw new Error("The saved chat image could not be verified.");
          view.images.set(key, { url: `data:${part.mediaType};base64,${bytes.toString("base64")}`, alt: part.filename ?? "Chat image" });
          publish(view);
        } catch { if (current(view)) options.postEvent("praxa-chat-observation", { agentId: view.address.desktopId, attachmentId: part.id, phase: "attachment-unavailable" }); }
      }
    }
  }
  function mount(view: PraxaTranscriptView, agentId: string, participant?: Participant): void {
    const existing = view.sources.get(agentId);
    if (existing) { existing.participant = participant; return; }
    const handle = options.client.conversation({ agentId, conversationId: view.address.conversationId }).observe({ signal: view.abort.signal });
    const source: Source = { agentId, participant, handle, unsubscribe: () => {} };
    view.sources.set(agentId, source);
    const noteAssistantMessages = () => {
      const conversation = handle.getSnapshot().conversation;
      if (!conversation) return;
      const ids = conversation.messages.filter(message => message.role === "assistant" && message.display === "visible"
        && message.parts.some(part => part.type === "text" && part.text.trim().length > 0
          || part.type === "attachment" || part.type.startsWith("data-"))).map(message => message.id);
      // The first hydrated snapshot is saved history, not a new arrival.
      if (!source.receivedMessageIds) { source.receivedMessageIds = new Set(ids); return; }
      const received = ids.some(messageId => !source.receivedMessageIds!.has(messageId));
      for (const messageId of ids) source.receivedMessageIds.add(messageId);
      if (received) options.onAssistantMessage?.(view.address);
    };
    noteAssistantMessages();
    source.unsubscribe = handle.subscribe(() => {
      if (!current(view)) return;
      const snapshot = handle.getSnapshot();
      options.latency?.observe(view.address, agentId, snapshot);
      publish(view);
      noteAssistantMessages();
      options.postEvent("praxa-chat-observation", { agentId: view.address.desktopId, participantId: participant?.id,
        phase: snapshot.phase });
    });
  }
  function reconcileSources(view: PraxaTranscriptView, participants: readonly Participant[]): void {
    const members = participants.filter(item => item.kind === "agent" && item.state === "active"
      && item.conversationId === view.address.conversationId && item.agentId);
    const wanted = view.address.kind === "room" ? new Set(members.map(item => item.agentId!)) : new Set([view.address.agentId]);
    for (const [agentId, source] of view.sources) if (!wanted.has(agentId)) { source.unsubscribe(); source.handle.close(); view.sources.delete(agentId); }
    if (view.address.kind === "direct") mount(view, view.address.agentId);
    else for (const member of members) mount(view, member.agentId!, member);
  }
  async function metadata(view: PraxaTranscriptView): Promise<void> {
    const epoch = ++view.metadataEpoch;
    view.metadataFailed = false;
    const request = { signal: view.abort.signal };
    const results = await Promise.allSettled([
      allPages(cursor => options.client.conversations.historical(view.address.conversationId, { limit: 100, cursor }, request), () => fence(view)).then(historical => {
        fence(view); if (epoch !== view.metadataEpoch) return;
        view.historical = historical; publish(view, true);
      }),
      allPages(cursor => options.client.submissions.list({ conversationId: view.address.conversationId, limit: 100, cursor }, request), () => fence(view)).then(submissions => {
        fence(view); if (epoch !== view.metadataEpoch) return;
        // A failed history GET must not hide the account's saved admission fence.
        view.submissions = submissions.map(row => {
          const readback = view.reconciledSubmissions.get(row.id);
          if (readback && Date.parse(readback.updatedAt) >= Date.parse(row.updatedAt)) return readback;
          view.reconciledSubmissions.delete(row.id);
          return row;
        }); publish(view, true);
      }),
    ]);
    fence(view); if (epoch !== view.metadataEpoch) return;
    const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    view.metadataFailed = rejected !== undefined;
    if (rejected) throw rejected.reason;
  }
  function startMetadata(view: PraxaTranscriptView): void {
    view.metadata = metadata(view); void view.metadata.catch(() => {});
  }
  async function refreshRoom(view: PraxaTranscriptView): Promise<void> {
    try {
      const roster = await options.client.participants.list(view.address.conversationId, { signal: view.abort.signal });
      fence(view); view.address = { ...view.address, participants: roster.items }; reconcileSources(view, roster.items); publish(view);
    } catch { if (current(view)) options.postEvent("praxa-chat-observation", { agentId: view.address.desktopId, phase: "roster-unavailable" }); }
  }
  function attach(address: PraxaCatalogAddress): PraxaTranscriptView {
    fence();
    let view = views.get(address.desktopId);
    if (view && (view.address.conversationId !== address.conversationId || view.address.agentId !== address.agentId)) { close(view); views.delete(address.desktopId); view = undefined; }
    if (view) { view.address = address; reconcileSources(view, address.participants); return view; }
    view = { address, sources: new Map(), historical: [], submissions: [], clientNonces: new Map(), confirmedComposedAtMs: new Map(), admittedSubmissionIds: new Set(), entries: [], images: new Map(), imageLoads: new Set(),
      submissionReads: new Map(), submissionReadTriggers: new Map(), reconciledSubmissions: new Map(),
      abort: new AbortController(), metadata: Promise.resolve(), metadataEpoch: 0, metadataFailed: false };
    views.set(address.desktopId, view); reconcileSources(view, address.participants);
    startMetadata(view);
    if (address.kind === "room") view.roomTimer = setInterval(() => { void refreshRoom(view!); }, 10_000);
    while (views.size > 8) { const oldest = views.entries().next().value as [string, PraxaTranscriptView] | undefined;
      if (!oldest) break; close(oldest[1]); views.delete(oldest[0]); }
    return view;
  }
  return {
    attach,
    async read(address: PraxaCatalogAddress, signal?: AbortSignal) {
      const view = attach(address);
      fence(view); signal?.throwIfAborted();
      // An explicit read retries failed GETs; concurrent readers share the new promise.
      if (view.metadataFailed) startMetadata(view);
      const loadingSignal = AbortSignal.any([view.abort.signal, AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]);
      await waitForRead(view.metadata, loadingSignal);
      // Opening/Retry reaches read(), not refresh(). Reconcile the original saved receipt even while native hydration is connecting.
      if ([...view.sources.values()].some(source => !source.handle.getSnapshot().conversation
        || ["error", "closed"].includes(source.handle.getSnapshot().phase))) reconcileSubmissions(view, true);
      await waitForRead(Promise.all([...view.submissionReads.values()]), loadingSignal);
      fence(view); signal?.throwIfAborted();
      const results = await Promise.allSettled([...view.sources.values()].map(source => {
        const snapshot = source.handle.getSnapshot();
        if (snapshot.phase === "error" || snapshot.phase === "closed") source.handle.refresh();
        const rows = view.submissions.filter(row => row.productId === view.address.productId
          && row.conversationId === view.address.conversationId && row.agentId === source.agentId);
        const latest = rows.reduce<Submission | undefined>((previous, row) => !previous
          || Date.parse(row.acceptedAt) > Date.parse(previous.acceptedAt) ? row : previous, undefined);
        // An authenticated failure/stopped notice is usable before history arrives. Pending or text-free completion is not a loaded reply.
        if (!snapshot.conversation && rows.length && rows.every(row => row.nativeSubmissionId
          && ["completed", "failed", "cancelled"].includes(row.state))
          && latest && ["failed", "cancelled"].includes(latest.state)) return Promise.resolve();
        return waitForHydration(source, loadingSignal);
      }));
      fence(view); signal?.throwIfAborted();
      if (results.length && results.every(item => item.status === "rejected")) throw (results[0] as PromiseRejectedResult).reason;
      publish(view, true); return view.entries;
    },
    refresh(desktopId: string) { const view = views.get(desktopId); if (!view) return;
      fence(view);
      for (const source of view.sources.values()) if (source.handle.getSnapshot().phase !== "live") source.handle.refresh();
      reconcileSubmissions(view, true);
      startMetadata(view); },
    noteSubmission(desktopId: string, submission: Submission) { const view = views.get(desktopId); if (!view) return;
      fence(view);
      const readback = view.reconciledSubmissions.get(submission.id);
      if (readback && Date.parse(readback.updatedAt) >= Date.parse(submission.updatedAt)) submission = readback;
      else view.reconciledSubmissions.delete(submission.id);
      view.submissions = [...view.submissions.filter(item => item.id !== submission.id), submission]; publish(view); },
    noteReceipt(desktopId: string, agentId: string, nonce: string, receipt: AdmissionReceipt, composedAtMs?: number) { const view = views.get(desktopId); if (!view) return;
      fence(view); view.clientNonces.set(`${agentId}:${receipt.submissionId}`, nonce);
      if (typeof composedAtMs === "number" && Number.isFinite(composedAtMs) && composedAtMs > 0) view.confirmedComposedAtMs.set(`${agentId}:${receipt.submissionId}`, composedAtMs);
      if (receipt.logicalSubmissionId) view.admittedSubmissionIds.add(receipt.logicalSubmissionId);
      publish(view); },
    getView: (desktopId: string) => views.get(desktopId),
    dispose() { disposed = true; for (const view of views.values()) close(view); views.clear(); },
  };
}

export type PraxaTranscriptObservation = ReturnType<typeof createPraxaTranscriptObservation>;
