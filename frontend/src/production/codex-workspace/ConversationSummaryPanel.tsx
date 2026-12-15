import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import type { AttachmentMedia } from "../../recovered/contracts/desktop-bridge";
import { SubagentIdentityGlyph } from "../../recovered/features/conversation/workspace/subagent-identity-glyph";
import { AgentActivityLabel } from "../../recovered/features/conversation/workspace/agent-activity-label";
import type { ConversationOutlineSubagent } from "../../recovered/features/conversation/workspace/conversation-outline-view";
import type { SubagentRosterProvider } from "../../recovered/features/conversation/workspace/subagent-roster-provider";
import { useSubagentRoster } from "../../recovered/features/conversation/workspace/use-subagent-roster";
import { SubagentRosterFeedback } from "../../recovered/features/conversation/workspace/subagent-roster-feedback";
import { CodexIcon } from "./CodexIcon";
import { CursorIcon, type CursorIconName } from "./CursorIcon";
import { workspaceFileError, workspaceFileKind, type WorkspaceArtifact, type WorkspaceFilesProvider } from "./workspace-files";
import { ConversationSummaryList } from "./ConversationSummaryList";
import { ConversationSummaryLabel } from "./ConversationSummaryLabel";
import { WorkspaceArtifactThumbnail } from "./WorkspaceArtifactThumbnail";
import type { WorkspacePreviewOwner } from "./workspace-preview-actions";
import "./conversation-summary-panel.css";

export interface ConversationSummaryPanelProps {
  readonly agentId: string;
  readonly agentName?: string;
  readonly artifacts: readonly WorkspaceArtifact[];
  readonly provider: WorkspaceFilesProvider | null;
  /** Account/session incarnation, even when a provider's display scope is reused. */
  readonly ownerKey?: string;
  readonly subagents: readonly ConversationOutlineSubagent[];
  readonly rosterProvider?: SubagentRosterProvider;
  readonly isVisible?: boolean;
  readonly isHostReachable?: boolean;
  onOpenArtifact(artifact: WorkspaceArtifact): void;
  onResolveArtifactMedia?(artifact: WorkspaceArtifact): Promise<AttachmentMedia | null>;
  onOpenSubagent(subagentId: string): void;
  onOpenFiles?(): void;
}

// Installed Codex 26.930.61225: app-initial-69cd8dbddec5.js JY/qso primitives,
// local-conversation-thread-f2e68fdfadf8.js gx/ix and the artifact summary consumer.
// The caller owns the 300px popover island, its pinned presentation, and dismissal.

function readExpanded(key: string): boolean | undefined {
  try {
    const value = localStorage.getItem(key);
    return value === "true" ? true : value === "false" ? false : undefined;
  } catch { return undefined; }
}

function saveExpanded(key: string, value: boolean): void {
  try { localStorage.setItem(key, String(value)); } catch { /* Optional UI preference. */ }
}

type CollapsePhase = "pending" | "collapsed" | "canceled";
interface SectionCollapseState {
  get(): CollapsePhase;
  subscribe(listener: () => void): () => void;
  set(phase: CollapsePhase): void;
  readonly listeners: Set<() => void>;
}
// Native section automation survives popup remounts, separately from preferences.
const sectionCollapseStates = new Map<string, SectionCollapseState>();
function sectionCollapseState(key: string): SectionCollapseState {
  const retained = sectionCollapseStates.get(key);
  if (retained != null) return retained;
  let phase: CollapsePhase = "pending";
  const listeners = new Set<() => void>();
  const state: SectionCollapseState = {
    get: () => phase,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    set: next => { if (phase === next) return; phase = next; for (const listener of [...listeners]) listener(); },
    listeners,
  };
  sectionCollapseStates.set(key, state);
  for (const [oldKey, oldState] of sectionCollapseStates) {
    if (sectionCollapseStates.size <= 128) break;
    if (oldKey !== key && oldState.listeners.size === 0) sectionCollapseStates.delete(oldKey);
  }
  return state;
}

function artifactIcon(artifact: WorkspaceArtifact): CursorIconName {
  switch (workspaceFileKind(artifact)) {
    case "image": return "image";
    case "video": return "play";
    case "audio": return "mic";
    case "archive": return "archive";
    case "markdown": case "text": case "pdf": case "document": return "file-text";
    default: return "file";
  }
}

