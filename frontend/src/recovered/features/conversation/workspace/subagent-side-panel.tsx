import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CodexIcon } from "../../../../production/codex-workspace/CodexIcon";
import type { ConversationOutlineProvider } from "./conversation-outline-provider";
import type { ConversationOutlineSubagent } from "./conversation-outline-view";
import { SubagentIdentityGlyph } from "./subagent-identity-glyph";
import { SubagentConversationReader } from "./subagent-conversation-reader";
import { activityDuration } from "./transcript-activity";
import { subagentCompletionTime, subagentStatusPreview } from "./subagent-roster-presentation";
import type { SubagentRosterProvider } from "./subagent-roster-provider";
import { useSubagentRoster } from "./use-subagent-roster";
import { SubagentRosterFeedback } from "./subagent-roster-feedback";
import type { RenderMessageContextReference } from "./transcript";
import "./subagent-side-panel.css";

// @evidence installed 26.930.61225 subagent-panel-d27c2c58ea7d.js (shared overview row and selected header)
// @evidence installed local-conversation-subagents-panel-tab-1b63b2705858.js (V/W status preview and trailing time)
// Outline identities remain read-only; canonical parent approval actions have a separate owner.
export interface SubagentSidePanelProps {
  readonly parentAgentId: string;
  readonly parentName?: string;
  readonly isParentRunning?: boolean;
  readonly subagents: readonly ConversationOutlineSubagent[];
  readonly provider: ConversationOutlineProvider;
  readonly rosterProvider?: SubagentRosterProvider;
  readonly isHostReachable?: boolean;
  readonly isVisible?: boolean;
  readonly selectedAgentId?: string;
  readonly onSelectAgentId?: (agentId: string) => void;
  readonly onOpenMainConversation?: (parentAgentId: string) => void;
  readonly onReviewParentActions?: (parentAgentId: string, trigger: HTMLButtonElement) => void;
  readonly onOpenExternal?: (url: string) => void | Promise<unknown>;
  readonly renderContextReference?: RenderMessageContextReference;
  readonly onOpenConnectionComputer?: () => void;
}

const STATUS_LABELS = { running: "Working", done: "Completed", error: "Failed", aborted: "Stopped" } as const;
function subagentLabel(subagent: ConversationOutlineSubagent): string {
  return subagent.title.trim() || subagent.subagentType.trim() || "Subagent";
}

function SubagentRow({ subagent, isHostReachable, now, onSelect, rowRef }: {
  subagent: ConversationOutlineSubagent; isHostReachable: boolean; now: number;
  onSelect(subagent: ConversationOutlineSubagent, trigger: HTMLButtonElement): void;
  rowRef(node: HTMLButtonElement | null): void;
}) {
  const started = subagent.startedAtMs;
  const timed = subagent.status === "running" && started != null;
  const label = subagentLabel(subagent);
  const reportedPreview = subagentStatusPreview(subagent);
  const preview = !isHostReachable && subagent.status === "running" && reportedPreview != null ? `Last reported: ${reportedPreview}` : reportedPreview;
  const elapsed = timed && started != null ? activityDuration(Math.max(0, now - started)) : null;
  const completed = subagent.status === "running" ? null : subagentCompletionTime(subagent.completedAtMs, now);
  return <button className="praxa-subagent-panel__agent" type="button" data-subagent-id={subagent.subagentId} data-status={subagent.status} data-stale={!isHostReachable || undefined}
    aria-label={`${label}, ${!isHostReachable ? "last reported: " : ""}${STATUS_LABELS[subagent.status]}${reportedPreview != null && reportedPreview !== STATUS_LABELS[subagent.status] ? `, ${reportedPreview}` : ""}`}
    onClick={event => onSelect(subagent, event.currentTarget)} ref={rowRef}>
    <span className="praxa-subagent-panel__avatar"><SubagentIdentityGlyph agentId={subagent.subagentId} /></span>
    <span className="praxa-subagent-panel__agent-copy"><span className="praxa-subagent-panel__agent-heading"><span className="praxa-subagent-panel__agent-name" title={label}>{label}</span>
      {elapsed == null ? null : <span className="praxa-subagent-panel__elapsed" aria-label={`Elapsed ${elapsed}`}>{elapsed}</span>}
      {completed == null ? null : <time className="praxa-subagent-panel__elapsed" dateTime={new Date(subagent.completedAtMs!).toISOString()} aria-label={`${STATUS_LABELS[subagent.status]} ${completed}`}>{completed}</time>}
    </span>{preview == null ? null : <span className="praxa-subagent-panel__preview" title={preview}>{preview}</span>}</span>
  </button>;
}

