import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { parsePraxaApprovalSnapshot, parsePraxaApprovalView, parsePraxaApprovalReview, type PraxaApprovalAction, type PraxaApprovalView, type PraxaApprovalReview } from "../../../../source/shared/praxa-approvals";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import { CursorIcon } from "./CursorIcon";
import { ApprovalActionLabel, ApprovalCardBody, ApprovalCommandBody, ApprovalDetail, ApprovalHeading, ApprovalIdentityIcon } from "../../recovered/features/permissions/approval-presentation";
import "../../recovered/features/permissions/approval-controls.css";
import "./praxa-approvals.css";

export interface PraxaApprovalPanelProps {
  readonly client: Pick<ProductionCoordinatorClient, "call" | "subscribeTransport">;
  readonly accountKey: string;
  readonly agentId: string;
  readonly connected: boolean;
  readonly watch?: boolean;
  readonly showHistory?: boolean;
  readonly variant?: "default" | "inline";
}

const terminal = new Set<PraxaApprovalView["operationState"]>(["completed", "cancelled", "failed"]);
const resumable = new Set<PraxaApprovalView["operationState"]>(["waiting_for_device", "waiting_for_provider"]);
const uncertain = new Set<PraxaApprovalView["operationState"]>(["needs_reconciliation", "outcome_unknown"]);
type ApprovalOwner = { controller: AbortController; busy: boolean; historyExpanded: boolean; conversationId?: string };
type ApprovalFocusRequest = { owner: ApprovalOwner; opener: HTMLElement; interaction: number; approvalId: string | null; destination: "review" | "card" | "recovery" | "panel" };
const statusText: Record<PraxaApprovalView["operationState"], string> = {
  accepted: "The saved action was accepted. Its execution status is unconfirmed.",
  running: "The saved operation is running.",
  waiting_for_approval: "Waiting for your decision.",
  waiting_for_device: "The saved operation is waiting for the Computer.",
  waiting_for_provider: "The saved operation is waiting for the provider.",
  needs_reconciliation: "The outcome needs to be checked before taking another action.",
  outcome_unknown: "The outcome is uncertain. Check the saved operation before continuing.",
  completed: "The saved operation completed.",
  cancelled: "The saved operation was cancelled.",
  failed: "The saved operation failed.",
};

const reviewArgs = (agentId: string, item: PraxaApprovalView): PraxaApprovalAction => ({ agentId, approvalId: item.id,
  operationId: item.operationId, expectedRevision: item.revision, expectedOperationRevision: item.operationRevision,
  actionFingerprint: item.actionFingerprint, snapshotFingerprint: item.snapshotFingerprint, operationIdentity: item.operationIdentity });

const needsReveal = (item: PraxaApprovalView) => item.requiresReveal ?? Boolean(item.previewRedacted);
const revealLabel = (item: PraxaApprovalView) => item.reviewKind === "writeFile" ? "Reveal the exact saved file path and complete UTF-8 contents"
  : item.reviewKind === "platform" ? "Reveal the exact saved action and arguments"
  : item.reviewKind === "mkdir" ? "Reveal the exact saved directory path and parent-directory option"
  : item.reviewKind === "airbnb_discover" ? "Reveal the exact saved Airbnb catalogue request and artifact option" : "Reveal the exact saved command";

