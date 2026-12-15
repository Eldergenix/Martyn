import { transcriptToolPresentation } from "../../../../../../source/shared/transcript-tool-activity";
import { responseTextForDisplay, responseTextWithSources, type InferenceResponseMetadata } from "../../../../../../source/shared/inference-response-metadata";
import { projectNativeTranscriptIdentity } from "../../../../../../source/shared/transcript-native-identity";
import { chatConnectionState, type ChatConnectionFailure } from "../../../../../../source/shared/chat-connection";
import { FileCitationActionContext, ResponseSources } from "./response-sources";
import { responseActivityRows, TranscriptWebSearchRow } from "./transcript-web-search";
import { normalizeLinkUrl } from "../cards/transcript-card/url-card";
import { createContext, Fragment, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import "./transcript-utility-parity.css";
import { AssistantMath } from "./math";
import { TranscriptAttachmentGallery, type TranscriptAttachmentActions } from "./media-viewer";
import type { TranscriptAttachmentEntry } from "./transcript-attachments";
import { MessageCodeBlock as AssistantCodeBlock } from "./message-code-block";
import { IntelligentUiBlock } from "./intelligent-ui";
import { IntelligentUiNative } from "./intelligent-ui-native";
import { INTELLIGENT_UI_LANGUAGE, type IntelligentUiSubmission } from "../../../../../../source/shared/intelligent-ui";
import type { IntelligentUiStateScope } from "./intelligent-ui-state";
import type { GenUiActionReference, GenUiArtifactReference, GenUiSurface } from "@praxa/agent-sdk/contracts";
import { ContextReferenceChip, contextReferenceMetadataFromNode, contextReferenceMetadataFromLink, type ContextReferenceChipMetadata, type ContextReferenceNodeType } from "./context-reference-chip";
import { nativeReferenceText, parseNativeReferenceMetadata } from "./native-reference-metadata";
import { isBrowserSkillLink, NativeBrowserSkillMessageReference } from "./native-browser-skill-message-reference";
import { CollapsibleUserMessage } from "./collapsible-user-message";
import { SentMessageEditor } from "./sent-message-editor";
import type { ResolveContextReferenceNavigation } from "./context-reference-model";
import type { PromptEditorProviders } from "./rich-text-editor";
import { messageMarkdownParts, messageMarkdownInlineText, type MessageMarkdownInline, type MessageMarkdownTextBlock as AssistantTextBlock } from "./message-markdown-model";
import { MessageMarkdownBlock, MessageTaskListItem, renderMessageMarkdownInline, type MessageMarkdownInlinePresentation } from "./message-markdown-renderer";
import { MessageLink, MessageLinkContext } from "./message-link";
import { MessageMarkdownTable, MessageMarkdownTableCell } from "./message-markdown-table";
import { readUserMessageRichText, userMessageMarkdownProjection, type UserMessageRichTextNode } from "./user-message-rich-text";
import { ActivityDisclosureBody, ActivityDisclosureHeader, useActivityDisclosure, useActivityDisclosureAnchor, useActivityDisclosurePreferences } from "./activity-disclosure";
import { AgentActivityLabel } from "./agent-activity-label";
import { TranscriptSubagentActivity, TranscriptToolActivityIcon, TranscriptToolActivitySummary } from "./transcript-tool-content";
import { TranscriptToolGroupRow } from "./transcript-tool-group";
import { projectTurnActivity, TurnActivityDisclosure, type TurnActivity } from "./turn-activity-disclosure";
import { PraxaThinkingOrb, DARK_THINKING_EXIT_MS } from "./praxa-thinking-orb";
import { ConversationMinimap } from "./conversation-minimap";
import { isVisibleTranscriptToolGroupItem, transcriptToolGroups } from "./transcript-tool-groups";
import { thinkingBodyText } from "./transcript-thinking-content";
import "./transcript-thinking-content.css";
import { StreamingMessageReveal, useStreamingMessageTextRenderer } from "./streaming-message-reveal";
import type { AttachmentBytesResult, AttachmentMedia } from "../../../contracts/desktop-bridge";
import { isHiddenTranscriptUserMessage, type ConversationTranscriptEntry, type TranscriptComputerHandoff, type TranscriptMessage, type TranscriptThinking, type TranscriptToolCall } from "./model";
import type { TranscriptCardEntry } from "../cards/transcript-card/protocol";
import { TranscriptNoticeCard, type ConnectionNoticePresentation } from "../cards/notice/view";
import { TranscriptCardRootEntry } from "../cards/transcript-card/root";
import { TimelineEventRootEntry } from "../cards/timeline-event-resolver";
import type { TranscriptCardRootMountContract } from "../cards/transcript-card/mount-contract";
import { TranscriptCardInteractionProvider, type TranscriptCardInteractionContext, type TranscriptMessageReactionSlotProps, type RenderTranscriptMessageReactionActions } from "../cards/transcript-card/message-actions";
import { projectTranscriptAdjacency } from "./transcript-adjacency";
import { isSameMessageRun, messageReceipt } from "./message-receipt";
import type { LocalToolPermissionStore } from "../../permissions/local-tool/store";
import type { ResolveLocalToolPermissionInput } from "../../permissions/local-tool/view";
import { ReferencedMessagePreviewTrigger } from "./referenced-message-preview";
import type { TranscriptReplyPreview } from "./model";
import type { UrlCardProvider } from "../cards/transcript-card/url-card";
import { LinkCardView } from "../cards/transcript-card/views";
import { projectTranscriptMessageCard } from "../message-card-seam";
import PermissionRequestLeaf from "../cards/permission-request/view";
import { ToolResultCard } from "../tool-results/view";
import type { FindInChatTranscriptHandle } from "./find-in-chat-controller";
import type { SendMessageTextImage } from "../cards/transcript-card/send-message-text";
import { MessageActionIcon, MessageActionPopover } from "../cards/transcript-card/message-action-ui";
import { MessageCopyButton, MessageCopyFeedback, useMessageCopyAction } from "../cards/transcript-card/message-copy-action";
import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import { ThreadAffordance } from "../cards/transcript-card/thread-affordance";
import { TranscriptWindowItem, useTranscriptWindow } from "./transcript-window";
import type { TranscriptThreadSummary } from "../cards/transcript-card/thread-summary-controller";
import { activityDuration, conversationActivity, hasUnfinishedThinkingStream, isEmptyStreamingResponse, toolActivityPresentation, toolActivityPreview, transcriptTerminalOutcome, transcriptTerminalOutcomes, type TranscriptTerminalOutcome } from "./transcript-activity";
// The existing 6px summary gap gives the full mobile ring 19.5px to its label.
const MAIN_CHAT_ORB_SLOT_STYLE = { width: 27 } as const;


const TranscriptStreamContext = createContext<"responding" | "reconnecting" | "unavailable">("responding");
const SubagentNavigationContext = createContext<((observationId: string) => void) | undefined>(undefined);
const IntelligentUiConversationContext = createContext<{
  accountKey?: string;
  conversationId?: string;
  readOnly?: boolean;
  onSubmit?: ConversationTranscriptActions["onSubmitIntelligentUi"];
  onOpenArtifact?: ConversationTranscriptActions["onOpenGenUiArtifact"];
  onAction?: ConversationTranscriptActions["onGenUiAction"];
}>({});
export type RenderMessageContextReference = (attrs: ContextReferenceChipMetadata, sourceAgentId?: string) => ReactNode;
const MessageReferenceContext = createContext<RenderMessageContextReference | undefined>(undefined);
const MessageReferenceScopeContext = createContext<string | undefined>(undefined);
type MessageInlinePresentation = Pick<MessageMarkdownInlinePresentation, "atoms" | "atomText" | "renderText">;
const MessageInlineContext = createContext<MessageInlinePresentation>({});

function MessageContextReference({ attrs }: { attrs: ContextReferenceChipMetadata }) {
  const render = useContext(MessageReferenceContext);
  const sourceAgentId = useContext(MessageReferenceScopeContext);
  if (parseNativeReferenceMetadata(attrs.nativeMetadata)?.family === "browser-skill") return <NativeBrowserSkillMessageReference attrs={attrs} />;
  return <>{render ? render(attrs, sourceAgentId) : <ContextReferenceChip attrs={attrs} />}</>;
}

/** Sent content resolves references through its own chat, including side chats. */
export function MessageContentProviders({ referenceAgentId, renderContextReference, onOpenExternal, children }: {
  readonly referenceAgentId?: string;
  readonly renderContextReference?: RenderMessageContextReference;
  readonly onOpenExternal?: (url: string) => void | Promise<unknown>;
  readonly children: ReactNode;
}) {
  return <MessageReferenceScopeContext.Provider value={referenceAgentId}>
    <MessageReferenceContext.Provider value={renderContextReference}>
      <MessageLinkContext.Provider value={onOpenExternal}>{children}</MessageLinkContext.Provider>
    </MessageReferenceContext.Provider>
  </MessageReferenceScopeContext.Provider>;
}

function transcriptIds(id: string, hasTimestamp: boolean) {
  const base = `sand-conversation-entry-${encodeURIComponent(id)}`;
  return { author: `${base}-author`, timestamp: hasTimestamp ? `${base}-timestamp` : undefined };
}

function transcriptTrailingSpacing(entry: ConversationTranscriptEntry | undefined): number {
  // Codex items carry their own 16px conversation gap; activity rows leave nothing to subtract.
  if (entry?.kind === "thinking" || entry?.kind === "tool-call") return 0;
  if (entry?.kind === "send-message") return entry.message.type === "text" ? 0 : 12;
  if (entry?.kind === "notice" || entry?.kind === "timeline-event" || entry?.kind === "time-separator" || entry?.kind === "unread-divider") return 22;
  return 0;
}

export interface TranscriptMessageEditing {
  /** Account, chat, branch and original input identity supplied by the host. */
  readonly ownerKey: string;
  readonly providers?: PromptEditorProviders;
  canEdit(entry: TranscriptMessage): boolean;
  onSubmit(entry: TranscriptMessage, draft: { readonly text: string; readonly richText?: string }): Promise<void>;
}

export interface ConversationTranscriptActions {
  conversationKey?: string;
  /** The main owner receives the actual viewport, including a scoped unmount. */
  onViewportChange?(viewport: HTMLDivElement | null, previous: HTMLDivElement | null): void;
  /** Runs after this transcript's rows commit, including virtual window updates. */
  onViewCommitted?(viewport: HTMLDivElement, entries: readonly ConversationTranscriptEntry[]): void;
  /** A reported child observation address, resolved by the host's real roster. */
  onOpenSubagent?(observationId: string): void;
  /** Actual account namespace, kept separate from the opaque conversation key. */
  intelligentUiAccountKey?: string;
  onSubmitIntelligentUi?(snapshot: IntelligentUiSubmission, scope: IntelligentUiStateScope): Promise<void>;
  onOpenGenUiArtifact?(artifact: GenUiArtifactReference, surface: GenUiSurface): void | Promise<void>;
  onGenUiAction?(action: GenUiActionReference, surface: GenUiSurface): Promise<{ status: string; operationId?: string }>;
  /** Opaque chat identity. It must not be reconstructed from conversationKey. */
  referenceAgentId?: string;
  messageAgents?: readonly { id: string; name: string }[];
  renderMessageAuthor?(entry: TranscriptMessage): ReactNode;
  hasOlder?: boolean;
  isLoadingOlder?: boolean;
  loadOlder?(): void | Promise<void>;
  isTransportDown?: boolean;
  isVisible?: boolean;
  onCancelQueuedSend?(entry: TranscriptMessage): void;
  onDeleteFailedSend?(entry: TranscriptMessage): void;
  onReply?(entry: TranscriptMessage): void;
  onStartThread?(entry: TranscriptMessage): void;
  onResendFailedSend?(entry: TranscriptMessage): void;
  onCopyMessage?(entry: TranscriptMessage): void | Promise<void>;
  readonly messageEditing?: TranscriptMessageEditing;
  onOpenFileCitation?(fileId: string): void;
  onOpenExternal?(url: string): void | Promise<unknown>;
  renderContextReference?: RenderMessageContextReference;
  resolveContextReferenceNavigation?: ResolveContextReferenceNavigation;
  renderMessageReactionActions?: RenderTranscriptMessageReactionActions;
  renderMessageReactionPills?: RenderTranscriptMessageReactionPills;
  onOpenReply?(targetId: string, isInScope: boolean): void;
  onOpenAutomation?(automationId: string): void;
  onReviewApproval?(): void;
  /** Explicit read/navigation recovery is also available in a read-only transcript. */
  onRetryConnection?(): void | Promise<void>;
  onOpenConnectionComputer?(): void;
  connectionNoticePresentation?: ConnectionNoticePresentation;
  /** A retained reader's failed history read, separate from native turn outcomes. */
  readConnectionFailure?: ChatConnectionFailure;
  /** A scoped history read may be pending before the native retry marker arrives. */
  isConnectionReadPending?: boolean;
  /** Canonical reconnect activity pauses observations without inventing a read failure. */
  isReadReconnecting?: boolean;
  /** Actual reported lifecycle settlement, never inferred from an absent busy flag. */
  isAgentSettled?: boolean;
  /** Parent-owned read status stays outside the retained message rows. */
  footer?: ReactNode;
  /** Bind user and agent attachments to their exact entry and chat, including side chats. */
  attachmentActionsForMessage?(entry: TranscriptAttachmentEntry): TranscriptAttachmentActions | undefined;
}

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5073901 (reaction-pill row owner; UTF-8; SHA256 ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=6373033 (reaction-pill row owner; UTF-8; SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5093087 (mCn action anchor reaction ordering/focus owner; UTF-8; SHA256 ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=6395648 (mCn action anchor reaction ordering/focus owner; UTF-8; SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)
export type TranscriptMessageReactionPillsProps = Omit<TranscriptMessageReactionSlotProps, "onOpenChange">;
export type RenderTranscriptMessageReactionPills = (props: TranscriptMessageReactionPillsProps) => ReactNode;

// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=6395536 (immutable mCn action eligibility/copy injection; UTF-8; SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)
function isOrdinaryMessageActionable(entry: TranscriptMessage, isReadOnly: boolean, onCopy?: (entry: TranscriptMessage) => void | Promise<void>): boolean {
  const hasCopyContent = entry.text.length > 0;
  if (entry.isStreaming || entry.sendMessageText?.streaming) return false;
  const deliveryActionable = entry.delivery !== "failed" && entry.delivery !== "pending" && entry.delivery !== "queued" && entry.delivery !== "unconfirmed";
  return hasCopyContent && deliveryActionable && (!isReadOnly || onCopy != null);
}

const deliveryActionButtonClass = "sand-y5h43f sand-19ji09o";

function QueuedSendNotice({ entry, isTransportDown, onCancel }: { entry: TranscriptMessage; isTransportDown: boolean; onCancel?: (entry: TranscriptMessage) => void }) {
  return <div className="sand-queued-send-notice sand-pvyfi4 sand-78zum5 sand-6s0dn4 sand-1a02dak sand-13a6bvl sand-11twubx sand-1om1abp" role="status">
    <span>{isTransportDown ? "Will send when reconnected" : "Waiting to send…"}</span>
    {onCancel == null ? null : <button className={deliveryActionButtonClass} onClick={() => onCancel(entry)} type="button">Cancel</button>}
  </div>;
}

function FailedSendActions({ entry, onDelete, onResend }: { entry: TranscriptMessage; onDelete?: (entry: TranscriptMessage) => void; onResend?: (entry: TranscriptMessage) => void }) {
  const unconfirmed = entry.delivery === "unconfirmed";
  return <div aria-label={unconfirmed ? "Unconfirmed message actions" : "Failed message actions"} className="sand-failed-send-actions sand-pvyfi4 sand-78zum5 sand-6s0dn4 sand-1a02dak sand-13a6bvl sand-11twubx sand-1om1abp" role="group">
    <span className="sand-6rl5ky sand-y5h43f sand-1rhlpx6 sand-19ji09o" role="status">{unconfirmed ? "Delivery unconfirmed" : "Not Delivered"}</span>
    {onResend == null ? null : <button className={deliveryActionButtonClass} onClick={() => onResend(entry)} type="button">{unconfirmed ? "Check" : "Resend"}</button>}
    {onDelete == null || unconfirmed ? null : <button className={deliveryActionButtonClass} onClick={() => onDelete(entry)} type="button">Delete</button>}
  </div>;
}

function SentWhileOfflineNotice({ composedAtMs }: { composedAtMs: number }) {
  let label: string;
  try {
    label = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(composedAtMs));
  } catch {
    label = new Date(composedAtMs).toISOString();
  }
  return <div className="sand-sent-while-offline-notice sand-pvyfi4 sand-78zum5 sand-6s0dn4 sand-1a02dak sand-13a6bvl sand-11twubx sand-1om1abp sand-h4j8nf sand-1hc1fzr sand-b3r6kr sand-ltd7ks sand-hj7x8a sand-s9c323 sand-oddwdg sand-8m7ss9 sand-1ympp8d sand-16ges1v sand-1rrsdy6" role="status"><span className="sand-1o0liin sand-y5h43f sand-19ji09o">Sent while offline · {label}</span></div>;
}

function MessageDeliveryReceipt({ entry, agents }: { entry: TranscriptMessage; agents: readonly { id: string; name: string }[] }) {
  const receipt = messageReceipt(entry);
  if (receipt == null) return null;
  const readers = entry.readBy ?? [];
  const timestamp = receipt.timestampMs == null ? null : new Date(receipt.timestampMs);
  const sameDay = timestamp?.toDateString() === new Date().toDateString();
  const time = timestamp?.toLocaleString(undefined, { ...(sameDay ? {} : { month: "short", day: "numeric" } as const), hour: "numeric", minute: "2-digit" });
  const label = receipt.state === "sending" ? "Sending…" : receipt.state === "delivered" ? "Delivered" : readers.length > 1 ? `Read by ${readers.length}` : "Read";
  const details = receipt.state === "read" && readers.length > 0
    ? readers.map((reader) => `Read by ${agents.find((agent) => agent.id === reader.agentId)?.name ?? "Agent"}: ${new Date(reader.readAtMs).toLocaleString()}`).join("\n")
    : timestamp == null ? label : `${label} ${timestamp.toLocaleString()}`;
  return <div className="sand-message-receipt" data-state={receipt.state} role="status" title={details}>
    <span key={receipt.state}>{label}{receipt.state === "read" && timestamp != null ? <>{readers.length > 1 ? " · " : " "}<time dateTime={timestamp.toISOString()}>{time}</time></> : null}</span>
  </div>;
}

function messageActionLabel(entry: TranscriptMessage): string {
  return `Message actions for ${entry.role === "user" ? "your message" : entry.author} (${entry.id})`;
}

function replyActionLabel(entry: TranscriptMessage): string {
  if (entry.role === "user") return "Reply to your message";
  const author = entry.author.replace(/\s+/gu, " ").trim();
  const bounded = author.length > 60 ? `${author.slice(0, 59).trimEnd()}…` : author;
  return `Reply to ${bounded.length > 0 ? bounded : "Agent"} message`;
}


function isUnresolvedWidget(entry: ConversationTranscriptEntry): entry is TranscriptCardEntry {
  return entry.kind === "send-message"
    && entry.message.type === "widget"
    && entry.respondedValue == null
    && entry.widgetSkipped !== true
    && entry.widgetDismissed !== true
    && Array.isArray(entry.message.widget.options)
    && entry.message.widget.options.length > 0;
}

function isWidgetSelectionBoundary(entry: ConversationTranscriptEntry): boolean {
  if (entry.kind === "message" && entry.role === "user") return true;
  return entry.kind === "send-message"
    && entry.message.type === "widget"
    && (entry.respondedValue != null || entry.widgetDismissed === true);
}

// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=6366718 (immutable _En keyboard widget selection; UTF-8; SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=6365538 (immutable Dht resolved widget boundary; UTF-8; SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5)

export function transcriptKeyboardWidgetEntryId(entries: readonly ConversationTranscriptEntry[]): string | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry == null) continue;
    if (isWidgetSelectionBoundary(entry)) return null;
    if (isUnresolvedWidget(entry)) return entry.id;
  }
  return null;
}


