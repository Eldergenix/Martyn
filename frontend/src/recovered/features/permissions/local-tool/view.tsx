import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { LocalToolPermissionSnapshot, LocalToolPermissionCeilingSnapshot, LocalToolPermissionStore } from "./store";
import type { LocalToolPermissionAsk, LocalToolPermissionAskStatus } from "./ask";
import { LocalToolPermissionDetails, LocalToolPermissionHeading } from "./ask-presentation";
import { ApprovalCardBody } from "../approval-presentation";
import { ApprovalDecisions, type ApprovalDecisionControl } from "../approval-decisions";
import "./view.css";
import "../approval-controls.css";

// Immutable renderer root: ef4e9831b65d39633f09c9ad0c083b98b7ebf52e3bb558182aee5bde31f876fa
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#L129653-L129754 (LLn/BLn prompt and dock)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#L21081-L21095 (ceiling snapshot hook)
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#L21237-L21248 (permission snapshot and approval hooks)

export type { LocalToolPermissionAsk, LocalToolPermissionAskStatus } from "./ask";
export type LocalToolPermissionResolution = "always" | "allow-once" | "never" | "deny";

export interface LocalToolPermissionRequest {
  entryId: string;
  agentId: string | null;
  ask: LocalToolPermissionAsk;
}

export interface ResolveLocalToolPermissionInput {
  entryId: string;
  requestId: string;
  resolution: LocalToolPermissionResolution;
  agentId: string;
}

export interface LocalToolPermissionPromptProps {
  entryId: string;
  ask: LocalToolPermissionAsk;
  agentId: string | null;
  store: LocalToolPermissionStore;
  resolveLocalToolPermission(input: ResolveLocalToolPermissionInput): Promise<unknown>;
  isEscapeTarget?: boolean;
  transportState?: "connected" | "down";
  unavailableReason?: string;
  scopeKey?: string;
}

function usePermissionSnapshots(store: LocalToolPermissionStore): { permission: LocalToolPermissionSnapshot; ceiling: LocalToolPermissionCeilingSnapshot } {
  const subscribePermission = useMemo(() => (listener: () => void) => {
    void store.load();
    return store.snapshots.subscribe(listener);
  }, [store]);
  const subscribeCeiling = useMemo(() => (listener: () => void) => {
    void store.loadCeiling();
    return store.ceilingSnapshots.subscribe(listener);
  }, [store]);
  const permission = useSyncExternalStore(subscribePermission, store.snapshots.get, store.snapshots.get);
  const ceiling = useSyncExternalStore(subscribeCeiling, store.ceilingSnapshots.get, store.ceilingSnapshots.get);
  return { permission, ceiling };
}

function permissionRank(permission: "always" | "ask" | "never"): number {
  return permission === "never" ? 0 : permission === "ask" ? 1 : 2;
}

function ceilingBlocksAlways(ceiling: LocalToolPermissionCeilingSnapshot): boolean {
  return ceiling.status !== "ready" || (ceiling.value != null && permissionRank("always") > permissionRank(ceiling.value));
}

export function localToolPermissionOutcomeText(status: LocalToolPermissionAskStatus): string {
  if (status === "always") return "Local tool access was set to Always allow.";
  if (status === "never") return "Local tool access was set to Never allow.";
  if (status === "expired") return "This request has expired and can no longer be approved.";
  if (status === "denied") return "This request was denied.";
  return "Allowed for this request.";
}

function isFormTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target instanceof HTMLElement && target.isContentEditable;
}

function hasVisibleBlockingSurface(): boolean {
  if (typeof document === "undefined") return false;
  const selectors = '[data-dune-surface="overlay"], [role="dialog"], [role="alertdialog"], [role="menu"], .sand-command-palette, .sand-computer-fullscreen';
  for (const element of document.querySelectorAll(selectors)) {
    if (!(element instanceof HTMLElement)) continue;
    if (element.checkVisibility?.({ visibilityProperty: true }) ?? true) return true;
  }
  return false;
}

class UnconfirmedPermissionResolution extends Error {
  constructor(readonly resolution: LocalToolPermissionResolution) {
    super("The approval response could not be confirmed.");
  }
}

export async function resolveLocalToolPermissionAction(input: {
  store: LocalToolPermissionStore;
  request: LocalToolPermissionRequest;
  resolution: LocalToolPermissionResolution;
  resolveLocalToolPermission(input: ResolveLocalToolPermissionInput): Promise<unknown>;
}): Promise<void> {
  if (input.request.agentId == null) throw new Error("This approval request is no longer available.");
  const resolution = input.resolution;
  if (resolution === "always" || resolution === "never") {
    const stored = await input.store.setPermission(resolution);
    if (stored !== resolution) throw new Error("Your selected permission could not be saved. Review the current policy and try again.");
  }
  if (resolution === "allow-once") {
    await input.store.recordApproval(input.request.ask.requestId, input.request.ask.action, input.request.ask.target);
  }
  try {
    await input.resolveLocalToolPermission({
      entryId: input.request.entryId,
      requestId: input.request.ask.requestId,
      resolution,
      agentId: input.request.agentId
    });
  } catch {
    throw new UnconfirmedPermissionResolution(resolution);
  }
}

