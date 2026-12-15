import { createHash } from "node:crypto";
import { parseMessage, type Message, type PlatformEvent, type PraxaClient, type Submission } from "@praxa/sdk";
import type { AdmissionReceipt } from "@praxa/agent-sdk/contracts";
import type { PraxaCatalogAddress } from "./praxa-catalog.js";
import type { CoordinatorTranscriptEntry } from "../shared/rpc/coordinator.js";
import { praxaTranscriptOutline } from "./praxa-transcript-projection.js";
import type { PraxaTranscriptPresentationStore } from "./praxa-transcript-presentation.js";
import type { PraxaTranscriptLatency } from "./praxa-transcript-latency.js";
import { createPraxaPlatformQuestions } from "./praxa-platform-questions.js";
import { assertPraxaPlatformSubmission, createPraxaPlatformDelivery, praxaPlatformExecutionTerminal } from "./praxa-platform-delivery.js";
import { parseTranscriptToolDisplay } from "../shared/transcript-tool-activity.js";
import { createPraxaPlatformSubagents, isPraxaChildObservationId } from "./praxa-platform-subagents.js";

type Track = { submission: Submission; cursor?: string; text: string; seen: Set<string>;
  tools: Map<string, CoordinatorTranscriptEntry>; controller?: AbortController; error?: Error; terminalObserved?: boolean;
  historyLoaded?: boolean; children: ReturnType<typeof createPraxaPlatformSubagents> };
type View = { address: PraxaCatalogAddress; messages: Message[]; tracks: Map<string, Track>;
  receivedMessageIds: Set<string>;
  entries: CoordinatorTranscriptEntry[]; questions: CoordinatorTranscriptEntry[]; abort: AbortController; loading?: Promise<void>; loaded: boolean;
  timer: ReturnType<typeof setInterval> };
const settled = (track: Track) => praxaPlatformExecutionTerminal(track.submission.status) || track.terminalObserved === true;