function isMessageContextTargetExcluded(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('a[href], img, input, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], .sand-attachment__image-button') != null) return true;
  const selection = window.getSelection();
  return selection != null && !selection.isCollapsed && selection.toString().length > 0;
}

function MessageActionAnchor({ entry, isReadOnly, threadRootId, threadSummary, onOpenThread, onCopy = (message) => navigator.clipboard.writeText(message.role === "assistant" ? responseTextWithSources(message.text, message.responseMetadata) : message.text), onEdit, onReply, onStartThread, renderReactionActions, children }: { entry: TranscriptMessage; isReadOnly: boolean; threadRootId: string | null; threadSummary?: TranscriptThreadSummary | null; onOpenThread?: (targetId: string) => void; onCopy?: (entry: TranscriptMessage) => void | Promise<void>; onEdit?: (entry: TranscriptMessage, trigger: HTMLButtonElement | null) => void; onReply?: (entry: TranscriptMessage) => void; onStartThread?: (entry: TranscriptMessage) => void; renderReactionActions?: (onOpenChange: (open: boolean) => void) => ReactNode; children: ReactNode }) {
  const hasActions = isOrdinaryMessageActionable(entry, isReadOnly, onCopy);
  const isThreadActionVisible = threadRootId == null;
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [reactionMenuOpen, setReactionMenuOpen] = useState(false);
  const copyAction = useMessageCopyAction({
    ownerKey: JSON.stringify([entry.id, entry.role]),
    sourceIdentity: entry.role === "assistant" ? responseTextWithSources(entry.text, entry.responseMetadata) : entry.text,
    enabled: hasActions && onCopy != null,
    onCopy: onCopy == null ? undefined : () => onCopy(entry),
    copiedDuration: entry.role === "user" ? 1_500 : 2_000,
  });
  const reactionActions = renderReactionActions?.((open) => {
    setReactionMenuOpen(open);
    if (open) setMenuOpen(false);
  });
  const closeMenu = (restoreFocus: boolean) => {
    setMenuOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };


  const copy = (fromMenu = false) => {
    if (fromMenu) closeMenu(true);
    copyAction.copy();
  };

  if (!hasActions) return <>{children}</>;
  return (
    <div
      ref={anchorRef}
      data-role={entry.role}
      className={menuOpen || reactionMenuOpen ? "sand-message-action-anchor sand-message-action-anchor--menu-open" : "sand-message-action-anchor"}
      onContextMenu={(event) => {
        if (isMessageContextTargetExcluded(event.target)) return;
        event.preventDefault();
        setReactionMenuOpen(false);
        setMenuOpen(true);
      }}
    >
      {children}
      {threadSummary != null && threadRootId == null && !isReadOnly && onOpenThread != null ? <ThreadAffordance onOpen={onOpenThread} role={entry.role} summary={threadSummary} /> : null}
      <div aria-label={messageActionLabel(entry)} className="sand-message-hover-actions" role="toolbar">
        {onCopy == null ? null : <MessageCopyButton action={copyAction} label={entry.role === "assistant" ? "Copy response" : "Copy"} />}
        {reactionActions}
        {!isReadOnly && isThreadActionVisible && onReply != null ? <button aria-label={replyActionLabel(entry)} title="Reply" className="sand-message-hover-actions__button" onClick={() => onReply(entry)} type="button"><MessageActionIcon name="reply" /></button> : null}
        <button aria-expanded={menuOpen} aria-haspopup="menu" aria-label="More message actions" title="More actions" className="sand-message-hover-actions__button" onClick={() => { setReactionMenuOpen(false); setMenuOpen((open) => !open); }} ref={triggerRef} type="button">
          <MessageActionIcon name="more" />
        </button>
        {!isReadOnly && entry.role === "user" && onEdit != null ? <button aria-label="Edit message" title="Edit message" className="sand-message-hover-actions__button" onClick={event => onEdit(entry, event.currentTarget)} type="button"><MessageActionIcon name="edit" /></button> : null}
        {menuOpen ? <MessageActionPopover anchorRef={triggerRef} label="More message actions" onClose={closeMenu}>
          {!isReadOnly && entry.role === "user" && onEdit != null ? <button className="sand-message-hover-actions__button" onClick={() => { closeMenu(false); onEdit(entry, triggerRef.current); }} role="menuitem" type="button"><MessageActionIcon name="edit" />Edit message</button> : null}
          {!isReadOnly && isThreadActionVisible && onReply != null ? <button className="sand-message-hover-actions__button" onClick={() => { onReply(entry); closeMenu(true); }} role="menuitem" type="button"><MessageActionIcon name="reply" />Reply</button> : null}
          {!isReadOnly && isThreadActionVisible && onStartThread != null ? <button className="sand-message-hover-actions__button" onClick={() => { onStartThread(entry); closeMenu(true); }} role="menuitem" type="button"><MessageActionIcon name="thread" />Thread</button> : null}
          {/* @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=6395536 (immutable Copy item is conditional on injected onCopy; UTF-8; SHA256 80464803b50f478598080bdc1b91da3996c6b74168e2351ea26f620f2ec62ba5) */}
          {onCopy == null ? null : <button aria-disabled={!copyAction.canCopy || undefined} className="sand-message-hover-actions__button" onClick={copyAction.canCopy ? () => copy(true) : undefined} role="menuitem" type="button"><MessageActionIcon name="copy" />Copy</button>}
        </MessageActionPopover> : null}
      </div>
      <MessageCopyFeedback action={copyAction} />
    </div>
  );
}

