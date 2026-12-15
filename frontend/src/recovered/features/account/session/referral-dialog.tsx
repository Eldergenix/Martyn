import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { DesktopBridge, ReferralInvitation, ReferralInvitations, ReferralInviteRequest } from "../../../contracts/desktop-bridge";
import { OverlayDialog } from "../../../ui/overlay-primitives";
import { SandIcon } from "../../../ui/sand-kit-primitives";
import { SandSelect } from "../../../ui/sand-floating-primitives";
import praxaAppIcon from "../../../../assets/praxa-app-icon.png";
import referralFlower from "../../../../assets/referral-modal-flower-background.webp";
import { useAccountOverview } from "./account-overview";
import "./referral-dialog.css";

interface AccountReferralDialogProps {
  bridge: DesktopBridge;
  accountIdentity: string | null;
  onClose(): void;
}

type InvitationRange = "this_month" | "past_90_days";
type AddressResult = NonNullable<ReferralInvitations["results"]>[number];
const errorMessage = (reason: unknown) => reason instanceof Error ? reason.message.replace(/^edge\/[^:]+:\s*/, "") : "Could not reach the invitation service. Try again.";
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const dateLabel = (value: string) => new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });

function cooldownLabel(value: string | undefined, now: number): string | null {
  if (!value) return null;
  const remaining = Date.parse(value) - now;
  if (!Number.isFinite(remaining) || remaining <= 0) return null;
  const minutes = Math.ceil(remaining / 60_000);
  return minutes < 60 ? `Resend in ${minutes}m` : `Resend in ${Math.ceil(minutes / 60)}h`;
}

function invitationStatus(invitation: ReferralInvitation): string {
  return invitation.status === "outcome_unknown" ? "Checking delivery" : invitation.status[0].toUpperCase() + invitation.status.slice(1);
}

