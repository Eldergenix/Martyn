import { useCallback, useEffect, useId, useMemo, useRef, useSyncExternalStore } from "react";
import type { AutoReviewApprovalActionState } from "../auto-review-actions";
import type { AutoReviewApproval, AutoReviewSurface } from "../protocol";
import { projectLeafEntry, useTranscriptCardLeafProviders, type TranscriptCardLeafProps } from "./shared";
import { ApprovalCardBody, ApprovalCommandBody, ApprovalDetail, ApprovalHeading, ApprovalIdentityIcon } from "../../../../permissions/approval-presentation";
import { ApprovalReason } from "../../../../permissions/approval-reason";
import { ApprovalDecisions, type ApprovalDecisionControl } from "../../../../permissions/approval-decisions";
import "../../../../permissions/approval-controls.css";
import "./request-card.css";

// @evidence src/app/dist/renderer/assets/view-QqBtBG74.js#byteOffset=0 (auto-review approval leaf)
// @evidence src/app/dist/renderer/assets/view-QqBtBG74.js#byteOffset=2575 (Always-allow persistence fallback)
// @evidence src/app/dist/renderer/assets/view-QqBtBG74.js#byteOffset=2771 (approval resolution and stale projection)
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=827983 (resolveAutoReviewApproval action facade)
// @evidence installed app-initial-f9b16fbf8fc7.js#charOffset=10910155 (e5c request-card header/footer)
// @evidence installed pending-request-item-panel-f0363294db8b.js#charOffset=81069 (Terminal identity for shell approval)
// @evidence installed pending-request-item-panel-f0363294db8b.js#charOffset=75144 (direct command approval question)

const NOOP_SUBSCRIBE = () => () => {};
const PENDING_STATE: AutoReviewApprovalActionState = { status: "pending" };

const SURFACE_COPY: Record<string, { title: string; subject: string }> = {
  host_shell: { title: "Allow the agent to run this command?", subject: "command" },
  box_shell: { title: "Allow the agent to run this command?", subject: "command" },
  mcp: { title: "The agent wants to use a connected service", subject: "details" },
  computer: { title: "Review this action", subject: "details" },
  automation_write: { title: "Review this action", subject: "details" },
  cloud_agent: { title: "Review this action", subject: "details" },
  subagent: { title: "The agent wants to run a task", subject: "details" },
};

function surfaceCopy(surface: AutoReviewSurface): { title: string; subject: string } {
  return SURFACE_COPY[surface] ?? { title: "Review this action", subject: "details" };
}

function locationForSurface(surface: AutoReviewSurface): string | undefined {
  if (surface === "host_shell") return "Runs on your local computer";
  if (surface === "box_shell" || surface === "computer") return "Runs on Praxa's computer";
  return undefined;
}

