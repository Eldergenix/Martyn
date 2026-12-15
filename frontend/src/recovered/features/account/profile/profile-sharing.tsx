import { useEffect, useRef, useState } from "react";
import type { DesktopBridge, ProfileSharing } from "../../../contracts/desktop-bridge";
import { SandButton, SandIcon } from "../../../ui/sand-kit-primitives";

export function ProfileSharingDialog({ bridge, sharing, onChanged, onClose }: { bridge: DesktopBridge; sharing: ProfileSharing; onChanged(value: ProfileSharing): void; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => { active.current = true; dialog.current?.showModal(); return () => { active.current = false; }; }, []);
  const update = async (visibility: "private" | "public") => {
    if (pending || visibility === sharing.visibility || !bridge.cursorAccount.updateProfileSharing) return;
    setPending(true); setError(null); setNotice("");
    try { const next = await bridge.cursorAccount.updateProfileSharing({ revision: sharing.revision, visibility }); if (active.current) { onChanged(next); setNotice(next.visibility === "private" ? "Your profile is private. The previous link has been revoked." : "Your profile can be viewed by anyone with the link."); } }
    catch (reason) { if (active.current) setError(reason instanceof Error ? reason.message : "Could not change profile visibility."); }
    finally { if (active.current) setPending(false); }
  };
  const copy = async () => {
    if (!sharing.shareUrl) return;
    setError(null); setNotice("");
    try { await navigator.clipboard.writeText(sharing.shareUrl); if (active.current) setNotice("Profile link copied."); }
    catch { if (active.current) setError("Could not copy the link. Select the link and copy it manually."); }
  };
  const open = async (url: string) => {
    setError(null);
    try { await bridge.openExternal(url); } catch (reason) { if (active.current) setError(reason instanceof Error ? reason.message : "Could not open the link."); }
  };
  const sharedUrl = sharing.shareUrl ? encodeURIComponent(sharing.shareUrl) : "";
  return <dialog ref={dialog} className="praxa-profile-sharing" aria-labelledby="profile-share-title" onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}>
    <div className="praxa-profile-sharing__heading"><h2 id="profile-share-title">Share your profile</h2><button type="button" aria-label="Close share profile" disabled={pending} onClick={onClose}><SandIcon name="close" size={16} /></button></div>
    <fieldset disabled={pending}><legend>Who can view your profile?</legend><label><input type="radio" name="profile-visibility" checked={sharing.visibility === "private"} onChange={() => void update("private")} /><span><strong>Only visible to you</strong><small>Your profile link is disabled.</small></span></label><label><input type="radio" name="profile-visibility" checked={sharing.visibility === "public"} onChange={() => void update("public")} /><span><strong>Anyone with a link</strong><small>Share your name, username, bio, picture, token totals, and streaks.</small></span></label></fieldset>
    {sharing.visibility === "public" && sharing.shareUrl && <><div className="praxa-profile-sharing__link"><input aria-label="Public profile link" readOnly value={sharing.shareUrl} onFocus={event => event.currentTarget.select()} /><SandButton size="sm" variant="secondary" disabled={pending} onClick={() => void copy()}>Copy link</SandButton></div><div className="praxa-profile-sharing__social"><button type="button" onClick={() => void open(sharing.shareUrl!)}>Open profile</button><button type="button" onClick={() => void open(`https://x.com/intent/post?url=${sharedUrl}`)}>X</button><button type="button" onClick={() => void open(`https://www.linkedin.com/sharing/share-offsite/?url=${sharedUrl}`)}>LinkedIn</button><button type="button" onClick={() => void open(`https://www.reddit.com/submit?url=${sharedUrl}`)}>Reddit</button></div></>}
    <p className="praxa-profile__coverage">Your email, chats, task details, and plugin activity stay private. Making your profile private revokes its public link.</p>
    {error && <p role="alert" className="praxa-profile__error">{error}</p>}
    <p role="status" aria-live="polite" className="praxa-profile__notice">{pending ? "Updating visibility…" : notice}</p>
  </dialog>;
}