export function AccountReferralDialog({ bridge, accountIdentity, onClose }: AccountReferralDialogProps) {
  const id = useId();
  const { overview, error: overviewError, loading: overviewLoading, refresh: refreshOverview } = useAccountOverview(bridge, accountIdentity);
  const [view, setView] = useState<"invite" | "sent" | "track">("invite");
  const [trackOrigin, setTrackOrigin] = useState<"invite" | "sent">("invite");
  const [range, setRange] = useState<InvitationRange>("past_90_days");
  const [snapshot, setSnapshot] = useState<{ identity: string; range: InvitationRange; value: ReferralInvitations } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [addresses, setAddresses] = useState<string[]>([]);
  const [draft, setDraft] = useState("");
  const [consent, setConsent] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [results, setResults] = useState<AddressResult[]>([]);
  const [sending, setSending] = useState(false);
  const [resending, setResending] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const emailInput = useRef<HTMLInputElement>(null);
  const rangeInput = useRef<HTMLButtonElement>(null);
  const doneButton = useRef<HTMLButtonElement>(null);
  const identity = useRef(accountIdentity);
  const generation = useRef(0);
  const mounted = useRef(true);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSend = useRef<{ identity: string; request: ReferralInviteRequest } | null>(null);
  const resendKeys = useRef(new Map<string, string>());
  const actionPending = useRef(false);
  if (identity.current !== accountIdentity) generation.current += 1;
  identity.current = accountIdentity;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; if (copyTimer.current) clearTimeout(copyTimer.current); };
  }, []);
  useEffect(() => {
    setAddresses([]); setDraft(""); setConsent(false); setResults([]); setFormError(null); setActionError(null); setActionNotice(null);
    setSending(false); setResending(null); setCopied(null); pendingSend.current = null; resendKeys.current.clear();
    actionPending.current = false;
    setView("invite"); setTrackOrigin("invite");
  }, [accountIdentity]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let active = true;
    const ownerGeneration = generation.current;
    setLoadError(null);
    setSnapshot(previous => previous?.identity === accountIdentity && previous.range === range ? previous : null);
    if (accountIdentity == null) { setLoading(false); return; }
    const load = bridge.cursorAccount.getReferralInvitations;
    if (!load) { setLoadError("Restart Praxa with the updated invitation service to track invitations."); setLoading(false); return; }
    setLoading(true);
    void load(range).then(value => { if (active && generation.current === ownerGeneration) setSnapshot({ identity: accountIdentity, range, value }); })
      .catch(reason => { if (active && generation.current === ownerGeneration) setLoadError(errorMessage(reason)); })
      .finally(() => { if (active && generation.current === ownerGeneration) setLoading(false); });
    return () => { active = false; };
  }, [accountIdentity, bridge, range, revision]);

  const invitations = snapshot?.identity === accountIdentity && snapshot.range === range ? snapshot.value : null;
  const referral = overview?.referral;
  const inviteUrl = referral?.available ? referral.inviteUrl : undefined;
  const emailAvailable = invitations?.emailAvailable ?? referral?.emailAvailable ?? false;
  const capacity = invitations?.remainingSendCapacity ?? referral?.remainingSendCapacity;
  const serviceMessage = invitations?.message ?? referral?.message;
  const retryRequest = pendingSend.current?.identity === accountIdentity ? pendingSend.current.request : null;
  const busy = sending || resending != null;
  const disabledEmails = busy || loading || retryRequest != null || !emailAvailable || !bridge.cursorAccount.sendReferralInvitations;
  const knownUnknown = new Set(invitations?.invitations.filter(value => value.status === "outcome_unknown").map(value => value.email.toLowerCase()) ?? []);
  const refresh = () => { setRevision(value => value + 1); refreshOverview(); };
  const current = (owner: string | null, ownerGeneration: number) => mounted.current && identity.current === owner && generation.current === ownerGeneration;
  const sentCount = results.filter(result => result.status === "sent").length;
  const trackInvites = () => {
    if (view !== "track") setTrackOrigin(view === "sent" ? "sent" : "invite");
    setActionError(null); setActionNotice(null); setView("track"); refresh();
  };

  const addAddresses = (value: string, resetConsent = true): string[] | null => {
    if (resetConsent) setConsent(false);
    const candidates = value.split(/[\s,;]+/).map(address => address.trim().toLowerCase()).filter(Boolean);
    const invalid = candidates.find(address => address.length > 254 || !emailPattern.test(address));
    if (invalid) { setFormError(`Enter a valid email address: ${invalid}`); return null; }
    const next = [...new Set([...addresses, ...candidates])];
    if (next.length > 10) { setFormError("You can invite up to 10 people at a time."); return null; }
    setAddresses(next); setDraft(""); setFormError(null);
    return next;
  };
  const handleAddressKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (["Enter", ",", ";", " "].includes(event.key)) {
      event.preventDefault();
      if (draft.trim()) addAddresses(draft);
      else if (event.key === "Enter") void send();
    } else if (event.key === "Backspace" && !draft && addresses.length) { setAddresses(value => value.slice(0, -1)); setConsent(false); }
  };

  const copy = async (url: string, key: string) => {
    const owner = accountIdentity;
    const ownerGeneration = generation.current;
    setActionError(null);
    try {
      await navigator.clipboard.writeText(url);
      if (!current(owner, ownerGeneration)) return;
      setCopied(key);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => { if (current(owner, ownerGeneration)) setCopied(null); }, 2000);
    } catch (reason) { if (current(owner, ownerGeneration)) setActionError(`Could not copy the invitation link. ${errorMessage(reason)}`); }
  };

  const send = async () => {
    const method = bridge.cursorAccount.sendReferralInvitations;
    const owner = accountIdentity;
    const ownerGeneration = generation.current;
    if (!method || owner == null || actionPending.current || busy || !consent) return;
    let request = retryRequest;
    if (!request) {
      const emails = addAddresses(draft, false);
      if (!emails || emails.length === 0) { if (emails) setFormError("Enter at least one email address."); return; }
      if (emails.some(email => knownUnknown.has(email))) { setFormError("Delivery is being checked for one of these addresses. Wait for its status to update before sending again."); return; }
      if (capacity != null && emails.length > capacity) { setFormError(`You have ${capacity} ${capacity === 1 ? "invitation" : "invitations"} remaining this month.`); return; }
      if (!emailAvailable) return;
      request = { emails, consent: true, idempotencyKey: crypto.randomUUID() };
      pendingSend.current = { identity: owner, request };
    }
    actionPending.current = true;
    setSending(true); setActionError(null); setActionNotice(null); setResults([]);
    try {
      const value = await method(request);
      if (!current(owner, ownerGeneration)) return;
      pendingSend.current = null;
      const outcomes = value.results;
      if (!outcomes) {
        setActionError("The invitation service did not return delivery results. Check Track invites before sending again.");
        setAddresses([]);
      } else {
        setResults(outcomes);
        setAddresses(outcomes.filter(result => result.status === "failed").map(result => result.email));
        setConsent(false);
        if (outcomes.length > 0 && outcomes.every(result => result.status === "sent")) {
          setView("sent");
        }
      }
      setDraft(""); setSnapshot({ identity: owner, range: "this_month", value });
      refresh();
    } catch (reason) {
      if (current(owner, ownerGeneration)) setActionError(`${errorMessage(reason)} Retry sending to check the same request.`);
    } finally { if (current(owner, ownerGeneration)) { actionPending.current = false; setSending(false); } }
  };

  const resend = async (invitation: ReferralInvitation) => {
    const method = bridge.cursorAccount.resendReferralInvitation;
    const owner = accountIdentity;
    const ownerGeneration = generation.current;
    if (!method || owner == null || actionPending.current || busy || !emailAvailable || invitation.status !== "pending") return;
    if (cooldownLabel(invitation.resendAvailableAt, Date.now()) && !resendKeys.current.has(invitation.id)) return;
    const key = resendKeys.current.get(invitation.id) ?? crypto.randomUUID();
    resendKeys.current.set(invitation.id, key);
    actionPending.current = true;
    setResending(invitation.id); setActionError(null); setActionNotice(null);
    try {
      const value = await method({ id: invitation.id, idempotencyKey: key });
      if (!current(owner, ownerGeneration)) return;
      resendKeys.current.delete(invitation.id);
      const result = value.results?.find(entry => entry.invitation.id === invitation.id);
      if (result?.status !== "sent") setActionError(result?.message ?? value.message ?? "The invitation could not be confirmed as sent. Refresh its status before resending.");
      else setActionNotice(`Invitation resent to ${invitation.email}.`);
      setSnapshot({ identity: owner, range: "this_month", value }); refresh();
    } catch (reason) { if (current(owner, ownerGeneration)) setActionError(`${errorMessage(reason)} Retry to check the same resend request.`); }
    finally { if (current(owner, ownerGeneration)) { actionPending.current = false; setResending(null); } }
  };

  const canShowConsent = addresses.length > 0 && (capacity == null || addresses.length <= capacity) && !formError;
  const canSend = consent && !busy && (!!retryRequest || (!loading && !formError && emailAvailable && !!bridge.cursorAccount.sendReferralInvitations && (capacity == null || addresses.length <= capacity) && addresses.length > 0 && !draft.trim()));
  const hasTrackedInvites = (invitations?.invitations.length ?? 0) > 0 || (referral?.invitees ?? 0) > 0;
  const showTracking = hasTrackedInvites || loading || !!loadError || results.length > 0;

  return <OverlayDialog className="praxa-referral-dialog" dataPresentation={view} labelledBy={`${id}-title`} initialFocusRef={view === "sent" ? doneButton : view === "track" ? rangeInput : emailInput} onClose={onClose} open closeOnBackdrop={!busy} closeOnEscape={!busy} panelStyle={{ width: 500 }}>
    {!busy && <button className="praxa-referral-dialog__close" type="button" aria-label="Close invitations" onClick={onClose}><SandIcon name="close" size={16} /></button>}
    {view === "invite" ? <>
      <div className="praxa-referral-dialog__art" aria-hidden="true"><div style={{ backgroundImage: `url(${referralFlower})` }} /><img src={praxaAppIcon} alt="" /></div>
      <section className="praxa-referral-dialog__editing">
        <h2 id={`${id}-title`}>Invite a friend</h2>
        <p className="praxa-referral-dialog__description">Invite your friends to Praxa.</p>
        {accountIdentity == null ? <p className="praxa-referral-dialog__service" role="status">Sign in to invite a friend.</p> : <>
          <form onSubmit={event => { event.preventDefault(); void send(); }}>
            <div className="praxa-referral-dialog__emails" data-disabled={disabledEmails || undefined} onClick={() => emailInput.current?.focus()}>
              {addresses.map(email => <span className="praxa-referral-dialog__chip" key={email}><span>{email}</span><button type="button" disabled={disabledEmails} aria-label={`Remove ${email}`} onClick={event => { event.stopPropagation(); setAddresses(value => value.filter(address => address !== email)); setConsent(false); }}><SandIcon name="close" size={14} /></button></span>)}
              <input aria-label="Email addresses" aria-describedby={`${id}-email-help${formError ? ` ${id}-email-error` : ""}`} aria-invalid={formError != null} id={`${id}-email`} ref={emailInput} type="text" inputMode="email" autoComplete="off" spellCheck={false} placeholder={addresses.length ? "Add another email" : "Enter email addresses"} disabled={disabledEmails} value={draft} onChange={event => { setDraft(event.target.value); setFormError(null); setConsent(false); }} onKeyDown={handleAddressKey} onBlur={() => { if (draft.trim() && !disabledEmails) addAddresses(draft); }} onPaste={event => { const value = event.clipboardData.getData("text"); if (/[\s,;]/.test(value)) { event.preventDefault(); addAddresses(`${draft} ${value}`); } }} />
            </div>
            <p id={`${id}-email-help`} className="praxa-referral-dialog__visually-hidden">Separate email addresses with a comma or press Enter. You can invite up to 10 people at a time.</p>
            {formError && <p id={`${id}-email-error`} role="alert" className="praxa-referral-dialog__error">{formError}</p>}
            {canShowConsent && <label className="praxa-referral-dialog__consent"><input type="checkbox" disabled={busy || retryRequest != null || !emailAvailable} checked={consent} onChange={event => setConsent(event.target.checked)} /><span>I have the consent of {addresses.length === 1 ? "this person" : "these people"} to send them this invite.</span></label>}
            <div className="praxa-referral-dialog__actions">
              {showTracking && <button type="button" className="praxa-referral-dialog__button" disabled={busy} onClick={trackInvites}>Track invites</button>}
              <button type="submit" className="praxa-referral-dialog__button praxa-referral-dialog__button--primary" aria-busy={sending || undefined} disabled={!canSend}>{sending ? "Sending…" : retryRequest ? "Retry sending" : "Send"}</button>
            </div>
          </form>
          {(overviewLoading || loading) && <p className="praxa-referral-dialog__service" role="status">Loading invitations…</p>}
          {!emailAvailable && !(loading || overviewLoading) && <p className="praxa-referral-dialog__service" role="status">{serviceMessage ?? (inviteUrl ? "Email invitations are unavailable. You can copy and share your invite link." : "Invitations are unavailable for this account.")}</p>}
          {inviteUrl && !emailAvailable && <button className="praxa-referral-dialog__text-button praxa-referral-dialog__copy-fallback" type="button" onClick={() => void copy(inviteUrl, "account")}>{copied === "account" ? "Copied" : "Copy invite link"}</button>}
          {emailAvailable && capacity != null && <p className="praxa-referral-dialog__service">{capacity} {capacity === 1 ? "invite" : "invites"} remaining this month.</p>}
          {emailAvailable && !bridge.cursorAccount.sendReferralInvitations && <p className="praxa-referral-dialog__service" role="status">Restart Praxa with the updated invitation service to send invitations.</p>}
          {!inviteUrl && overviewError && <div className="praxa-referral-dialog__failure"><p role="alert">{overviewError}</p><button className="praxa-referral-dialog__text-button" type="button" onClick={refresh}>Try again</button></div>}
          {results.length > 0 && <ul className="praxa-referral-dialog__results" aria-live="polite">{results.map(result => <li key={result.email} data-state={result.status}><strong>{result.email}</strong><span>{result.status === "sent" ? "Invitation sent" : result.message ?? (result.status === "outcome_unknown" ? "Delivery is being checked. View Track invites for updates." : "Invitation could not be sent.")}</span></li>)}</ul>}
          {actionError && <p className="praxa-referral-dialog__error" role="alert">{actionError}</p>}
          {actionNotice && <p className="praxa-referral-dialog__notice" role="status">{actionNotice}</p>}
        </>}
      </section>
    </> : view === "sent" ? <section className="praxa-referral-dialog__sent">
      <div className="praxa-referral-dialog__success-icon" aria-hidden="true"><span><SandIcon name="check" size={24} /></span></div>
      <div className="praxa-referral-dialog__sent-message"><h2 id={`${id}-title`}>{sentCount === 1 ? "Invite sent!" : "Invites sent!"}</h2><p>{sentCount === 1 ? "Your friend will receive an email invitation to join Praxa." : "Your friends will receive email invitations to join Praxa."}</p></div>
      <button ref={doneButton} className="praxa-referral-dialog__button praxa-referral-dialog__button--primary praxa-referral-dialog__done" type="button" onClick={onClose}>Done</button>
      <button className="praxa-referral-dialog__track-card" type="button" onClick={trackInvites}><span>Track invites</span><span className="praxa-referral-dialog__sent-count">{sentCount} {sentCount === 1 ? "invite sent" : "invites sent"}</span><SandIcon name="chevron-right" size={16} /></button>
    </section> : <section className="praxa-referral-dialog__tracking">
      <button className="praxa-referral-dialog__back" type="button" disabled={busy} onClick={() => { setActionError(null); setActionNotice(null); setView(trackOrigin); }}><SandIcon name="arrow-left" size={16} />Go back</button>
      <div className="praxa-referral-dialog__tracking-heading"><h2 id={`${id}-title`}>Track your invites</h2><label className="praxa-referral-dialog__range"><span className="praxa-referral-dialog__visually-hidden">Invitation period</span><SandSelect<InvitationRange> ariaLabel="Invitation period" triggerRef={rangeInput} id={`${id}-range`} value={range} disabled={busy} onValueChange={setRange} options={[{ value: "this_month", label: "This month" }, { value: "past_90_days", label: "Past 90 days" }]} /></label></div>
      <div className="praxa-referral-dialog__history">
        {loading && !invitations && <p className="praxa-referral-dialog__empty" role="status">Loading invitations…</p>}
        {loadError && <div className="praxa-referral-dialog__failure"><p role="alert">{loadError}</p><button className="praxa-referral-dialog__text-button" type="button" disabled={loading} onClick={refresh}>Try again</button></div>}
        {invitations && (invitations.invitations.length === 0 ? <p className="praxa-referral-dialog__empty">No invites in this period.</p> : <ul className="praxa-referral-dialog__invitation-list">{invitations.invitations.map(invitation => {
          const cooldown = cooldownLabel(invitation.resendAvailableAt, now);
          const retry = resendKeys.current.has(invitation.id);
          const canCopy = invitation.status === "pending" && !!invitation.inviteUrl;
          const canResend = invitation.status === "pending" && !!bridge.cursorAccount.resendReferralInvitation && emailAvailable;
          return <li key={invitation.id} data-has-actions={canCopy || canResend || undefined}>
            <span className="praxa-referral-dialog__recipient-avatar" aria-hidden="true">{invitation.email.charAt(0).toUpperCase()}</span>
            <div className="praxa-referral-dialog__recipient"><strong title={invitation.email}>{invitation.email}</strong>{invitation.message && <p>{invitation.message}</p>}</div>
            <span className="praxa-referral-dialog__status" data-status={invitation.status} title={`Invited ${dateLabel(invitation.createdAt)}${invitation.status === "pending" ? ` · Expires ${dateLabel(invitation.expiresAt)}` : ""}`}>{invitationStatus(invitation)}</span>
            {(canCopy || canResend) && <div className="praxa-referral-dialog__invitation-actions">
              {canCopy && <button className="praxa-referral-dialog__row-action" type="button" data-copied={copied === invitation.id || undefined} aria-label={`Copy invite link for ${invitation.email}`} title={copied === invitation.id ? "Copied" : "Copy invite link"} onClick={() => void copy(invitation.inviteUrl!, invitation.id)}><SandIcon name={copied === invitation.id ? "check" : "copy"} size={16} /><span>{copied === invitation.id ? "Copied" : "Copy invite link"}</span></button>}
              {canResend && <button className="praxa-referral-dialog__row-action" type="button" aria-label={`Resend email to ${invitation.email}`} title={resending === invitation.id ? "Sending…" : retry ? "Retry resend" : cooldown ?? "Resend email"} disabled={busy || (!retry && (cooldown != null || (capacity != null && capacity < 1)))} onClick={() => void resend(invitation)}><SandIcon name="arrow-cw" size={16} /><span>{resending === invitation.id ? "Sending…" : retry ? "Retry resend" : cooldown ?? "Resend email"}</span></button>}
            </div>}
          </li>;
        })}</ul>)}
      </div>
      {invitations && !invitations.emailAvailable && invitations.message && <p className="praxa-referral-dialog__service">{invitations.message}</p>}
      {actionError && <p className="praxa-referral-dialog__error" role="alert">{actionError}</p>}
      {actionNotice && <p className="praxa-referral-dialog__notice" role="status">{actionNotice}</p>}
      {invitations && <button className="praxa-referral-dialog__text-button praxa-referral-dialog__refresh" type="button" disabled={loading || busy} onClick={refresh}>{loading ? "Refreshing…" : "Refresh"}</button>}
    </section>}
  </OverlayDialog>;
}