function StreamingMessage({ state = "responding" }: { state?: "responding" | "reconnecting" | "unavailable" }) {
  const paused = state !== "responding", unavailable = state === "unavailable";
  return <p aria-label={unavailable ? "Chat updates unavailable" : paused ? "Reconnecting" : "Responding"} className="sand-message-content sand-message-typing" data-paused={paused || undefined} role="status">
    <span aria-hidden="true">{paused ? <CursorIcon name={unavailable ? "info" : "refresh"} size={14} /> : <PraxaThinkingOrb size={14} scale={1} style={MAIN_CHAT_ORB_SLOT_STYLE} />}</span>
    <AgentActivityLabel active={!paused}>{unavailable ? "Updates unavailable" : paused ? "Reconnecting…" : "Responding…"}</AgentActivityLabel>
  </p>;
}

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function restoreInlineAtomText(text: string, atoms?: ReadonlyMap<string, string>): string {
  return atoms == null ? text : text.replace(/\uE000cw\d+:\d+\uE001/gu, token => atoms.get(token) ?? token);
}

function renderAssistantInlineNodes(nodes: readonly MessageMarkdownInline[], presentation: MessageInlinePresentation = {}): ReactNode[] {
  return renderMessageMarkdownInline(nodes, {
    ...presentation,
    renderMath: expression => <AssistantMath displayMode={false} expression={expression} />,
    renderLink: (node, children) => {
      const label = restoreInlineAtomText(messageMarkdownInlineText(node.children), presentation.atomText);
      const reference = contextReferenceMetadataFromLink(node.destination, label);
      if (reference) return <>{node.image ? "!" : null}<MessageContextReference attrs={reference} /></>;
      if (!isHttpUrl(node.destination) && !isBrowserSkillLink(node.destination)) return restoreInlineAtomText(node.raw ?? label, presentation.atomText);
      // User-authored image syntax is an explicit ! plus link, never a fetch.
      return <>{node.image ? "!" : null}<MessageLink breakable={node.raw == null || node.raw.startsWith("<")} href={node.destination} title={node.title}>{children}</MessageLink></>;
    }
  });
}

const AssistantTextBlock = memo(function AssistantTextBlock({ block, isStreaming = false }: { block: AssistantTextBlock; isStreaming?: boolean }) {
  const presentation = useContext(MessageInlineContext);
  const renderText = useStreamingMessageTextRenderer();
  return <MessageMarkdownBlock block={block} inline={nodes => renderAssistantInlineNodes(nodes, { ...presentation, renderText })}
    restoreCopySource={source => restoreInlineAtomText(source, presentation.atomText)}
    renderMath={expression => <AssistantMath displayMode expression={restoreInlineAtomText(expression, presentation.atomText)} />}
    renderCode={code => <AssistantCodeBlock code={restoreInlineAtomText(code.code, presentation.atomText)} language={code.language} complete={code.complete} isStreaming={isStreaming && !code.complete} />} />;
});

function SendMessageTextImages({ images }: { images: readonly SendMessageTextImage[] }) {
  if (images.length === 0) return null;
  return <div aria-label="Agent attachments" className="sand-message-attachments" data-role="assistant" role="group"><div className="sand-message-attachments__strip">{images.map((image, index) => <img alt={image.alt ?? ""} draggable={false} key={`${image.url}:${index}`} src={image.url} />)}</div></div>;
}

function applyRichTextMarks(node: UserMessageRichTextNode, content: ReactNode): ReactNode {
  return node.marks.reduceRight((current, mark, index) => {
    const key = `${node.type}-mark-${index}`;
    switch (mark.type) {
      case "bold": return <strong key={key}>{current}</strong>;
      case "italic": return <em key={key}>{current}</em>;
      case "strike": return <s key={key}>{current}</s>;
      case "underline": return <u key={key}>{current}</u>;
      case "code": return <code key={key}>{current}</code>;
      case "link": {
        const reference = typeof mark.attrs.href === "string" ? contextReferenceMetadataFromLink(mark.attrs.href, richTextNodeText(node)) : null;
        if (reference) return <MessageContextReference attrs={reference} key={key} />;
        const href = typeof mark.attrs.href === "string" ? mark.attrs.href.trim() : "";
        // Validate without rewriting the saved destination or its bare-URL presentation.
        return normalizeLinkUrl(href) == null && !isBrowserSkillLink(href) ? current : <MessageLink breakable={richTextNodeText(node) === href} href={href} key={key} title={typeof mark.attrs.title === "string" ? mark.attrs.title : undefined}>{current}</MessageLink>;
      }
      default: return current;
    }
  }, content);
}

function richTextNodeText(node: UserMessageRichTextNode): string {
  if (node.type === "hardBreak") return "\n";
  if (node.type === "contextReference") {
    const native = nativeReferenceText(node.attrs.nativeMetadata, "clipboard");
    if (native != null) return native;
  }
  if (node.type === "prReference") {
    const number = Number(node.attrs.prNumber);
    return Number.isInteger(number) && number > 0 ? `#${number}` : "#";
  }
  if (node.type === "mention" || node.type === "workflowReference" || node.type === "contextReference") {
    const label = typeof node.attrs.label === "string" ? node.attrs.label : node.type === "mention" && typeof node.attrs.id === "string" ? node.attrs.id : "";
    return `@${label}`;
  }
  return node.text ?? node.content.map(richTextNodeText).join("");
}

function hasUserMessageBody(entry: TranscriptMessage): boolean {
  if (entry.text.trim().length > 0) return true;
  const document = readUserMessageRichText(entry.richText);
  if (document == null) return false;
  const visible = (node: UserMessageRichTextNode): boolean => richTextNodeText(node).trim().length > 0
    || ["codeBlock", "code_block", "horizontalRule", "table"].includes(node.type) || node.content.some(visible);
  return visible(document);
}