function FullReview({ review }: { readonly review: PraxaApprovalReview }) {
  if ("kind" in review && review.kind === "platform") return <><ApprovalDetail label="Saved tool">{review.toolName}</ApprovalDetail>
    {review.selectedAccountId && <ApprovalDetail label="Connected account">{review.selectedAccountId}</ApprovalDetail>}
    <ApprovalDetail label="Exact saved arguments">{review.argumentsJson}</ApprovalDetail></>;
  if ("command" in review) return <><ApprovalDetail label="Exact saved command">{review.command}</ApprovalDetail><dl><div><dt>Folder</dt><dd>{review.cwd ?? "Computer default (not specified)"}</dd></div><div><dt>Time limit</dt><dd>{review.timeoutMs === undefined ? "Computer default (not specified)" : `${review.timeoutMs / 1000} seconds`}</dd></div><div><dt>Environment keys</dt><dd>{review.environmentKeys.join(", ") || "None"}</dd></div></dl></>;
  if (review.kind === "airbnb_discover") return <><p>{review.saveArtifact === true
    ? "This one saved action reads the existing configured Airbnb MCP tool catalogue and schemas and creates one private saved catalogue artifact. It cannot search, book or pay and creates no unattended grant."
    : "This one saved read lists the existing configured Airbnb MCP tool catalogue and schemas. It cannot search, book or pay and creates no artifact or unattended grant."}</p><ApprovalDetail label="Exact saved Airbnb catalogue request">{JSON.stringify(review.saveArtifact === undefined ? {} : { saveArtifact: review.saveArtifact }, null, 2)}</ApprovalDetail></>;
  return <><ApprovalDetail label="Exact saved file or directory path (JSON escaped)">{JSON.stringify(review.path)}</ApprovalDetail>
    {review.kind === "mkdir" ? <p>Parent directories: {review.recursive === undefined ? "Default (not specified)" : review.recursive ? "Create missing parents" : "Do not create parents"}</p>
      : <><p>Complete UTF-8 contents · {review.utf8Bytes} bytes{review.content.length === 0 ? " · Empty file" : ""}. Writing may replace this file’s existing contents.</p><ApprovalDetail label="Complete saved UTF-8 file contents">{review.content}</ApprovalDetail></>}
  </>;
}