function SummaryArtifactRow({ artifact, ownerKey, isVisible, onOpenArtifact, onResolveArtifactMedia }: {
  readonly artifact: WorkspaceArtifact;
  readonly ownerKey: string;
  readonly isVisible: boolean;
  readonly onOpenArtifact: ConversationSummaryPanelProps["onOpenArtifact"];
  readonly onResolveArtifactMedia: ConversationSummaryPanelProps["onResolveArtifactMedia"];
}) {
  const owner = useMemo<WorkspacePreviewOwner>(() => ({ active: false }), [ownerKey, artifact.id, artifact.agentId,
    artifact.entryId, artifact.path, artifact.reference, artifact.name, artifact.mimeType, artifact.size,
    artifact.modifiedAt, artifact.timestampMs, onResolveArtifactMedia]);
  useLayoutEffect(() => { owner.active = isVisible; return () => { owner.active = false; }; }, [owner, isVisible]);
  return <button className="cw-conversation-summary__row" title={artifact.name} onClick={() => onOpenArtifact(artifact)} type="button">
    <span className="cw-conversation-summary__leading" data-preview={workspaceFileKind(artifact) === "image" || undefined}>
      <WorkspaceArtifactThumbnail owner={owner} artifact={artifact} resolver={onResolveArtifactMedia} isVisible={isVisible} variant="preview"
        fallback={<CursorIcon name={artifactIcon(artifact)} size={workspaceFileKind(artifact) === "image" ? 16 : 18} />} />
    </span>
    <ConversationSummaryLabel>{artifact.name}</ConversationSummaryLabel>
  </button>;
}

function subagentName(subagent: ConversationOutlineSubagent): string {
  return subagent.title.trim() || subagent.subagentType.trim();
}

function moveWithinList(event: KeyboardEvent<HTMLUListElement>): void {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
  if (!(event.target instanceof HTMLButtonElement) || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".cw-conversation-summary__row:not(:disabled)")];
  const current = rows.indexOf(event.target);
  if (current < 0) return;
  const next = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
  event.preventDefault();
  rows[next]?.focus();
}

