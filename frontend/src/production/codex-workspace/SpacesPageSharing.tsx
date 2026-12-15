import { useEffect, useRef, useState } from "react";
import type { WorkspacePageCollaborationController } from "./workspace-collaboration";
import { SpacesPageDialog } from "./SpacesPageDialog";

type CollaborationSnapshot = ReturnType<WorkspacePageCollaborationController["getSnapshot"]>;
type AccessRole = "reader" | "commenter" | "writer";
const ROLE_LABELS: Record<string, string> = { owner: "Owner", writer: "Can edit", commenter: "Can comment", reader: "Can view" };
function errorMessage(cause: unknown) { return cause instanceof Error ? cause.message : "The sharing request could not be completed."; }
function initials(name: string) { return name.trim().split(/\s+/).slice(0, 2).map(part => part.slice(0, 1)).join("").toUpperCase() || "?"; }
function RoleOptions() { return <><option value="writer">Can edit</option><option value="commenter">Can comment</option><option value="reader">Can view</option></>; }

/** Every permission shown here comes from the connected document service. */
export function SpacesPageSharing({ title, shared = false, controller, snapshot, onClose }: {
  title: string;
  shared?: boolean;
  controller?: WorkspacePageCollaborationController;
  snapshot?: CollaborationSnapshot;
  onClose: () => void;
}) {
  const [accountId, setAccountId] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AccessRole>("writer");
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(Boolean(controller));
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const mounted = useRef(false);
  const pendingRef = useRef(false);
  const sharing = snapshot?.sharing;
  const accounts = snapshot?.accounts ?? [];
  const selectedAccount = accounts.some(account => account.id === accountId) ? accountId : accounts.length === 1 ? accounts[0]!.id : "";
  const busy = pending || loading || snapshot?.busy === true;

  useEffect(() => {
    mounted.current = true;
    if (!controller) { setLoading(false); return () => { mounted.current = false; }; }
    setLoading(true);
    const read = snapshot?.document || shared ? controller.loadSharing() : controller.loadAccounts();
    void read.catch(cause => { if (mounted.current) setError(errorMessage(cause)); }).finally(() => { if (mounted.current) setLoading(false); });
    return () => { mounted.current = false; };
  }, [controller]);
  useEffect(() => { if (!feedback) return; const timer = window.setTimeout(() => setFeedback(null), 4000); return () => window.clearTimeout(timer); }, [feedback]);

  const run = async (operation: () => Promise<unknown>, success?: string, onSuccess?: () => void) => {
    if (pendingRef.current) return;
    pendingRef.current = true; setPending(true); setError(null); setFeedback(null);
    try {
      await operation();
      if (mounted.current) { onSuccess?.(); if (success) setFeedback(success); }
    } catch (cause) { if (mounted.current) setError(errorMessage(cause)); }
    finally { pendingRef.current = false; if (mounted.current) setPending(false); }
  };
  const refresh = () => controller && run(async () => { if (snapshot?.document || shared) await controller.loadSharing(); else await controller.loadAccounts(); });
  const copyLink = () => run(async () => {
    if (!sharing?.documentUrl || !/^https:\/\//i.test(sharing.documentUrl)) throw new Error("The document service has not returned a shareable link.");
    if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
    await navigator.clipboard.writeText(sharing.documentUrl);
  }, "Link copied");

  return <SpacesPageDialog title={`Share ${title || "Untitled"}`} className="spaces-share-dialog" onClose={onClose}>
    {!controller ? <div className="spaces-share__unavailable"><p>Page sharing is unavailable for this account.</p><p>Your local page remains available from Space.</p></div> : !snapshot?.document && !shared ? <div className="spaces-share__publish">
      <div className="spaces-share__service-icon" aria-hidden="true"><svg width="28" height="28" viewBox="0 0 24 24" fill="none"><path d="M6 2h8l4 4v16H6V2Z" fill="#4285f4"/><path d="M14 2v5h4" fill="#a1c2fa"/><path d="M9 11h6M9 14h6M9 17h4" stroke="white" strokeWidth="1.4"/></svg></div>
      <h3>Work together on this page</h3><p>Create a Google document, then invite people or share a link. Changes and comments stay with the shared document.</p>
      {loading ? <p role="status">Loading connected accounts…</p> : accounts.length ? <label className="spaces-share__account">Google Drive and Google Docs account<select aria-label="Google Drive and Google Docs account for sharing" value={selectedAccount} disabled={busy} onChange={event => setAccountId(event.currentTarget.value)}><option value="" disabled>Select Google account connections…</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.label}</option>)}</select></label> : <p className="spaces-share__hint">Connect Google Drive and Google Docs in Apps to share this page.</p>}
      <button className="spaces-share__primary" type="button" disabled={busy || !selectedAccount} onClick={() => void run(async () => { await controller.publish(selectedAccount); await controller.loadSharing(); }, "Shared document created")}>
        {pending ? "Creating shared document…" : "Create shared document"}
      </button>
      <small>Only you have access until you change the permissions below.</small>
    </div> : <>
      {sharing?.canManage ? <form className="spaces-share__invite" onSubmit={event => {
        event.preventDefault(); const submitted = email.trim(); if (!submitted || busy) return;
        void run(() => controller.invite(submitted, role), `Access granted to ${submitted}`, () => setEmail(current => current.trim() === submitted ? "" : current));
      }}><div className="spaces-share__invite-fields"><input aria-label="Email address to invite" type="email" required autoComplete="email" placeholder="Add people by email" value={email} disabled={busy} onChange={event => setEmail(event.currentTarget.value)} /><select aria-label="Invite permission" value={role} disabled={busy} onChange={event => setRole(event.currentTarget.value as AccessRole)}><RoleOptions /></select></div><button type="submit" className="spaces-share__primary" disabled={busy || !email.trim()}>Invite</button></form> : null}
      <section className="spaces-share__people" aria-label="People with access"><h3>People with access</h3>{loading && !sharing ? <p role="status">Loading access…</p> : sharing?.members.length ? sharing.members.map(member => {
        const label = member.name || member.email || "Member";
        const canChange = sharing.canManage && member.role !== "owner" && !member.inherited;
        return <div className="spaces-share__member" key={member.id}><span className="spaces-share__avatar" aria-hidden="true">{initials(label)}</span><span className="spaces-share__identity"><strong>{label}</strong>{member.email && member.name ? <small>{member.email}</small> : null}{member.inherited ? <small>Inherited access</small> : null}</span>{canChange ? <select aria-label={`Permission for ${label}`} value={member.role} disabled={busy} onChange={event => { const next = event.currentTarget.value; void run(() => next === "remove" ? controller.removeMember(member.id) : controller.setRole(member.id, next as AccessRole), next === "remove" ? "Access removed" : "Permission updated"); }}><RoleOptions /><option value="remove">Remove access</option></select> : <span className="spaces-share__role">{ROLE_LABELS[member.role] ?? member.role}</span>}</div>;
      }) : <p className="spaces-share__hint">Access details are not available yet.</p>}</section>
      {sharing ? <section className="spaces-share__general" aria-label="General access"><h3>General access</h3><div><span className="spaces-share__access-icon" aria-hidden="true">{sharing.linkAccess === "restricted" ? "⌑" : "↗"}</span><label><select aria-label="General page access" value={sharing.linkAccess} disabled={busy || !sharing.canManage} onChange={event => { const next = event.currentTarget.value as "restricted" | AccessRole; void run(() => controller.setLinkAccess(next), "Link permissions updated"); }}><option value="restricted">Restricted</option><option value="reader">Anyone with the link can view</option><option value="commenter">Anyone with the link can comment</option><option value="writer">Anyone with the link can edit</option></select><small>{sharing.linkAccess === "restricted" ? "Only people with access can open this link." : "Anyone who has the link can open this document."}</small></label></div></section> : null}
      <footer className="spaces-share__footer"><button type="button" className="spaces-share__copy" disabled={busy || !sharing?.documentUrl} onClick={() => void copyLink()}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m10 14 4-4M8 16l-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 8a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1"/></svg>Copy link</button><span>Shared with Google Docs</span><button type="button" className="spaces-share__primary" onClick={onClose}>Done</button></footer>
    </>}
    {error || snapshot?.error ? <div className="spaces-share__error" role="alert"><p>{error || snapshot?.error}</p>{controller ? <button type="button" disabled={busy} onClick={() => void refresh()}>Refresh access</button> : null}</div> : null}
    {feedback ? <p className="spaces-share__feedback" role="status">{feedback}</p> : null}
  </SpacesPageDialog>;
}
