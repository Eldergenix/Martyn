import { ThemeTab, ThemeTabs } from "../../../ui/theme-tabs";
import { transcriptToolPresentation } from "../../../../../../source/shared/transcript-tool-activity";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { projectNativeTranscriptIdentity } from "../../../../../../source/shared/transcript-native-identity";
import { chatConnectionFailureCopy, chatConnectionState, classifyChatConnectionFailure } from "../../../../../../source/shared/chat-connection";
import type {
  ConversationOutlineItem,
  ConversationOutlineProvider,
  ConversationOutlineSnapshot,
} from "./conversation-outline-provider";
import { useMovablePanel } from "../../../ui/movable-panel";
import { SandIcon, SandIconButton, type SandIconName } from "../../../ui/sand-kit-primitives";
import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import { isCapabilityUnavailableFailure } from "../../../runtime/source-boundary";
import { TranscriptNoticeCard } from "../cards/notice/view";
import type { TranscriptNotice } from "./model";
import { activityDuration, hasUnfinishedThinkingStream, thinkingPreview, toolActivityPresentation, toolActivityPreview, type ToolActivityPresentation, type TranscriptTerminalOutcome } from "./transcript-activity";
import { conversationOutlineActivity } from "./conversation-outline-activity";
import { PraxaThinkingOrb } from "./praxa-thinking-orb";
import { ActivityDisclosureBody, ActivityDisclosureHeader, useActivityDisclosure, useActivityDisclosureAnchor, useActivityDisclosurePreferences } from "./activity-disclosure";
import { AgentActivityLabel } from "./agent-activity-label";
import { TranscriptToolActivityIcon, TranscriptToolActivitySummary } from "./transcript-tool-content";
import "./conversation-outline.css";

// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4911773 (wSn panel)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4905208 (fSn row labels/icons)

export type ConversationOutlineSubagentStatus = "running" | "done" | "error" | "aborted";

export interface ConversationOutlineSubagent {
  readonly subagentId: string;
  readonly subagentType: string;
  readonly title: string;
  readonly status: ConversationOutlineSubagentStatus;
  /** Actual dispatch time reported by the parent roster, when available. */
  readonly startedAtMs?: number;
  /** Bounded activity or terminal summary reported by this exact child. */
  readonly statusSummary?: string;
  /** Actual lifecycle settlement time; never derived from a client read. */
  readonly completedAtMs?: number;
}

export interface ConversationOutlinePanelProps {
  readonly agentId: string;
  readonly agentName?: string;
  readonly isAgentRunning?: boolean;
  /** Exact reported status for a single embedded subagent reader. */
  readonly agentStatus?: ConversationOutlineSubagentStatus;
  readonly isHostReachable?: boolean;
  readonly isVisible?: boolean;
  readonly provider: ConversationOutlineProvider;
  readonly subagents?: readonly ConversationOutlineSubagent[];
  readonly presentation?: "floating" | "embedded";
  readonly onClose?: () => void;
  readonly onOpenConnectionComputer?: () => void;
}

interface OutlineTab {
  readonly id: string;
  readonly label: string;
  readonly status?: ConversationOutlineSubagentStatus;
}

function tabLabel(subagent: ConversationOutlineSubagent): string {
  const title = subagent.title.trim();
  return title.length > 0 ? `${subagent.subagentType}: ${title}` : subagent.subagentType;
}

function itemLabel(item: ConversationOutlineItem, active: boolean): string {
  switch (item.kind) {
    case "user": return "You";
    case "thinking": {
      const duration = activityDuration(item.durationMs);
      return active ? "Thinking" : duration ? `Thought for ${duration}` : "Thought";
    }
    case "assistant-text": return item.outcome === "failed" ? "Response failed" : item.outcome === "aborted" ? "Response stopped" : "Agent";
    case "send-message": return "Message";
    case "tool-call": return transcriptToolPresentation({ name: item.name, status: item.status, display: item.activity }).label;
  }
}

function itemIcon(item: ConversationOutlineItem): SandIconName {
  switch (item.kind) {
    case "user": return "person-circle";
    case "thinking": return "thinking-medium";
    case "assistant-text": return "sparkle";
    case "send-message": return "send";
    case "tool-call": return item.status === "pending" ? "loading" : item.status === "failed" ? "x-circle" : "wrench";
  }
}