function SummarySection({ title, count, expanded, onToggle, ownerKey, autoCollapse, actions, children }: {
  readonly title: string;
  readonly count: number;
  readonly expanded: boolean;
  readonly onToggle: (expanded: boolean) => void;
  readonly ownerKey: string;
  readonly autoCollapse?: boolean;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  const id = useId();
  const automation = useMemo(() => sectionCollapseState(JSON.stringify([ownerKey, title])), [ownerKey, title]);
  const collapseState = useSyncExternalStore(automation.subscribe, automation.get, automation.get);
  useEffect(() => {
    if (autoCollapse == null || collapseState === "canceled") return;
    if (!autoCollapse) {
      if (collapseState === "collapsed") automation.set("pending");
      return;
    }
    if (collapseState !== "pending") return;
    const timer = window.setTimeout(() => automation.set("collapsed"), 30_000);
    return () => window.clearTimeout(timer);
  }, [autoCollapse, automation, collapseState]);
  const effectiveExpanded = expanded && !(autoCollapse === true && collapseState === "collapsed");
  return <section className="cw-conversation-summary__section" data-expanded={effectiveExpanded}
    onClick={autoCollapse == null || collapseState === "canceled" ? undefined : () => automation.set("canceled")}>
    <div className="cw-conversation-summary__header">
      <button className="cw-conversation-summary__section-toggle" id={`${id}-heading`} aria-expanded={effectiveExpanded} aria-controls={`${id}-content`} onClick={() => onToggle(!effectiveExpanded)} type="button">
        <span>{title}</span>{!effectiveExpanded && count > 0 ? <span className="cw-conversation-summary__count">{count}</span> : null}
        <span className="cw-conversation-summary__disclosure"><CodexIcon name={effectiveExpanded ? "chevron-down" : "chevron-right"} size={14} /></span>
      </button>
      {actions == null ? null : <div className="cw-conversation-summary__section-actions">{actions}</div>}
    </div>
    <div className="cw-conversation-summary__section-content" id={`${id}-content`} role="region" aria-labelledby={`${id}-heading`} hidden={!effectiveExpanded}>{children}</div>
  </section>;
}

/** Account/computer changes remount the leaf before a late output request can repaint it. */
export function ConversationSummaryPanel(props: ConversationSummaryPanelProps) {
  return <ConversationSummaryContents key={JSON.stringify([props.ownerKey, props.provider?.scopeKey ?? "unavailable", props.agentId])} {...props} />;
}

function ConversationSummaryContents({ agentId, agentName, artifacts, provider, ownerKey, subagents, rosterProvider, isVisible = true, isHostReachable = true, onOpenArtifact, onResolveArtifactMedia, onOpenSubagent, onOpenFiles }: ConversationSummaryPanelProps) {
  const scopeKey = provider?.scopeKey ?? "unavailable";
  const preferenceKey = `praxa:conversation-summary:${encodeURIComponent(scopeKey)}:${encodeURIComponent(agentId)}`;
  const sectionOwnerKey = JSON.stringify([ownerKey, scopeKey, agentId]);
  const roster = useSubagentRoster(rosterProvider, agentId, subagents, isVisible, isHostReachable);
  const reportedSubagents = useMemo(() => {
    const children = new Map<string, ConversationOutlineSubagent>();
    for (const subagent of roster.subagents) {
      if (subagent.subagentId.trim() && subagent.subagentId !== agentId && subagentName(subagent)) children.set(subagent.subagentId, subagent);
    }
    return [...children.values()];
  }, [agentId, roster.subagents]);
  const [outputsExpanded, setOutputsExpanded] = useState(() => readExpanded(`${preferenceKey}:outputs`) ?? true);
  const [subagentsPreference, setSubagentsPreference] = useState(() => readExpanded(`${preferenceKey}:subagents`));
  const rosterFailed = roster.status === "error" || roster.error != null;
  const rosterPending = rosterProvider != null && !roster.hasSnapshot && roster.status !== "ready";
  const showSubagents = reportedSubagents.length > 0 || rosterProvider != null && (rosterPending || rosterFailed || !isHostReachable);
  const subagentsExpanded = subagentsPreference ?? true;
  const autoCollapseSubagents = !rosterFailed && !rosterPending && isHostReachable && reportedSubagents.length > 0 && reportedSubagents.every(subagent => subagent.status === "done");
  const [savedArtifacts, setSavedArtifacts] = useState<readonly WorkspaceArtifact[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [requested, setRequested] = useState(false);
  const [outputError, setOutputError] = useState<string | null>(null);
  const epoch = useRef(0);
  const inFlight = useRef<Promise<void> | null>(null);
  const failedCursor = useRef<string | undefined>(undefined);
  const providerRef = useRef(provider);
  providerRef.current = provider;
  const visibleRef = useRef(isVisible);
  visibleRef.current = isVisible;

  const loadArtifacts = useCallback((cursor?: string): Promise<void> => {
    const currentProvider = providerRef.current;
    if (!visibleRef.current || currentProvider == null || currentProvider.scopeKey !== scopeKey || !currentProvider.listArtifacts) return Promise.resolve();
    if (inFlight.current != null) return inFlight.current;
    const listArtifacts = currentProvider.listArtifacts.bind(currentProvider);
    const request = ++epoch.current;
    failedCursor.current = cursor;
    setRequested(true); setLoading(true);
    // Install the flight before dispatch, including synchronously throwing providers.
    const promise = Promise.resolve().then(async () => {
      try {
        if (epoch.current !== request || !visibleRef.current) return;
        const page = await listArtifacts(cursor);
        if (epoch.current !== request || !visibleRef.current) return;
        const currentArtifacts = page.items.filter(artifact => artifact.agentId === agentId);
        setSavedArtifacts(previous => [...new Map([...(cursor ? previous : []), ...currentArtifacts].map(artifact => [artifact.id, artifact])).values()]);
        setNextCursor(page.nextCursor !== cursor ? page.nextCursor : undefined);
        setOutputError(null);
      } catch (error) {
        if (epoch.current === request && visibleRef.current) setOutputError(workspaceFileError(error));
      } finally {
        if (epoch.current === request) { inFlight.current = null; setLoading(false); }
      }
    });
    inFlight.current = promise;
    return promise;
  }, [agentId, scopeKey]);

  useEffect(() => {
    if (isVisible) void loadArtifacts();
    else setLoading(false);
    return () => { epoch.current += 1; inFlight.current = null; };
  }, [isVisible, loadArtifacts]);

  const outputs = useMemo(() => [...new Map([...artifacts, ...savedArtifacts].filter(artifact => artifact.agentId === agentId).map(artifact => [artifact.id, artifact])).values()].sort((left, right) => right.timestampMs - left.timestampMs), [agentId, artifacts, savedArtifacts]);
  const initialLoading = loading || !requested && provider?.listArtifacts != null;
  const toggleOutputs = (next: boolean) => { setOutputsExpanded(next); saveExpanded(`${preferenceKey}:outputs`, next); };
  const toggleSubagents = (next: boolean) => { setSubagentsPreference(next); saveExpanded(`${preferenceKey}:subagents`, next); };

  return <div className="cw-conversation-summary" aria-label={`Outputs and subagents${agentName?.trim() ? ` for ${agentName.trim()}` : ""}`}>
    <SummarySection title="Outputs" count={outputs.length} expanded={outputsExpanded} onToggle={toggleOutputs} ownerKey={sectionOwnerKey} actions={onOpenFiles == null ? undefined : <button className="cw-conversation-summary__icon-button" aria-label="Browse files" title="Browse files" onClick={onOpenFiles} type="button"><CodexIcon name="plus-compact" size={18} /></button>}>
      <ConversationSummaryList items={outputs} getKey={artifact => artifact.id} ariaLabel="Conversation outputs" onKeyDown={moveWithinList} listClassName="cw-conversation-summary__list--outputs"
        onLoadMore={nextCursor ? () => { void loadArtifacts(nextCursor); } : undefined} isLoadingMore={loading}
        empty={outputError ? null : <>
          <li className="cw-conversation-summary__state" role="status" aria-busy={initialLoading || undefined}>{initialLoading ? "Loading outputs…" : "No outputs yet"}</li>
          {!initialLoading && onOpenFiles ? <li><button className="cw-conversation-summary__row" onClick={onOpenFiles} type="button"><span className="cw-conversation-summary__leading"><CodexIcon name="plus-compact" size={18} /></span><ConversationSummaryLabel>Browse files</ConversationSummaryLabel></button></li> : null}
        </>}>
        {artifact => <SummaryArtifactRow artifact={artifact} ownerKey={sectionOwnerKey}
          isVisible={isVisible && outputsExpanded && isHostReachable} onOpenArtifact={onOpenArtifact}
          onResolveArtifactMedia={onResolveArtifactMedia} />}
      </ConversationSummaryList>
      {outputError ? <button className="cw-conversation-summary__row" title={outputError} disabled={loading} aria-busy={loading || undefined} onClick={() => { void loadArtifacts(failedCursor.current); }} type="button"><ConversationSummaryLabel>Couldn’t load all outputs</ConversationSummaryLabel><span className="cw-conversation-summary__meta">{loading ? "Loading…" : "Try again"}</span></button> : null}
    </SummarySection>
    {!showSubagents ? null : <SummarySection title="Subagents" count={reportedSubagents.length} expanded={subagentsExpanded} onToggle={toggleSubagents} ownerKey={sectionOwnerKey} autoCollapse={autoCollapseSubagents}>
      <ConversationSummaryList items={reportedSubagents} getKey={subagent => subagent.subagentId} ariaLabel="Reported subagents" onKeyDown={moveWithinList}
        empty={!rosterFailed && isHostReachable ? <li className="cw-conversation-summary__state" role="status" aria-busy={rosterPending || undefined}>{rosterPending ? "Loading subagents…" : "No subagents yet"}</li> : null}>
        {subagent => <button className="cw-conversation-summary__row" title={`${subagentName(subagent)}${subagent.subagentType.trim() && subagent.title.trim() ? ` · ${subagent.subagentType}` : ""}`} onClick={() => onOpenSubagent(subagent.subagentId)} type="button">
          <span className="cw-conversation-summary__leading"><SubagentIdentityGlyph agentId={subagent.subagentId} /></span>
          <ConversationSummaryLabel>{subagentName(subagent)}</ConversationSummaryLabel>
          {subagent.status === "done" ? null : <AgentActivityLabel variant="continuous" active={subagent.status === "running" && isVisible && subagentsExpanded && isHostReachable} className="cw-conversation-summary__meta" data-status={subagent.status}>{subagent.status === "running" ? "is working" : subagent.status === "error" ? "failed" : "stopped"}</AgentActivityLabel>}
        </button>}
      </ConversationSummaryList>
      {rosterProvider == null && isHostReachable ? null : <SubagentRosterFeedback variant="summary" status={roster.status} error={roster.error}
        hasSubagents={reportedSubagents.length > 0} isHostReachable={isHostReachable} onRetry={roster.refresh} />}
    </SummarySection>}
  </div>;
}
