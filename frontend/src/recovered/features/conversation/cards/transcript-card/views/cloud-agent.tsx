import { useEffect, useId, useRef, useState } from "react";
import "./cloud-agent.css";
import type { CloudAgentInfo, CloudAgentStatus } from "../cloud-agent-provider";
import { projectLeafEntry, useTranscriptCardLeafProviders, type TranscriptCardLeafProps } from "./shared";

// @evidence src/app/dist/renderer/assets/view-CizPQWLy.js#byteOffset=0 (cloud-agent card leaf)
// @evidence src/app/dist/renderer/assets/view-CizPQWLy.js#byteOffset=1912 (cloud-agent provider/context/open lifecycle)
// @evidence src/app/dist/renderer/assets/view-CizPQWLy.js#byteOffset=5912 (status, PR, branch, stats, and actions)
// @reference .cache/codex-reference/local-conversation-turn-ccc9d0fc20e5.js (named agent activity and navigation)

const statusLabels: Record<CloudAgentStatus, { label: string; tone: string }> = {
  creating: { label: "Starting", tone: "accent" },
  running: { label: "Running", tone: "accent" },
  finished: { label: "Completed", tone: "done" },
  error: { label: "Failed", tone: "danger" },
  expired: { label: "Expired", tone: "danger" },
  unknown: { label: "Status unavailable", tone: "muted" },
};

function filesChangedLabel(count: number): string {
  return `${count} file${count === 1 ? "" : "s"} changed`;
}

function CloudAgentIcon() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3v3m-3-3h6M5 7h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM7 11h.01M13 11h.01M7 14h6" /></svg>;
}

