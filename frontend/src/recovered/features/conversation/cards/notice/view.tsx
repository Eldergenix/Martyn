import { useEffect, useMemo, useState } from "react";
import { chatConnectionFailureCopy } from "../../../../../../../source/shared/chat-connection";
import { SandButton } from "../../../../ui/sand-kit-primitives";
import type { TranscriptNotice } from "../../workspace/model";
import { TranscriptCardTimestamp } from "../timeline-event";
import "./connection-notice.css";

// @evidence src/app/dist/renderer/assets/view-1r0bwdK4.js#byteOffset=172 (notice card utility frame)
// @evidence src/app/dist/renderer/assets/view-1r0bwdK4.js#byteOffset=253 (notice card selector)
const NOTICE_CLASS = "sand-notice sand-amitd3 sand-1yrsyyn sand-nuq7ks sand-10b6aqq sand-f18ygs sand-2b8uid";
export type ConnectionNoticePresentation = "centered" | "compact";

/** Shipped notice:notice transcript card, mounted at the existing notice union branch. */
export function TranscriptNoticeCard({ entry, onRetryConnection, onOpenConnectionComputer, connectionNoticePresentation = "compact", connectionNoticePurpose = "read", isConnectionReadPending = false }: {
  entry: TranscriptNotice;
  onRetryConnection?(): void | Promise<void>;
  onOpenConnectionComputer?(): void;
  connectionNoticePresentation?: ConnectionNoticePresentation;
  connectionNoticePurpose?: "read" | "connection";
  isConnectionReadPending?: boolean;
}) {
  if (entry.connectionFailure) return <ChatConnectionNotice entry={entry}
    onRetry={onRetryConnection} onOpenComputer={onOpenConnectionComputer} presentation={connectionNoticePresentation} purpose={connectionNoticePurpose} isConnectionReadPending={isConnectionReadPending} />;
  return <div className="sand-transcript-row" data-entry-id={entry.id} role="note">
    <div className={NOTICE_CLASS}><span>{entry.text}</span></div>
    <TranscriptCardTimestamp timestampMs={entry.timestampMs} />
  </div>;
}

/** Uses the existing observation; Retry does not resubmit or cancel any agent action. */
function ChatConnectionNotice({ entry, onRetry, onOpenComputer, presentation, purpose, isConnectionReadPending }: {
  entry: TranscriptNotice;
  onRetry?(): void | Promise<void>;
  onOpenComputer?(): void;
  presentation: ConnectionNoticePresentation;
  purpose: "read" | "connection";
  isConnectionReadPending: boolean;
}) {
  const observationRetrying = isConnectionReadPending || entry.connectionFailure?.retrying === true;
  const owner = useMemo(() => ({ mounted: false, retrying: false, observationRetrying }), [entry.id, onRetry]);
  owner.observationRetrying = observationRetrying;
  const [retryState, setRetryState] = useState<{ owner: typeof owner; retrying: boolean; failed: boolean } | null>(null);
  const currentRetry = retryState?.owner === owner ? retryState : null;
  useEffect(() => { owner.mounted = true; return () => { owner.mounted = false; }; }, [owner]);
  const copy = chatConnectionFailureCopy(entry.connectionFailure!);
  const retry = async () => {
    if (!onRetry || !owner.mounted || owner.retrying || owner.observationRetrying) return;
    owner.retrying = true; setRetryState({ owner, retrying: true, failed: false });
    try {
      await Promise.resolve().then(() => owner.mounted ? onRetry() : undefined);
      if (owner.mounted) setRetryState(null);
    }
    catch { if (owner.mounted) setRetryState({ owner, retrying: false, failed: true }); }
    finally {
      owner.retrying = false;
    }
  };
  const pending = currentRetry?.retrying === true || observationRetrying;
  return <div className={`sand-transcript-row sand-chat-connection-notice sand-chat-connection-notice--${presentation}`} data-entry-id={entry.id} role="alert" data-presentation={presentation} aria-busy={pending || undefined}>
    <div className="sand-chat-connection-notice__content">
      <div className="sand-chat-connection-notice__text">{presentation === "centered" ? <h3>{copy.title}</h3> : null}<p>{presentation === "compact" && purpose === "read" ? "Couldn't load messages. " : ""}{copy.detail}</p></div>
      {onRetry || entry.connectionFailure?.reason === "computer" && onOpenComputer ? <div className="sand-chat-connection-notice__actions">
        {onRetry ? <SandButton className="sand-chat-connection-notice__button" onClick={() => void retry()} pending={pending} size="sm" shape="pill" variant="secondary">{pending ? "Retrying…" : "Retry"}</SandButton> : null}
        {entry.connectionFailure?.reason === "computer" && onOpenComputer ? <SandButton className="sand-chat-connection-notice__button" onClick={onOpenComputer} size="sm" shape="pill" variant="secondary">Computer details</SandButton> : null}
      </div> : null}
      {currentRetry?.failed ? <p className="sand-chat-connection-notice__retry-error">Retry couldn't start. Try again.</p> : null}
    </div>
  </div>;
}