function redactProposedRule(value: string | undefined): string | undefined {
  if (value == null || value.trim().length === 0) return undefined;
  const redacted = value
    .replace(/https?:\/\/[^\s"'`]+/gi, (candidate) => {
      try {
        const normalized = new URL(candidate).href.replace(/^(https?:\/\/)[^/?#]*@/i, "$1");
        return normalized.split("#")[0]?.split("?")[0] ?? normalized;
      } catch {
        return candidate;
      }
    })
    .replace(/((?:--)?(?:api[_-]?key|authorization|credential|password|secret|signature|token)\s*(?:=|:|\s)\s*)(?:"[^"]*"|'[^']*'|[^\s]+)/gi, "$1…")
    .replace(/\bBearer\s+[^\s"'`]+/gi, "Bearer …")
    .replace(/\b(?:sk[-_]|gh[pousr]_|xox[baprs]-|AIza)[A-Za-z0-9+/_=-]+/gi, "…")
    .replace(/\s+/g, " ")
    .trim();
  return redacted.length > 0 ? redacted : undefined;
}

function statusLabel(status: AutoReviewApproval["status"] | "failed" | "stale" | "unavailable"): string | undefined {
  switch (status) {
    case "approved": return "Allowed once";
    case "always": return "Always allowed";
    case "denied": return "Denied";
    case "expired": return "Expired";
    case "failed": return "Status unavailable";
    case "stale": return "Expired";
    default: return undefined;
  }
}

function useApprovalActionState(
  action: ReturnType<NonNullable<NonNullable<ReturnType<typeof useTranscriptCardLeafProviders>>["autoReviewApproval"]>> | null,
  initial: AutoReviewApprovalActionState,
): AutoReviewApprovalActionState {
  const subscribe = useCallback((listener: () => void) => action?.subscribe(listener) ?? NOOP_SUBSCRIBE(), [action]);
  const read = useCallback(() => action?.getState() ?? initial, [action, initial]);
  return useSyncExternalStore(subscribe, read, read);
}

function restoreDisclosureFocus(details: HTMLDetailsElement) {
  if (details.open || !details.isConnected || !document.hasFocus()) return;
  const summary = details.querySelector<HTMLElement>("summary");
  const active = document.activeElement;
  if (active != null && active !== summary && details.contains(active)) summary?.focus({ preventScroll: true });
}

function AutoReviewApprovalBody({ approval, entryId, isStale }: { approval: AutoReviewApproval; entryId: string; isStale: boolean }) {
  const providers = useTranscriptCardLeafProviders();
  const unavailableReason = providers?.approvalUnavailable?.autoReview;
  const titleId = useId();
  const card = useRef<HTMLElement>(null);
  const controls = useRef<HTMLDivElement | null>(null);
  const retainControlFocus = useCallback((element: HTMLDivElement | null) => {
    const previous = controls.current;
    if (element == null && previous?.isConnected && card.current?.isConnected && document.hasFocus()
      && document.activeElement != null && previous.contains(document.activeElement)) card.current.focus({ preventScroll: true });
    controls.current = element;
  }, []);
  const actionInput = useMemo(() => ({
    entryId,
    requestId: approval.requestId,
    agentId: providers?.scope.agentId ?? null,
    status: approval.status,
    proposedRule: approval.proposedRule,
  }), [approval.requestId, approval.status, approval.proposedRule, entryId, providers?.scope.agentId]);
  const action = useMemo(() => unavailableReason == null ? providers?.autoReviewApproval?.(actionInput) ?? null : null, [actionInput, providers?.autoReviewApproval, unavailableReason]);
  useEffect(() => () => action?.dispose(), [action]);
  const initialState = useMemo<AutoReviewApprovalActionState>(() => approval.status === "pending" ? PENDING_STATE : { status: "settled", resolution: approval.status }, [approval.status]);
  const state = useApprovalActionState(action, initialState);
  const canAct = approval.status === "pending" && (state.status === "pending" || state.status === "failed") && action != null && providers?.scope.agentId != null && !isStale;
  const copy = surfaceCopy(approval.surface);
  const isShell = approval.surface === "host_shell" || approval.surface === "box_shell";
  const summary = approval.command ?? approval.summary;
  const hideSummary = summary.trim().length === 0;
  // Other surfaces can use `command` for service/JSON prose. The legacy shell
  // projection can also be truncated; display and copy never become execution bytes.
  const hasShellPreview = isShell && approval.command != null && !hideSummary;
  const redactedRule = redactProposedRule(approval.proposedRule);
  const settledNote = state.status === "settled" && state.resolution === "always"
    ? "A rule allowing matching actions was saved in Auto-review settings."
    : undefined;
  const resolve = (resolution: "approved" | "always" | "denied") => {
    if (!canAct) return;
    return action.resolve(resolution);
  };
  const confirmedStatus = state.status === "settled" ? state.resolution : approval.status;
  const staleRequest = confirmedStatus === "pending" && (isStale || state.status === "stale");
  const status = staleRequest ? "expired" : confirmedStatus;
  const choices = [
    { resolution: "always" as const, label: "Always allow", pending: "Saving…" },
    { resolution: "denied" as const, label: "Deny", pending: "Denying…" },
    { resolution: "approved" as const, label: "Allow once", pending: "Allowing…" },
  ];
  const hasAlwaysChoice = redactedRule != null || (state.status === "submitting" || state.status === "failed") && state.resolution === "always";
  const decision = (resolution: "approved" | "always" | "denied"): ApprovalDecisionControl => {
    const choice = choices.find(choice => choice.resolution === resolution)!;
    const selected = state.status === "submitting" && state.resolution === resolution;
    const noRule = resolution === "always" && redactedRule == null;
    const otherChoice = state.status === "failed" && state.retryOnly && state.resolution !== resolution;
    const retry = state.status === "failed" && state.resolution === resolution;
    const label = resolution === "always" ? "Always allow matching actions" : resolution === "approved" ? "Allow this action once" : "Deny this action";
    return {
      resolution,
      label: selected ? choice.pending : retry ? `Retry ${choice.label}` : choice.label,
      ariaLabel: retry ? `Retry: ${label}` : label,
      describedBy: [`${titleId}-scope`, resolution === "always" && redactedRule != null ? `${titleId}-rule-scope` : null, state.status === "failed" ? `${titleId}-error` : null].filter(Boolean).join(" "),
      busy: selected,
      disabled: !canAct || noRule || otherChoice,
      title: noRule ? "This action does not have a rule that can be saved" : otherChoice ? "Retry the original choice to confirm this request" : undefined,
      onClick: () => resolve(resolution),
    };
  };

  const displayState = status !== "pending" ? status : state.status === "submitting" || state.status === "failed" ? state.status : !canAct ? "unavailable" : "pending";
  const displayStatus = displayState === "pending" ? "Needs approval" : displayState === "submitting" && state.status === "submitting" ? choices.find(choice => choice.resolution === state.resolution)?.pending ?? "Submitting…" : displayState === "unavailable" ? "Unavailable" : displayState === "failed" ? state.status === "failed" && state.retryOnly ? "Could not confirm" : "Could not apply" : staleRequest ? "No longer current" : statusLabel(status) ?? "Needs approval";
  const actionDetail = hideSummary ? null : <ApprovalDetail label={hasShellPreview ? "Command preview" : copy.subject === "command" ? "Command" : "Action details"}>{summary}</ApprovalDetail>;
  return <section aria-labelledby={titleId} aria-describedby={[approval.reason == null ? null : `${titleId}-reason`, status === "pending" ? `${titleId}-scope` : null].filter(Boolean).join(" ") || undefined} aria-busy={state.status === "submitting" || undefined} className="sand-approval-card sand-request-card" data-state={displayState} ref={card} tabIndex={-1}>
    <ApprovalCardBody className="sand-request-card__body">
    <ApprovalHeading title={copy.title} titleId={titleId} state={displayState} status={displayStatus} identity={isShell ? { label: "Terminal", icon: <ApprovalIdentityIcon kind="terminal" /> } : { label: "Permissions", icon: <ApprovalIdentityIcon kind="permissions" /> }} />
    {approval.reason == null ? null : <ApprovalReason reason={approval.reason} id={`${titleId}-reason`} />}
    {locationForSurface(approval.surface) == null ? null : <p className="sand-approval-scope">{locationForSurface(approval.surface)}</p>}
    {status === "pending" ? hasShellPreview ? <>
      <ApprovalCommandBody command={summary} />
      <details className="sand-approval-history" onToggle={event => restoreDisclosureFocus(event.currentTarget)}><summary>Command details</summary>{actionDetail}</details>
    </> : actionDetail : actionDetail == null ? null : <details className="sand-approval-history" onToggle={event => restoreDisclosureFocus(event.currentTarget)}><summary>View {copy.subject === "command" ? "command" : "action details"}</summary>{actionDetail}</details>}
    {status === "pending" && redactedRule != null ? <details className="sand-approval-rule" onToggle={event => restoreDisclosureFocus(event.currentTarget)}><summary>Always allow matching actions</summary><p>{redactedRule}</p><p id={`${titleId}-rule-scope`} className="sand-approval-scope">Choosing Always allow saves this rule in Auto-review settings. Allow once applies only to this action.</p></details> : null}
    {status === "pending" ? <p id={`${titleId}-scope`} className="sand-approval-scope">Allow once applies only to this action.</p> : null}
    {status === "approved" ? <p>Allowed for this action.</p> : status === "denied" ? <p>You denied this action.</p> : null}
    {settledNote == null ? null : <p>{settledNote}</p>}
    {status === "always" && redactedRule != null ? <details className="sand-approval-rule" onToggle={event => restoreDisclosureFocus(event.currentTarget)}><summary>View saved Auto-review rule</summary><p>{redactedRule}</p></details> : null}
    {state.status === "failed" && status === "pending" ? <p id={`${titleId}-error`} className="sand-approval-error" role="alert">Could not {state.retryOnly ? "confirm" : "apply"} “{choices.find((choice) => choice.resolution === state.resolution)?.label}”. {state.retryOnly ? `${state.resolution === "always" ? "Your Auto-review rule was saved. " : ""}Retry the same choice to finish this request.` : "Check your connection and Auto-review settings, then try again."}</p> : null}
    {displayState === "unavailable" ? <p role="status">{unavailableReason ?? "This request cannot be answered from this chat."}</p> : null}
    {status === "expired" ? <p>{staleRequest ? "This request is no longer current and cannot be answered from this chat." : "This request has expired and can no longer be approved."}</p> : null}
    </ApprovalCardBody>
    {status === "pending" ? <ApprovalDecisions
      ownerKey={JSON.stringify([providers?.scope.accountSlot, providers?.scope.agentId, entryId, approval.requestId])}
      actionIdentity={actionInput}
      primary={decision("approved")}
      deny={decision("denied")}
      options={hasAlwaysChoice ? [{ ...decision("always"), id: "always", description: "Saves this matching rule in Auto-review settings for future matching actions. Allow once applies only to this action." }] : undefined}
      actionsRef={retainControlFocus}
    /> : null}
  </section>;
}

export function AutoReviewApprovalTranscriptCard(props: TranscriptCardLeafProps) {
  const entry = projectLeafEntry(props.entry);
  const providers = useTranscriptCardLeafProviders();
  if (entry == null || entry.message.type !== "auto-review-approval") return null;
  return <AutoReviewApprovalBody key={JSON.stringify([providers?.scope.accountSlot, providers?.scope.agentId, entry.id, entry.message.approval.requestId])} approval={entry.message.approval} entryId={entry.id} isStale={props.isStale === true} />;
}

export default AutoReviewApprovalTranscriptCard;
