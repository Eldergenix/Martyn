import { conversationAgentIdentity } from "../conversation-presentation";
import { responseTextWithSources } from "../../../../source/shared/inference-response-metadata";
import { classifyChatConnectionFailure, parseChatConnectionFailure, type ChatConnectionFailure } from "../../../../source/shared/chat-connection";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DesktopBridge } from "../../recovered/contracts/desktop-bridge";
import { transformComposerGoal } from "../../recovered/features/conversation/workspace/goal-panel";
import { ConversationComposer } from "../../recovered/features/conversation/workspace/composer";
import { ConversationTranscript, type RenderMessageContextReference } from "../../recovered/features/conversation/workspace/transcript";
import { hasTranscriptReadStatus, TranscriptReadStatus } from "../../recovered/features/conversation/workspace/transcript-read-status";
import { AgentAvatar } from "../../recovered/features/conversation/workspace/agent-avatar";
import { agentActivityPresentation } from "../../recovered/features/conversation/workspace/sidebar-agent-status";
import { commitComposerAttachments, stageComposerFiles } from "../../recovered/features/conversation/workspace/desktop";
import { COMPOSER_ATTACHMENT_LIMIT, areComposerDraftsEqual, isComposerDraftEmpty, isHiddenTranscriptUserMessage, type ComposerDraft, type ConversationTranscriptEntry, type DraftAttachment, type TranscriptMessage } from "../../recovered/features/conversation/workspace/model";
import type { PromptEditorProviders } from "../../recovered/features/conversation/workspace/rich-text-editor";
import type { ResolveContextReferenceNavigation } from "../../recovered/features/conversation/workspace/context-reference-model";
import type { ScopedComposerProviderOwner } from "../../recovered/features/conversation/workspace/scoped-composer-provider-owner";
import { createTranscriptFeedFanout } from "../../recovered/features/conversation/cards/transcript-card/transcript-feed-source";
import { projectSendMessageText } from "../../recovered/features/conversation/cards/transcript-card/send-message-text";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import { useSentMessageEditing } from "../use-sent-message-editing";
import { isRecord, projectRendererAgent, projectRendererAgents, projectTranscriptEntry, projectTranscriptFeedEntries, projectTranscriptPageResult, type RendererAgent } from "../model";
import { CursorIcon } from "./CursorIcon";
import { createDraftAttachmentPreviewOwner, type AttachmentFileReaders } from "./draft-attachment-files";
import { createTranscriptAttachmentPreviewOwner } from "./transcript-attachment-files";
import { createTranscriptAttachmentActionsProvider } from "./transcript-attachment-actions";
import { conversationActivity } from "../../recovered/features/conversation/workspace/transcript-activity";
import { CONVERSATION_SCROLL_CLEARANCE } from "../../recovered/features/conversation/workspace/conversation-surface";
import type { WorkspaceFilesProvider } from "./workspace-files";
import { SandSelect } from "../../recovered/ui/sand-floating-primitives";
import "./side-chat.css";

export interface SideChatViewProps {
  accountKey: string;
  agents: readonly RendererAgent[];
  initialAgentId?: string;
  client: ProductionCoordinatorClient | null;
  bridge: DesktopBridge;
  editorProviders?: PromptEditorProviders;
  createEditorProviderOwner?(): ScopedComposerProviderOwner | null;
  beforeSend?(): Promise<void>;
  onCreateBot?(): void;
  onOpenMainChat?(agentId: string): void;
  onOpenConnectionComputer?(): void;
  composerControls?: ReactNode;
  allowMessageEditing?: boolean;
  renderContextReference?: RenderMessageContextReference;
  resolveContextReferenceNavigation?: ResolveContextReferenceNavigation;
  isVisible?: boolean;
  assertAttachmentCurrent?(): void;
  attachmentReadersFor?(agentId: string): AttachmentFileReaders;
  onOpenAttachmentPreview?(attachment: DraftAttachment, provider: WorkspaceFilesProvider, trigger?: HTMLButtonElement): void | Promise<void>;
  onReviewApproval?(agentId: string, restoreFocus: () => void): void;
  onOpenSubagent?(parentAgentId: string, observationId: string): void;
  renderApprovalPanel?(agentId: string, connected: boolean, visible: boolean): ReactNode;
}

const EMPTY_DRAFT: ComposerDraft = { prompt: "", attachments: [] };
const EMPTY_ENTRIES: readonly ConversationTranscriptEntry[] = [];
interface PendingSend { nonce: string; draft: ComposerDraft; state: "sending" | "uncertain" }
interface TranscriptPage { entries: readonly ConversationTranscriptEntry[]; before?: number }
interface TranscriptReadFailure {
  readonly accountKey: string;
  readonly ownerKey: string;
  readonly failure: ChatConnectionFailure;
}
type TranscriptReadConnection = "connecting" | "connected" | "down";

function nonce(): string {
  return `side-${globalThis.crypto.randomUUID()}`;
}

function mergeEntries(base: readonly ConversationTranscriptEntry[], updates: readonly ConversationTranscriptEntry[]): ConversationTranscriptEntry[] {
  const merged = [...base];
  for (const entry of updates) {
    const index = merged.findIndex((candidate) => candidate.id === entry.id);
    if (index < 0) merged.push(entry);
    else merged[index] = entry;
  }
  return merged;
}

/** A distinct draft/selection owner; never invokes switchAgent or openAgentTail. */
export function SideChatView(props: SideChatViewProps) {
  return <AccountSideChat key={props.accountKey} {...props} />;
}

