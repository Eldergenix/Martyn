import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { chatConnectionFailureCopy, classifyChatConnectionFailure } from "../../../../../../source/shared/chat-connection";
import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import { CodexLoadingIndicator } from "../../../../production/codex-workspace/CodexLoadingIndicator";
import { isCapabilityUnavailableFailure } from "../../../runtime/source-boundary";
import type { ConversationOutlineProvider } from "./conversation-outline-provider";
import { conversationOutlineActivity } from "./conversation-outline-activity";
import { ConversationTranscript, type RenderMessageContextReference } from "./transcript";
import { subagentTranscriptEntries } from "./subagent-transcript-projection";
import { isHiddenTranscriptUserMessage } from "./model";
import type { ConversationOutlineSubagentStatus } from "./conversation-outline-view";

export interface SubagentConversationReaderProps {
  readonly agentId: string;
  readonly agentName: string;
  readonly status: ConversationOutlineSubagentStatus;
  readonly provider: ConversationOutlineProvider;
  readonly isHostReachable: boolean;
  readonly isVisible: boolean;
  readonly onOpenExternal?: (url: string) => void | Promise<unknown>;
  readonly renderContextReference?: RenderMessageContextReference;
  readonly onReviewParentActions?: (trigger: HTMLButtonElement) => void;
  readonly onOpenConnectionComputer?: () => void;
  readonly onOpenSubagent?: (observationId: string) => void;
}

/** Codex's selected subagent uses the same transcript leaves as the main chat. */
export function SubagentConversationReader({ agentId, agentName, status, provider, isHostReachable, isVisible,
  onOpenExternal, renderContextReference, onReviewParentActions, onOpenConnectionComputer, onOpenSubagent }: SubagentConversationReaderProps) {
  const handle = useMemo(() => provider.snapshotsFor(agentId), [provider, agentId]);
  const snapshot = useSyncExternalStore(handle.subscribe, handle.get, handle.get);
  // Reachability and visibility pause a retained stream; only actual lifecycle
  // state or a matching terminal receipt can settle the shared transcript.
  const running = status === "running";
  const readFailed = snapshot.status === "error" || snapshot.status === "loading" && snapshot.error != null;
  // A whole-history read failure has no reliable native source ownership.
  const readFailure = useMemo(() => readFailed ? { ...classifyChatConnectionFailure(snapshot.error),
    ...(snapshot.status === "loading" ? { retrying: true as const } : {}) } : undefined,
    [readFailed, snapshot.error, snapshot.status]);
  const entries = useMemo(() => {
    const received = subagentTranscriptEntries(snapshot.items, agentName);
    if (!isHostReachable || !readFailure || received.some(entry => entry.kind === "notice" && entry.connectionFailure != null)) return received;
    // This failed read belongs to the desktop address, not a native turn. Do
    // not manufacture an observed native agent or submission identity.
    return [...received, { kind: "notice" as const, id: `subagent-read-unavailable:${JSON.stringify([snapshot.accountKey, agentId, snapshot.generation])}`,
      text: chatConnectionFailureCopy(readFailure).detail, timestampMs: 0, connectionFailure: readFailure }];
  }, [snapshot.items, snapshot.accountKey, snapshot.generation, agentId, agentName, isHostReachable, readFailure]);
  const hasConnectionNotice = entries.some(entry => entry.kind === "notice" && entry.connectionFailure != null);
  const retrying = snapshot.status === "loading" || readFailure?.retrying === true || entries.some(entry => entry.kind === "notice" && entry.connectionFailure?.retrying === true);
  const hasVisibleEntries = entries.some(entry => !isHiddenTranscriptUserMessage(entry));
  const activity = useMemo(() => conversationOutlineActivity(snapshot.items, running, !isHostReachable), [snapshot.items, running, isHostReachable]);
  const loading = isHostReachable && !hasVisibleEntries && (snapshot.status === "idle" || snapshot.status === "loading");
  const canRetry = isHostReachable && isVisible && hasConnectionNotice && !isCapabilityUnavailableFailure(snapshot.error);
  const scope = useMemo(() => ({ provider, agentId, accountKey: snapshot.accountKey, generation: snapshot.generation }),
    [provider, agentId, snapshot.accountKey, snapshot.generation]);
  const owner = useRef({ mounted: true, scope, isVisible, isHostReachable, hasConnectionNotice, canRetry, retrying, onOpenConnectionComputer });
  owner.current = { ...owner.current, scope, isVisible, isHostReachable, hasConnectionNotice, canRetry, retrying, onOpenConnectionComputer };
  const ownsRead = () => {
    const current = owner.current;
    if (!current.mounted || current.scope !== scope || !current.isVisible || !current.hasConnectionNotice) return false;
    const latest = provider.snapshotsFor(agentId).get();
    return latest.agentId === agentId && latest.accountKey === scope.accountKey && latest.generation === scope.generation;
  };
  const refresh = async () => {
    if (!ownsRead() || !owner.current.isHostReachable || !owner.current.canRetry || owner.current.retrying) return;
    await provider.refresh(agentId);
  };
  const openComputer = () => {
    if (!ownsRead() || owner.current.onOpenConnectionComputer !== onOpenConnectionComputer) return;
    onOpenConnectionComputer?.();
  };

  useEffect(() => {
    owner.current.mounted = true;
    return () => { owner.current.mounted = false; };
  }, []);

  useEffect(() => {
    if (!isVisible || !isHostReachable) return;
    return provider.retain(agentId, status === "running" ? { pollIntervalMs: 2000 } : undefined);
  }, [provider, agentId, isVisible, isHostReachable, status]);

  return <div className="praxa-subagent-conversation" data-status={snapshot.status}>
    {!isHostReachable && !hasConnectionNotice ? <div className="praxa-subagent-panel__feedback" role="status">
      <CursorIcon name="info" size={14} /><span>Reconnecting…</span>
    </div> : null}
    {activity.activity.phase === "approval" && isHostReachable && isVisible && onReviewParentActions != null
      ? <div className="praxa-subagent-panel__approval-actions"><button type="button" aria-haspopup="dialog" onClick={event => onReviewParentActions(event.currentTarget)}>
        <CursorIcon name="shield" size={14} /><span>Review parent chat actions</span><CursorIcon name="chevron-right" size={14} />
      </button></div> : null}
    {loading ? <div className="praxa-subagent-panel__loading" role="status" aria-label="Loading subagent conversation" aria-busy="true">
      <span className="praxa-subagent-panel__sr">Loading subagent conversation…</span>
      <CodexLoadingIndicator />
    </div> : !hasVisibleEntries ? !isHostReachable || readFailed ? null : <p className="praxa-subagent-panel__empty" role="status">No conversation activity yet.</p>
      : <ConversationTranscript conversationKey={`subagent:${snapshot.accountKey ?? ""}:${agentId}:${snapshot.generation}`} referenceAgentId={agentId}
        onOpenSubagent={isVisible ? onOpenSubagent : undefined}
        entries={entries} isAgentRunning={running} isAgentSettled={!running} isReadOnly isTransportDown={!isHostReachable} isVisible={isVisible}
        connectionNoticePresentation="compact" readConnectionFailure={readFailure} isConnectionReadPending={snapshot.status === "loading"} onRetryConnection={canRetry ? refresh : undefined}
        onOpenConnectionComputer={isVisible && onOpenConnectionComputer != null ? openComputer : undefined}
        onCopyMessage={async entry => { if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable."); await navigator.clipboard.writeText(entry.text); }}
        onOpenExternal={onOpenExternal} renderContextReference={renderContextReference} />}
  </div>;
}
