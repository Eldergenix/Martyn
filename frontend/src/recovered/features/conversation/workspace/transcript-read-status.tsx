import { useEffect, useMemo, useState } from "react";
import type { ChatConnectionFailure } from "../../../../../../source/shared/chat-connection";
import { CodexLoadingIndicator } from "../../../../production/codex-workspace/CodexLoadingIndicator";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { TranscriptNoticeCard } from "../cards/notice/view";
import "./transcript-read-status.css";

export interface TranscriptReadStatusProps {
  readonly scopeKey: string;
  readonly connection: "connecting" | "connected" | "down";
  readonly hasMessages: boolean;
  readonly failure?: ChatConnectionFailure;
  readonly connectionFailure?: ChatConnectionFailure;
  readonly isLoading?: boolean;
  readonly isReconnecting?: boolean;
  readonly onRetry?: () => void | Promise<void>;
  readonly onOpenComputer?: () => void;
}

/** The parent needs actual visibility, since a JSX element can itself render null. */
export function hasTranscriptReadStatus({ connection, hasMessages, failure, connectionFailure, isLoading, isReconnecting }: TranscriptReadStatusProps): boolean {
  return Boolean(failure || connectionFailure || connection === "down" || isReconnecting
    || !hasMessages && (isLoading || connection === "connecting"));
}

/** Read feedback is a footer, not persisted history or a terminal agent outcome. */
export function TranscriptReadStatus(props: TranscriptReadStatusProps) {
  return hasTranscriptReadStatus(props) ? <ScopedTranscriptReadStatus key={props.scopeKey} {...props} /> : null;
}

function ScopedTranscriptReadStatus({ scopeKey, connection, hasMessages, failure, connectionFailure, isLoading = false, isReconnecting = false, onRetry, onOpenComputer }: TranscriptReadStatusProps) {
  const owner = useMemo(() => ({ active: false, pending: false }), [onRetry]);
  const [retryState, setRetryState] = useState<{ owner: typeof owner; failed: boolean; pending: boolean } | null>(null);
  useEffect(() => { owner.active = true; return () => { owner.active = false; }; }, [owner]);
  const currentRetry = retryState?.owner === owner ? retryState : null;
  const pending = isLoading || currentRetry?.pending === true;
  const retry = async () => {
    if (!onRetry || !owner.active || owner.pending || isLoading) return;
    owner.pending = true;
    setRetryState({ owner, failed: false, pending: true });
    try {
      await Promise.resolve().then(() => owner.active ? onRetry() : undefined);
      if (owner.active) setRetryState(null);
    } catch {
      if (owner.active) setRetryState({ owner, failed: true, pending: false });
    } finally { owner.pending = false; }
  };

  const observedFailure = failure ?? connectionFailure;
  if (observedFailure) return <div className="sand-chat-read-status">
    <TranscriptNoticeCard entry={{ kind: "notice", id: `read:${scopeKey}`, timestampMs: 0, text: "", connectionFailure: observedFailure }}
      connectionNoticePresentation="compact" connectionNoticePurpose={failure ? "read" : "connection"} isConnectionReadPending={isLoading} onRetryConnection={onRetry} onOpenConnectionComputer={onOpenComputer} />
  </div>;
  if (connection === "down" || isReconnecting) return <div className="sand-chat-read-status sand-chat-connection-notice sand-chat-connection-notice--compact" aria-busy={pending || undefined} role="status">
    <div className="sand-chat-connection-notice__content">
      <div className="sand-chat-connection-notice__text"><p>{connection === "down" ? "Reconnecting to your computer…" : "Reconnecting to this chat…"}</p></div>
      {onRetry || onOpenComputer ? <div className="sand-chat-connection-notice__actions">
        {onRetry ? <SandButton className="sand-chat-connection-notice__button" pending={pending} onClick={() => void retry()} size="sm" shape="pill" variant="secondary">{pending ? "Retrying…" : "Retry"}</SandButton> : null}
        {onOpenComputer ? <SandButton className="sand-chat-connection-notice__button" onClick={onOpenComputer} size="sm" shape="pill" variant="secondary">Computer details</SandButton> : null}
      </div> : null}
      {currentRetry?.failed ? <p className="sand-chat-connection-notice__retry-error">Retry couldn't start. Try again.</p> : null}
    </div>
  </div>;
  if (!hasMessages && (isLoading || connection === "connecting")) return <div className="sand-chat-read-status__loading" aria-label="Loading conversation" aria-busy="true" role="status"><CodexLoadingIndicator /></div>;
  return null;
}