function AccountSideChat({ accountKey, agents, initialAgentId, client, bridge, editorProviders, createEditorProviderOwner, beforeSend, onCreateBot, onOpenMainChat, onOpenConnectionComputer, composerControls, allowMessageEditing = false, renderContextReference, resolveContextReferenceNavigation, isVisible = true, assertAttachmentCurrent, attachmentReadersFor, onOpenAttachmentPreview, onReviewApproval, onOpenSubagent, renderApprovalPanel }: SideChatViewProps) {
  const [roster, setRoster] = useState<readonly RendererAgent[]>(agents);
  const [selectedId, setSelectedId] = useState(initialAgentId ?? "");
  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({});
  const [pages, setPages] = useState<Record<string, TranscriptPage>>({});
  const [pending, setPending] = useState<Record<string, PendingSend>>({});
  const [optimistic, setOptimistic] = useState<Record<string, readonly TranscriptMessage[]>>({});
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [readFailures, setReadFailures] = useState<Record<string, TranscriptReadFailure | undefined>>({});
  const [notices, setNotices] = useState<Record<string, string | null>>({});
  const [stagingId, setStagingId] = useState<string | null>(null);
  const [connectionSnapshot, setConnectionSnapshot] = useState<{ client: ProductionCoordinatorClient | null; state: TranscriptReadConnection }>({ client, state: "connecting" });
  const connection = connectionSnapshot.client === client ? connectionSnapshot.state : "connecting";
  const connected = connection === "connected";
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const stopping = stoppingId === selectedId;
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [olderId, setOlderId] = useState<string | null>(null);
  const [clearGeneration, setClearGeneration] = useState(0);
  const [editorOwner, setEditorOwner] = useState<{
    readonly owner: ScopedComposerProviderOwner | null;
    readonly accountKey: string;
    readonly agentId: string;
    readonly connected: boolean;
    readonly factory: SideChatViewProps["createEditorProviderOwner"];
  } | null>(null);
  useLayoutEffect(() => {
    // Construct subscriptions only after commit. StrictMode can discard a
    // render, but every committed owner has an explicit disposal path.
    const owner = createEditorProviderOwner?.() ?? null;
    owner?.setScope({ accountKey, agentId: selectedId || null });
    owner?.setConnected(connected);
    setEditorOwner({ owner, accountKey, agentId: selectedId, connected, factory: createEditorProviderOwner });
    return () => owner?.dispose();
  }, [accountKey, connected, createEditorProviderOwner, selectedId]);
  const currentEditorOwner = editorOwner?.accountKey === accountKey && editorOwner.agentId === selectedId
    && editorOwner.connected === connected && editorOwner.factory === createEditorProviderOwner ? editorOwner.owner : null;
  const scopedEditorProviders = createEditorProviderOwner == null ? editorProviders : currentEditorOwner?.providers;
  const draftsRef = useRef(drafts);
  const pendingRef = useRef(pending);
  const optimisticRef = useRef(optimistic);
  const pagesRef = useRef(pages);
  const rosterRef = useRef(roster);
  const selectedRef = useRef(selectedId);
  const selectionGeneration = useRef(0);
  const stagingRequest = useRef<object | null>(null);
  const transcriptReadRequest = useRef<{ id: string; generation: number; attempt: number } | null>(null);
  const requestId = useRef(0);
  const sequence = useRef(0);
  const liveUpdates = useRef(new Map<string, { sequence: number; entry: ConversationTranscriptEntry }>());
  const transcriptContainer = useRef<HTMLElement>(null);
  const followLatest = useRef(true);
  const attachmentOwner = useMemo(() => ({ active: true, paths: new Set<string>(), committing: new Set<string>() }), [accountKey, bridge]);
  const lifecycle = useMemo(() => ({ active: true, readOwnerKey: globalThis.crypto.randomUUID() }), [accountKey, client]);
  const lifecycleRef = useRef(lifecycle);
  lifecycleRef.current = lifecycle;
  selectedRef.current = selectedId;
  rosterRef.current = roster;
  const readOwner = useRef({ accountKey, lifecycle, connection, isVisible, onOpenConnectionComputer });
  readOwner.current = { accountKey, lifecycle, connection, isVisible, onOpenConnectionComputer };
  const selectChat = useCallback((id: string) => {
    ++selectionGeneration.current;
    stagingRequest.current = null;
    setStagingId(null);
    selectedRef.current = id;
    followLatest.current = true;
    setClearGeneration(0);
    setSelectedId(id);
  }, []);

  const isCurrent = useCallback(() => lifecycle.active && lifecycleRef.current === lifecycle, [lifecycle]);
  const draftAttachmentPreviewOwner = useMemo(() => createDraftAttachmentPreviewOwner({
    scopeKey: JSON.stringify([accountKey, "side-composer", selectedId]), readers: bridge,
    assertCurrent: () => { if (!attachmentOwner.active || !isCurrent()) throw new Error("The side chat draft changed."); },
    attachmentsFor: () => (draftsRef.current[selectedId]?.attachments ?? []).filter(attachment => attachmentOwner.paths.has(attachment.path)),
  }), [accountKey, selectedId, bridge, attachmentOwner, isCurrent]);
  const assertTranscriptAttachmentCurrent = useCallback(() => {
    if (!isCurrent()) throw new Error("The side chat account changed.");
    assertAttachmentCurrent?.();
  }, [isCurrent, assertAttachmentCurrent]);
  const transcriptAttachmentPreviewOwner = useMemo(() => createTranscriptAttachmentPreviewOwner({
    scopeKey: JSON.stringify([accountKey, "side-transcript", selectedId]), assertCurrent: assertTranscriptAttachmentCurrent,
    entriesFor: () => [...(pagesRef.current[selectedId]?.entries ?? EMPTY_ENTRIES), ...(optimisticRef.current[selectedId] ?? [])],
    readersFor: () => attachmentReadersFor?.(selectedId) ?? bridge,
  }), [accountKey, selectedId, bridge, attachmentReadersFor, assertTranscriptAttachmentCurrent]);
  const attachmentPreviewOpener = useRef(onOpenAttachmentPreview);
  useLayoutEffect(() => { attachmentPreviewOpener.current = onOpenAttachmentPreview; }, [onOpenAttachmentPreview]);
  const transcriptAttachmentActions = useMemo(() => createTranscriptAttachmentActionsProvider({
    owner: transcriptAttachmentPreviewOwner, assertCurrent: assertTranscriptAttachmentCurrent,
    onOpen: onOpenAttachmentPreview ? (attachment, provider, trigger) => attachmentPreviewOpener.current?.(attachment, provider, trigger) : undefined,
  }), [transcriptAttachmentPreviewOwner, assertTranscriptAttachmentCurrent, onOpenAttachmentPreview != null]);
  const setDraft = useCallback((id: string, draft: ComposerDraft) => {
    if (!isCurrent()) return;
    // Editability updates can echo the same empty document; they do not own a
    // newer draft or invalidate the exact preparation-recovery receipt.
    if (areComposerDraftsEqual(draftsRef.current[id] ?? EMPTY_DRAFT, draft)) return;
    draftsRef.current = { ...draftsRef.current, [id]: draft };
    setDrafts(draftsRef.current);
  }, [isCurrent]);
  const setPage = useCallback((id: string, page: TranscriptPage) => {
    if (!isCurrent()) return;
    pagesRef.current = { ...pagesRef.current, [id]: page };
    setPages(pagesRef.current);
  }, [isCurrent]);
  const updateOptimistic = useCallback((id: string, update: (entries: readonly TranscriptMessage[]) => readonly TranscriptMessage[]) => {
    if (!isCurrent()) return;
    optimisticRef.current = { ...optimisticRef.current, [id]: update(optimisticRef.current[id] ?? []) };
    setOptimistic(optimisticRef.current);
  }, [isCurrent]);
  const setError = useCallback((id: string, error: string | null) => {
    if (isCurrent()) setErrors((current) => ({ ...current, [id]: error }));
  }, [isCurrent]);
  const setReadFailure = useCallback((id: string, failure: ChatConnectionFailure | undefined) => {
    if (isCurrent()) setReadFailures(current => ({ ...current, [id]: failure == null ? undefined
      : { accountKey, ownerKey: lifecycle.readOwnerKey, failure } }));
  }, [accountKey, isCurrent, lifecycle]);
  const setNotice = useCallback((id: string, notice: string | null) => {
    if (isCurrent()) setNotices((current) => ({ ...current, [id]: notice }));
  }, [isCurrent]);
  const discardOwnedAttachment = useCallback(async (id: string, path: string) => {
    if (attachmentOwner.committing.has(path) || !attachmentOwner.paths.delete(path)) return;
    try { await bridge.discardStagedAttachment(path); }
    catch (reason) {
      // Retain ownership so disposal can retry a failed draft-file cleanup.
      attachmentOwner.paths.add(path);
      setNotice(id, reason instanceof Error ? reason.message : String(reason));
    }
  }, [attachmentOwner, bridge, setNotice]);
  const acceptSend = useCallback((id: string, clientNonce: string, echoed = false) => {
    if (!isCurrent()) return;
    const sending = pendingRef.current[id];
    if (sending?.nonce !== clientNonce && !optimisticRef.current[id]?.some(entry => entry.clientNonce === clientNonce)) return;
    if (sending?.nonce === clientNonce) {
      const next = { ...pendingRef.current };
      delete next[id];
      pendingRef.current = next;
      setPending(next);
      setError(id, null);
    }
    // Keep the local row until the exact canonical echo replaces it. An
    // acceptance receipt must never clear a draft composed after handoff.
    updateOptimistic(id, entries => echoed ? entries.filter(entry => entry.clientNonce !== clientNonce)
      : entries.map(entry => entry.clientNonce === clientNonce ? { ...entry, delivery: "sent" } : entry));
  }, [isCurrent, setError, updateOptimistic]);
  const ingestEchoes = useCallback((id: string, entries: readonly ConversationTranscriptEntry[]) => {
    for (const entry of entries) if (entry.kind === "message" && entry.clientNonce) acceptSend(id, entry.clientNonce, true);
  }, [acceptSend]);

  const loadTranscript = useCallback(async (id: string, older = false) => {
    if (client == null || !id || !isCurrent() || readOwner.current.connection !== "connected" || selectedRef.current !== id) return;
    const generation = selectionGeneration.current;
    const currentRead = transcriptReadRequest.current;
    if (currentRead?.id === id && currentRead.generation === generation && currentRead.attempt === requestId.current) return;
    const before = older ? pagesRef.current[id]?.before : undefined;
    if (older && before == null) return;
    const attempt = older ? requestId.current : ++requestId.current;
    const request = { id, generation, attempt };
    transcriptReadRequest.current = request;
    const startedAt = sequence.current;
    if (older) setOlderId(id); else { setOlderId(null); setLoadingId(id); }
    try {
      const result = await client.call("getAgentTranscriptTail", { id, limit: 200, ...(before == null ? {} : { beforeSeq: before }) });
      if (!isCurrent() || selectedRef.current !== id || selectionGeneration.current !== generation || requestId.current !== attempt) return;
      const page = projectTranscriptPageResult(result, rosterRef.current.find((agent) => agent.id === id)?.name ?? "Praxa", id);
      const current = pagesRef.current[id]?.entries ?? EMPTY_ENTRIES;
      const received = [...liveUpdates.current.values()].filter((update) => update.sequence > startedAt).map((update) => update.entry);
      const entries = older ? mergeEntries(page.entries, current) : mergeEntries(page.entries, received);
      setPage(id, { entries, before: page.nextBeforeSeq });
      ingestEchoes(id, entries);
      setReadFailure(id, undefined);
    } catch (reason) {
      if (isCurrent() && selectedRef.current === id && selectionGeneration.current === generation && requestId.current === attempt) {
        // The requested desktop chat ID is not an observed native agent ID.
        setReadFailure(id, classifyChatConnectionFailure(reason));
      }
    } finally {
      if (transcriptReadRequest.current === request) transcriptReadRequest.current = null;
      if (isCurrent() && selectedRef.current === id && selectionGeneration.current === generation && requestId.current === attempt) { if (older) setOlderId(null); else setLoadingId(null); }
    }
  }, [client, ingestEchoes, isCurrent, setReadFailure, setPage]);

  useEffect(() => { setRoster(agents); }, [agents]);
  useEffect(() => {
    attachmentOwner.active = true;
    return () => {
      attachmentOwner.active = false;
      ++selectionGeneration.current;
      stagingRequest.current = null;
      for (const path of attachmentOwner.paths) {
        // An in-flight commit releases its own files in send's finally block.
        if (attachmentOwner.committing.has(path)) continue;
        attachmentOwner.paths.delete(path);
        void bridge.discardStagedAttachment(path).catch(() => undefined);
      }
    };
  }, [attachmentOwner, bridge]);
  useEffect(() => {
    lifecycle.active = true;
    let active = true;
    let observedTransport = false;
    const observeConnection = (state: TranscriptReadConnection) => {
      if (!active || !isCurrent()) return;
      readOwner.current.connection = state;
      setConnectionSnapshot({ client, state });
    };
    observeConnection("connecting");
    if (client == null || !accountKey) return () => { active = false; lifecycle.active = false; };
    const connectedNow = () => {
      observeConnection("connected");
    };
    void client.ready.then(() => { if (!observedTransport) connectedNow(); }, () => { if (!observedTransport) observeConnection("down"); });
    const stopTransport = client.subscribeTransport((state) => {
      if (!active || !isCurrent()) return;
      observedTransport = true;
      if (state === "connected") connectedNow();
      else { ++requestId.current; transcriptReadRequest.current = null; observeConnection("down"); setLoadingId(null); setOlderId(null); }
    });
    const stopAgents = client.subscribe("agents", (value) => {
      if (active && isCurrent()) setRoster(projectRendererAgents(value));
    });
    const stopAgent = client.subscribe("agent-upserted", (value) => {
      if (!active || !isCurrent()) return;
      const agent = projectRendererAgent(value);
      if (agent) setRoster((current) => [agent, ...current.filter((candidate) => candidate.id !== agent.id)]);
    });
    const feed = createTranscriptFeedFanout(client);
    const receive = (id: string, entries: readonly ConversationTranscriptEntry[], baseline = false) => {
      if (!active || !isCurrent()) return;
      ingestEchoes(id, entries);
      if (id !== selectedRef.current) return;
      for (const entry of entries) liveUpdates.current.set(entry.id, { sequence: ++sequence.current, entry });
      const page = pagesRef.current[id];
      setPage(id, { entries: baseline ? entries : mergeEntries(page?.entries ?? EMPTY_ENTRIES, entries), before: page?.before });
      if (baseline) setReadFailure(id, undefined);
    };
    feed?.observeEntriesFeed({
      onBaseline: ({ agentId, entries }) => receive(agentId, projectTranscriptFeedEntries(entries, rosterRef.current.find((agent) => agent.id === agentId)?.name ?? "Praxa", agentId), true),
      onAppended: ({ agentId, entry }) => {
        const projected = projectTranscriptEntry(entry, pagesRef.current[agentId]?.entries.length ?? 0, rosterRef.current.find((agent) => agent.id === agentId)?.name ?? "Praxa", agentId);
        if (projected) receive(agentId, [projected]);
      },
      onUpdated: ({ agentId, after }) => {
        const projected = projectTranscriptEntry(after, pagesRef.current[agentId]?.entries.length ?? 0, rosterRef.current.find((agent) => agent.id === agentId)?.name ?? "Praxa", agentId);
        if (projected) receive(agentId, [projected]);
      },
      onCleared: (id) => {
        if (active && isCurrent() && id === selectedRef.current) { ++requestId.current; transcriptReadRequest.current = null; liveUpdates.current.clear(); setPage(id, { entries: [] }); setReadFailure(id, undefined); setLoadingId(null); setOlderId(null); }
      }
    });
    return () => { active = false; lifecycle.active = false; stopTransport(); stopAgents(); stopAgent(); feed?.dispose(); };
  }, [accountKey, client, ingestEchoes, isCurrent, lifecycle, loadTranscript, setReadFailure, setPage]);

  useEffect(() => {
    liveUpdates.current.clear();
    if (selectedId && connected) void loadTranscript(selectedId);
    return () => { ++requestId.current; };
  }, [selectedId, connected, loadTranscript]);

  const stageFiles = async (id: string, files: File[]) => {
    if (!id || selectedRef.current !== id || !connected || !isCurrent() || !attachmentOwner.active || pendingRef.current[id] || stagingRequest.current) return;
    const remaining = Math.max(0, COMPOSER_ATTACHMENT_LIMIT - (draftsRef.current[id]?.attachments.length ?? 0));
    const accepted = files.slice(0, remaining);
    if (accepted.length === 0) return;
    const attempt = {};
    const generation = selectionGeneration.current;
    stagingRequest.current = attempt;
    setStagingId(id);
    setNotice(id, null);
    try {
      const result = await stageComposerFiles(bridge, accepted);
      if (!isCurrent() || !attachmentOwner.active || selectedRef.current !== id || selectionGeneration.current !== generation) {
        await Promise.all(result.attachments.map(({ path }) => bridge.discardStagedAttachment(path).catch(() => undefined)));
        return;
      }
      for (const attachment of result.attachments) attachmentOwner.paths.add(attachment.path);
      const current = draftsRef.current[id] ?? EMPTY_DRAFT;
      setDraft(id, { ...current, attachments: [...current.attachments, ...result.attachments] });
      setNotice(id, result.notice);
    } catch (reason) {
      if (selectionGeneration.current === generation) setNotice(id, reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (stagingRequest.current === attempt) {
        stagingRequest.current = null;
        if (isCurrent()) setStagingId(null);
      }
    }
  };
  const removeAttachment = (id: string, attachment: DraftAttachment) => discardOwnedAttachment(id, attachment.path);

  const send = async () => {
    const id = selectedRef.current;
    const draft = draftsRef.current[id] ?? EMPTY_DRAFT;
    if (!client || !id || !connected || !isCurrent() || pendingRef.current[id] || stagingRequest.current || isComposerDraftEmpty(draft)) return;
    followLatest.current = true;
    const clientNonce = nonce();
    const enteredAt = Date.now();
    let submission: PendingSend = { nonce: clientNonce, draft: { ...draft, attachments: [...draft.attachments] }, state: "sending" };
    const goalRequest = transformComposerGoal(submission.draft.prompt, submission.draft.richText);
    const clearedDraft: ComposerDraft = { prompt: "", attachments: [] };
    const staged = submission.draft.attachments.filter(({ path }) => attachmentOwner.paths.has(path));
    for (const { path } of staged) attachmentOwner.committing.add(path);
    pendingRef.current = { ...pendingRef.current, [id]: submission };
    setPending(pendingRef.current);
    updateOptimistic(id, entries => [...entries, {
      kind: "message", id: `pending-${clientNonce}`, role: "user", author: "You", text: goalRequest.prompt.trim(), timestampMs: enteredAt,
      attachments: submission.draft.attachments, delivery: "pending", clientNonce,
      ...(goalRequest.richText == null ? {} : { richText: goalRequest.richText }),
      ...(submission.draft.replyToId == null ? {} : { replyToId: submission.draft.replyToId }),
    }]);
    // This exact draft is now owned by the pending send, before any context or
    // attachment await. Recovery can restore it only if no newer draft owns the chat.
    setDraft(id, clearedDraft);
    if (selectedRef.current === id) setClearGeneration(current => current + 1);
    setError(id, null);
    setNotice(id, null);
    let dispatched = false;
    try {
      await beforeSend?.();
      if (!isCurrent() || !attachmentOwner.active) return;
      const committed = await commitComposerAttachments(bridge, staged);
      const committedByPath = new Map(staged.map((attachment, index) => [attachment.path, committed[index]!]));
      for (const { path } of staged) attachmentOwner.paths.delete(path);
      if (!isCurrent() || !attachmentOwner.active) return;
      // A pre-dispatch failure can safely reuse committed paths on the next user send.
      // Only the captured submission owns these files; newer drafts remain independent.
      const attachments = submission.draft.attachments.map((attachment) => committedByPath.get(attachment.path) ?? attachment);
      submission = { ...submission, draft: { ...submission.draft, attachments } };
      pendingRef.current = { ...pendingRef.current, [id]: submission };
      setPending(pendingRef.current);
      updateOptimistic(id, entries => entries.map(entry => entry.clientNonce === clientNonce ? { ...entry, attachments } : entry));
      // Matches the production direct-addressed route. This never changes the host's active chat.
      dispatched = true;
      const result = await client.call("sendPrompt", { agentId: id, prompt: goalRequest.prompt.trim(), directAddressedAcceptance: true, clientNonce, attachmentPaths: attachments.map(({ path }) => path), attachmentNames: attachments.map(({ name }) => name), enterEpochMs: enteredAt, composedAtMs: enteredAt,
        ...(goalRequest.richText == null ? {} : { richText: goalRequest.richText }),
        ...(submission.draft.replyToId == null ? {} : { replyToId: submission.draft.replyToId }),
        ...(submission.draft.isFork == null ? {} : { isFork: submission.draft.isFork }),
      });
      if (!isCurrent()) return;
      if (!isRecord(result) || result.accepted !== true) throw new Error("The message's delivery could not be confirmed.");
      acceptSend(id, clientNonce);
    } catch (reason) {
      if (!isCurrent() || pendingRef.current[id]?.nonce !== clientNonce) return;
      if (!dispatched) {
        const next = { ...pendingRef.current };
        delete next[id];
        pendingRef.current = next;
        setPending(next);
        if (draftsRef.current[id] === clearedDraft) {
          setDraft(id, submission.draft);
          updateOptimistic(id, entries => entries.filter(entry => entry.clientNonce !== clientNonce));
        } else updateOptimistic(id, entries => entries.map(entry => entry.clientNonce === clientNonce ? { ...entry, delivery: "failed" } : entry));
        setError(id, reason instanceof Error ? reason.message : String(reason));
        return;
      }
      // A lost reply is unresolved delivery; only an accepted reply or matching transcript echo settles it.
      pendingRef.current = { ...pendingRef.current, [id]: { ...submission, state: "uncertain" } };
      setPending(pendingRef.current);
      updateOptimistic(id, entries => entries.map(entry => entry.clientNonce === clientNonce ? { ...entry, delivery: "unconfirmed" } : entry));
      setError(id, `Message delivery could not be confirmed. Check delivery before sending again. ${reason instanceof Error ? reason.message : String(reason)}`);
    } finally {
      for (const { path } of staged) {
        attachmentOwner.committing.delete(path);
        const retained = Object.values(draftsRef.current).some(current => current.attachments.some(attachment => attachment.path === path))
          || Object.values(optimisticRef.current).some(entries => entries.some(entry => entry.attachments?.some(attachment => attachment.path === path)));
        if (!attachmentOwner.active || !retained) void discardOwnedAttachment(id, path);
      }
    }
  };

  const selected = roster.find((agent) => agent.id === selectedId);
  const observedConnectionFailure = useMemo(() => parseChatConnectionFailure(selected?.currentActivity), [selected?.currentActivity]);
  const isReadReconnecting = useMemo(() => agentActivityPresentation({ ...selected, isHostReachable: connected }).phase === "reconnecting", [connected, selected]);
  const page = pages[selectedId];
  const sending = pending[selectedId];
  const sideActivity = useMemo(() => conversationActivity(page?.entries ?? EMPTY_ENTRIES, selected?.isRunning === true, !connected), [page?.entries, selected?.isRunning, connected]);
  const reviewApproval = onReviewApproval == null ? undefined : () => {
    const id = selectedId;
    const generation = selectionGeneration.current;
    if (!connected || !isVisible || !isCurrent() || selectedRef.current !== id) return;
    onReviewApproval(id, () => {
      if (!isCurrent() || selectedRef.current !== id || selectionGeneration.current !== generation) return;
      const target = transcriptContainer.current?.querySelector<HTMLElement>(".sand-virtual-transcript");
      if (target?.isConnected && !target.closest("[hidden], [inert]")) target.focus({ preventScroll: true });
    });
  };
  const displayEntries = useMemo<readonly ConversationTranscriptEntry[]>(() => {
    const canonical = page?.entries ?? EMPTY_ENTRIES;
    const echoedNonces = new Set(canonical.flatMap(entry => entry.kind === "message" && entry.clientNonce ? [entry.clientNonce] : []));
    return [...canonical.map<ConversationTranscriptEntry>((entry) => {
      if (entry.kind === "send-message" && entry.message.type === "text") {
        const projection = projectSendMessageText(entry, { isGroupStart: entry.isGroupStart });
        if (projection.kind !== "invalid") return { kind: "message", id: entry.id, role: "assistant", author: selected?.name ?? "Praxa", text: projection.message.content, timestampMs: projection.timestampMs ?? 0, delivery: "sent", isStreaming: projection.streaming, images: projection.message.images, channel: projection.message.channel, isSourceTrusted: projection.isSourceTrusted, adjacency: projection.adjacency, sendMessageText: projection, responseMetadata: projection.responseMetadata, reactions: entry.reactions, myReactions: entry.myReactions };
      }
      if (entry.kind === "send-message" || entry.kind === "local-tool-permission" || entry.kind === "computer-handoff") return { kind: "notice", id: entry.id, text: "Open this conversation in the main chat to interact with this item.", timestampMs: entry.timestampMs ?? 0 };
      return entry;
    }), ...(optimistic[selectedId] ?? []).filter(entry => !echoedNonces.has(entry.clientNonce!))];
  }, [page?.entries, selected?.name, selectedId, optimistic]);
  const readGeneration = selectionGeneration.current;
  const readScopeKey = JSON.stringify([accountKey, lifecycle.readOwnerKey, "side-transcript", selectedId, readGeneration]);
  const historyReadPending = loadingId === selectedId || olderId === selectedId;
  const scopedReadFailure = readFailures[selectedId];
  const historyReadFailure = scopedReadFailure?.accountKey === accountKey && scopedReadFailure.ownerKey === lifecycle.readOwnerKey ? scopedReadFailure.failure : undefined;
  const readConnectionFailure = useMemo(() => historyReadFailure == null ? undefined
    : historyReadPending ? { ...historyReadFailure, retrying: true as const } : historyReadFailure, [historyReadFailure, historyReadPending]);
  const nativeConnectionNotices = useMemo(() => displayEntries.filter(entry => entry.kind === "notice" && entry.connectionFailure != null), [displayEntries]);
  const hasTranscriptMessages = useMemo(() => displayEntries.some(entry => !isHiddenTranscriptUserMessage(entry)), [displayEntries]);
  const isConnectionReadPending = historyReadPending || observedConnectionFailure?.retrying === true
    || nativeConnectionNotices.some(entry => entry.kind === "notice" && entry.connectionFailure?.retrying === true);
  const currentReadOwner = useCallback(() => isCurrent() && readOwner.current.accountKey === accountKey
    && readOwner.current.lifecycle === lifecycle && readOwner.current.isVisible
    && selectedRef.current === selectedId && selectionGeneration.current === readGeneration,
  [accountKey, isCurrent, lifecycle, readGeneration, selectedId]);
  const retryTranscript = useCallback(async () => {
    if (!selectedId || !currentReadOwner() || readOwner.current.connection !== "connected"
      || parseChatConnectionFailure(rosterRef.current.find(agent => agent.id === selectedId)?.currentActivity)?.retrying === true
      || pagesRef.current[selectedId]?.entries.some(entry => entry.kind === "notice" && entry.connectionFailure?.retrying === true)) return;
    await loadTranscript(selectedId);
  }, [currentReadOwner, loadTranscript, selectedId]);
  const openConnectionComputer = useCallback(() => {
    if (!currentReadOwner()) return;
    readOwner.current.onOpenConnectionComputer?.();
  }, [currentReadOwner]);
  const readStatusProps = { scopeKey: readScopeKey, connection, hasMessages: hasTranscriptMessages,
    failure: readConnectionFailure, connectionFailure: observedConnectionFailure, isReconnecting: isReadReconnecting,
    isLoading: isConnectionReadPending, onRetry: connected && isVisible ? retryTranscript : undefined,
    onOpenComputer: isVisible && onOpenConnectionComputer ? openConnectionComputer : undefined };
  const transcriptFooter = nativeConnectionNotices.length === 0 && hasTranscriptReadStatus(readStatusProps)
    ? <TranscriptReadStatus {...readStatusProps} /> : undefined;
  const { messageEditing, isSubmitting: isEditingUserMessage } = useSentMessageEditing({
    scopeKey: JSON.stringify([accountKey, "side-chat", selectedId]), agentId: selectedId, client,
    entries: displayEntries, providers: scopedEditorProviders,
    enabled: allowMessageEditing && connected && isVisible && selected != null && !selected.isGroup
      && !selected.isRunning && sending == null && !stopping && stagingId !== selectedId,
  });
  useLayoutEffect(() => {
    const viewport = transcriptContainer.current?.querySelector<HTMLElement>(".sand-virtual-transcript");
    if (viewport && followLatest.current) {
      const bottom = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      if (viewport.scrollTop !== bottom) viewport.scrollTop = bottom;
    }
  }, [displayEntries, selectedId]);
  const stop = async () => {
    const id = selectedRef.current;
    if (!id || !client || !connected || stoppingId != null || !isCurrent()) return;
    setStoppingId(id);
    try { await client.call("cancelPrompt", { agentId: id }); }
    catch (reason) { setError(id, reason instanceof Error ? reason.message : String(reason)); }
    finally { if (isCurrent()) setStoppingId(null); }
  };
  const transcribe = useCallback((audio: Uint8Array, mimeType: string, language?: string) => bridge.transcribeAudio(audio, mimeType, language), [bridge]);
  const conversationAgent = conversationAgentIdentity(selected, roster);
  const displayedAgent = conversationAgent ?? selected;
  return <section className={`cw-side-chat${conversationAgent ? " cw-agent-messages" : ""}`} aria-label="Side chat">
    <header className="cw-side-chat-toolbar">
      <label className="cw-side-chat-selector"><span className="cw-side-chat-label">Chat</span><SandSelect ariaLabel="Side chat conversation" value={selectedId} onValueChange={value => { if (value !== selectedId) selectChat(value); }} options={[
        { value: "", label: "Choose a chat" }, ...roster.filter((agent) => !agent.isHidden).map((agent) => ({ value: agent.id, label: `${agent.name}${agent.isGroup ? " · Group" : ""}` })),
      ]} /></label>
      {onCreateBot ? <button className="cw-side-chat-icon" aria-label="Create bot or chat" title="Create bot or chat" disabled={!connected} onClick={onCreateBot} type="button"><CursorIcon name="plus" /></button> : null}
      {selectedId && onOpenMainChat ? <button className="cw-side-chat-icon" aria-label="Open in main chat" title="Open in main chat" onClick={() => onOpenMainChat(selectedId)} type="button"><CursorIcon name="arrow-right-up" /></button> : null}
    </header>
    {displayedAgent ? <div className="cw-side-chat-agent"><AgentAvatar agentId={displayedAgent.id} name={displayedAgent.name} dataUrl={displayedAgent.avatarDataUrl} shape={displayedAgent.avatarShape} color={displayedAgent.avatarColor} kind={displayedAgent.isGroup ? "group" : "agent"} memberIds={displayedAgent.memberIds} size={conversationAgent ? "lg" : "sm"} isRunning={displayedAgent.isRunning} isComposingMessage={displayedAgent.isComposingMessage} currentActivity={displayedAgent.currentActivity} awaitingUserResponse={displayedAgent.awaitingUserResponse} /><div><strong>{displayedAgent.name}</strong>{displayedAgent.description ? <span>{displayedAgent.description}</span> : null}</div></div> : null}
    {errors[selectedId] ? <div className="cw-side-chat-error" role="alert"><p>{errors[selectedId]}</p>{selectedId ? <button aria-label={sending?.state === "uncertain" ? "Check message delivery" : "Reload chat"} onClick={() => void retryTranscript()} disabled={!connected || !isVisible || isConnectionReadPending} type="button">{sending?.state === "uncertain" ? "Check" : "Reload"}</button> : null}</div> : null}
    {selectedId ? <>
      <main className="cw-side-chat-transcript" ref={transcriptContainer} onScrollCapture={(event) => { const viewport = event.target; if (viewport instanceof HTMLElement && viewport.classList.contains("sand-virtual-transcript")) followLatest.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 2; }}>
        <ConversationTranscript resolveContextReferenceNavigation={resolveContextReferenceNavigation} onRetryConnection={connected && isVisible && selectedId ? retryTranscript : undefined} onOpenConnectionComputer={isVisible && onOpenConnectionComputer ? openConnectionComputer : undefined} connectionNoticePresentation="compact" readConnectionFailure={readConnectionFailure ?? observedConnectionFailure} isConnectionReadPending={isConnectionReadPending} isReadReconnecting={isReadReconnecting}
          onOpenSubagent={onOpenSubagent == null ? undefined : childId => { if (isCurrent() && isVisible && selectedId) onOpenSubagent(selectedId, childId); }}
          footer={transcriptFooter} viewportInsets={CONVERSATION_SCROLL_CLEARANCE}
          messageEditing={messageEditing} attachmentActionsForMessage={transcriptAttachmentActions} onReviewApproval={reviewApproval} referenceAgentId={selectedId || undefined} renderContextReference={renderContextReference} onOpenExternal={url => bridge.openExternal(url)} conversationKey={selectedId ?? "side-chat"} messageAgents={roster} entries={displayEntries} renderMessageAuthor={(entry) => { const author = roster.find((agent) => agent.id === entry.authorId); return <>{author ? <AgentAvatar agentId={author.id} name={author.name} dataUrl={author.avatarDataUrl} shape={author.avatarShape} color={author.avatarColor} size="xs" /> : null}<span>{entry.author}</span></>; }} isVisible={isVisible} isAgentRunning={selected?.isRunning === true} isTransportDown={!connected} hasOlder={page?.before != null} isLoadingOlder={olderId === selectedId} loadOlder={() => loadTranscript(selectedId, true)} resolveAttachmentMedia={(source) => bridge.resolveAttachmentMedia(source)} readAttachmentBytes={(path, maxBytes) => bridge.readAttachmentBytes(path, maxBytes)} downloadAttachment={(path, suggestedName) => bridge.downloadAttachment(path, suggestedName)} onOpenFileCitation={selectedId == null ? undefined : (fileId) => window.dispatchEvent(new CustomEvent("praxa:open-search-document", { detail: { agentId: selectedId, fileId } }))} onCopyMessage={(entry) => navigator.clipboard.writeText(entry.role === "assistant" ? responseTextWithSources(entry.text, entry.responseMetadata) : entry.text)} />
      </main>
      <div className="cw-side-chat-composer">
        {renderApprovalPanel?.(selectedId, connected, isVisible)}
        {sideActivity.phase === "approval" && reviewApproval ? <button className="cw-side-chat-review-actions" type="button" aria-haspopup="dialog" disabled={!connected || !isVisible} onClick={reviewApproval}><CursorIcon name="shield" size={12} /><span>Review saved actions</span><CursorIcon name="chevron-right" size={12} /></button> : null}
        {selected?.isRunning ? <div className="cw-side-chat-running"><span role="status">{stopping ? "Stopping…" : `${selected.name} is working`}</span></div> : null}
        {sending?.state === "sending" ? <p className="cw-side-chat-status" role="status">Sending…</p> : null}
        <ConversationComposer appearance={conversationAgent ? "messages" : "default"} resolveContextReferenceNavigation={resolveContextReferenceNavigation} isPrimaryComposer={false} onOpenExternal={href => bridge.openExternal(href)} resolveAttachmentMedia={draftAttachmentPreviewOwner.resolveMedia} onOpenAttachment={onOpenAttachmentPreview ? (attachment, trigger) => onOpenAttachmentPreview(attachment, draftAttachmentPreviewOwner.filesFor(attachment.path), trigger) : undefined} leadingControls={composerControls} agentId={selectedId} documentSearchBridge={bridge.documentSearch} attachmentBridge={bridge.composerAttachments} key={`side:${accountKey}:${selectedId}`} draft={drafts[selectedId] ?? EMPTY_DRAFT} scopeKey={`side:${accountKey}:${selectedId}`} acceptedSendGeneration={clearGeneration} isSubmitting={sending?.state === "sending" || isEditingUserMessage} isRunning={selected?.isRunning === true} isStopping={stopping} onStop={stop} stopDisabled={!connected || stoppingId != null && stoppingId !== selectedId} editorProviders={scopedEditorProviders} disabled={!connected || isEditingUserMessage || sending != null || stagingId === selectedId} notice={stagingId === selectedId ? "Attaching files…" : notices[selectedId]} onChange={(draft) => setDraft(selectedId, draft)} onStageFiles={(files) => stageFiles(selectedId, files)} onRemoveAttachment={(attachment) => removeAttachment(selectedId, attachment)} onSubmit={send} placeholder={`Message ${conversationAgent?.name ?? selected?.name ?? "Praxa"}`} transcribeAudio={transcribe} />
      </div>
    </> : <div className="cw-side-chat-empty"><CursorIcon name="chat" size={24} /><h2>Side chat</h2><p>Choose a conversation{onCreateBot ? " or create a bot or chat" : ""}.</p>{onCreateBot ? <button aria-label="Create bot or chat" disabled={!connected} onClick={onCreateBot} type="button">Create</button> : null}</div>}
  </section>;
}