/** Active/Done overview and a full selected conversation, using Codex's local panel flow. */
export function SubagentSidePanel({ parentAgentId, parentName, subagents, provider, rosterProvider, isHostReachable = true, isVisible = true,
  selectedAgentId, onSelectAgentId, onReviewParentActions, onOpenExternal, renderContextReference, onOpenConnectionComputer }: SubagentSidePanelProps) {
  const [selection, setSelection] = useState(() => ({ parentAgentId, agentId: parentAgentId }));
  const [expandedGroups, setExpandedGroups] = useState({ active: false, done: false });
  const [now, setNow] = useState(Date.now);
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const panel = useRef<HTMLElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const focusRequest = useRef<{ kind: "detail" | "overview"; agentId: string } | null>(null);
  const id = useId();
  const roster = useSubagentRoster(rosterProvider, parentAgentId, subagents, isVisible, isHostReachable);
  const children = useMemo(() => {
    const reported = new Map<string, ConversationOutlineSubagent>();
    for (const subagent of roster.subagents) {
      if (subagent.subagentId.length > 0 && subagent.subagentId !== parentAgentId) reported.set(subagent.subagentId, subagent);
    }
    return [...reported.values()];
  }, [parentAgentId, roster.subagents]);
  const requestedId = selectedAgentId ?? (selection.parentAgentId === parentAgentId ? selection.agentId : parentAgentId);
  const selected = children.find(child => child.subagentId === requestedId);
  const active = children.filter(child => child.status === "running");
  const done = children.filter(child => child.status !== "running");
  const rosterFeedback = !isHostReachable || roster.status === "error" || roster.error != null;
  const rosterKnown = rosterProvider == null || roster.hasSnapshot;
  const intervalMs = selected != null || !isVisible || !isHostReachable ? null
    : active.some(child => child.startedAtMs != null) ? 1000 : done.some(child => child.completedAtMs != null) ? 60000 : null;

  // One overview clock; selected, hidden and disconnected readers do not advance it.
  useEffect(() => {
    if (intervalMs == null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, parentAgentId]);

  useLayoutEffect(() => {
    const request = focusRequest.current;
    if (request == null || !isVisible || !document.hasFocus()) return;
    const element = request.kind === "detail" ? selected?.subagentId === request.agentId ? backButton.current : null
      : selected == null ? rows.current.get(request.agentId) ?? panel.current : null;
    if (element == null) return;
    focusRequest.current = null;
    const focused = document.activeElement;
    if (focused != null && focused !== document.body && focused !== document.documentElement && !panel.current?.contains(focused)) return;
    element.focus({ preventScroll: true });
  }, [selected, isVisible]);

  const select = (subagent: ConversationOutlineSubagent, trigger: HTMLButtonElement) => {
    if (document.activeElement === trigger) focusRequest.current = { kind: "detail", agentId: subagent.subagentId };
    setSelection({ parentAgentId, agentId: subagent.subagentId });
    onSelectAgentId?.(subagent.subagentId);
  };
  const back = () => {
    if (selected != null) focusRequest.current = { kind: "overview", agentId: selected.subagentId };
    setSelection({ parentAgentId, agentId: parentAgentId });
    onSelectAgentId?.(parentAgentId);
  };
  const group = (kind: "active" | "done", items: readonly ConversationOutlineSubagent[], limit: number) => {
    if (kind === "done" && items.length === 0) return null;
    const expanded = expandedGroups[kind];
    const heading = `${id}-${kind}`;
    return <section className={`praxa-subagent-panel__group praxa-subagent-panel__group--${kind}`} aria-labelledby={heading}>
      <h2 id={heading}>{kind === "active" ? "Active" : "Done"}{rosterKnown || items.length > 0 ? ` · ${items.length}` : ""}</h2>
      {items.length === 0 ? rosterFeedback ? null : <p className="praxa-subagent-panel__empty">{!rosterKnown ? "Loading subagents…" : "No active subagents"}</p> : <div role="list" className="praxa-subagent-panel__list">
        {items.slice(0, expanded ? undefined : limit).map(subagent => <div role="listitem" key={subagent.subagentId}><SubagentRow subagent={subagent} isHostReachable={isHostReachable} now={now}
          onSelect={select} rowRef={node => { if (node == null) rows.current.delete(subagent.subagentId); else rows.current.set(subagent.subagentId, node); }} /></div>)}
      </div>}
      {items.length > limit ? <button className="praxa-subagent-panel__more" type="button" aria-label={expanded ? `Show fewer ${kind === "active" ? "active" : "completed"} subagents` : `Show ${items.length - limit} more ${kind === "active" ? "active" : "completed"} subagents`}
        onClick={() => setExpandedGroups(current => ({ ...current, [kind]: !current[kind] }))}>{expanded ? "Show less" : `Show ${items.length - limit} more`}</button> : null}
    </section>;
  };

  return <section className="praxa-subagent-panel" aria-label={selected ? `${subagentLabel(selected)} conversation` : `Subagents in ${parentName?.trim() || "main conversation"}`} data-view={selected ? "detail" : "overview"} ref={panel} tabIndex={-1}>
    {selected == null ? <div className="praxa-subagent-panel__overview">
      {rosterProvider == null && isHostReachable ? null : <SubagentRosterFeedback variant="panel" status={roster.status} error={roster.error}
        hasSubagents={children.length > 0} isHostReachable={isHostReachable} onRetry={roster.refresh} />}
      <div className="praxa-subagent-panel__overview-content">{group("active", active, 4)}{group("done", done, 10)}</div>
    </div> : <>
      <header className="praxa-subagent-panel__detail-header">
        <button className="praxa-subagent-panel__back" aria-label="Back to subagents" title="Back to subagents" type="button" onClick={back} ref={backButton}><CodexIcon name="back" size={16} /></button>
        <span className="praxa-subagent-panel__avatar"><SubagentIdentityGlyph agentId={selected.subagentId} /></span>
        <span className="praxa-subagent-panel__detail-name" title={subagentLabel(selected)}>{subagentLabel(selected)}</span>
      </header>
      <SubagentConversationReader key={`${parentAgentId}:${selected.subagentId}`} agentId={selected.subagentId} agentName={subagentLabel(selected)} status={selected.status}
        provider={provider} isHostReachable={isHostReachable} isVisible={isVisible} onOpenExternal={onOpenExternal} renderContextReference={renderContextReference}
        onOpenConnectionComputer={onOpenConnectionComputer}
        onOpenSubagent={childId => {
          if (!isVisible || !children.some(child => child.subagentId === childId)) return;
          focusRequest.current = { kind: "detail", agentId: childId };
          setSelection({ parentAgentId, agentId: childId }); onSelectAgentId?.(childId);
        }}
        onReviewParentActions={onReviewParentActions == null ? undefined : trigger => onReviewParentActions(parentAgentId, trigger)} />
    </>}
  </section>;
}
