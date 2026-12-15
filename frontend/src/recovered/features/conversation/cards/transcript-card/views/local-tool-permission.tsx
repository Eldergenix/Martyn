import { useId } from "react";
import { LocalToolPermissionPrompt, localToolPermissionOutcomeText } from "../../../../permissions/local-tool/view";
import { ApprovalCardBody } from "../../../../permissions/approval-presentation";
import { LocalToolPermissionDetails, LocalToolPermissionHeading } from "../../../../permissions/local-tool/ask-presentation";
import { projectLeafEntry, useTranscriptCardLeafProviders, type TranscriptCardLeafProps } from "./shared";
import "./request-card.css";

// @evidence src/app/dist/renderer/assets/view-DW7RVxhH.js#byteLength=303 (local-tool-permission card leaf)
// @evidence src/app/dist/renderer/assets/view-DW7RVxhH.js#SHA256=eab3497c94fe6b3ba501fb72ecf13121ea7bd866d97d1051cf63a28f5f8aaf04
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5361209 (exact prompt action/state surface)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=5629506 (existing local-tool permission bridge store)

/**
 * The shipped lazy leaf delegates directly to the existing permission prompt.
 * Missing store/RPC ownership renders the requested details without actionable choices.
 */
export function LocalToolPermissionTranscriptCard(props: TranscriptCardLeafProps) {
  const entry = projectLeafEntry(props.entry);
  const providers = useTranscriptCardLeafProviders();
  const titleId = useId();
  if (entry == null || entry.message.type !== "local-tool-permission") return null;
  const unavailableReason = props.isStale === true && entry.message.ask.status === "pending"
    ? "This request is no longer current and cannot be answered from this chat."
    : providers?.approvalUnavailable?.localTool;
  if (providers?.localToolPermissionStore == null || providers.resolveLocalToolPermission == null) {
    const ask = entry.message.ask;
    const state = ask.status === "pending" ? "unavailable" : ask.status;
    const status = state === "unavailable" ? "Unavailable" : state === "always" ? "Always allowed" : state === "never" ? "Never allowed" : state === "denied" ? "Denied" : state === "expired" ? "Expired" : "Allowed once";
    return <section aria-labelledby={titleId} aria-describedby={`${titleId}-scope`} className="sand-approval-card sand-request-card" data-state={state}>
      <ApprovalCardBody>
      <LocalToolPermissionHeading ask={ask} titleId={titleId} state={state} status={status} />
      <LocalToolPermissionDetails ask={ask} historical={ask.status !== "pending"} />
      <p id={`${titleId}-scope`} className={ask.status === "pending" ? "sand-approval-scope" : undefined}>{ask.status === "pending" ? unavailableReason ?? "This request cannot be answered from this chat." : localToolPermissionOutcomeText(ask.status)}</p>
      </ApprovalCardBody>
    </section>;
  }
  return <LocalToolPermissionPrompt
    key={JSON.stringify([providers.scope.accountSlot, providers.scope.agentId, entry.id, entry.message.ask.requestId])}
    agentId={providers.scope.agentId}
    ask={entry.message.ask}
    entryId={entry.id}
    scopeKey={providers.scope.accountSlot ?? undefined}
    resolveLocalToolPermission={providers.resolveLocalToolPermission}
    store={providers.localToolPermissionStore}
    unavailableReason={unavailableReason}
  />;
}

export default LocalToolPermissionTranscriptCard;