function renderRichTextNode(node: UserMessageRichTextNode, key: string): ReactNode {
  if (node.type === "text") return applyRichTextMarks(node, node.text ?? "");
  const children = node.content.map((child, index) => renderRichTextNode(child, `${key}-${index}`));
  switch (node.type) {
    case "doc": return <Fragment key={key}>{children}</Fragment>;
    case "paragraph": return <p key={key}>{children}</p>;
    case "heading": {
      const level = Number(node.attrs.level);
      const Heading = level === 1 ? "h1" : level === 2 ? "h2" : level === 3 ? "h3" : level === 4 ? "h4" : level === 5 ? "h5" : "h6";
      return <Heading key={key}>{children}</Heading>;
    }
    case "blockquote": return <blockquote key={key}>{children}</blockquote>;
    case "bulletList": case "bullet_list": case "taskList": {
      const taskList = node.type === "taskList" || node.content.some(child => child.type === "taskItem" || child.type === "task_list_item");
      return <ul className="sand-markdown-list" data-task-list={taskList || undefined} key={key}>{children}</ul>;
    }
    case "orderedList": case "ordered_list": {
      const start = node.attrs.start ?? node.attrs.startingNumber;
      const taskList = node.content.length > 0 && node.content.every(child => child.type === "taskItem" || child.type === "task_list_item");
      return <ol className="sand-markdown-list" data-task-list={taskList || undefined} key={key} start={typeof start === "number" && Number.isSafeInteger(start) ? start : undefined}>{children}</ol>;
    }
    case "listItem": case "list_item": case "regular_list_item": return <li key={key}>{children}</li>;
    case "taskItem": case "task_list_item": return <MessageTaskListItem checked={node.attrs.checked === true} key={key}>{children}</MessageTaskListItem>;
    case "codeBlock": case "code_block": return <div className="sand-user-message-block" data-block-kind="code" key={key}><AssistantCodeBlock code={richTextNodeText(node)} complete language={typeof node.attrs.language === "string" ? node.attrs.language : ""} isStreaming={false} /></div>;
    case "hardBreak": return <br key={key} />;
    case "horizontalRule": return <hr key={key} />;
    case "mention": case "workflowReference": case "contextReference": case "prReference": return <MessageContextReference attrs={contextReferenceMetadataFromNode(node.type as ContextReferenceNodeType, node.attrs)} key={key} />;
    case "table": return <div className="sand-user-message-block" key={key}><MessageMarkdownTable><tbody>{children}</tbody></MessageMarkdownTable></div>;
    case "tableRow": return <tr key={key}>{children}</tr>;
    case "tableHeader": case "tableCell": {
      const span = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 1 && value <= 100 ? value : undefined;
      const alignment = node.attrs.textAlign;
      return <MessageMarkdownTableCell header={node.type === "tableHeader"} colSpan={span(node.attrs.colspan)} rowSpan={span(node.attrs.rowspan)} key={key} align={alignment === "left" || alignment === "center" || alignment === "right" ? alignment : undefined} numericText={richTextNodeText(node)}>{children}</MessageMarkdownTableCell>;
    }
    default: return <Fragment key={key}>{children}</Fragment>;
  }
}

export const UserMessageContent = memo(function UserMessageContent({ text, richText, expanded = false, onExpandedChange = () => {} }: { text: string; richText?: string; expanded?: boolean; onExpandedChange?(expanded: boolean): void }) {
  const content = useMemo(() => {
    const document = readUserMessageRichText(richText);
    const projection = document == null ? null : userMessageMarkdownProjection(document);
    if (document != null && projection == null) return <div className="sand-message-prose sand-user-message-markdown" data-markdown-text-tone="user-message">{renderRichTextNode(document, "rich-text-document")}</div>;
    const atoms = projection == null ? undefined : new Map([...projection.atoms].map(([token, node]) => [token, renderRichTextNode(node, token)]));
    const atomText = projection == null ? undefined : new Map([...projection.atoms].map(([token, node]) => [token, richTextNodeText(node)]));
    const parts = messageMarkdownParts(projection?.text ?? text);
    return <MessageInlineContext.Provider value={{ atoms, atomText }}><div className="sand-message-prose sand-user-message-markdown" data-markdown-text-tone="user-message">
      {parts.map((part, index) => part.kind === "prose"
        ? <Fragment key={`prose-${index}`}>{part.blocks.map((block, blockIndex) => <AssistantTextBlock block={block} key={`text-${blockIndex}`} />)}</Fragment>
        : part.kind === "code" ? <div className="sand-user-message-block" data-block-kind="code" key={`code-${index}`}><AssistantCodeBlock code={restoreInlineAtomText(part.code, atomText)} complete={part.complete} isStreaming={false} language={part.language} /></div>
          : <div className="sand-user-message-block" key={`table-${index}`}><AssistantTextBlock block={part.block} /></div>)}
    </div></MessageInlineContext.Provider>;
  }, [text, richText]);
  return <CollapsibleUserMessage expanded={expanded} onExpandedChange={onExpandedChange}>{content}</CollapsibleUserMessage>;
});

export const AssistantMessageContent = memo(function AssistantMessageContent({ text: rawText, responseMetadata, images, channel, isSourceTrusted, isStreaming = false, showStreamingIndicator = true, messageId, intelligentUiScope, onSubmitIntelligentUi, genUiSurface, onOpenGenUiArtifact, onGenUiAction }: {
  text: string; responseMetadata?: InferenceResponseMetadata; images?: readonly SendMessageTextImage[]; channel?: string | null; isSourceTrusted?: boolean; isStreaming?: boolean; showStreamingIndicator?: boolean;
  messageId?: string; intelligentUiScope?: Omit<IntelligentUiStateScope, "blockId">;
  onSubmitIntelligentUi?: ConversationTranscriptActions["onSubmitIntelligentUi"];
  genUiSurface?: GenUiSurface;
  onOpenGenUiArtifact?: ConversationTranscriptActions["onOpenGenUiArtifact"];
  onGenUiAction?: ConversationTranscriptActions["onGenUiAction"];
}) {
  const streamState = useContext(TranscriptStreamContext);
  const uiConversation = useContext(IntelligentUiConversationContext);
  const openExternal = useContext(MessageLinkContext);
  const paused = streamState !== "responding", unavailable = streamState === "unavailable";
  const text = responseTextForDisplay(rawText, isStreaming);
  const parts = useMemo(() => messageMarkdownParts(text, { isStreaming }), [text, isStreaming]);
  // Codex renders web/document/tool search activity above the answer, never inside the sources list.
  const activityRows = useMemo(() => responseActivityRows(responseMetadata), [responseMetadata]);
  const uiScope = intelligentUiScope ?? (messageId && uiConversation.accountKey && uiConversation.conversationId
    ? { accountKey: uiConversation.accountKey, conversationId: uiConversation.conversationId, messageId } : undefined);
  const submitUi = uiConversation.readOnly ? undefined : onSubmitIntelligentUi ?? uiConversation.onSubmit;
  const renderIntelligentUi = (source: string, partIndex: number, streaming: boolean) => {
    const ordinal = parts.slice(0, partIndex).filter(part => part.kind === "code" && part.language === INTELLIGENT_UI_LANGUAGE).length;
    const scope = uiScope ? { ...uiScope, blockId: `praxa-ui-${ordinal}` } : undefined;
    return <IntelligentUiBlock source={source} streaming={streaming} stateScope={scope}
      onSubmit={scope && submitUi ? snapshot => submitUi(snapshot, scope) : undefined}
      submitDisabled={uiConversation.readOnly || isStreaming} />;
  };
  return <StreamingMessageReveal isStreaming={isStreaming} parts={parts}><div aria-busy={isStreaming || undefined} className="sand-message-prose sand-assistant-message-parts" data-source-trusted={isSourceTrusted || undefined} data-streaming={isStreaming || undefined}>
    {activityRows.length === 0 ? null : <div aria-label="Response activity" className="sand-activity-rows" role="list">{activityRows.map(row => <TranscriptWebSearchRow key={row.id} row={row} />)}</div>}
    {genUiSurface ? <IntelligentUiNative surface={genUiSurface}
      stateScope={uiScope ? { ...uiScope, blockId: `native:${genUiSurface.surfaceId}` } : undefined}
      onOpenExternal={openExternal ? url => { void openExternal(url); } : undefined}
      onOpenArtifact={onOpenGenUiArtifact ?? uiConversation.onOpenArtifact}
      onAction={uiConversation.readOnly ? undefined : onGenUiAction ?? uiConversation.onAction} /> : isStreaming && text.length === 0
      ? <div className="sand-assistant-prose-bubble"><StreamingMessage state={streamState} /></div>
      : parts.map((part, index) => part.kind === "prose"
        ? <div className="sand-assistant-prose-bubble" key={`prose-${index}`}><div className="sand-message-prose">{part.blocks.map((block, blockIndex) => <AssistantTextBlock block={block} isStreaming={isStreaming} key={`text-${blockIndex}`} />)}</div></div>
        : <div className="sand-assistant-message-block" data-block-kind={part.kind} key={`${part.kind}-${index}`}><div className="sand-message-prose">{part.kind === "code"
          ? part.language === INTELLIGENT_UI_LANGUAGE
            ? renderIntelligentUi(part.code, index, isStreaming && !part.complete)
            : <AssistantCodeBlock code={part.code} complete={part.complete} isStreaming={isStreaming && !part.complete} language={part.language} />
          : <AssistantTextBlock block={part.block} isStreaming={isStreaming} />}</div></div>)}
    {images == null || images.length === 0 ? null : <div className="sand-assistant-message-block" data-block-kind="images"><SendMessageTextImages images={images} /></div>}
    <ResponseSources metadata={responseMetadata} />
    {showStreamingIndicator && isStreaming && text.length > 0 ? <span aria-label={unavailable ? "Response paused; chat updates unavailable" : paused ? "Response paused while reconnecting" : "Response is streaming"} className="sand-response-streaming" data-paused={paused || undefined}><span aria-hidden="true">{paused ? <CursorIcon name={unavailable ? "info" : "refresh"} size={12} /> : <PraxaThinkingOrb size={10} />}</span><AgentActivityLabel active={!paused}>{unavailable ? "Updates unavailable" : paused ? "Response paused" : "Responding…"}</AgentActivityLabel></span> : null}
    {channel == null ? null : <span className="sand-channel-tag" title={`Sent to ${channel}`}>{channel}</span>}
  </div></StreamingMessageReveal>;
});