function ApprovalContent({ client, agentId, connected, watch = true, showHistory = false, variant = "default" }: PraxaApprovalPanelProps) {
  const panelId = useId();
  const [items, setItems] = useState<readonly PraxaApprovalView[]>([]);
  const [cursor, setCursor] = useState<string | undefined>();
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [activity, setActivity] = useState<"approve" | "deny" | "resume" | "reconcile" | "reveal" | null>(null);
  const [error, setError] = useState<{ kind: "refresh" | "decision" | "reveal"; message: string; approvalId?: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState<ReadonlySet<string>>(new Set());
  const refreshRequired = useRef<ReadonlySet<string>>(new Set());
  const [stale, setStale] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [revealed, setRevealed] = useState<Readonly<Record<string, PraxaApprovalReview>>>({});
  const revealEpoch = useRef(0);
  const activeReveal = useRef<{ owner: ApprovalOwner; approvalId: string } | null>(null);
  const reviewDetails = useRef(new Map<string, HTMLDetailsElement>());
  const cardElements = useRef(new Map<string, HTMLElement>());
  const fullReviewElements = useRef(new Map<string, HTMLDivElement>());
  const recoveryButtons = useRef(new Map<string, HTMLButtonElement>());
  const panel = useRef<HTMLElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const interaction = useRef(0);
  const pendingFocus = useRef<ApprovalFocusRequest | null>(null);
  const owner = useRef<ApprovalOwner | null>(null);
  const controls = useRef({ connected, watch });
  controls.current = { connected, watch };
  const refresh = useRef<(cursor?: string, announce?: boolean, approvalId?: string) => Promise<void>>(async () => {});

  const blockUntilRefresh = (approvalId: string) => {
    const next = new Set([...refreshRequired.current, approvalId]);
    refreshRequired.current = next;
    setNeedsRefresh(next);
  };

  const captureFocus = (approvalId: string | null, destination: ApprovalFocusRequest["destination"], opener?: HTMLElement): ApprovalFocusRequest | null => {
    const state = owner.current;
    return state && opener && document.activeElement === opener && panel.current?.contains(opener)
      ? { owner: state, opener, interaction: interaction.current, approvalId, destination } : null;
  };

  useEffect(() => {
    const noteInteraction = () => { interaction.current += 1; };
    document.addEventListener("pointerdown", noteInteraction, true);
    document.addEventListener("keydown", noteInteraction, true);
    return () => { document.removeEventListener("pointerdown", noteInteraction, true); document.removeEventListener("keydown", noteInteraction, true); };
  }, []);

  useLayoutEffect(() => {
    const request = pendingFocus.current;
    if (!request || busy !== null) return;
    pendingFocus.current = null;
    if (owner.current !== request.owner || request.owner.controller.signal.aborted || interaction.current !== request.interaction) return;
    const active = document.activeElement;
    if (active !== request.opener && active !== document.body && active !== document.documentElement) return;
    const card = request.approvalId == null ? undefined : cardElements.current.get(request.approvalId);
    const target = request.destination === "review" && request.approvalId != null ? fullReviewElements.current.get(request.approvalId)
      : request.destination === "recovery" && request.approvalId != null ? recoveryButtons.current.get(request.approvalId) ?? card
      : request.destination === "panel" ? refreshButton.current : card;
    const fallback = panel.current?.querySelector<HTMLElement>(".cw-praxa-approvals__card") ?? panel.current;
    const next = [target, card, fallback].find(element => element?.isConnected && panel.current?.contains(element)
      && element.closest("details")?.open !== false && !(element instanceof HTMLButtonElement && element.disabled));
    next?.focus({ preventScroll: true });
  }, [busy, items, revealed, error]);

  useEffect(() => {
    revealEpoch.current += 1;
    setRevealed({});
    const state = { controller: new AbortController(), busy: false, historyExpanded: false, conversationId: undefined as string | undefined };
    owner.current = state;
    const current = () => !state.controller.signal.aborted && owner.current === state;
    const load = async (pageCursor?: string, announce = false, approvalId?: string) => {
      if (!current() || state.busy || !controls.current.connected) return;
      state.busy = true; setBusy("refresh");
      try {
        const value = await client.call("getPraxaApprovals", { agentId, ...(pageCursor ? { cursor: pageCursor } : {}) }, { signal: state.controller.signal });
        if (!current()) return;
        const snapshot = parsePraxaApprovalSnapshot(value);
        if (!snapshot || (state.conversationId && state.conversationId !== snapshot.conversationId)) throw new Error("Approval scope changed");
        state.conversationId = snapshot.conversationId;
        state.historyExpanded = Boolean(pageCursor);
        const returnedIds = new Set(snapshot.items.map(item => item.id));
        const outstanding = new Set([...refreshRequired.current].filter(id => !returnedIds.has(id)));
        if (approvalId && !returnedIds.has(approvalId)) outstanding.add(approvalId);
        refreshRequired.current = outstanding;
        setNeedsRefresh(outstanding);
        setItems(previous => pageCursor ? [...previous.filter(item => !returnedIds.has(item.id)), ...snapshot.items]
          : [...snapshot.items, ...previous.filter(item => item.conversationId === snapshot.conversationId && outstanding.has(item.id) && !returnedIds.has(item.id))]);
        setRevealed(previous => Object.fromEntries(Object.entries(previous).filter(([id, review]) => {
          const next = snapshot.items.find(item => item.id === id);
          return next ? next.state === "pending" && Boolean(parsePraxaApprovalReview(review, next)) : Boolean(pageCursor);
        })));
        setCursor(snapshot.nextCursor); setStale(false); setLoaded(true); setNow(Date.now());
        setError(previous => {
          const missingId = approvalId && outstanding.has(approvalId) ? approvalId
            : previous?.approvalId && outstanding.has(previous.approvalId) ? previous.approvalId : outstanding.values().next().value;
          return missingId ? { kind: "refresh", approvalId: missingId, message: `This saved action wasn't included in this page. Its current status is still unconfirmed. ${snapshot.nextCursor ? "Load older saved actions to check it." : "Refresh saved actions to check again."}` } : null;
        });
        if (outstanding.size > 0) setNotice(null);
        else if (announce) setNotice("Saved action status refreshed.");
      } catch {
        if (current()) { setRevealed({}); setError({ kind: "refresh", message: "Saved approvals couldn't be refreshed. Refresh before deciding or continuing." }); setStale(true); setLoaded(true); }
      } finally { state.busy = false; if (current()) setBusy(null); }
    };
    refresh.current = load;
    void load();
    const stop = client.subscribeTransport(value => { controls.current.connected = value === "connected"; if (value === "connected") void load(); else if (current()) { revealEpoch.current += 1; setStale(true); setRevealed({}); } });
    const focus = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(() => { if (controls.current.watch && !state.historyExpanded && document.visibilityState === "visible") void load(); }, 10_000);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    return () => { state.controller.abort(); stop(); window.clearInterval(timer); window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", focus); if (owner.current === state) owner.current = null; };
  }, [client, agentId]);

  useEffect(() => { if (connected) void refresh.current(); else { revealEpoch.current += 1; setStale(true); setRevealed({}); } }, [connected]);
  useEffect(() => {
    const expiry = items.filter(item => item.state === "pending" || item.state === "approved" && resumable.has(item.operationState)).map(item => Date.parse(item.expiresAt)).filter(time => time > Date.now()).sort((a, b) => a - b)[0];
    if (!expiry) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(expiry - Date.now() + 1, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [items, now]);

  const act = async (item: PraxaApprovalView, action: "approve" | "deny" | "resume" | "reconcile", opener?: HTMLElement) => {
    const state = owner.current;
    if (!state || state.controller.signal.aborted || state.busy || !controls.current.connected || stale || needsRefresh.has(item.id) || item.conversationId !== state.conversationId) return;
    const unexpired = Date.parse(item.expiresAt) > Date.now();
    if ((action === "approve" || action === "deny") && (!unexpired || !item.canDecide || item.state !== "pending" || item.operationState !== "waiting_for_approval")) return;
    if (action === "approve" && (!item.canApprove || (needsReveal(item) && (!parsePraxaApprovalReview(revealed[item.id], item) || reviewDetails.current.get(item.id)?.open !== true)))) return;
    if (action === "resume" && (!unexpired || !item.canResume || item.state !== "approved" || !["waiting_for_device", "waiting_for_provider"].includes(item.operationState))) return;
    if (action === "reconcile" && (!item.canReconcile || !["outcome_unknown", "needs_reconciliation"].includes(item.operationState))) return;
    const focusRequest = captureFocus(item.id, "card", opener);
    state.busy = true; setBusy(item.id); setActivity(action); setError(null); setNotice(null);
    const args = reviewArgs(agentId, item);
    const method = action === "resume" ? "resumePraxaApprovedOperation" : action === "reconcile" ? "reconcilePraxaApprovalOperation" : "decidePraxaApproval";
    try {
      const value = await client.call(method, { ...args, ...(action === "approve" || action === "deny" ? { decision: action } : {}) }, { signal: state.controller.signal });
      if (state.controller.signal.aborted || owner.current !== state) return;
      const next = parsePraxaApprovalView(value);
      if (!next || next.id !== item.id || next.operationId !== item.operationId || next.productId !== item.productId || next.conversationId !== item.conversationId || next.operationIdentity !== item.operationIdentity) throw new Error("Saved approval changed");
      pendingFocus.current = focusRequest;
      setItems(previous => previous.map(saved => saved.id === item.id ? next : saved));
      setRevealed(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => id !== item.id)));
      setNow(Date.now());
      setNotice(`${action === "approve" ? "Approved. " : action === "deny" ? "Denied. " : ""}${statusText[next.operationState]}`);
    } catch {
      if (!state.controller.signal.aborted && owner.current === state) {
        setRevealed(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => id !== item.id)));
        blockUntilRefresh(item.id);
        pendingFocus.current = focusRequest == null ? null : { ...focusRequest, destination: "recovery" };
        setError({ kind: "decision", approvalId: item.id, message: "This action couldn't be confirmed. Refresh its saved status before trying again; the original operation may already have continued." });
      }
    } finally { state.busy = false; if (!state.controller.signal.aborted && owner.current === state) { setBusy(null); setActivity(null); } }
  };

  const reveal = async (item: PraxaApprovalView, opener?: HTMLElement) => {
    const state = owner.current;
    if (!state || state.controller.signal.aborted || state.busy || !controls.current.connected || stale || needsRefresh.has(item.id)
      || item.conversationId !== state.conversationId || !item.canApprove || Date.parse(item.expiresAt) <= Date.now()) return;
    const focusRequest = captureFocus(item.id, "review", opener);
    const revealOwner = { owner: state, approvalId: item.id };
    activeReveal.current = revealOwner;
    state.busy = true; setBusy(item.id); setActivity("reveal"); setError(null);
    const epoch = revealEpoch.current;
    try {
      const value = await client.call("revealPraxaApproval", reviewArgs(agentId, item), { signal: state.controller.signal });
      if (state.controller.signal.aborted || owner.current !== state || !controls.current.connected || revealEpoch.current !== epoch) return;
      const review = parsePraxaApprovalReview(value, item);
      if (!review) throw new Error("Saved review changed");
      pendingFocus.current = focusRequest;
      setRevealed(previous => ({ ...previous, [item.id]: review }));
    } catch {
      if (!state.controller.signal.aborted && owner.current === state) {
        blockUntilRefresh(item.id);
        pendingFocus.current = focusRequest == null ? null : { ...focusRequest, destination: "recovery" };
        setError({ kind: "reveal", approvalId: item.id, message: "The saved action could not be revealed. Refresh its current review." });
      }
    } finally { if (activeReveal.current === revealOwner) activeReveal.current = null; state.busy = false; if (!state.controller.signal.aborted && owner.current === state) { setBusy(null); setActivity(null); } }
  };

  const openReview = (item: PraxaApprovalView, opener: HTMLElement) => {
    const details = reviewDetails.current.get(item.id);
    const keyboardTarget = document.activeElement === opener;
    const summary = details?.querySelector("summary");
    if (details) { details.open = true; if (keyboardTarget) summary?.focus({ preventScroll: true }); }
    void reveal(item, keyboardTarget ? summary ?? opener : undefined);
  };

  const closeReview = (approvalId: string, details: HTMLDetailsElement) => {
    if (details.open) return;
    const revealRequest = activeReveal.current;
    if (revealRequest != null && revealRequest.owner === owner.current && revealRequest.approvalId === approvalId) revealEpoch.current += 1;
    const summary = details.querySelector<HTMLElement>("summary");
    const active = document.activeElement;
    if (document.hasFocus() && details.isConnected && active !== summary && active != null && details.contains(active)) summary?.focus({ preventScroll: true });
    setRevealed(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => id !== approvalId)));
  };

  const refreshSavedStatus = (opener: HTMLButtonElement, approvalId: string | null = null, pageCursor?: string) => {
    const state = owner.current;
    if (!state || state.controller.signal.aborted || state.busy || !controls.current.connected) return;
    pendingFocus.current = captureFocus(approvalId, approvalId == null ? "panel" : "recovery", opener);
    void refresh.current(pageCursor, pageCursor == null, approvalId ?? undefined);
  };

  const visible = showHistory ? items : items.filter(item => item.state === "pending" || item.canReconcile || (item.state === "approved" && !terminal.has(item.operationState)));
  // The composer watches for approvals in the background. Reserve its space only
  // for an action or feedback, not the review dialog's initial loading card.
  if (!showHistory && (loaded || variant === "inline") && visible.length === 0 && !error && !notice) return null;
  if (variant === "inline" && !loaded && !connected && items.length === 0) return null;
  const disabled = !connected || stale || busy !== null;
  const initialLoadFailed = items.length === 0 && error?.kind === "refresh";
  const pendingCount = items.filter(item => item.state === "pending" && item.canDecide && item.operationState === "waiting_for_approval" && Date.parse(item.expiresAt) > now).length;
  return <section className="cw-praxa-approvals" data-variant={variant} aria-label="Saved action approvals" ref={panel} tabIndex={-1}>
    {variant !== "inline" && <div className="cw-praxa-approvals__heading"><strong><CursorIcon name="shield" size={14} />{showHistory ? "Saved actions" : "Review actions"}{pendingCount > 0 && <span className="cw-praxa-approvals__count" aria-label={`${pendingCount} ${pendingCount === 1 ? "action needs" : "actions need"} approval`}>{pendingCount}</span>}</strong><button ref={refreshButton} type="button" disabled={!connected || busy !== null} onClick={event => refreshSavedStatus(event.currentTarget)} aria-label="Refresh saved approvals" aria-busy={busy === "refresh" || undefined}><CursorIcon name="refresh" size={13} className={busy === "refresh" ? "cw-praxa-approvals__spinning" : undefined} />{busy === "refresh" ? "Refreshing…" : "Refresh"}</button></div>}
    {!connected && <p className="cw-praxa-approvals__connection" role="status">Reconnect to review this chat’s saved actions.</p>}
    {!loaded && connected && <div className="cw-praxa-approvals__empty" role="status"><span className="sand-approval-status-dot cw-praxa-approvals__spinner" aria-hidden="true" /><span>Loading saved actions…</span></div>}
    {initialLoadFailed && <div className="cw-praxa-approvals__empty cw-praxa-approvals__failure" role="alert"><CursorIcon name="shield" size={22} /><strong>Couldn’t load saved actions</strong><p>{error?.message}</p><button type="button" aria-label="Retry loading saved actions" disabled={!connected || busy !== null} aria-busy={busy === "refresh" || undefined} onClick={event => refreshSavedStatus(event.currentTarget)}>{busy === "refresh" ? "Retrying…" : "Retry"}</button></div>}
    {loaded && visible.length === 0 && showHistory && connected && !stale && <div className="cw-praxa-approvals__empty"><CursorIcon name="shield" size={22} /><strong>{cursor ? "No actions on this page" : "No saved actions"}</strong><p>{cursor ? "Load older actions to continue reviewing this chat." : "Actions that need your approval will appear here."}</p></div>}
    {visible.map(item => {
      const expired = Date.parse(item.expiresAt) <= now;
      const blocked = disabled || needsRefresh.has(item.id);
      const deciding = item.state === "pending" && item.canDecide && !expired && item.operationState === "waiting_for_approval";
      const review = parsePraxaApprovalReview(revealed[item.id], item);
      const requiredReview = deciding && item.canApprove && needsReveal(item) && !review;
      const selected = busy === item.id ? activity : null;
      const expiredResume = item.state === "approved" && resumable.has(item.operationState) && expired;
      const uncertainOperation = uncertain.has(item.operationState);
      const invalidApproval = item.state === "pending" && expired || item.state === "expired" || item.state === "invalidated";
      const approvedWithoutExecution = item.state === "approved" && item.operationState === "accepted";
      const cardState = busy === item.id ? "submitting" : needsRefresh.has(item.id) ? "failed" : stale || !connected ? "unavailable" : uncertainOperation ? "review" : item.state === "denied" ? "denied" : item.operationState === "completed" ? "approved" : item.operationState === "failed" ? "failed" : item.operationState === "cancelled" ? "cancelled" : invalidApproval || expiredResume ? "expired" : deciding ? "pending" : item.canReconcile ? "review" : resumable.has(item.operationState) ? "waiting" : approvedWithoutExecution ? "approved" : "running";
      const cardStatus = cardState === "submitting" ? selected === "approve" ? "Allowing…" : selected === "deny" ? "Denying…" : selected === "resume" ? "Resuming…" : selected === "reveal" ? "Revealing…" : "Checking outcome…" : needsRefresh.has(item.id) ? "Refresh needed" : cardState === "unavailable" ? "Unavailable" : cardState === "expired" ? "Expired" : cardState === "denied" ? "Denied" : cardState === "pending" ? "Needs approval" : cardState === "review" ? "Needs review" : item.operationState === "completed" ? "Completed" : item.operationState === "failed" ? "Failed" : item.operationState === "cancelled" ? "Cancelled" : item.operationState === "running" ? "Running" : item.operationState === "waiting_for_device" ? "Waiting for Computer" : item.operationState === "waiting_for_provider" ? "Waiting for provider" : approvedWithoutExecution ? "Approved" : item.operationState === "accepted" ? "Accepted" : item.state === "approved" ? "Approved" : "Pending";
      const approvalStatus = item.state === "pending" && expired ? "This approval expired. It cannot authorize an action." : item.state === "denied" ? "You denied this saved action." : item.state === "expired" || item.state === "invalidated" ? "This approval is no longer valid." : undefined;
      const description = approvedWithoutExecution ? "You approved this action. Its execution status is unconfirmed." : uncertainOperation || terminal.has(item.operationState) ? `${approvalStatus ? `${approvalStatus} ` : ""}${statusText[item.operationState]}` : approvalStatus ?? statusText[item.operationState];
      const publicDetails = review && "kind" in review && (review.kind === "mkdir" || review.kind === "writeFile") ? item.details.filter(detail => detail.label !== "Path" && detail.label !== "Contents") : item.details;
      const titleId = `${panelId}-${item.id}`;
      const hotkeysEnabled = !showHistory && !blocked && deciding;
      return <article className="sand-approval-card cw-praxa-approvals__card" data-state={cardState} key={item.id} aria-labelledby={titleId} aria-describedby={`${titleId}-status`} aria-busy={busy === item.id} tabIndex={-1} ref={element => { if (element) cardElements.current.set(item.id, element); else cardElements.current.delete(item.id); }} onKeyDown={event => {
        const target = event.target;
        if (!hotkeysEnabled || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
          || !(target instanceof HTMLElement) || !event.currentTarget.contains(target) || !event.currentTarget.contains(document.activeElement)
          || target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false' i]), [role='dialog'], [role='menu']")) return;
        if (event.key === "Enter") {
          if (target.closest("button, a, summary, [role='button'], [role='link']") || !item.canApprove) return;
          event.preventDefault(); event.stopPropagation();
          if (requiredReview) openReview(item, target);
          else void act(item, "approve", target);
        } else if (event.key === "Escape") {
          event.preventDefault(); event.stopPropagation();
          void act(item, "deny", target);
        }
      }}>
        <ApprovalCardBody>
        <ApprovalHeading title={item.summary} titleId={titleId} state={cardState} status={cardStatus} subtitle={<p id={`${titleId}-status`}>{description}</p>} identity={item.reviewKind === "exec" || item.commandPreview !== undefined ? { label: "Terminal", icon: <ApprovalIdentityIcon kind="terminal" /> } : { label: "Permissions", icon: <ApprovalIdentityIcon kind="permissions" /> }} />
        {item.state === "pending" && <p className="cw-praxa-approvals__review-notice">{item.reviewNotice}</p>}
        </ApprovalCardBody>
        {deciding && item.commandPreview !== undefined && <ApprovalCommandBody label={item.previewRedacted ? "Command preview · private values omitted" : "Command preview"} command={item.commandPreview || "Command values omitted"} />}
        <ApprovalCardBody className="cw-praxa-approvals__details-body">
        <details id={`${titleId}-details`} ref={element => { if (element) reviewDetails.current.set(item.id, element); else reviewDetails.current.delete(item.id); }} onToggle={event => closeReview(item.id, event.currentTarget)}><summary aria-label="Review the saved operation">Details{requiredReview && <span className="cw-praxa-approvals__required">Review required</span>}{review && <span className="cw-praxa-approvals__revealed"><CursorIcon name="check" size={12} />Exact action shown</span>}</summary>
          {!deciding && item.commandPreview !== undefined && !review && <ApprovalDetail label={item.previewRedacted ? "Saved command preview · private values omitted" : "Saved command preview"}>{item.commandPreview || "Command values omitted"}</ApprovalDetail>}
          {item.canApprove && deciding && !review && <button aria-label={revealLabel(item)} type="button" disabled={blocked} className="cw-praxa-approvals__reveal" onClick={event => void reveal(item, event.currentTarget)} aria-busy={selected === "reveal" || undefined}><ApprovalActionLabel busy={selected === "reveal"}>{selected === "reveal" ? "Revealing…" : "Reveal"}</ApprovalActionLabel></button>}
          {requiredReview && <p className="sand-approval-scope">Review the exact saved action before approving.</p>}
          {review && <div className="cw-praxa-approvals__full-review" role="region" aria-label="Exact saved action" tabIndex={-1} ref={element => { if (element) fullReviewElements.current.set(item.id, element); else fullReviewElements.current.delete(item.id); }}><FullReview review={review} /></div>}
          {publicDetails.length > 0 && <dl className="cw-praxa-approvals__metadata">{publicDetails.map(detail => <div key={detail.label}><dt>{detail.label}</dt><dd>{!deciding && detail.value === "Hidden until Reveal" ? "Stored privately" : detail.value}</dd></div>)}</dl>}
          <dl className="cw-praxa-approvals__identity"><div><dt>Operation</dt><dd>{item.operationId}</dd></div><div><dt>Revision</dt><dd>Approval {item.revision}{item.reviewKind !== "platform" && <> · Operation {item.operationRevision}</>}</dd></div><div><dt>{expired ? "Expired" : "Expires"}</dt><dd><time dateTime={item.expiresAt}>{item.expiresAt === "9999-12-31T23:59:59.999Z" ? "No expiry" : new Date(item.expiresAt).toLocaleString()}</time></dd></div></dl>
        </details>
        {needsRefresh.has(item.id) && <div className="cw-praxa-approvals__card-feedback" role={error?.approvalId === item.id ? "alert" : "status"}>
          <p className="sand-approval-error">{error?.approvalId === item.id ? error.message : "Refresh the saved status before taking another action."}</p>
          <div className="cw-praxa-approvals__recovery-actions">
            <button ref={element => { if (element) recoveryButtons.current.set(item.id, element); else recoveryButtons.current.delete(item.id); }} type="button" disabled={!connected || busy !== null} onClick={event => refreshSavedStatus(event.currentTarget, item.id)} aria-label="Refresh this saved action’s status">Refresh status</button>
            {cursor && <button type="button" disabled={!connected || stale || busy !== null} onClick={event => refreshSavedStatus(event.currentTarget, item.id, cursor)} aria-label="Load older saved actions to find this action’s status">Load older</button>}
          </div>
        </div>}
        {expiredResume && <p id={`${titleId}-resume-limit`} className="sand-approval-scope">This approval expired. The saved operation cannot be resumed from this request.</p>}
        </ApprovalCardBody>
        <div className="sand-approval-actions" role="group" aria-label="Saved action choices">
          {item.state === "pending" && item.operationState === "waiting_for_approval" && <>
            <button aria-label="Deny this saved action" type="button" data-variant="quiet" disabled={blocked || !deciding} onClick={event => void act(item, "deny", event.currentTarget)} aria-busy={selected === "deny" || undefined}><ApprovalActionLabel busy={selected === "deny"}>{selected === "deny" ? "Denying…" : "Deny"}</ApprovalActionLabel>{hotkeysEnabled && <kbd className="sand-approval-shortcut" aria-hidden="true">Esc</kbd>}</button>
            {requiredReview ? <button aria-label={revealLabel(item)} aria-controls={`${titleId}-details`} type="button" data-variant="primary" disabled={blocked} onClick={event => openReview(item, event.currentTarget)} aria-busy={selected === "reveal" || undefined}><ApprovalActionLabel busy={selected === "reveal"}>{selected === "reveal" ? "Revealing…" : "Review"}</ApprovalActionLabel>{hotkeysEnabled && <kbd className="sand-approval-shortcut" aria-hidden="true">↵</kbd>}</button>
              : <button aria-label="Allow this saved action once" type="button" data-variant="primary" disabled={blocked || !deciding || !item.canApprove || Boolean(needsReveal(item) && !review)} title="Allow only this saved action" onClick={event => void act(item, "approve", event.currentTarget)} aria-busy={selected === "approve" || undefined}><ApprovalActionLabel busy={selected === "approve"}>{selected === "approve" ? "Allowing…" : "Allow once"}</ApprovalActionLabel>{hotkeysEnabled && item.canApprove && <kbd className="sand-approval-shortcut" aria-hidden="true">↵</kbd>}</button>}
          </>}
          {item.canResume && item.state === "approved" && <button aria-label="Resume saved operation" aria-describedby={expired ? `${titleId}-resume-limit` : undefined} title={expired ? "This approval expired" : undefined} type="button" disabled={blocked || expired} onClick={event => void act(item, "resume", event.currentTarget)} aria-busy={selected === "resume" || undefined}><ApprovalActionLabel busy={selected === "resume"}>{selected === "resume" ? "Resuming…" : "Resume"}</ApprovalActionLabel></button>}
          {item.canReconcile && <button aria-label="Check saved outcome" type="button" disabled={blocked} onClick={event => void act(item, "reconcile", event.currentTarget)} aria-busy={selected === "reconcile" || undefined}><ApprovalActionLabel busy={selected === "reconcile"}>{selected === "reconcile" ? "Checking…" : "Check outcome"}</ApprovalActionLabel></button>}
        </div>
      </article>;
    })}
    {showHistory && cursor && <button aria-label="Load older saved actions" className="cw-praxa-approvals__more" type="button" disabled={disabled} onClick={event => refreshSavedStatus(event.currentTarget, null, cursor)}>Older</button>}
    <div className="cw-praxa-approvals__feedback">{error && !initialLoadFailed && !visible.some(item => item.id === error.approvalId) && <div className="cw-praxa-approvals__error-feedback" role="alert"><p className="cw-praxa-approvals__error">{error.message}</p><button type="button" aria-label="Refresh saved action status" disabled={!connected || busy !== null} aria-busy={busy === "refresh" || undefined} onClick={event => refreshSavedStatus(event.currentTarget, error.approvalId)}>{busy === "refresh" ? "Refreshing…" : "Refresh"}</button></div>}{notice && <p className="cw-praxa-approvals__notice" role="status">{notice}</p>}</div>
  </section>;
}

export function PraxaApprovalPanel(props: PraxaApprovalPanelProps) {
  return <ApprovalContent key={`${props.accountKey}:${props.agentId}`} {...props} />;
}