function itemIconClass(item: ConversationOutlineItem): string {
  if (item.kind === "thinking") return "sand-outline-item__icon sand-2lah0s sand-kbann2";
  if (item.kind === "send-message") return "sand-outline-item__icon sand-2lah0s sand-hqjymj";
  if (item.kind === "tool-call" && item.status === "failed") return "sand-outline-item__icon sand-2lah0s sand-pmgbkh";
  return "sand-outline-item__icon sand-2lah0s sand-4b2ntj";
}

function itemPreview(item: ConversationOutlineItem, active: boolean, tool: ToolActivityPresentation | null): string {
  if (item.kind === "thinking") return thinkingPreview(item.text, active);
  const value = item.kind === "tool-call"
    ? toolActivityPreview(item, tool!)
    : item.kind === "send-message"
      ? item.message.type === "text" ? item.message.content : item.message.url
      : item.text;
  return value.trim().split(/\r?\n/, 1)[0] ?? "";
}

function itemDetail(item: ConversationOutlineItem): { label?: string; text: string }[] {
  if (item.kind === "tool-call") {
    const presentation = transcriptToolPresentation({ name: item.name, status: item.status, display: item.activity });
    const summary = toolActivityPreview(item, toolActivityPresentation(item));
    return [
      ...(presentation.command ? [{ label: "Command", text: presentation.command }] : []),
      ...(presentation.detail ? [{ label: "Details", text: presentation.detail }] : []),
      ...(presentation.targets?.length ? [{ label: "Files", text: presentation.targets.join("\n") }] : []),
      ...(summary ? [{ label: "Summary", text: summary }] : []),
    ];
  }
  const text = item.kind === "send-message"
      ? item.message.type === "text" ? item.message.content : item.message.url
      : item.text;
  return text.trim().length === 0 ? [] : [{ text }];
}

function tabStatusClass(status: ConversationOutlineSubagentStatus): string {
  if (status === "running") return "sand-outline-tab__status sand-bhuhuz";
  if (status === "done") return "sand-outline-tab__status sand-4avp86";
  return "sand-outline-tab__status sand-1fjnnm2";
}

const SUBAGENT_STATUS_LABELS: Record<ConversationOutlineSubagentStatus, string> = { running: "Working", done: "Completed", error: "Failed", aborted: "Stopped" };

function OutlineItemRow({ item, expanded: settledExpanded, liveCollapsed, activeThinking, invocationsActive, invocationTitleActive, terminalOutcome, stale, paused, onToggle }: { item: ConversationOutlineItem; expanded: boolean; liveCollapsed: boolean; activeThinking: boolean; invocationsActive: boolean; invocationTitleActive: boolean; terminalOutcome?: TranscriptTerminalOutcome; stale: boolean; paused: boolean; onToggle(id: string, trigger: HTMLButtonElement, live?: boolean): void }) {
  const disclosure = useActivityDisclosure("outline-activity-details");
  const tool = item.kind === "tool-call" ? toolActivityPresentation(item, terminalOutcome) : null;
  const presentation = item.kind === "tool-call" && tool ? transcriptToolPresentation({ name: item.name, status: tool.state, display: item.activity }) : null;
  const preview = itemPreview(item, activeThinking, tool);
  const details = itemDetail(item);
  const activeTool = !paused && tool?.active && (item.kind === "tool-call" && item.status === "done" || invocationsActive);
  const activeToolTitle = invocationTitleActive && tool?.active && terminalOutcome == null && item.kind === "tool-call" && item.status === "pending";
  const expanded = activeToolTitle ? !liveCollapsed : settledExpanded;
  const lastReportedTool = stale || item.kind === "tool-call" && item.status === "pending" && !invocationsActive && terminalOutcome == null;
  const noticeOutcome = item.kind === "assistant-text" ? item.outcome : undefined;
  const hasDetails = details.length > 0;
  const status = item.kind === "tool-call" ? item.status : undefined;
  const label = presentation?.label ?? itemLabel(item, activeThinking);
  const toolLabel = tool && lastReportedTool ? `Last reported: ${tool.label}` : tool?.label;
  const accessibleLabel = `${[label, preview, toolLabel].filter(Boolean).join(", ")}, ${expanded ? "hide" : "show"} details`;
  return <div className="sand-outline-item" data-kind={item.kind} data-tool-kind={presentation?.kind} data-status={status} data-activity={tool?.state} data-attention={tool?.attention || undefined} role="listitem">
    <ActivityDisclosureHeader accessory={tool && (tool.attention || tool.state === "stopped" || tool.state === "provider" || lastReportedTool) ? <span className="sand-outline-item__status" data-state={tool.state}>{toolLabel}</span> : undefined} className="sand-outline-item__row" detailsId={disclosure.detailsId} expanded={expanded} hasDetails={hasDetails} label={accessibleLabel} onToggle={trigger => onToggle(item.id, trigger, activeToolTitle)} toggleRef={disclosure.toggleRef}>
      <span aria-hidden="true" className={itemIconClass(item)} data-active={!presentation && activeTool || undefined} data-failed={tool?.state === "failed" || noticeOutcome === "failed" || undefined} data-icon-name={itemIcon(item)}>{activeThinking ? <PraxaThinkingOrb size={14} paused={paused} /> : presentation ? <TranscriptToolActivityIcon kind={presentation.kind} failed={tool?.state === "failed"} /> : noticeOutcome ? <CursorIcon name={noticeOutcome === "failed" ? "x" : "pause"} size={14} /> : <SandIcon name={itemIcon(item)} size="sm" />}</span>
      <span className="sand-outline-item__summary">{presentation ? <TranscriptToolActivitySummary presentation={presentation} active={!paused && activeToolTitle === true} /> : <AgentActivityLabel active={!paused && activeThinking} className="sand-outline-item__label" title={label}>{label}</AgentActivityLabel>}
        {!presentation && preview.length > 0 ? <span className="sand-outline-item__preview" title={preview}>{preview}</span> : null}
      </span>
    </ActivityDisclosureHeader>
    {hasDetails ? <ActivityDisclosureBody detailsId={disclosure.detailsId} detailsRef={disclosure.detailsRef} visible={expanded}>
      {details.map((detail) => <div className="sand-outline-item__detail-section" key={detail.label ?? "text"}>
        {detail.label == null ? null : <span className="sand-outline-item__detail-label">{detail.label}</span>}
        <pre aria-label={`${label} ${detail.label ?? "details"}`} className="sand-outline-item__detail-text" tabIndex={0}>{detail.text}</pre>
      </div>)}
    </ActivityDisclosureBody> : null}
  </div>;
}