export const TranscriptToolCallRow = memo(function TranscriptToolCallRow({ entry, expanded: settledExpanded, liveCollapsed = false, onToggle, terminalOutcome, isActive = false, isLive = isActive }: { entry: TranscriptToolCall; expanded: boolean; liveCollapsed?: boolean; onToggle: (id: string, trigger?: HTMLButtonElement, live?: boolean) => void; terminalOutcome?: TranscriptTerminalOutcome | null; isActive?: boolean; isLive?: boolean }) {
  const { detailsId, toggleRef, detailsRef } = useActivityDisclosure("sand-conversation-tool-detail");
  const onOpenSubagent = useContext(SubagentNavigationContext);
  const activity = toolActivityPresentation(entry, terminalOutcome);
  const preview = toolActivityPreview(entry, activity);
  const presentation = transcriptToolPresentation({ name: entry.name, status: activity.state,
    display: entry.activity, toolResult: entry.toolResult });
  const live = isLive && terminalOutcome == null && activity.active && (entry.status === "pending" || entry.status === "running");
  const animating = isActive && live;
  const expanded = live ? !liveCollapsed : settledExpanded;
  const failed = activity.state === "failed";
  const iconClassName = failed ? "sand-outline-item__icon sand-pmgbkh" : "sand-outline-item__icon";
  const summary = preview && preview.replace(/[.!]$/, "").toLowerCase() !== activity.label.toLowerCase() ? preview : "";
  const hasDisplayDetails = !!presentation.command || !!presentation.detail || (presentation.targets?.length ?? 0) > 1;
  const showCommandDetails = !!presentation.command && (entry.toolResult?.kind !== "shell" || !entry.toolResult.command);
  const hasSupplementalDetails = !!presentation.detail || (presentation.targets?.length ?? 0) > 1 || showCommandDetails;
  const hasDetails = summary.length > 0 || entry.toolResult != null || hasDisplayDetails;
  const showStatus = activity.attention || activity.state === "stopped" || activity.state === "device" || activity.state === "provider";
  if (entry.subagent) return <TranscriptSubagentActivity entry={{ ...entry, subagent: entry.subagent }} onOpen={onOpenSubagent} />;
  return (
    <div className="sand-outline-item" data-kind="tool-call" data-tool-kind={presentation.kind} data-status={entry.status} data-activity={activity.state} data-attention={activity.attention || undefined} role="listitem">
      <ActivityDisclosureHeader accessory={showStatus ? <span className="sand-outline-item__status" data-state={activity.state}>{activity.label}</span> : undefined} className="sand-outline-item__row" detailsId={detailsId} expanded={expanded} hasDetails={hasDetails} label={`${[presentation.label, presentation.target, activity.label].filter(Boolean).join(": ")}, ${expanded ? "hide" : "show"} details`} onToggle={trigger => onToggle(entry.id, trigger, live)} toggleRef={toggleRef}>
        <span aria-hidden="true" className={iconClassName} data-failed={failed || undefined}><TranscriptToolActivityIcon kind={presentation.kind} failed={failed} /></span>
        <TranscriptToolActivitySummary presentation={presentation} active={animating} />
      </ActivityDisclosureHeader>
      {hasDetails ? (
        <ActivityDisclosureBody detailsId={detailsId} detailsRef={detailsRef} visible={expanded}>
          {hasSupplementalDetails ? <div className="sand-tool-activity__details">
            {showCommandDetails ? <pre aria-label="Command" tabIndex={0}>$ {presentation.command}</pre> : null}
            {presentation.detail ? <pre aria-label="Activity details" tabIndex={0}>{presentation.detail}</pre> : null}
            {(presentation.targets?.length ?? 0) > 1 ? <pre aria-label="Files" tabIndex={0}>{presentation.targets!.join("\n")}</pre> : null}
          </div> : null}
          {summary.length === 0 ? null : (
            <div className="sand-outline-item__detail-section">
              <pre aria-label={`${presentation.label} details`} className="sand-outline-item__detail-text" tabIndex={0}>{summary}</pre>
            </div>
          )}
          {entry.toolResult == null ? null : <ToolResultCard expanded snapshot={entry.toolResult} />}
        </ActivityDisclosureBody>
      ) : null}
    </div>
  );
});

function isPendingOrdinaryFileRead(entry: ConversationTranscriptEntry, terminalOutcomes: ReturnType<typeof transcriptTerminalOutcomes>): boolean {
  if (entry.kind !== "tool-call") return false;
  const activity = toolActivityPresentation(entry, transcriptTerminalOutcome(entry, terminalOutcomes));
  if (activity.state !== "pending" && activity.state !== "running") return false;
  const presentation = transcriptToolPresentation({ name: entry.name, status: activity.state, display: entry.activity, toolResult: entry.toolResult });
  // Codex zS withholds ordinary file reads until completion. Task/integration
  // reads retain their own visible live actions; no outcome is inferred here.
  return presentation.kind === "read" && /^Reading(?: files?)?$/.test(presentation.label);
}

export const TranscriptThinkingRow = memo(function TranscriptThinkingRow({ entry, expanded, onToggle, isActive = false, isPaused = false }: { entry: TranscriptThinking; expanded: boolean; onToggle: (id: string, trigger?: HTMLButtonElement) => void; isActive?: boolean; isPaused?: boolean }) {
  const { detailsId, toggleRef, detailsRef } = useActivityDisclosure("sand-conversation-thinking-detail");
  const body = useMemo(() => thinkingBodyText(entry.text, isActive), [entry.text, isActive]);
  const hasContent = body.trim().length > 0;
  const hasDetails = !isActive && hasContent;
  const showBody = hasContent && (isActive ? !isPaused : expanded);
  const animating = isActive && !isPaused;
  const [orbVisible, setOrbVisible] = useState(isActive);
  const [orbLeaving, setOrbLeaving] = useState(false);
  useLayoutEffect(() => {
    // Pausing retains the orb; only settled work starts its exit.
    if (isActive) { setOrbVisible(true); setOrbLeaving(false); return; }
    if (!orbVisible) return;
    setOrbLeaving(true);
    const timeout = window.setTimeout(() => { setOrbVisible(false); setOrbLeaving(false); }, DARK_THINKING_EXIT_MS);
    return () => window.clearTimeout(timeout);
  }, [isActive, orbVisible]);
  const duration = activityDuration(entry.durationMs);
  // The Praxa orb leads the row; the label keeps Codex's shimmer cadence and the disclosure chevron.
  const label = isActive ? "Thinking" : duration == null ? "Thought" : `Thought for ${duration}`;
  return (
    <div className="sand-outline-item sand-thinking-row" data-kind="thinking" data-paused={isActive && isPaused || undefined} data-status={isActive ? "pending" : "completed"} role="listitem">
      <ActivityDisclosureHeader className="sand-outline-item__row" detailsId={detailsId} expanded={expanded} hasDetails={hasDetails} label={`${label}, ${expanded ? "hide" : "show"} reasoning summary`} onToggle={trigger => onToggle(entry.id, trigger)} toggleRef={toggleRef}>
        {orbVisible ? <span aria-hidden="true" className="sand-outline-item__icon sand-2lah0s" style={MAIN_CHAT_ORB_SLOT_STYLE}><PraxaThinkingOrb size={16} scale={1} origin={entry.timestampMs > 0 ? entry.timestampMs : undefined} leaving={orbLeaving} paused={isPaused} /></span> : null}
        <AgentActivityLabel active={animating} className="sand-outline-item__label sand-thinking-row__label" data-thinking={isActive || undefined}>{label}</AgentActivityLabel>
      </ActivityDisclosureHeader>
      {hasContent ? <ActivityDisclosureBody detailsId={detailsId} detailsRef={detailsRef} retainWhenHidden={false} visible={showBody}><div className="sand-thinking-row__viewport" data-streaming={isActive || undefined} aria-label="Reasoning summary" tabIndex={0}><div className="sand-thinking-row__content sand-outline-item__thinking-text"><AssistantMessageContent text={body} isStreaming={isActive} showStreamingIndicator={false} /></div></div></ActivityDisclosureBody> : null}
    </div>
  );
});