function CloudAgentStatusBadge({ status, stale }: { status: CloudAgentStatus; stale: boolean }) {
  const projection = stale ? { label: "Status unavailable", tone: "muted" } : statusLabels[status];
  return <span className={`sand-cursor-agent-card__status sand-cursor-agent-card__status--${projection.tone}`} data-tone={projection.tone} role="status">
    {projection.tone === "accent" ? <span aria-hidden="true" className="sand-cursor-agent-card__status-spinner" /> : projection.tone === "done" ? <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m3 8 3 3 7-7" /></svg> : projection.tone === "danger" ? <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="8" cy="8" r="6" /><path d="M8 4.5v4m0 3h.01" /></svg> : <span aria-hidden="true" className="sand-cursor-agent-card__status-dot" />}
    {projection.label}
  </span>;
}

function CloudAgentBranch({ info, onOpenPr, disabled }: { info: CloudAgentInfo; onOpenPr?: (url: string) => void; disabled: boolean }) {
  const branch = info.branchName?.trim();
  const prUrl = info.prUrl?.trim();
  const prState = info.prState === "draft" ? "Draft" : info.prState === "open" ? "Open" : info.prState === "merged" ? "Merged" : info.prState === "closed" ? "Closed" : null;
  if (!branch && info.prNumber == null) return null;
  const content = <><svg aria-hidden="true" width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="5" cy="4" r="2" /><circle cx="5" cy="16" r="2" /><circle cx="15" cy="5" r="2" /><path d="M5 6v8m0-4h5a5 5 0 0 0 5-3" /></svg>{branch ? <span className="sand-cursor-agent-card__branch-name">{branch}</span> : null}{info.prNumber == null ? null : <span className="sand-cursor-agent-card__pr-number">PR #{info.prNumber}</span>}{prState ? <span className="sand-cursor-agent-card__pr-state">{prState}</span> : null}</>;
  return prUrl && onOpenPr ? <button className="sand-cursor-agent-card__branch" data-pr-state={info.prState} disabled={disabled} onClick={() => onOpenPr(prUrl)} title={branch ? `Review pull request for ${branch}` : "Review pull request"} type="button">{content}<span aria-hidden="true" className="sand-cursor-agent-card__external">↗</span></button> : <span className="sand-cursor-agent-card__branch" data-pr-state={info.prState} title={branch}>{content}</span>;
}

interface CloudAgentBodyProps {
  info: CloudAgentInfo | null;
  entryTitle?: string;
  bcId: string;
  onOpen: () => void;
  onOpenPr?: (url: string) => void;
  onRetry?: () => void;
  disabled: boolean;
  isPending: boolean;
  stale: boolean;
  opening: boolean;
  actionError: string | null;
}

function CloudAgentBody({ info, entryTitle, bcId, onOpen, onOpenPr, onRetry, disabled, isPending, stale, opening, actionError }: CloudAgentBodyProps) {
  const titleId = useId();
  const detailsId = useId();
  const [expanded, setExpanded] = useState(false);
  const title = info?.name?.trim() || entryTitle?.trim() || "Cloud agent";
  const prompt = info?.prompt?.trim();
  const prUrl = info?.prUrl?.trim();
  const hasChanges = (info?.filesChanged ?? 0) > 0;
  const hasResult = Boolean(info?.branchName?.trim() || info?.prNumber != null || hasChanges);
  return <article aria-labelledby={titleId} className="sand-cursor-agent-card" data-status={stale ? "unknown" : info?.status ?? "unknown"} aria-busy={info == null && isPending}>
    <div className="sand-cursor-agent-card__content">
      <div className="sand-cursor-agent-card__header">
        <span className="sand-cursor-agent-card__agent-icon"><CloudAgentIcon /></span>
        <div className="sand-cursor-agent-card__title-slot">
          <button className="sand-cursor-agent-card__title-button" disabled={disabled || opening} onClick={onOpen} title={`Open ${title}`} type="button"><span className="sand-cursor-agent-card__title" id={titleId}>{title}</span></button>
          {title !== "Cloud agent" ? <span className="sand-cursor-agent-card__kind">Cloud agent</span> : null}
        </div>
        {info ? <CloudAgentStatusBadge status={info.status} stale={stale} /> : <span className="sand-cursor-agent-card__status sand-cursor-agent-card__status--muted" role="status">{isPending ? <><span aria-hidden="true" className="sand-cursor-agent-card__status-spinner" />Loading…</> : "Unavailable"}</span>}
      </div>
      {prompt && !expanded ? <p className="sand-cursor-agent-card__prompt sand-cursor-agent-card__prompt--preview">{prompt}</p> : null}
      {info && hasResult ? <div className="sand-cursor-agent-card__result">
        <CloudAgentBranch info={info} onOpenPr={onOpenPr} disabled={disabled} />
        {hasChanges ? <div className="sand-cursor-agent-card__stats"><span className="sand-cursor-agent-card__stats-files">{filesChangedLabel(info.filesChanged ?? 0)}</span><span className="sand-cursor-agent-card__stat-numbers">{(info.linesAdded ?? 0) > 0 ? <span className="sand-cursor-agent-card__lines-added">+{info.linesAdded}</span> : null}{(info.linesRemoved ?? 0) > 0 ? <span className="sand-cursor-agent-card__lines-removed">−{info.linesRemoved}</span> : null}</span></div> : null}
      </div> : null}
      {stale && info ? <div className="sand-cursor-agent-card__notice" role="status"><span>Showing the last received update.</span>{onRetry && !disabled ? <button type="button" disabled={isPending} onClick={onRetry}>{isPending ? "Refreshing…" : "Refresh"}</button> : null}</div> : info == null ? <div className="sand-cursor-agent-card__notice" role="status"><span>{isPending ? "Fetching agent details…" : "Agent details unavailable."}</span>{onRetry && !disabled && !isPending ? <button type="button" onClick={onRetry}>Retry</button> : null}</div> : null}
      {expanded ? <div className="sand-cursor-agent-card__details" id={detailsId}>
        {prompt ? <div className="sand-cursor-agent-card__task"><span className="sand-cursor-agent-card__detail-label">Assigned task</span><p className="sand-cursor-agent-card__prompt">{prompt}</p></div> : null}
        {stale && info ? <div className="sand-cursor-agent-card__detail-row"><span className="sand-cursor-agent-card__detail-label">Last reported status</span><span>{statusLabels[info.status].label}</span></div> : null}
        <div className="sand-cursor-agent-card__detail-row"><span className="sand-cursor-agent-card__detail-label">Agent ID</span><code className="sand-cursor-agent-card__identity">{bcId}</code></div>
      </div> : null}
      {actionError ? <p className="sand-cursor-agent-card__error" role="alert">{actionError}</p> : null}
      <div className="sand-cursor-agent-card__footer">
        <button className="sand-cursor-agent-card__disclosure" type="button" aria-expanded={expanded} aria-controls={expanded ? detailsId : undefined} onClick={() => setExpanded((current) => !current)}><svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m6 3 5 5-5 5" /></svg>{expanded ? "Hide details" : "Details"}</button>
        <div className="sand-cursor-agent-card__actions">
          {prUrl && onOpenPr ? <button className="sand-cursor-agent-card__view-pr" disabled={disabled} onClick={() => onOpenPr(prUrl)} title="Review pull request" type="button">Review pull request <span aria-hidden="true">↗</span></button> : null}
          <button className="sand-cursor-agent-card__open" disabled={disabled || opening} onClick={onOpen} title={`Open ${title}`} type="button">{opening ? "Opening…" : "Open agent"}<span aria-hidden="true">↗</span></button>
        </div>
      </div>
    </div>
  </article>;
}

export function CloudAgentTranscriptCard(props: TranscriptCardLeafProps) {
  const entry = projectLeafEntry(props.entry);
  const providers = useTranscriptCardLeafProviders();
  const provider = providers?.cloudAgents ?? null;
  const [version, setVersion] = useState(0);
  const [opening, setOpening] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const activeOpenAction = useRef<symbol | null>(null);
  const actionGeneration = useRef(0);
  const bcId = entry?.message.type === "cursor-agent" ? entry.message.bcId : "";
  const accountSlot = providers?.scope.accountSlot ?? null;
  const agentId = providers?.scope.agentId ?? null;
  useEffect(() => {
    if (provider == null || bcId.length === 0) return;
    // Establish scope before observing; the shell's scope effect runs after leaf effects.
    provider.setScope({ accountSlot, agentId });
    const watcher = provider.watchInfo(bcId);
    setVersion((current) => current + 1);
    const unsubscribe = watcher.subscribe(() => setVersion((current) => current + 1));
    return () => { unsubscribe(); watcher.release(); };
  }, [accountSlot, agentId, bcId, provider]);
  useEffect(() => {
    activeOpenAction.current = null;
    actionGeneration.current += 1;
    setActionError(null);
    setOpening(false);
    return () => { activeOpenAction.current = null; actionGeneration.current += 1; };
  }, [accountSlot, agentId, bcId, provider]);
  void version;
  if (entry?.message.type !== "cursor-agent") return null;
  const snapshot = provider?.getSnapshot(bcId);
  const info = snapshot?.status === "ready" ? snapshot.value : snapshot?.previous ?? null;
  const isPending = snapshot?.status === "loading";
  const disabled = props.isStale === true || provider == null || agentId == null;
  const stale = props.isStale === true || snapshot?.status === "failed" || (snapshot?.status === "empty" && info != null);
  return <CloudAgentBody key={JSON.stringify([accountSlot, agentId, bcId])} info={info} entryTitle={entry.message.title} bcId={bcId} isPending={isPending} stale={stale} disabled={disabled} opening={opening} actionError={actionError} onRetry={provider?.refresh == null ? undefined : () => {
    if (disabled || isPending || provider == null || provider.refresh == null) return;
    const generation = actionGeneration.current;
    setActionError(null);
    void provider.refresh(bcId).catch((cause: unknown) => {
      if (actionGeneration.current === generation) setActionError(cause instanceof Error ? cause.message : "Couldn’t refresh this agent. Try again.");
    });
  }} onOpen={() => {
    if (disabled || opening || activeOpenAction.current != null || provider == null) return;
    const action = Symbol("open-agent");
    activeOpenAction.current = action;
    setOpening(true);
    setActionError(null);
    void provider.open(bcId).catch((cause: unknown) => {
      if (activeOpenAction.current === action) setActionError(cause instanceof Error ? cause.message : "Couldn’t open this agent. Try again.");
    }).finally(() => {
      if (activeOpenAction.current === action) { activeOpenAction.current = null; setOpening(false); }
    });
  }} onOpenPr={providers?.onOpenPullRequest} />;
}

export default CloudAgentTranscriptCard;