type PermissionActionState =
  | { status: "idle" }
  | { status: "submitting" | "settled"; resolution: LocalToolPermissionResolution }
  | { status: "failed"; resolution: LocalToolPermissionResolution; retryOnly: boolean };

const PERMISSION_CHOICES: readonly { resolution: LocalToolPermissionResolution; label: string; pending: string }[] = [
  { resolution: "deny", label: "Deny", pending: "Denying…" },
  { resolution: "never", label: "Never allow", pending: "Saving…" },
  { resolution: "always", label: "Always allow", pending: "Saving…" },
  { resolution: "allow-once", label: "Allow once", pending: "Allowing…" },
];

function LocalToolPermissionPromptBody({ entryId, ask, agentId, store, resolveLocalToolPermission, isEscapeTarget = false, transportState, unavailableReason, scopeKey }: LocalToolPermissionPromptProps) {
  const promptRef = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement | null>(null);
  const retainControlFocus = useCallback((element: HTMLDivElement | null) => {
    const previous = controls.current;
    if (element == null && previous?.isConnected && promptRef.current?.isConnected && document.hasFocus()
      && document.activeElement != null && previous.contains(document.activeElement)) promptRef.current.focus({ preventScroll: true });
    controls.current = element;
  }, []);
  const titleId = useId();
  const request = useMemo(() => ({ entryId, agentId, ask }), [agentId, ask, entryId]);
  const { permission: _permissionSnapshot, ceiling } = usePermissionSnapshots(store);
  const [actionState, setActionState] = useState<PermissionActionState>({ status: "idle" });
  const actionRef = useRef(actionState);
  const pending = ask.status === "pending";
  const canAct = pending && (actionState.status === "idle" || actionState.status === "failed") && agentId != null && transportState !== "down" && unavailableReason == null;
  const alwaysBlocked = ceilingBlocksAlways(ceiling);
  const submit = (resolution: LocalToolPermissionResolution) => {
    if (!canAct || actionRef.current.status === "submitting" || actionRef.current.status === "settled" || resolution === "always" && alwaysBlocked) return;
    if (actionRef.current.status === "failed" && actionRef.current.retryOnly && actionRef.current.resolution !== resolution) return;
    if (controls.current?.contains(document.activeElement) && document.hasFocus()) promptRef.current?.focus({ preventScroll: true });
    const publish = (next: PermissionActionState) => { actionRef.current = next; setActionState(next); };
    publish({ status: "submitting", resolution });
    return resolveLocalToolPermissionAction({ store, request, resolution, resolveLocalToolPermission }).then(
      () => publish({ status: "settled", resolution }),
      (error: unknown) => publish({ status: "failed", resolution, retryOnly: error instanceof UnconfirmedPermissionResolution })
    );
  };

  useEffect(() => {
    if (transportState === "connected") store.noteReconnect();
  }, [store, transportState]);

  useEffect(() => {
    if (!isEscapeTarget || !canAct || actionState.status === "failed" && actionState.retryOnly && actionState.resolution !== "deny") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || isFormTarget(event.target) || hasVisibleBlockingSurface()) return;
      const prompt = promptRef.current;
      if (prompt == null || !(prompt.checkVisibility?.({ visibilityProperty: true }) ?? true)) return;
      event.preventDefault();
      event.stopPropagation();
      submit("deny");
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [isEscapeTarget, canAct, alwaysBlocked, request, resolveLocalToolPermission, store, actionState]);

  const outcome = !pending ? ask.status : actionState.status === "settled" ? actionState.resolution === "deny" ? "denied" : actionState.resolution : null;
  const state = outcome ?? (transportState === "down" || agentId == null || unavailableReason != null ? "unavailable" : actionState.status === "idle" ? "pending" : actionState.status);
  const statusLabel = state === "pending" ? "Needs approval" : state === "submitting" && actionState.status === "submitting" ? PERMISSION_CHOICES.find(choice => choice.resolution === actionState.resolution)?.pending ?? "Submitting…" : state === "failed" ? actionState.status === "failed" && actionState.retryOnly ? "Could not confirm" : "Could not apply" : state === "unavailable" ? "Unavailable" : state === "expired" ? "Expired" : state === "denied" ? "Denied" : state === "never" ? "Never allowed" : state === "always" ? "Always allowed" : "Allowed once";
  const alwaysTooltip = alwaysBlocked
    ? ceiling.status === "ready" ? "Always allow is disabled by team policy" : "Always allow is disabled while team policy loads"
    : undefined;
  const disabled = !canAct;
  const decisionControl = (resolution: LocalToolPermissionResolution): ApprovalDecisionControl => {
    const choice = PERMISSION_CHOICES.find(choice => choice.resolution === resolution)!;
    const selected = actionState.status === "submitting" && actionState.resolution === resolution;
    const otherChoice = actionState.status === "failed" && actionState.retryOnly && actionState.resolution !== resolution;
    const escapeEnabled = resolution === "deny" && isEscapeTarget && canAct && !otherChoice;
    return {
      label: selected ? choice.pending : choice.label,
      ariaLabel: resolution === "always" ? "Always allow local tools" : resolution === "allow-once" ? "Allow this request once" : resolution === "never" ? "Never allow local tools" : "Deny this request once",
      resolution, busy: selected, disabled: disabled || otherChoice || resolution === "always" && alwaysBlocked,
      describedBy: `${titleId}-scope`,
      keyShortcut: escapeEnabled ? "Escape" : undefined,
      shortcutLabel: escapeEnabled ? "Esc" : undefined,
      title: resolution === "always" ? alwaysTooltip : escapeEnabled ? "Deny once (Esc)" : undefined,
      onClick: () => submit(resolution),
    };
  };
  return (
    <div aria-labelledby={titleId} aria-describedby={`${titleId}-scope`} aria-busy={actionState.status === "submitting" || undefined} className="sand-approval-card sand-local-tool-permission-prompt" data-state={state} ref={promptRef} role="region" tabIndex={-1}>
      <ApprovalCardBody>
      <LocalToolPermissionHeading ask={ask} titleId={titleId} state={state} status={statusLabel} />
      <LocalToolPermissionDetails ask={ask} historical={outcome != null} />
      <p id={`${titleId}-scope`} className={outcome == null ? "sand-approval-scope" : undefined}>{outcome == null ? unavailableReason ?? "Allow once applies to this request. Always allow and Never allow update local tool access for all agents in Settings." : localToolPermissionOutcomeText(outcome)}</p>
      {outcome == null && actionState.status === "failed" ? <span className="sand-approval-error" role="alert">Could not {actionState.retryOnly ? "confirm" : "apply"} “{PERMISSION_CHOICES.find((choice) => choice.resolution === actionState.resolution)?.label}”. {actionState.retryOnly ? `${actionState.resolution === "always" || actionState.resolution === "never" ? "Your permission setting was saved. " : ""}Retry the same choice to finish this request.` : "Check your connection and permission settings, then try again."}</span> : null}
      {outcome == null && transportState === "down" && unavailableReason == null ? <span role="status">Reconnect to answer this request.</span> : null}
      {outcome == null && agentId == null && unavailableReason == null ? <span role="status">This request is no longer available in this chat.</span> : null}
      {outcome == null && alwaysBlocked && ceiling.status === "ready" ? <p className="sand-approval-scope">Always allow is restricted by your team’s policy.</p> : null}
      </ApprovalCardBody>
      {outcome == null ? <ApprovalDecisions
        ownerKey={JSON.stringify([scopeKey ?? null, agentId, entryId, ask.requestId])}
        actionIdentity={request}
        ariaLabel="Permission choices" actionsRef={retainControlFocus}
        primary={decisionControl("allow-once")} deny={decisionControl("deny")}
        options={[
          { ...decisionControl("always"), id: "always", description: "Allow this request and update local tool access for all agents to Always allow in Settings." },
          { ...decisionControl("never"), id: "never", description: "Deny this request and update local tool access for all agents to Never allow in Settings." },
        ]}
      /> : null}
    </div>
  );
}

export function LocalToolPermissionPrompt(props: LocalToolPermissionPromptProps) {
  return <LocalToolPermissionPromptBody key={JSON.stringify([props.scopeKey ?? null, props.agentId, props.entryId, props.ask.requestId])} {...props} />;
}

export function LocalToolPermissionDock({ request, ...props }: { request: LocalToolPermissionRequest | null } & Omit<LocalToolPermissionPromptProps, "entryId" | "ask" | "agentId">) {
  if (request == null) return null;
  return <div aria-label="Local tool permissions" className="sand-local-tool-permission-dock sand-78zum5 sand-dt5ytf sand-167g77z sand-h8yej3 sand-euugli" role="region"><LocalToolPermissionPrompt {...props} {...request} /></div>;
}