function OutlineTabs({ tabs, selectedId, panelId, stale, onSelect }: { tabs: readonly OutlineTab[]; selectedId: string; panelId: string; stale: boolean; onSelect(id: string): void }) {
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  if (tabs.length <= 1) return null;
  const move = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const nextIndex = event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
      : event.key === "ArrowRight" ? (index + 1) % tabs.length
        : event.key === "Home" ? 0
          : event.key === "End" ? tabs.length - 1
            : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const next = tabs[nextIndex];
    if (next == null) return;
    onSelect(next.id);
    const target = tabRefs.current.get(next.id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  return <ThemeTabs aria-label="Agent conversations" aria-orientation="horizontal" className="sand-outline-panel__tabs" role="tablist">
    {tabs.map((tab, index) => <ThemeTab aria-controls={panelId} aria-label={tab.status ? `${tab.label}, ${stale ? "last reported: " : ""}${SUBAGENT_STATUS_LABELS[tab.status]}` : tab.label} aria-selected={tab.id === selectedId} className="sand-outline-tab" data-stale={stale || undefined} id={`${panelId}-${encodeURIComponent(tab.id)}`} key={tab.id} onClick={() => onSelect(tab.id)} onKeyDown={(event) => move(event, index)} ref={(node) => { if (node == null) tabRefs.current.delete(tab.id); else tabRefs.current.set(tab.id, node); }} role="tab" tabIndex={tab.id === selectedId ? 0 : -1} type="button">
      {tab.status == null ? null : <span aria-hidden="true" className={tabStatusClass(tab.status)} />}
      <span className="sand-outline-tab__label">{tab.label}</span>
      {tab.status ? <span aria-hidden="true" className="sand-outline-tab__state" data-state={tab.status} title={stale ? "Last reported status; updates are unavailable" : undefined}>{SUBAGENT_STATUS_LABELS[tab.status]}</span> : null}
    </ThemeTab>)}
  </ThemeTabs>;
}

function OutlineConnectionNotice({ entry, readPending, onRetryConnection, onOpenConnectionComputer }: { entry: TranscriptNotice; readPending: boolean; onRetryConnection?: () => Promise<void>; onOpenConnectionComputer?: () => void }) {
  return <div className="sand-outline-item" data-kind="notice" role="listitem">
    <TranscriptNoticeCard entry={entry} connectionNoticePresentation="compact" isConnectionReadPending={readPending} onRetryConnection={onRetryConnection} onOpenConnectionComputer={onOpenConnectionComputer} />
  </div>;
}

export function ConversationOutlinePanel({ agentId, agentName, isAgentRunning = false, agentStatus, isHostReachable = true, isVisible = true, provider, subagents = [], presentation = "floating", onClose, onOpenConnectionComputer }: ConversationOutlinePanelProps) {
  const [selectedId, setSelectedId] = useState(agentId);
  const [followingLatest, setFollowingLatest] = useState(true);
  const followLatest = useRef(true);
  const titleRef = useRef<HTMLSpanElement>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();
  const panelTitleId = `${panelId}-title`;
  const tabs = useMemo<readonly OutlineTab[]>(() => [{ id: agentId, label: agentName != null && agentName.length > 0 ? agentName : "Conversation" }, ...subagents.map((subagent) => ({ id: subagent.subagentId, label: tabLabel(subagent), status: subagent.status }))], [agentId, agentName, subagents]);
  const validSelectedId = tabs.some((tab) => tab.id === selectedId) ? selectedId : agentId;
  const disclosures = useActivityDisclosurePreferences(`${agentId}\u0000${validSelectedId}`);
  const selectedSubagent = subagents.find((subagent) => subagent.subagentId === validSelectedId);
  const snapshotHandle = useMemo(() => provider.snapshotsFor(validSelectedId), [provider, validSelectedId]);
  const snapshot: ConversationOutlineSnapshot = useSyncExternalStore(snapshotHandle.subscribe, snapshotHandle.get, snapshotHandle.get);
  const { attachPanel, onHeaderPointerDown } = useMovablePanel();
  const selectedStatus = selectedSubagent?.status ?? agentStatus;
  // A failed observation cannot rewrite the native agent's reported lifecycle.
  const selectedRunning = selectedStatus == null ? isAgentRunning : selectedStatus === "running";
  const activity = useMemo(() => conversationOutlineActivity(snapshot.items, selectedRunning, !isHostReachable), [snapshot.items, selectedRunning, isHostReachable]);
  const reportedFailures = useMemo(() => snapshot.items.flatMap(item => item.kind === "assistant-text" && item.connectionFailure != null ? [item.connectionFailure] : []), [snapshot.items]);
  const readFailed = snapshot.status === "error" || snapshot.status === "loading" && snapshot.error != null;
  const readFailure = useMemo(() => readFailed ? { ...classifyChatConnectionFailure(snapshot.error), ...(snapshot.status === "loading" ? { retrying: true as const } : {}) } : undefined,
    [readFailed, snapshot.error, snapshot.status]);
  const fallbackNotice = useMemo<TranscriptNotice | null>(() => {
    if (readFailure == null || reportedFailures.length > 0) return null;
    // The requested desktop address is not an observed native agent or turn.
    return { kind: "notice", id: `outline-read-unavailable:${JSON.stringify([snapshot.accountKey, validSelectedId, snapshot.generation])}`,
      timestampMs: 0, text: chatConnectionFailureCopy(readFailure).detail, connectionFailure: readFailure };
  }, [readFailure, reportedFailures, snapshot.accountKey, snapshot.generation, validSelectedId]);
  // An untyped read error has unknown native ownership, even if an earlier
  // typed warning already supplies the one visible recovery notice.
  const connectionFailures = useMemo(() => readFailure ? [...reportedFailures, readFailure] : reportedFailures, [reportedFailures, readFailure]);
  const toolPrompt = useMemo(() => {
    const index = snapshot.items.findLastIndex(item => item.kind === "user");
    const prompt = snapshot.items[index];
    return { index, ...projectNativeTranscriptIdentity(prompt?.kind === "user"
      ? { nativeAgentId: prompt.nativeAgentId, nativeSubmissionId: prompt.nativeSubmissionId } : {}) };
  }, [snapshot.items]);
  const connectionState = chatConnectionState(connectionFailures, toolPrompt.nativeAgentId);
  const stale = !isHostReachable || connectionState != null;
  const activeThinkingId = activity.activity.thinkingId ?? (stale ? conversationOutlineActivity(snapshot.items, selectedRunning, false).activity.thinkingId : null);
  const statusLabel = !isHostReachable ? "Reconnecting…" : connectionState === "unavailable" ? "Updates unavailable" : connectionState === "reconnecting" ? "Reconnecting…"
    : activity.activity.phase === "idle" && activity.currentTerminalOutcome != null ? activity.currentTerminalOutcome === "failed" ? "Failed" : "Stopped"
    : ["approval", "device", "provider", "reconciling", "unavailable", "tool", "thinking", "responding"].includes(activity.activity.phase) ? activity.activity.label
    : selectedStatus != null ? SUBAGENT_STATUS_LABELS[selectedStatus]
    : activity.activity.phase !== "idle" ? activity.activity.label : `${snapshot.items.length} ${snapshot.items.length === 1 ? "entry" : "entries"}`;
  const hasConnectionNotice = connectionFailures.length > 0;
  const canRead = isVisible && isHostReachable && !isCapabilityUnavailableFailure(snapshot.error);
  const hasRetryingConnection = connectionFailures.some(failure => failure.retrying === true);
  const readPending = snapshot.status === "loading" || hasRetryingConnection;
  const scope = useMemo(() => ({ provider, parentAgentId: agentId, agentId: validSelectedId, accountKey: snapshot.accountKey, generation: snapshot.generation }),
    [provider, agentId, validSelectedId, snapshot.accountKey, snapshot.generation]);
  const owner = useRef({ mounted: true, scope, isVisible, canRead, readPending, hasConnectionNotice, onOpenConnectionComputer });
  owner.current = { ...owner.current, scope, isVisible, canRead, readPending, hasConnectionNotice, onOpenConnectionComputer };
  const currentSnapshot = () => {
    const current = owner.current;
    if (!current.mounted || current.scope !== scope || !current.isVisible) return null;
    const latest = provider.snapshotsFor(validSelectedId).get();
    return latest.agentId === validSelectedId && latest.accountKey === scope.accountKey && latest.generation === scope.generation ? latest : null;
  };
  const refresh = async () => {
    const latest = currentSnapshot();
    if (!latest || !owner.current.canRead || owner.current.readPending || latest.status === "loading"
      || latest.items.some(item => item.kind === "assistant-text" && item.connectionFailure?.retrying === true)) return;
    await provider.refresh(validSelectedId);
  };
  const openComputer = () => {
    if (!currentSnapshot() || !owner.current.hasConnectionNotice || owner.current.onOpenConnectionComputer !== onOpenConnectionComputer) return;
    onOpenConnectionComputer?.();
  };

  useEffect(() => {
    owner.current.mounted = true;
    return () => { owner.current.mounted = false; };
  }, []);

  useEffect(() => {
    setSelectedId(agentId);
  }, [agentId]);
  useLayoutEffect(() => { if (presentation === "floating") titleRef.current?.focus({ preventScroll: true }); }, [agentId, presentation]);
  useEffect(() => {
    if (!isVisible || !isHostReachable) return;
    const running = selectedStatus == null ? isAgentRunning : selectedStatus === "running";
    const release = provider.retain(validSelectedId, running ? { pollIntervalMs: 2000 } : undefined);
    return release;
  }, [provider, selectedStatus, validSelectedId, isAgentRunning, isHostReachable, isVisible]);
  useLayoutEffect(() => {
    followLatest.current = true;
    setFollowingLatest(true);
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [validSelectedId]);
  useLayoutEffect(() => {
    if (followLatest.current && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [snapshot.items, disclosures.revision]);
  const anchorDisclosure = useActivityDisclosureAnchor(listRef);

  const title = `Full conversation: ${agentName != null && agentName.length > 0 ? agentName : "Conversation"}`;
  return <aside aria-label={title} className="sand-outline-panel" data-presentation={presentation} data-status={snapshot.status} ref={presentation === "floating" ? attachPanel : undefined} role={presentation === "floating" ? "dialog" : undefined} onKeyDown={event => { if (presentation === "floating" && onClose && event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    {presentation === "floating" ? <header className="sand-outline-panel__header" onPointerDown={onHeaderPointerDown}>
      <div className="sand-outline-panel__title">
        <SandIcon name="list-bullets" size="sm" />
        <div className="sand-outline-panel__title-text"><span id={panelTitleId} ref={titleRef} tabIndex={-1}>Full conversation</span><span>{agentName != null && agentName.length > 0 ? agentName : "Conversation"}</span></div>
      </div>
      <SandIconButton aria-label="Close full conversation" icon="close" onClick={onClose} shape="circle" size="sm" type="button" variant="ghost" />
    </header> : null}
    <OutlineTabs panelId={panelId} selectedId={validSelectedId} tabs={tabs} stale={stale} onSelect={setSelectedId} />
    <div className="sand-outline-panel__toolbar"><span role="status">{statusLabel}</span><button type="button" aria-label="Refresh conversation activity" disabled={!canRead || readPending} onClick={() => void refresh().catch(() => { /* The scoped provider exposes the sanitized read failure. */ })}><CursorIcon name="refresh" size={12} />{readPending ? "Refreshing…" : "Refresh"}</button></div>
    <div aria-label={presentation === "embedded" ? `${agentName || "Agent"} activity` : undefined} aria-labelledby={presentation === "embedded" && tabs.length <= 1 ? undefined : tabs.length > 1 ? `${panelId}-${encodeURIComponent(validSelectedId)}` : panelTitleId} aria-busy={snapshot.status === "loading" || undefined} className="sand-outline-panel__list" id={panelId} ref={listRef} role={tabs.length > 1 ? "tabpanel" : undefined} tabIndex={0} onScroll={event => {
      const element = event.currentTarget;
      const next = element.scrollHeight - element.scrollTop - element.clientHeight <= 8;
      followLatest.current = next;
      setFollowingLatest(next);
    }}>
      <div aria-label={presentation === "embedded" ? "Conversation activity" : undefined} aria-labelledby={presentation === "floating" ? panelTitleId : undefined} role="list">
        {snapshot.items.length === 0 && fallbackNotice == null ? !isHostReachable || readFailed ? null : <div className="sand-outline-empty" role="status">{snapshot.status === "idle" || snapshot.status === "loading" ? "Loading conversation activity…" : "No conversation activity yet."}</div> : snapshot.items.map((item, index) => {
          if (item.kind === "assistant-text" && item.connectionFailure != null) return <OutlineConnectionNotice key={item.id}
            entry={{ kind: "notice", id: item.id, timestampMs: 0, ...projectNativeTranscriptIdentity(item), text: chatConnectionFailureCopy(item.connectionFailure).detail, connectionFailure: item.connectionFailure }}
            readPending={readPending} onRetryConnection={canRead ? refresh : undefined} onOpenConnectionComputer={isVisible && onOpenConnectionComputer != null ? openComputer : undefined} />;
          const rowStale = !isHostReachable || chatConnectionState(connectionFailures, item.nativeAgentId) != null;
          const paused = !isVisible || rowStale;
          const terminalOutcome = activity.terminalOutcomeByItem.get(item);
          const currentTurn = index > toolPrompt.index && (toolPrompt.nativeSubmissionId == null || item.nativeSubmissionId === toolPrompt.nativeSubmissionId && item.nativeAgentId === toolPrompt.nativeAgentId);
          // Losing a busy roster flag is not settlement. Retain explicitly
          // streamed reasoning only in the current turn when its read pauses;
          // an actual child lifecycle or native receipt still settles it.
          const retainedThinking = item.kind === "thinking" && paused && hasUnfinishedThinkingStream(item)
            && (selectedRunning || selectedStatus == null && currentTurn);
          const activeThinking = item.kind === "thinking" && terminalOutcome == null && item.durationMs == null
            && item.isStreaming !== false && (item.id === activeThinkingId || retainedThinking);
          return <OutlineItemRow invocationTitleActive={selectedRunning && currentTurn && terminalOutcome == null} activeThinking={activeThinking}
            invocationsActive={selectedRunning && activity.activity.phase !== "idle"} terminalOutcome={terminalOutcome}
            expanded={disclosures.settledExpanded(item.id)} liveCollapsed={disclosures.liveCollapsed(item.id)} item={item} key={item.id} stale={rowStale} paused={paused}
            onToggle={(id, trigger, live) => { anchorDisclosure(trigger); followLatest.current = false; setFollowingLatest(false); disclosures.toggle(id, live); }} />;
        })}
        {fallbackNotice ? <OutlineConnectionNotice entry={fallbackNotice} key={fallbackNotice.id} readPending={readPending} onRetryConnection={canRead ? refresh : undefined}
          onOpenConnectionComputer={isVisible && onOpenConnectionComputer != null ? openComputer : undefined} /> : null}
      </div>
    </div>
    {!followingLatest && snapshot.items.length ? <div className="sand-outline-panel__latest"><button type="button" onClick={() => { followLatest.current = true; setFollowingLatest(true); if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight; }}><CursorIcon name="arrow-up" size={12} style={{ transform: "rotate(180deg)" }} />Latest activity</button></div> : null}
  </aside>;
}
