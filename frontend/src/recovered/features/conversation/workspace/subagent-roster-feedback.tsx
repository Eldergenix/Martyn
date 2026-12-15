import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import { isCapabilityUnavailableFailure } from "../../../runtime/source-boundary";
import type { ConversationOutlineStatus } from "./conversation-outline-provider";

export interface SubagentRosterFeedbackProps {
  readonly status: ConversationOutlineStatus;
  readonly error: unknown | null;
  readonly hasSubagents: boolean;
  readonly isHostReachable: boolean;
  readonly variant: "summary" | "panel";
  readonly onRetry: () => void;
}

/** Both roster views describe the same reported data and exact retry owner. */
export function SubagentRosterFeedback({ status, error, hasSubagents, isHostReachable, variant, onRetry }: SubagentRosterFeedbackProps) {
  const unavailable = isCapabilityUnavailableFailure(error);
  const failed = status === "error" || error != null;
  if (isHostReachable && !failed) return null;
  const busy = status === "loading";
  const message = !isHostReachable
    ? hasSubagents ? "Reconnecting… Showing the last reported subagents." : "Reconnecting… Subagents are unavailable."
    : unavailable ? "Subagents aren’t available for this chat."
      : hasSubagents ? "Subagent updates are unavailable. Showing the last reported roster." : "Subagents are unavailable.";
  const canRetry = isHostReachable && !unavailable;
  return <div className={variant === "summary" ? "cw-conversation-summary__feedback" : "praxa-subagent-panel__feedback"}
    role={canRetry && !busy ? "alert" : "status"} aria-busy={busy || undefined}>
    {variant === "panel" ? <CursorIcon name="info" size={14} /> : null}
    <span>{message}</span>
    {canRetry ? <button type="button" disabled={busy} aria-busy={busy || undefined} onClick={onRetry}>{busy ? "Loading…" : variant === "summary" ? "Try again" : "Retry"}</button> : null}
  </div>;
}