export function ConversationTranscript({ conversationKey = "default", onViewportChange, onViewCommitted, intelligentUiAccountKey, onSubmitIntelligentUi, onOpenGenUiArtifact, onGenUiAction, referenceAgentId, messageAgents = [], renderMessageAuthor, entries: sourceEntries, hasOlder = false, isLoadingOlder = false, loadOlder, isAgentRunning = false, isAgentSettled = false, renderComputerHandoff, isTransportDown = false, isVisible = true, isReadOnly = false, onCancelQueuedSend, onCopyMessage, messageEditing, onOpenFileCitation, onOpenExternal, renderContextReference, resolveContextReferenceNavigation, onDeleteFailedSend, onReply, onStartThread, renderMessageReactionActions, renderMessageReactionPills, resolveTranscriptCardInteractions, onResendFailedSend, resolveAttachmentMedia, readAttachmentBytes, downloadAttachment, attachmentActionsForMessage, resolveReplyPreview, isReplyTargetInScope, onOpenReply, onOpenAutomation, onOpenSubagent, onReviewApproval, onRetryConnection, onOpenConnectionComputer, connectionNoticePresentation, readConnectionFailure, isConnectionReadPending = false, isReadReconnecting = false, footer, localToolPermissionStore, resolveLocalToolPermission, transcriptCards, urlCards, threadRootId = null, transcriptHandleRef, viewportInsets }: { viewportInsets?: { readonly top: number; readonly bottom: number }; entries: readonly ConversationTranscriptEntry[]; isAgentRunning?: boolean; isReadOnly?: boolean; renderComputerHandoff?(entry: TranscriptComputerHandoff): ReactNode; resolveAttachmentMedia?: (source: string) => Promise<AttachmentMedia | null>; readAttachmentBytes?: (path: string, maxBytes: number) => Promise<AttachmentBytesResult | null>; downloadAttachment?: (path: string, suggestedName?: string) => Promise<boolean>; resolveReplyPreview?(targetId: string): TranscriptReplyPreview | null; isReplyTargetInScope?(targetId: string): boolean; localToolPermissionStore?: LocalToolPermissionStore; resolveLocalToolPermission?(input: ResolveLocalToolPermissionInput): Promise<unknown>; transcriptCards?: TranscriptCardRootMountContract; resolveTranscriptCardInteractions?: TranscriptCardInteractionContext; urlCards?: UrlCardProvider | null; threadRootId?: string | null; transcriptHandleRef?: { current: FindInChatTranscriptHandle | null } } & ConversationTranscriptActions) {
  const terminalOutcomes = useMemo(() => transcriptTerminalOutcomes(sourceEntries), [sourceEntries]);
  const entries = useMemo(() => sourceEntries.map((entry): ConversationTranscriptEntry => {
    // Reported lifecycle ends composition without creating an outcome or resolving tools.
    if (!isAgentSettled && transcriptTerminalOutcome(entry, terminalOutcomes) == null) return entry;
    if (entry.kind === "message" && entry.role === "assistant" && (entry.isStreaming === true || entry.sendMessageText?.streaming === true)) {
      return { ...entry, isStreaming: false,
        ...(entry.sendMessageText == null ? {} : { sendMessageText: { ...entry.sendMessageText, streaming: false } }) };
    }
    if (entry.kind === "send-message" && entry.message.type === "text" && entry.streaming === true) return { ...entry, streaming: false };
    return entry;
  }), [sourceEntries, terminalOutcomes, isAgentSettled]);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const [minimapHost, setMinimapHost] = useState<HTMLElement | null>(null);
  const bindViewport = useCallback((viewport: HTMLDivElement | null) => {
    setMinimapHost(viewport?.parentElement ?? null);
    const previous = transcriptRef.current;
    transcriptRef.current = viewport;
    onViewportChange?.(viewport, previous);
  }, [onViewportChange]);
  const followLatestRef = useRef(true);
  const toolDisclosures = useActivityDisclosurePreferences(conversationKey);
  const groupDisclosures = useActivityDisclosurePreferences(conversationKey);
  const toolGroups = useMemo(() => transcriptToolGroups(entries, terminalOutcomes), [entries, terminalOutcomes]);
  const groupsByEntryId = useMemo(() => new Map(toolGroups.flatMap(group => group.items.map(item => [item.entry.id, group] as const))), [toolGroups]);
  const pendingGroupNavigation = useRef<{ owner: string; entryId: string } | null>(null);
  const [expandedUserMessages, setExpandedUserMessages] = useState<ReadonlySet<string>>(() => new Set());
  useLayoutEffect(() => { setExpandedUserMessages(new Set()); }, [conversationKey]);
  const [editSession, setEditSession] = useState<{
    readonly ownerKey: string;
    readonly entry: TranscriptMessage;
  } | null>(null);
  const editedEntry = editSession == null ? undefined : entries.find(entry => entry.id === editSession.entry.id);
  const currentEditSession = editSession != null && messageEditing?.ownerKey === editSession.ownerKey
    && !isReadOnly && !isTransportDown && !isAgentRunning && isVisible
    && editedEntry?.kind === "message" && editedEntry.role === "user"
    && editedEntry.text === editSession.entry.text && editedEntry.richText === editSession.entry.richText
    ? editSession : null;
  const editSessionRef = useRef(currentEditSession);
  editSessionRef.current = currentEditSession;
  const editFocusRef = useRef<{ ownerKey: string; entryId: string } | null>(null);
  useLayoutEffect(() => {
    if (editSession != null && currentEditSession == null) setEditSession(null);
    if (editSession != null) return;
    const focus = editFocusRef.current;
    editFocusRef.current = null;
    const transcript = transcriptRef.current;
    if (focus == null || focus.ownerKey !== messageEditing?.ownerKey || !isVisible
      || !transcript?.isConnected || transcript.closest("[hidden], [inert]")) return;
    const row = [...transcript.querySelectorAll<HTMLElement>("[data-entry-id]")].find(element => element.dataset.entryId === focus.entryId);
    const trigger = row?.querySelector<HTMLButtonElement>('button[aria-label="Edit message"]');
    (trigger ?? transcript).focus({ preventScroll: true });
  }, [currentEditSession, editSession, isVisible, messageEditing?.ownerKey]);
  const viewportTopInset = viewportInsets?.top ?? 0;
  const viewportBottomInset = viewportInsets?.bottom ?? 0;
  const ordinaryKeyboardWidgetEntryId = useMemo(() => transcriptKeyboardWidgetEntryId(entries), [entries]);
  const keyboardWidgetEntryId = currentEditSession?.entry.id ?? ordinaryKeyboardWidgetEntryId;
  const windowEntries = useMemo(() => entries.flatMap((entry, index) =>
    isHiddenTranscriptUserMessage(entry) || entry.kind === "local-tool-permission"
      || (groupsByEntryId.has(entry.id) ? groupsByEntryId.get(entry.id)!.representativeId !== entry.id : isPendingOrdinaryFileRead(entry, terminalOutcomes))
      || (entry.kind === "send-message" && transcriptCards == null)
      || (entry.kind === "computer-handoff" && renderComputerHandoff == null)
      ? [] : [{ entry, index }]), [entries, terminalOutcomes, groupsByEntryId, transcriptCards, renderComputerHandoff]);
  const visiblePositions = useMemo(() => new Map(windowEntries.map(({ entry }, index) =>
    [entry.id, { index, previous: windowEntries[index - 1]?.entry }])), [windowEntries]);
  const transcriptWindow = useTranscriptWindow({
    conversationKey, entries: windowEntries, viewportRef: transcriptRef,
    followLatestRef, topInset: viewportTopInset, bottomInset: viewportBottomInset,
    isAgentRunning, keyboardWidgetEntryId,
  });
  const scrollToEntryRef = useRef(transcriptWindow.scrollToEntry);
  scrollToEntryRef.current = (entryId: string, options?: { readonly align?: "center" | "start" }) => {
    if (entries.some(entry => entry.id === entryId && entry.kind === "message" && entry.role === "user")) {
      setExpandedUserMessages(current => current.has(entryId) ? current : new Set([...current, entryId]));
    }
    const group = groupsByEntryId.get(entryId);
    if (entries.some(entry => entry.id === entryId && entry.kind === "tool-call")) toolDisclosures.open(entryId);
    if (group) {
      groupDisclosures.open(group.id);
      const item = group.items.find(item => item.entry.id === entryId);
      pendingGroupNavigation.current = item && isVisibleTranscriptToolGroupItem(item) ? { owner: conversationKey, entryId } : null;
    }
    return transcriptWindow.scrollToEntry(group?.representativeId ?? entryId, options);
  };
  useLayoutEffect(() => {
    const requested = pendingGroupNavigation.current;
    if (!requested) return;
    if (requested.owner !== conversationKey) { pendingGroupNavigation.current = null; return; }
    const row = [...(transcriptRef.current?.querySelectorAll<HTMLElement>("[data-tool-entry-id]") ?? [])]
      .find(node => node.dataset.toolEntryId === requested.entryId);
    const scroller = row?.closest<HTMLElement>(".sand-tool-group__items");
    if (!row || !scroller) return;
    const bounds = scroller.getBoundingClientRect(), target = row.getBoundingClientRect();
    if (target.top < bounds.top) scroller.scrollTop += target.top - bounds.top;
    else if (target.bottom > bounds.bottom) scroller.scrollTop += target.bottom - bounds.bottom;
    pendingGroupNavigation.current = null;
  });
  const arrivalRef = useRef({ conversationKey, openedAt: Date.now(), seen: new Set<string>(), initialized: false });
  // Observe arrivals after commit: history loads and optimistic-to-durable echoes
  // must not replay the send animation, including when switching conversations.
  useLayoutEffect(() => {
    const transcript = transcriptRef.current;
    let arrival = arrivalRef.current;
    if (arrival.conversationKey !== conversationKey) {
      arrival = arrivalRef.current = { conversationKey, openedAt: Date.now(), seen: new Set<string>(), initialized: false };
    }
    const enteringIds = new Set<string>();
    for (const entry of entries) {
      if (entry.kind !== "message" && !(entry.kind === "send-message" && entry.message.type === "text")) continue;
      const identity = entry.kind === "message" ? entry.clientNonce ?? entry.id : entry.id;
      if (arrival.initialized && !arrival.seen.has(identity) && (entry.timestampMs ?? 0) >= arrival.openedAt) {
        enteringIds.add(entry.id);
      }
      arrival.seen.add(identity);
    }
    if (enteringIds.size > 0) {
      for (const row of transcript?.querySelectorAll<HTMLElement>(".sand-message-row") ?? []) {
        if (row.dataset.entryId != null && enteringIds.has(row.dataset.entryId)) row.setAttribute("data-message-enter", "true");
      }
    }
    arrival.initialized = true;
  }, [conversationKey, entries]);
  const olderLoadInFlightRef = useRef(false);
  const viewCommitListenersRef = useRef(new Set<() => void>());
  const handleRef = useRef<FindInChatTranscriptHandle | null>(null);
  if (handleRef.current == null) {
    handleRef.current = {
      scrollToEntryWithoutHighlight(entryId) {
        return scrollToEntryRef.current(entryId);
      },
      subscribeViewCommits(listener) {
        viewCommitListenersRef.current.add(listener);
        return () => viewCommitListenersRef.current.delete(listener);
      }
    };
  }
  const transcriptHandle = handleRef.current;
  useLayoutEffect(() => {
    if (transcriptHandleRef == null) return;
    transcriptHandleRef.current = transcriptHandle;
    return () => {
      if (transcriptHandleRef.current === transcriptHandle) transcriptHandleRef.current = null;
      viewCommitListenersRef.current.clear();
    };
  }, [transcriptHandle, transcriptHandleRef]);
  useLayoutEffect(() => {
    if (transcriptRef.current != null) onViewCommitted?.(transcriptRef.current, entries);
    if (transcriptHandleRef == null) return;
    for (const listener of [...viewCommitListenersRef.current]) listener();
  });
  useEffect(() => {
    const transcript = transcriptRef.current;
    if (transcript == null || !hasOlder || loadOlder == null) return;
    let active = true;
    const maybeLoadOlder = () => {
      if (!active || isLoadingOlder || olderLoadInFlightRef.current || transcript.scrollTop > 600) return;
      olderLoadInFlightRef.current = true;
      let result: void | Promise<void>;
      try {
        result = loadOlder();
      } catch {
        olderLoadInFlightRef.current = false;
        return;
      }
      void Promise.resolve(result).catch(() => undefined).finally(() => {
        if (active) olderLoadInFlightRef.current = false;
      });
    };
    transcript.addEventListener("scroll", maybeLoadOlder, { passive: true });
    maybeLoadOlder();
    return () => {
      active = false;
      transcript.removeEventListener("scroll", maybeLoadOlder);
      olderLoadInFlightRef.current = false;
    };
  }, [hasOlder, isLoadingOlder, loadOlder]);
  const [expandedThinking, setExpandedThinking] = useState<ReadonlySet<string>>(() => new Set());
  const anchorDisclosure = useActivityDisclosureAnchor(transcriptRef);
  const toggleToolCall = useCallback((id: string, trigger?: HTMLButtonElement, live = false) => {
    if (trigger) { anchorDisclosure(trigger); followLatestRef.current = false; }
    toolDisclosures.toggle(id, live);
  }, [anchorDisclosure, toolDisclosures.toggle]);
  const toggleToolGroup = useCallback((id: string, trigger: HTMLButtonElement) => {
    anchorDisclosure(trigger); followLatestRef.current = false;
    groupDisclosures.toggle(id);
  }, [anchorDisclosure, groupDisclosures.toggle]);
  const toggleThinking = useCallback((id: string, trigger?: HTMLButtonElement) => {
    if (trigger) { anchorDisclosure(trigger); followLatestRef.current = false; }
    setExpandedThinking((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, [anchorDisclosure]);
  const transcriptAdjacency = useMemo(() => projectTranscriptAdjacency(entries, {
    entryHasThreadChip: resolveTranscriptCardInteractions == null
      ? undefined
      : (entry) => resolveTranscriptCardInteractions.getThreadSummary(entry.id) != null,
  }), [entries, resolveTranscriptCardInteractions]);
  const entriesById = useMemo(() => {
    const indexed = new Map<string, ConversationTranscriptEntry>();
    for (const entry of entries) if (!indexed.has(entry.id)) indexed.set(entry.id, entry);
    return indexed;
  }, [entries]);
  // Codex collapses each finished turn's reasoning and tool rows behind a "Worked for" divider.
  const turnActivity = useMemo(() => projectTurnActivity(entries, { isAgentRunning: isAgentRunning && !isAgentSettled, terminalOutcomes }), [entries, isAgentRunning, isAgentSettled, terminalOutcomes]);
  const [expandedTurns, setExpandedTurns] = useState<ReadonlySet<string>>(() => new Set());
  const turnActivityRows = useMemo(() => {
    const byEntry = new Map<string, TurnActivity>();
    const firstRendered = new Map<string, string>();
    const lastRendered = new Map<string, string>();
    for (const turn of turnActivity.values()) for (const id of turn.activityIds) byEntry.set(id, turn);
    for (const { entry } of windowEntries) {
      const turn = byEntry.get(entry.id);
      if (turn == null) continue;
      if (!firstRendered.has(turn.turnId)) firstRendered.set(turn.turnId, entry.id);
      lastRendered.set(turn.turnId, entry.id);
    }
    return { byEntry, firstRendered, lastRendered };
  }, [turnActivity, windowEntries]);
  const toggleTurn = useCallback((turnId: string) => {
    followLatestRef.current = false;
    setExpandedTurns(current => { const next = new Set(current); if (next.has(turnId)) next.delete(turnId); else next.add(turnId); return next; });
  }, []);
  const renderTurnActivity = (entry: ConversationTranscriptEntry, rendered: ReactNode): ReactNode => {
    const turn = entry.kind === "thinking" || entry.kind === "tool-call" ? turnActivityRows.byEntry.get(entry.id) : undefined;
    if (turn == null) return rendered;
    const collapsed = turn.collapsible && !expandedTurns.has(turn.turnId);
    const controlsId = `sand-turn-activity-${encodeURIComponent(turn.turnId)}`;
    return <>
      <div className="sand-turn-activity" data-collapsed={collapsed || undefined} hidden={collapsed || undefined} inert={collapsed || undefined} id={turnActivityRows.firstRendered.get(turn.turnId) === entry.id ? controlsId : undefined}>{rendered}</div>
      {turn.collapsible && turnActivityRows.lastRendered.get(turn.turnId) === entry.id ? <TurnActivityDisclosure controlsId={controlsId} expanded={!collapsed} onToggle={() => toggleTurn(turn.turnId)} workedForMs={turn.workedForMs} /> : null}
    </>;
  };
  const lastOutgoingId = useMemo(() => entries.findLast((entry) => entry.kind === "message" && entry.role === "user" && !isHiddenTranscriptUserMessage(entry))?.id, [entries]);
  const currentActivity = useMemo(() => conversationActivity(entries, isAgentRunning && !isAgentSettled, isTransportDown || isReadReconnecting, terminalOutcomes), [entries, isAgentRunning, isAgentSettled, isTransportDown, isReadReconnecting, terminalOutcomes]);
  const connectionFailures = useMemo(() => [...(readConnectionFailure ? [readConnectionFailure] : []), ...entries.flatMap(entry => entry.kind === "notice" && entry.connectionFailure ? [entry.connectionFailure] : [])], [entries, readConnectionFailure]);
  const hasConnectionFailure = connectionFailures.length > 0 || isReadReconnecting;
  const connectionStateForEntry = (entry: ConversationTranscriptEntry) => chatConnectionState(connectionFailures, "nativeAgentId" in entry ? entry.nativeAgentId : undefined)
    ?? (isReadReconnecting ? "reconnecting" : undefined);
  const toolPrompt = useMemo(() => {
    const index = entries.findLastIndex(entry => entry.kind === "message" && entry.role === "user");
    const prompt = entries[index];
    return { index, ...projectNativeTranscriptIdentity(prompt?.kind === "message"
      ? { nativeAgentId: prompt.nativeAgentId, nativeSubmissionId: prompt.nativeSubmissionId } : {}) };
  }, [entries]);
  const unfinishedThinkingId = useMemo(() => {
    if (!isTransportDown && !hasConnectionFailure) return currentActivity.thinkingId;
    // Retain the last unfinished native reasoning row during an interrupted observation.
    // A connection notice cannot turn it into a completed "Thought" row.
    return entries.findLast((entry, index) => entry.kind === "thinking" && hasUnfinishedThinkingStream(entry)
      && index > toolPrompt.index && transcriptTerminalOutcome(entry, terminalOutcomes) == null
      && (toolPrompt.nativeSubmissionId == null || entry.nativeSubmissionId === toolPrompt.nativeSubmissionId
        && entry.nativeAgentId === toolPrompt.nativeAgentId))?.id
      ?? conversationActivity(entries, isAgentRunning && !isAgentSettled, false, terminalOutcomes).thinkingId;
  }, [hasConnectionFailure, currentActivity, entries, isAgentRunning, isAgentSettled, isTransportDown, terminalOutcomes, toolPrompt]);
  const activityTarget = currentActivity.targetEntryId == null ? null : entriesById.get(currentActivity.targetEntryId);
  const pendingFileRead = currentActivity.phase === "tool" && activityTarget != null && !groupsByEntryId.has(activityTarget.id) && isPendingOrdinaryFileRead(activityTarget, terminalOutcomes);
  const showActivityStatus = isVisible && !isReadOnly && (pendingFileRead || !["idle", "thinking", "responding", "tool"].includes(currentActivity.phase))
    && !(hasConnectionFailure && ["working", "reconnecting"].includes(currentActivity.phase))
    && !(footer != null && currentActivity.phase === "reconnecting")
    && !(isConnectionReadPending && entries.length === 0 && currentActivity.phase === "working");
  const reviewsSavedApproval = currentActivity.phase === "approval" && activityTarget?.kind === "tool-call" && onReviewApproval != null;
  const goToActivity = () => {
    const target = currentActivity.targetEntryId;
    if (target == null) return;
    if (reviewsSavedApproval) { onReviewApproval?.(); return; }
    if (entriesById.get(target)?.kind === "tool-call") toolDisclosures.open(target);
    scrollToEntryRef.current(target);
  };
  const isLiveTool = (entry: TranscriptToolCall, index: number) => isVisible && isAgentRunning && !isAgentSettled
    && index > toolPrompt.index && transcriptTerminalOutcome(entry, terminalOutcomes) == null
    && (toolPrompt.nativeSubmissionId == null || entry.nativeSubmissionId === toolPrompt.nativeSubmissionId
      && entry.nativeAgentId === toolPrompt.nativeAgentId);
  const isActiveTool = (entry: TranscriptToolCall, index: number) => isLiveTool(entry, index)
    && !isTransportDown && connectionStateForEntry(entry) == null;
  const renderTool = (entry: TranscriptToolCall, index: number) => <TranscriptToolCallRow entry={entry}
    expanded={toolDisclosures.settledExpanded(entry.id)} liveCollapsed={toolDisclosures.liveCollapsed(entry.id)}
    isLive={isLiveTool(entry, index)} isActive={isActiveTool(entry, index)} key={entry.id}
    onToggle={toggleToolCall} terminalOutcome={transcriptTerminalOutcome(entry, terminalOutcomes)} />;
  return (
    <MessageContentProviders referenceAgentId={referenceAgentId} renderContextReference={renderContextReference} onOpenExternal={onOpenExternal}>
    <SubagentNavigationContext.Provider value={onOpenSubagent}>
    <FileCitationActionContext.Provider value={onOpenFileCitation}>
    <TranscriptStreamContext.Provider value={currentActivity.phase === "reconnecting" ? "reconnecting" : "responding"}>
    <IntelligentUiConversationContext.Provider value={{ accountKey: intelligentUiAccountKey, conversationId: referenceAgentId, readOnly: isReadOnly, onSubmit: onSubmitIntelligentUi, onOpenArtifact: onOpenGenUiArtifact, onAction: onGenUiAction }}>
    <div aria-label="Conversation transcript" aria-live="off" className="sand-virtual-transcript" data-praxa-transcript-owner={onViewportChange == null ? undefined : "main"} onFocusCapture={transcriptWindow.scheduleWindowUpdate} onBlurCapture={transcriptWindow.scheduleWindowUpdate} onInputCapture={(event) => transcriptWindow.onInput(event.target)} onScroll={transcriptWindow.onScroll} ref={bindViewport} role="log" tabIndex={0}>
      <div aria-label="Messages" className="sand-transcript-window" data-windowed={transcriptWindow.windowed || undefined} ref={transcriptWindow.contentRef} role="list" style={transcriptWindow.windowed ? { height: transcriptWindow.totalSize } : undefined}>
      {transcriptWindow.rows.map(({ id, index, start }) => {
        const entry = entries[index]!;
        const terminalOutcome = transcriptTerminalOutcome(entry, terminalOutcomes);
        const renderEntry = () => {
          if ((currentActivity.hideEmptyResponses || terminalOutcome != null) && isEmptyStreamingResponse(entry, terminalOutcomes)) return null;
          if (entry.kind === "time-separator") return <div className="sand-transcript-time-separator" key={entry.id} role="separator">{entry.label}</div>;
          if (entry.kind === "unread-divider") return <div className="sand-unread-divider" key={entry.id} role="separator"><span className="sand-unread-divider__label">{entry.newMessageCount} new {entry.newMessageCount === 1 ? "message" : "messages"}</span></div>;
          if (entry.kind === "timeline-event") return <TimelineEventRootEntry event={entry.event} id={entry.id} key={entry.id} onOpenAutomation={onOpenAutomation} timestampMs={entry.timestampMs} />;
          if (entry.kind === "notice") return <TranscriptNoticeCard entry={entry} key={entry.id} connectionNoticePresentation={connectionNoticePresentation} isConnectionReadPending={isConnectionReadPending || readConnectionFailure?.retrying === true} onRetryConnection={onRetryConnection} onOpenConnectionComputer={onOpenConnectionComputer} />;
          if (entry.kind === "computer-handoff") return renderComputerHandoff?.(entry) ?? null;
          if (entry.kind === "thinking") {
            const observationPaused = isTransportDown || connectionStateForEntry(entry) != null;
            // Losing the busy roster flag cannot complete explicit current-turn reasoning.
            const retainedStream = !isAgentSettled && observationPaused && hasUnfinishedThinkingStream(entry) && index > toolPrompt.index
              && (toolPrompt.nativeSubmissionId == null || entry.nativeSubmissionId === toolPrompt.nativeSubmissionId
                && entry.nativeAgentId === toolPrompt.nativeAgentId);
            const isActive = !isAgentSettled && terminalOutcome == null && entry.isStreaming !== false && entry.durationMs == null
              && (isAgentRunning && entry.id === unfinishedThinkingId || retainedStream);
            return <TranscriptThinkingRow entry={entry} expanded={expandedThinking.has(entry.id)} isActive={isActive}
              isPaused={observationPaused || !isVisible} key={entry.id} onToggle={toggleThinking} />;
          }
          if (entry.kind === "tool-call") {
            const group = groupsByEntryId.get(entry.id);
            return group ? <TranscriptToolGroupRow group={group} expanded={groupDisclosures.settledExpanded(group.id)}
              onToggle={toggleToolGroup} isActive={item => isActiveTool(item.entry, item.index)}
              renderItem={item => renderTool(item.entry, item.index)} /> : renderTool(entry, index);
          }
          if (entry.kind === "local-tool-permission") return null;
          if (entry.kind === "permission-request") return <PermissionRequestLeaf isGroupStart={entry.isGroupStart} key={entry.id} timestampMs={entry.timestampMs} title={entry.title} />;
          if (entry.kind === "send-message") {
            if (transcriptCards == null) return null;
            const isKeyboardTarget = keyboardWidgetEntryId === entry.id;
            const card = <TranscriptCardRootEntry
              attachmentActions={attachmentActionsForMessage?.(entry)}
              adjacency={{ ...transcriptAdjacency[index], isGroupEnd: !(entries[index + 1]?.kind === "send-message" && (entries[index + 1] as TranscriptCardEntry).message.type === "text") }}
              contract={transcriptCards}
              entry={entry}
              isReadOnly={isReadOnly}
              isKeyboardTarget={isKeyboardTarget}
              key={entry.id}
              renderReactionActions={renderMessageReactionActions}
              renderReactionPills={renderMessageReactionPills}
              threadRootId={threadRootId}
            />;
            return resolveTranscriptCardInteractions == null
              ? card
              : <TranscriptCardInteractionProvider key={entry.id} value={resolveTranscriptCardInteractions}>{card}</TranscriptCardInteractionProvider>;
          }

          const isGroupStart = !isSameMessageRun(entries[index - 1], entry);
          const isGroupEnd = !isSameMessageRun(entry, entries[index + 1]);
          const hasTimestamp = Number.isFinite(entry.timestampMs) && entry.timestampMs > 0;
          const ids = transcriptIds(entry.id, hasTimestamp);
          const pending = entry.delivery === "pending" || entry.delivery === "queued";
          const failed = entry.delivery === "failed" || entry.delivery === "unconfirmed";
          const replyPreview = entry.replyToId == null || resolveReplyPreview == null ? null : (resolveReplyPreview(entry.replyToId) ?? { kind: "missing" as const });
          const referencedEntry = entry.replyToId == null ? undefined : entriesById.get(entry.replyToId);
          const referencedAuthorName = referencedEntry?.kind === "message"
            ? referencedEntry.author
            : replyPreview?.kind === "user-text" ? "You" : "Agent";
          const messageUrlCards = urlCards ?? transcriptCards?.leafProviders.urlCards ?? null;
          const messageProjection = projectTranscriptMessageCard(entry);
          const messageAdjacency = entry.adjacency == null
            ? transcriptAdjacency[index]
            : { ...transcriptAdjacency[index], ...entry.adjacency };
          const messageLink = messageUrlCards != null && (entry.attachments?.length ?? 0) === 0
            ? entry.sendMessageText?.presentation.kind === "url-card"
              && entry.sendMessageText.presentation.whenUnavailable === "url-card"
              ? entry.sendMessageText.presentation.url
              : messageProjection.kind === "message" ? messageProjection.url : null
            : null;
          const attachmentActions = attachmentActionsForMessage?.(entry);
          const messageAttachments = entry.attachments?.length ? <TranscriptAttachmentGallery adjacency={messageAdjacency} attachments={entry.attachments}
            downloadAttachment={attachmentActions?.downloadAttachment ?? downloadAttachment}
            onOpenAttachment={attachmentActions?.onOpenAttachment}
            readAttachmentBytes={attachmentActions?.readAttachmentBytes ?? readAttachmentBytes}
            resolveMedia={attachmentActions?.resolveMedia ?? resolveAttachmentMedia} role={entry.role} /> : null;
          const isDeliveryActionable = isOrdinaryMessageActionable(entry, isReadOnly);
          const reactionPillProps: TranscriptMessageReactionPillsProps = {
            entry,
            isReadOnly,
            threadRootId,
            isDeliveryActionable,
          };
          const reactionActions = !isDeliveryActionable || renderMessageReactionActions == null
            ? undefined
            : (onOpenChange: (open: boolean) => void) => renderMessageReactionActions({ ...reactionPillProps, onOpenChange });
          const threadSummary = resolveTranscriptCardInteractions?.getThreadSummary(entry.id) ?? null;
          const showMessageBubble = entry.role !== "user" || messageAttachments == null || replyPreview != null || hasUserMessageBody(entry);
          const messageEdit = currentEditSession?.entry.id === entry.id ? currentEditSession : null;
          const canEditMessage = entry.role === "user" && !isReadOnly && !isTransportDown && !isAgentRunning && isVisible
            && isOrdinaryMessageActionable(entry, false) && messageEditing?.canEdit(entry) === true;
          const messageBubble = <div aria-label={entry.role === "assistant" ? `${entry.author} message` : undefined} className="sand-message" data-group-start={isGroupStart || undefined} data-group-end={isGroupEnd || undefined} data-role={entry.role} role="group">
              {replyPreview != null && onOpenReply != null ? <ReferencedMessagePreviewTrigger
                authorName={referencedAuthorName}
                isInScope={isReplyTargetInScope?.(entry.replyToId ?? "") === true}
                onOpen={onOpenReply}
                ownerId={entry.id}
                preview={replyPreview}
                targetId={entry.replyToId ?? ""}
                timestampMs={referencedEntry != null && "timestampMs" in referencedEntry ? referencedEntry.timestampMs : undefined}
              /> : null}
              {entry.role === "assistant" && messageLink != null && messageUrlCards != null ? <LinkCardView isGroupStart={messageAdjacency.isGroupStart} provider={messageUrlCards} url={messageLink} /> : entry.role === "assistant" ? <AssistantMessageContent messageId={entry.id} genUiSurface={entry.genUiSurface ?? entry.sendMessageText?.message.genUiSurface} channel={entry.channel} images={entry.images} isSourceTrusted={entry.isSourceTrusted} isStreaming={entry.isStreaming} text={entry.text} responseMetadata={entry.responseMetadata} /> : <UserMessageContent richText={entry.richText} text={entry.text} expanded={expandedUserMessages.has(entry.id)} onExpandedChange={(expanded) => setExpandedUserMessages(current => { const next = new Set(current); if (expanded) next.add(entry.id); else next.delete(entry.id); return next; })} />}
            </div>;
          return (
            <div
              aria-busy={pending || entry.isStreaming || undefined}
              aria-labelledby={[ids.author, ids.timestamp].filter(Boolean).join(" ")}
              className="sand-virtual-transcript__row sand-transcript-row sand-message-row"
              data-entry-id={entry.id}
              data-turn-key={entry.role === "user" ? entry.id : undefined}
              data-failed={failed || undefined}
              data-index={index}
              data-pending={pending || undefined}
              data-role={entry.role}
              key={entry.id}
              role="article"
            >
              <span hidden id={ids.author}>{entry.author}</span>
              {hasTimestamp ? <time dateTime={new Date(entry.timestampMs).toISOString()} hidden id={ids.timestamp}>{new Date(entry.timestampMs).toLocaleString()}</time> : null}
              {isGroupStart && entry.authorId ? <div className="cw-group-message-author">{renderMessageAuthor?.(entry) ?? entry.author}</div> : null}
              {messageEdit != null ? <SentMessageEditor
                ownerKey={messageEdit.ownerKey}
                initialText={messageEdit.entry.text}
                initialRichText={messageEdit.entry.richText}
                providers={messageEditing?.providers}
                resolveContextReferenceNavigation={resolveContextReferenceNavigation == null ? undefined : attrs => resolveContextReferenceNavigation(attrs, referenceAgentId)}
                onOpenExternal={onOpenExternal == null ? undefined : async href => { await onOpenExternal(href); }}
                onCancel={() => {
                  if (editSessionRef.current !== messageEdit) return;
                  editFocusRef.current = { ownerKey: messageEdit.ownerKey, entryId: entry.id };
                  setEditSession(null);
                }}
                onSubmit={async draft => {
                  if (editSessionRef.current !== messageEdit || messageEditing?.ownerKey !== messageEdit.ownerKey
                    || !messageEditing.canEdit(messageEdit.entry)) throw new Error("This message changed. Open Edit again.");
                  await messageEditing.onSubmit(messageEdit.entry, draft);
                  if (editSessionRef.current === messageEdit) setEditSession(null);
                }}
              /> : <MessageActionAnchor entry={entry} isReadOnly={isReadOnly} onCopy={onCopyMessage} onEdit={canEditMessage ? edited => { if (messageEditing?.canEdit(edited)) setEditSession({ ownerKey: messageEditing.ownerKey, entry: { ...edited } }); } : undefined} onOpenThread={resolveTranscriptCardInteractions?.openThread} onReply={onReply} onStartThread={onStartThread} renderReactionActions={reactionActions} threadRootId={threadRootId} threadSummary={threadSummary}>
                {entry.role === "user" ? <div className="sand-user-message-group" data-group-start={isGroupStart || undefined} data-group-end={isGroupEnd || undefined}>
                  {messageAttachments}
                  {showMessageBubble ? messageBubble : null}
                  {renderMessageReactionPills?.(reactionPillProps)}
                </div> : messageBubble}
                {entry.role === "assistant" && entry.attachments?.length ? <div className="sand-message-followups" aria-label={`Attachments from ${entry.author}`}>
                  {messageAttachments}
                </div> : null}
                {entry.role === "assistant" ? renderMessageReactionPills?.(reactionPillProps) : null}
              </MessageActionAnchor>}
              {entry.delivery === "queued" && entry.composedAtMs == null ? <QueuedSendNotice entry={entry} isTransportDown={isTransportDown} onCancel={onCancelQueuedSend} /> : null}
              {entry.role === "user" && !failed && entry.composedAtMs != null ? <SentWhileOfflineNotice composedAtMs={entry.composedAtMs} /> : null}
              {failed ? <FailedSendActions entry={entry} onDelete={onDeleteFailedSend} onResend={onResendFailedSend} /> : null}
              {entry.id === lastOutgoingId ? <MessageDeliveryReceipt agents={messageAgents} entry={entry} /> : null}
            </div>
          );
        };
        const position = visiblePositions.get(id)!;
        return <TranscriptWindowItem entryCount={windowEntries.length} id={id} index={position.index} key={`${conversationKey}:${id}`} measureElement={transcriptWindow.measureElement} previousKind={position.previous?.kind} previousTrailing={transcriptTrailingSpacing(position.previous)} start={start} windowed={transcriptWindow.windowed}><TranscriptStreamContext.Provider value={connectionStateForEntry(entry) ?? (currentActivity.phase === "reconnecting" ? "reconnecting" : "responding")}>{renderTurnActivity(entry, renderEntry())}</TranscriptStreamContext.Provider></TranscriptWindowItem>;
      })}
      </div>
      <ConversationMinimap entries={entries} host={minimapHost} scrollToEntry={(entryId, options) => scrollToEntryRef.current(entryId, options)} viewportRef={transcriptRef} />
      {footer}
      {showActivityStatus ? <div className="sand-working-indicator sand-conversation-status" data-state={currentActivity.phase} role="status" aria-atomic="true">
        {currentActivity.phase === "working" || pendingFileRead ? <span aria-hidden="true"><PraxaThinkingOrb size={14} scale={1} style={MAIN_CHAT_ORB_SLOT_STYLE} /></span> : <CursorIcon name={currentActivity.phase === "approval" ? "shield" : currentActivity.phase === "reconnecting" || currentActivity.phase === "provider" ? "refresh" : "info"} size={14} />}
        <AgentActivityLabel active={currentActivity.phase === "working" || pendingFileRead}>{pendingFileRead ? "Reading…" : currentActivity.label}</AgentActivityLabel>
        {currentActivity.targetEntryId != null && !pendingFileRead ? <button type="button" onClick={goToActivity}>{reviewsSavedApproval || currentActivity.phase === "approval" && activityTarget?.kind === "send-message" ? "Review" : currentActivity.phase === "input" ? "Answer" : "View details"}<CursorIcon name="chevron-right" size={12} /></button> : null}
      </div> : null}
    </div>
    </IntelligentUiConversationContext.Provider>
    </TranscriptStreamContext.Provider>
    </FileCitationActionContext.Provider>
    </SubagentNavigationContext.Provider>
    </MessageContentProviders>
  );
}