function assistantId(submissionId: string): string {
  const bytes = createHash("sha256").update(`praxa:assistant:${submissionId}`).digest();
  bytes[6] = (bytes[6]! & 15) | 128; bytes[8] = (bytes[8]! & 63) | 128;
  const hex = bytes.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function receipt(item: Submission, apiUrl: string): AdmissionReceipt {
  const base = apiUrl.replace(/\/+$/, "").replace(/\/(?:api\/)?v1$/, "");
  return { submissionId: item.id, logicalSubmissionId: item.id, uid: item.id, offset: item.id,
    // The renderer records this receipt; observation always uses the account-bound SDK.
    streamUrl: `${base}/api/v1/submissions/${encodeURIComponent(item.id)}/events` };
}
/** Portable SDK observation is a presentation source; stopping its GET never cancels a submission. */
export function createPraxaPlatformTranscript(options: {
  client: PraxaClient; apiUrl: string; assertCurrent: () => void; presentations?: PraxaTranscriptPresentationStore;
  latency?: PraxaTranscriptLatency;
  getSelectedAccountId?: (address: PraxaCatalogAddress, signal?: AbortSignal) => Promise<string | undefined>;
  postEvent: (family: string, payload: unknown) => void;
  onAssistantMessage?: (address: PraxaCatalogAddress) => void;
  onBusyChange?: (id: string, state: { isBusy: boolean; currentActivity?: string | undefined;
    awaitingUserResponse?: boolean; waitingReason?: string | undefined; unconfirmedClientNonces?: readonly string[] }) => void;
}) {
  const views = new Map<string, View>();
  const observationTrace = process.env.PRAXA_CLIENT_TRANSPORT_TRACE === "1";
  let observationSequence = 0;
  let disposed = false;
  const fence = (signal?: AbortSignal) => { if (disposed) throw new Error("The Praxa account observation was closed.");
    signal?.throwIfAborted(); options.assertCurrent(); };
  const current = (view: View) => { try { fence(view.abort.signal); return true; } catch { return false; } };
  const questions = createPraxaPlatformQuestions({ client: options.client, assertCurrent: () => fence(),
    onChanged: address => { const view = views.get(address.desktopId); if (view) void load(view).catch(() => {}); } });
  const delivery = createPraxaPlatformDelivery({ ...options, assertCurrent: () => fence(),
    admitted: (address, item) => admitted(attach(address), item),
    cancelled: (address, items) => { const view = attach(address); for (const item of items) register(view, item); publish(view); } });
  const same = (view: View, item: Submission) => {
    if (item.conversationId !== view.address.conversationId) throw new Error("The saved submission belongs to another chat.");
  };
  function observationTiming(track: Track, kind: "live" | "history") {
    if (!observationTrace) return undefined;
    const started = performance.now(), observationId = `observe-session:${++observationSequence}`;
    let first = false;
    const mark = (stage: "observe-start" | "first-decoded-event" | "observe-complete", event?: PlatformEvent, aborted?: boolean) => {
      try {
        const monotonicMs = performance.now();
        console.info(`[praxa-client-observation] ${JSON.stringify({ observationId, submissionId: track.submission.id,
          observationKind: kind, stage, processId: process.pid, epochMs: Date.now(), monotonicMs,
          elapsedMs: Math.max(0, monotonicMs - started), elapsedClock: "monotonic",
          ...(event && /^[A-Za-z0-9_.:%/-]{1,512}$/.test(event.id) ? { eventId: event.id, eventType: event.type } : {}),
          ...(aborted === undefined ? {} : { aborted }) })}`);
      } catch { /* Metadata-only diagnostics cannot interrupt a decoded event. */ }
    };
    mark("observe-start");
    return { event(event: PlatformEvent) { if (!first) { first = true; mark("first-decoded-event", event); } },
      complete(aborted: boolean) { mark("observe-complete", undefined, aborted); } };
  }
  function publish(view: View): void {
    if (!current(view)) return;
    const messages = new Map(view.messages.map(message => [message.id, message]));
    for (const track of view.tracks.values()) {
      const id = assistantId(track.submission.id);
      if (!messages.has(id) && track.text) messages.set(id, { id, conversationId: view.address.conversationId,
        submissionId: track.submission.id, role: "assistant", content: track.text, createdAt: track.submission.createdAt });
    }
    const entries: CoordinatorTranscriptEntry[] = [];
    for (const message of [...messages.values()].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))) {
      const track = [...view.tracks.values()].find(item => message.submissionId === item.submission.id
        || message.role === "user" && message.id === item.submission.id || message.role === "assistant" && message.id === assistantId(item.submission.id));
      const submission = track?.submission;
      const base = { id: message.id, timestampMs: Date.parse(message.createdAt),
        ...(submission ? { nativeSubmissionId: submission.id, nativeAgentId: view.address.agentId } : {}) };
      if (message.role === "user") {
        const nonce = submission?.idempotencyKey;
        const richText = nonce ? options.presentations?.read(view.address, nonce, message.content) : undefined;
        entries.push({ ...base, kind: "message", content: message.content,
          ...(nonce ? { clientNonce: nonce } : {}), ...(richText ? { richText } : {}) });
        for (const [index, image] of (message.inlineImages ?? []).entries()) entries.push({ ...base,
          id: `${message.id}:image:${index}`, kind: "user-attachment", batchId: message.id,
          file_path: `data:${image.mimeType};base64,${image.contentBase64}`, file_name: image.filename ?? "Attached image", mediaType: image.mimeType });
        for (const id of message.artifactIds ?? []) entries.push({ ...base, id: `${message.id}:artifact:${id}`,
          kind: "notice", content: "Saved attachment is available in this chat’s Files.", artifactId: id });
      } else if (message.role === "assistant") {
        if (track) entries.push(...track.tools.values());
        entries.push({ ...base, kind: "send-message", message: { type: "text", content: message.content },
          streaming: Boolean(track && !settled(track)) });
      }
    }
    for (const track of view.tracks.values()) {
      const submission = track.submission;
      if (!messages.has(assistantId(submission.id))) entries.push(...track.tools.values());
      if (["failed", "cancelled", "outcome_unknown"].includes(submission.status)) entries.push({ id: `settlement:${submission.id}`,
        kind: "notice", timestampMs: Date.parse(submission.createdAt), nativeSubmissionId: submission.id, nativeAgentId: view.address.agentId,
        content: submission.status === "cancelled" ? "The response was stopped." : submission.status === "outcome_unknown"
          ? "The original outcome needs reconciliation. No action has been repeated." : "The response could not finish.",
        ...(submission.status === "outcome_unknown" ? {} : { outcome: submission.status === "cancelled" ? "aborted" : "failed" }) });
    }
    entries.push(...view.questions);
    const previous = view.entries;
    const samePrefix = previous.length > 0 && previous.length <= entries.length && previous.every((entry, index) => entry.id === entries[index]?.id);
    view.entries = entries;
    if (!samePrefix) options.postEvent("transcript", { type: "snapshot", agentId: view.address.desktopId,
      activeAgentId: view.address.desktopId, entries });
    else for (const [index, entry] of entries.entries()) {
      if (index >= previous.length) options.postEvent("transcript", { type: "appended", agentId: view.address.desktopId, entry });
      else if (JSON.stringify(previous[index]) !== JSON.stringify(entry)) options.postEvent("transcript", {
        type: "updated", agentId: view.address.desktopId, entry, before: previous[index] });
    }
    const active = [...view.tracks.values()].filter(track => !settled(track));
    for (const track of view.tracks.values()) {
      const content = messages.get(assistantId(track.submission.id))?.content ?? track.text;
      options.latency?.observePlatform(view.address, track.submission.id, Boolean(content.trim()),
        praxaPlatformExecutionTerminal(track.submission.status) ? track.submission.status : undefined);
    }
    options.postEvent("outline", { type: "snapshot", agentId: view.address.desktopId, items: praxaTranscriptOutline(entries) });
    options.postEvent("subagents", { parentAgentId: view.address.desktopId,
      subagents: [...view.tracks.values()].flatMap(track => track.children.roster()) });
    for (const track of view.tracks.values()) for (const child of track.children.roster()) {
      options.postEvent("outline", { type: "snapshot", agentId: child.subagentId,
        items: praxaTranscriptOutline(track.children.read(child.subagentId)!) });
    }
    options.onBusyChange?.(view.address.desktopId, { isBusy: active.length > 0,
      currentActivity: active.some(track => track.submission.status === "outcome_unknown") ? "Response status unconfirmed"
        : active.some(track => track.error) ? "Reconnecting to your shared chat" : active.length ? "Working" : undefined,
      awaitingUserResponse: active.some(track => track.submission.status === "awaiting_approval") });
    const ids = [...messages.values()].filter(message => message.role === "assistant" && message.content.trim()).map(message => message.id);
    const received = ids.some(messageId => !view.receivedMessageIds.has(messageId));
    for (const messageId of ids) view.receivedMessageIds.add(messageId);
    if (received) options.onAssistantMessage?.(view.address);
  }
  function apply(view: View, track: Track, event: PlatformEvent, history = false): void {
    same(view, track.submission);
    if (event.submissionId !== track.submission.id) throw new Error("The stream belongs to another request.");
    if (track.seen.has(event.id)) return;
    const receivedAt = options.latency ? { epochMs: Date.now(), monotonicMs: performance.now() } : undefined;
    const id = assistantId(track.submission.id);
    const childEvent = track.children.apply(event, toolCallId => {
      const parent = track.tools.get(`${track.submission.id}:tool:${toolCallId}`);
      return parseTranscriptToolDisplay(parent?.activity)?.kind === "agent" || parent?.name === "praxa_agent" || parent?.name === "praxa_delegate";
    });
    // Saved terminal history restores activity only. Its older prompts, message
    // deltas and settlement payloads cannot replace the current durable answer.
    if (childEvent) {
      // Child messages and tools have their own read-only address. They cannot
      // replace the parent's final answer or expose child approvals as actions.
    } else if (!history && event.type === "message.delta") {
      if (event.data.messageId !== id) throw new Error("The streamed message identity changed.");
      if (!settled(track)) {
        track.text = event.data.reset === true && typeof event.data.content === "string" ? event.data.content
          : track.text + (typeof event.data.delta === "string" ? event.data.delta : "");
        view.messages = view.messages.filter(message => message.id !== id);
        if (track.text.trim()) options.latency?.observePlatformStage(view.address, track.submission.id,
          "coordinator-stream-first-text", receivedAt);
      }
    } else if (event.type === "tool.started" || event.type === "tool.completed") {
      if (typeof event.data.toolCallId !== "string") throw new Error("The streamed tool identity is invalid.");
      const key = `${track.submission.id}:tool:${event.data.toolCallId}`;
      const previous = track.tools.get(key);
      const name = typeof event.data.toolName === "string" ? event.data.toolName : previous?.name ?? "Tool invocation";
      // Older native streams carry only identity/failure fields. Only explicitly
      // public finite metadata can add targets; never expose raw tool input/output.
      const activity = parseTranscriptToolDisplay(event.data.activity) ?? parseTranscriptToolDisplay(previous?.activity);
      const lifecycle = event.data.subagent as { parentToolCallId?: unknown; status?: unknown } | undefined;
      const childStatus = lifecycle?.parentToolCallId === event.data.toolCallId ? lifecycle.status : undefined;
      const subagent = track.children.presentation(event.data.toolCallId);
      const status = childStatus === "running" ? "pending" : childStatus === "error" ? "failed"
        : event.type === "tool.started" ? "pending" : event.data.nativeFailed === true ? "failed" : "done";
      track.tools.set(key, { id: key, kind: "tool-call", name,
        nativeSubmissionId: track.submission.id, nativeAgentId: view.address.agentId, timestampMs: Date.parse(event.createdAt),
        status,
        ...(subagent ? { subagent } : {}),
        ...(activity ? { activity } : {}),
        summary: childStatus === "running" ? "Subagent is working." : childStatus === "aborted" ? "Subagent stopped."
          : status === "pending" ? "Waiting for tool result." : status === "failed" ? "Tool failed." : "Tool completed." });
    } else if (!history && !settled(track) && (event.type === "approval.required" || event.type === "interaction.required")) {
      track.submission = { ...track.submission, status: "awaiting_approval" };
      options.postEvent("praxa-chat-observation", { agentId: view.address.desktopId, phase: event.type,
        ...(typeof event.data.approvalId === "string" ? { approvalId: event.data.approvalId } : {}),
        ...(typeof event.data.interactionId === "string" ? { interactionId: event.data.interactionId } : {}) });
      if (event.type === "interaction.required") void load(view).catch(() => {});
    } else if (!history && (event.type === "artifact.created" || event.type === "artifact.updated")) {
      options.postEvent("praxa-chat-observation", { agentId: view.address.desktopId, phase: event.type,
        ...(typeof event.data.artifactId === "string" ? { artifactId: event.data.artifactId } : {}) });
    } else if (!history && event.type.startsWith("submission.")) {
      if (event.data.message !== undefined) {
        const message = parseMessage(event.data.message);
        if (message.id !== id || message.role !== "assistant" || message.conversationId !== view.address.conversationId) {
          throw new Error("The completed response belongs to another chat.");
        }
        view.messages = [...view.messages.filter(item => item.id !== id), { ...message, submissionId: track.submission.id }];
        track.text = message.content;
      }
      options.latency?.observePlatformStage(view.address, track.submission.id, "coordinator-terminal-event", receivedAt);
      track.submission = { ...track.submission, status: event.type === "submission.completed" ? "completed"
        : event.type === "submission.cancelled" ? "cancelled" : event.data.outcomeUnknown === true || event.data.status === "outcome_unknown" ? "outcome_unknown" : "failed" };
      track.terminalObserved = true;
      track.historyLoaded = true;
    }
    track.cursor = event.id; track.seen.add(event.id);
    if (track.seen.size > 1000) track.seen.delete(track.seen.values().next().value!);
    if (!history) delete track.error;
    publish(view);
  }
  async function hydrateHistory(view: View, track: Track): Promise<void> {
    if (!current(view) || !settled(track) || track.historyLoaded || track.controller) return;
    const controller = new AbortController(); track.controller = controller;
    const signal = AbortSignal.any([controller.signal, view.abort.signal]);
    const timing = observationTiming(track, "history");
    try {
      // An un-cursored observation GET replays saved events and closes at the
      // terminal event. Reopening after that cursor would repeatedly hit EOF.
      for await (const event of options.client.submissions.observe(track.submission.id, {
        signal, reconnect: { maxAttempts: 0 },
      })) {
        fence(signal); timing?.event(event); apply(view, track, event, true);
        if (["submission.completed", "submission.cancelled", "submission.failed"].includes(event.type)) break;
      }
      fence(signal); track.historyLoaded = true;
    } catch {
      // History observation failure does not revive execution or erase its
      // durable reply. A later normal history refresh may retry this GET.
      if (current(view) && !signal.aborted) options.postEvent("praxa-chat-observation", {
        agentId: view.address.desktopId, phase: "error" });
    } finally { timing?.complete(signal.aborted); if (track.controller === controller) delete track.controller; }
  }
  function stream(view: View, track: Track): void {
    if (!current(view) || settled(track) || track.controller) return;
    // Replaying old tool history must never occupy a live response's stream slot.
    if ([...view.tracks.values()].filter(item => item.controller && !settled(item)).length >= 4) return;
    const controller = new AbortController(); track.controller = controller;
    const signal = AbortSignal.any([controller.signal, view.abort.signal]);
    const timing = observationTiming(track, "live");
    void (async () => {
      try {
        options.latency?.observePlatformStage(view.address, track.submission.id, "coordinator-observe-start");
        for await (const event of options.client.submissions.observe(track.submission.id, {
          ...(track.cursor ? { after: track.cursor } : {}), signal, reconnect: { maxAttempts: 20, delayMs: 500 },
        })) { fence(signal); timing?.event(event); apply(view, track, event); }
      } catch (cause) {
        if (current(view) && !signal.aborted) { track.error = cause instanceof Error ? cause : new Error("Observation stopped.");
          options.postEvent("praxa-chat-observation", { agentId: view.address.desktopId, phase: "error" }); publish(view); }
      } finally { timing?.complete(signal.aborted); if (track.controller === controller) delete track.controller; }
    })();
  }
  function register(view: View, submission: Submission): Track {
    let track = view.tracks.get(submission.id);
    assertPraxaPlatformSubmission(view.address, submission, track?.submission);
    if (!track) { track = { submission, text: "", seen: new Set(), tools: new Map(),
      children: createPraxaPlatformSubagents(view.address.conversationId, submission.id) }; view.tracks.set(submission.id, track); }
    else if (!settled(track) || track.submission.status === "outcome_unknown" || praxaPlatformExecutionTerminal(submission.status)) track.submission = submission;
    return track;
  }
  async function reconcile(view: View, track: Track): Promise<void> {
    const original = track.submission;
    if (original.status !== "outcome_unknown" && !track.error) return;
    try {
      const updated = await options.client.submissions.get(original.id, { signal: view.abort.signal }); fence(view.abort.signal);
      assertPraxaPlatformSubmission(view.address, updated, original);
      // An event received while the GET was pending remains the newer observation.
      if (track.submission === original) register(view, updated);
    } catch (cause) { if (current(view)) track.error = cause instanceof Error ? cause : new Error("Response status could not be reconciled."); }
  }
  async function load(view: View): Promise<void> {
    if (view.loading) return view.loading;
    const signal = view.abort.signal;
    const pending = (async () => {
      const all: Message[] = [], seen = new Set<string>(); let after: string | undefined;
      do {
        const page = await options.client.conversations.messages(view.address.conversationId, { limit: 200,
          ...(after ? { after } : {}), signal }); fence(signal);
        if (page.some(message => message.conversationId !== view.address.conversationId)) throw new Error("History belongs to another chat.");
        all.push(...page);
        if (page.length < 200) break;
        const next = page.at(-1)?.id;
        if (!next || seen.has(next)) throw new Error("The chat history cursor did not advance.");
        seen.add(next); after = next;
      } while (true);
      const [submissions, questionEntries] = await Promise.all([
        options.client.conversations.submissions(view.address.conversationId, { limit: 200, signal }),
        questions.entries(view.address, signal),
      ]); fence(signal);
      // Initial history supplies the baseline. Streamed replies and later
      // history refreshes report each newly visible assistant message once.
      if (!view.loaded) for (const message of all) {
        if (message.role === "assistant" && message.content.trim()) view.receivedMessageIds.add(message.id);
      }
      view.messages = all; view.questions = questionEntries; view.loaded = true;
      for (const submission of submissions) register(view, submission);
      // The submissions list contains only the latest 200 turns. Older messages
      // report their exact submission IDs; recover those records through scoped
      // GETs so their tool history and native identity survive a long-chat reopen.
      const missing = [...new Set(all.flatMap(message => message.submissionId ? [message.submissionId] : []))]
        .filter(id => !view.tracks.has(id));
      for (let offset = 0; offset < missing.length; offset += 4) {
        await Promise.all(missing.slice(offset, offset + 4).map(async id => {
          try {
            const submission = await options.client.submissions.get(id, { signal }); fence(signal);
            if (submission.id !== id) throw new Error("The saved submission identity changed.");
            register(view, submission);
          } catch {
            if (current(view)) options.postEvent("praxa-chat-observation", { agentId: view.address.desktopId, phase: "error" });
          }
        }));
        fence(signal);
      }
      await Promise.all([...view.tracks.values()].map(track => reconcile(view, track))); fence(signal);
      for (const track of view.tracks.values()) stream(view, track);
      publish(view);
      const history = [...view.tracks.values()].filter(track => settled(track) && !track.historyLoaded);
      for (let offset = 0; offset < history.length; offset += 4) {
        await Promise.all(history.slice(offset, offset + 4).map(track => hydrateHistory(view, track))); fence(signal);
      }
    })();
    view.loading = pending;
    try { await pending; } finally { if (view.loading === pending) delete view.loading; }
  }
  function close(view: View): void { view.abort.abort(); clearInterval(view.timer); view.messages = []; view.entries = []; view.tracks.clear(); }
  function attach(address: PraxaCatalogAddress): View {
    fence();
    let view = views.get(address.desktopId);
    if (view && view.address.conversationId !== address.conversationId) { close(view); views.delete(address.desktopId); view = undefined; }
    if (view) return view;
    const created: View = { address, messages: [], tracks: new Map(), receivedMessageIds: new Set(), entries: [], questions: [], loaded: false, abort: new AbortController(),
      timer: setInterval(() => { if (current(created)) void load(created).catch(() => {
        if (current(created)) options.postEvent("praxa-chat-observation", { agentId: address.desktopId, phase: "error" });
      }); }, 5000) };
    created.timer.unref(); views.set(address.desktopId, created);
    while (views.size > 8) { const first = views.entries().next().value!; close(first[1]); views.delete(first[0]); }
    return created;
  }
  function admitted(view: View, item: Submission): AdmissionReceipt {
    fence(); register(view, item); stream(view, view.tracks.get(item.id)!);
    void load(view).catch(() => { if (current(view)) options.postEvent("praxa-chat-observation", { agentId: view.address.desktopId, phase: "error" }); });
    publish(view); return receipt(item, options.apiUrl);
  }
  return {
    respondToWidget: questions.respond,
    isChildId: isPraxaChildObservationId,
    async readChild(id: string, signal?: AbortSignal): Promise<CoordinatorTranscriptEntry[]> {
      fence(signal);
      const view = [...views.values()].find(candidate => [...candidate.tracks.values()].some(track => track.children.read(id) !== undefined));
      if (!view) throw new Error("This child is no longer retained in the current account. Open its parent chat first.");
      await load(view); fence(signal);
      const entries = [...view.tracks.values()].map(track => track.children.read(id)).find(value => value !== undefined);
      if (!entries) throw new Error("The selected child activity changed. Open its parent chat again.");
      return entries;
    },
    async getSubagents(address: PraxaCatalogAddress, signal?: AbortSignal) {
      fence(signal); const view = attach(address); await load(view); fence(signal);
      return [...view.tracks.values()].flatMap(track => track.children.roster());
    },
    async read(address: PraxaCatalogAddress, signal?: AbortSignal) {
      fence(signal); const view = attach(address); await load(view); fence(signal); return view.entries;
    },
    send: delivery.send,
    status: delivery.status,
    cancel: delivery.cancel,
    refresh(desktopId: string) { const view = views.get(desktopId) ?? [...views.values()].find(candidate =>
      [...candidate.tracks.values()].some(track => track.children.read(desktopId) !== undefined));
      if (view) void load(view).catch(() => {
      if (current(view)) options.postEvent("praxa-chat-observation", { agentId: desktopId, phase: "error" });
    }); },
    dispose() { disposed = true; for (const view of views.values()) close(view); views.clear(); delivery.dispose(); },
  };
}
