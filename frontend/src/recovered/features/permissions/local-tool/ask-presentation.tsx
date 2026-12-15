import { ApprovalCommandBody, ApprovalDetail, ApprovalHeading, ApprovalIdentityIcon, describePermissionValue } from "../approval-presentation";
import { ApprovalReason } from "../approval-reason";
import { localToolPermissionPresentation, type LocalToolPermissionAsk } from "./ask";

// @evidence installed pending-request-item-panel-f0363294db8b.js#charOffset=81069 (Terminal identity)
// @evidence source/shared/local-tool-permission-machinery.ts#describeLocalExec (command vs stdin target)

export function LocalToolPermissionHeading({ ask, titleId, state, status }: { ask: LocalToolPermissionAsk; titleId: string; state: string; status: string }) {
  const presentation = localToolPermissionPresentation(ask);
  return <ApprovalHeading
    title={presentation.title}
    titleId={titleId}
    state={state}
    status={status}
    identity={{ label: presentation.identity === "terminal" ? "Terminal" : "Permissions", icon: <ApprovalIdentityIcon kind={presentation.identity} /> }}
  />;
}

function restoreDisclosureFocus(details: HTMLDetailsElement) {
  if (details.open || !details.isConnected || !document.hasFocus()) return;
  const summary = details.querySelector<HTMLElement>("summary");
  const active = document.activeElement;
  if (active != null && active !== summary && details.contains(active)) summary?.focus({ preventScroll: true });
}

/** Rendered strings stay exact, including whitespace; display never becomes dispatch input. */
function requestedValue(value: unknown): string | null {
  return typeof value === "string" ? value : describePermissionValue(value);
}

/** Fragments keep the compact preview directly within the shared approval card body. */
export function LocalToolPermissionDetails({ ask, historical = false }: { ask: LocalToolPermissionAsk; historical?: boolean }) {
  const presentation = localToolPermissionPresentation(ask);
  const action = requestedValue(ask.action);
  const target = requestedValue(ask.target);
  const reason = ask.description == null ? null : <ApprovalReason reason={ask.description} />;
  const rawDetails = <>
    {action == null ? null : <ApprovalDetail label="Requested action">{action}</ApprovalDetail>}
    {target == null ? null : <ApprovalDetail label="Target">{target}</ApprovalDetail>}
  </>;
  if (historical) return action == null && target == null && reason == null ? null : <details className="sand-approval-history" onToggle={event => restoreDisclosureFocus(event.currentTarget)}>
    <summary>View requested action</summary>{reason}{rawDetails}
  </details>;
  return <>
    {reason}
    {presentation.preview == null ? rawDetails : <>
      <ApprovalCommandBody command={presentation.preview.value} label={presentation.preview.label} />
      <details className="sand-approval-history" onToggle={event => restoreDisclosureFocus(event.currentTarget)}><summary>View requested action</summary>{rawDetails}</details>
    </>}
  </>;
}
