import { useEffect, useRef, useState } from "react";
import type { CursorAuthStatus, DesktopAccountOverview, DesktopAccountProfile, DesktopBridge } from "../../../contracts/desktop-bridge";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { PageInsights } from "../../../../production/codex-workspace/PageInsights";
import { ProfileEditPane } from "./profile-edit-pane";
import { ProfileInsights, ProfileStats, ProfileTokenActivity, formatProfileCount } from "./profile-activity";
import { ProfileSharingDialog } from "./profile-sharing";
import "./account-profile-page.css";

export interface AccountProfilePageProps {
  bridge: DesktopBridge;
  onOpenSettings?: () => void;
  onOpenUsage?: () => void;
  embedded?: boolean;
}
const failure = (reason: unknown, fallback: string) => reason instanceof Error && reason.message ? reason.message : fallback;
const safeAvatar = (value: unknown): string | null => typeof value === "string" && /^(?:data:image\/(?:png|jpe?g);base64,|https?:\/\/)/i.test(value) ? value : null;

/** Account identity, activity, and sharing use the authenticated product owner. */
export function AccountProfilePage({ bridge, onOpenSettings, onOpenUsage, embedded = false }: AccountProfilePageProps) {
  const [account, setAccount] = useState<CursorAuthStatus | null>(null);
  const [overview, setOverview] = useState<DesktopAccountOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [privacy, setPrivacy] = useState<boolean | null>(null);
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [accountPending, setAccountPending] = useState(false);
  const active = useRef(true);
  const generation = useRef(0);
  const accountActionGeneration = useRef(0);
  useEffect(() => {
    active.current = true;
    let live = true;
    let revision = 0;
    const stop = bridge.cursorAccount.onStatusChanged(value => { revision += 1; if (live) setAccount(value); });
    const initial = revision;
    void bridge.cursorAccount.getStatus().then(value => { if (live && revision === initial) setAccount(value); }).catch(reason => { if (live && revision === initial) { setError(failure(reason, "Could not load your account.")); setLoading(false); } });
    return () => { live = false; active.current = false; generation.current += 1; accountActionGeneration.current += 1; stop(); };
  }, [bridge]);
  const accountKey = account?.kind === "logged-in" ? account.authId ?? account.email ?? "signed-in" : null;
  const accountKind = account?.kind ?? null;
  useEffect(() => {
    const current = ++generation.current;
    setOverview(null); setPrivacy(null); setPrivacyError(null); setEditing(false); setSharing(false); setPreview(false); setAvatarFailed(false);
    if (accountKind == null) return;
    if (accountKind !== "logged-in" || account?.kind !== "logged-in") { setLoading(false); return; }
    const status = account;
    setLoading(true); setError(null);
    const fallback = async (): Promise<DesktopAccountOverview> => {
      const avatar = await bridge.cursorAccount.getAvatar().catch(() => null);
      return { provider: "cursor", profile: { userId: accountKey!, revision: 0, displayName: status.displayName ?? status.email ?? "Your account", ...(status.email ? { email: status.email } : {}), ...(safeAvatar(avatar) ? { avatarUrl: safeAvatar(avatar)! } : {}) }, billing: null, usage: null, activity: null, sharing: null, referral: { available: false }, capabilities: { editProfile: true, editAvatar: false, manageSubscription: false }, errors: {} };
    };
    void (bridge.cursorAccount.getAccountOverview?.() ?? fallback()).then(value => {
      if (active.current && current === generation.current) setOverview(value);
    }).catch(reason => { if (active.current && current === generation.current) setError(failure(reason, "Could not load your profile.")); }).finally(() => { if (active.current && current === generation.current) setLoading(false); });
    void bridge.cursorAccount.getPrivacyModeEnabled().then(value => { if (active.current && current === generation.current && typeof value === "boolean") setPrivacy(value); }).catch(reason => { if (active.current && current === generation.current) setPrivacyError(failure(reason, "Privacy mode is unavailable.")); });
  }, [bridge, accountKey, accountKind, reload]);
  useEffect(() => { setAvatarFailed(false); }, [overview?.profile?.avatarUrl]);
  const accountAction = async (action: "login" | "cancel" | "logout") => {
    if (accountPending && action !== "cancel") return;
    const operation = ++accountActionGeneration.current;
    setAccountPending(true); setError(null); setNotice("");
    try {
      const status = await (action === "login" ? bridge.cursorAccount.login() : action === "cancel" ? bridge.cursorAccount.cancelLogin() : bridge.cursorAccount.logout());
      if (active.current && operation === accountActionGeneration.current) { setAccount(status); if (status.kind === "logged-out" && status.errorMessage) setError(status.errorMessage); }
    } catch (reason) { if (active.current && operation === accountActionGeneration.current) setError(failure(reason, "Could not update your account.")); }
    finally { if (active.current && operation === accountActionGeneration.current) setAccountPending(false); }
  };
  const saved = (profile: DesktopAccountProfile) => { setOverview(value => value ? { ...value, profile } : value); setEditing(false); setNotice("Profile saved."); };
  const profile = overview?.profile ?? null;
  const activity = overview?.activity ?? null;
  const name = profile?.displayName || (account?.kind === "logged-in" ? account.displayName || account.email : "") || "Your account";
  const image = !avatarFailed ? safeAvatar(profile?.avatarUrl) : null;
  const title = loading ? "Loading profile…" : "Profile";
  const insightsError = error ?? overview?.errors.profile ?? (account?.kind === "logged-in" && !loading && profile == null ? "Your profile is unavailable." : null);
  const insightsActionDisabled = loading || editing || accountPending;
  return <div className={`praxa-profile${embedded ? " praxa-profile--embedded" : ""}`} data-editing={editing || undefined}>
    {!embedded && <PageInsights pageId="profile" title="Your profile" subtitle={preview ? "Public profile preview" : account?.kind === "logged-in" ? name : "Your account and profile preferences"}
      status={loading ? "loading" : insightsError ? "error" : "ready"} error={insightsError}
      actions={account?.kind === "logged-in" && !preview ? <>
        {profile && overview?.capabilities.editProfile && <SandButton size="sm" shape="pill" variant="secondary" disabled={insightsActionDisabled} onClick={() => { setEditing(true); setNotice(""); }}>Edit profile</SandButton>}
        <SandButton size="sm" shape="pill" variant="secondary" disabled={insightsActionDisabled} onClick={() => setReload(value => value + 1)}>{profile ? "Refresh" : "Retry"}</SandButton>
      </> : preview ? <button type="button" onClick={() => setPreview(false)}>Exit preview</button> : undefined}>
      {loading ? <p className="cw-page-insights__caption">Your account service is loading the current profile.</p> : account?.kind !== "logged-in" ? <section className="cw-page-insights__section">
        <p className="cw-page-insights__empty">{account?.kind === "logging-in" ? "Complete sign-in in your browser to load your profile." : "Sign in to view your profile, privacy preferences and recorded activity."}</p>
        <div className="cw-page-insights__actions"><button type="button" disabled={accountPending} onClick={() => void accountAction("login")}>{account?.kind === "logging-in" ? "Reopen sign-in" : "Sign in"}</button>{account?.kind === "logging-in" && <button type="button" onClick={() => void accountAction("cancel")}>Cancel sign-in</button>}</div>
      </section> : <>
        <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Identity</h3>
          {profile ? <dl className="cw-page-insights__detail-list">
            <dt>Name</dt><dd>{profile.displayName || "Not reported"}</dd>
            {profile.username && <><dt>Username</dt><dd>@{profile.username}</dd></>}
            {!preview && profile.email && <><dt>Email</dt><dd>{profile.email}</dd></>}
            {!preview && overview && <><dt>Provider</dt><dd>{overview.provider === "praxa" ? "Praxa" : "Cursor"}</dd></>}
          </dl> : <p className="cw-page-insights__empty">Refresh to load the profile for your signed-in account.</p>}
          {editing && <p className="cw-page-insights__notes">Save or cancel your profile edits in the editor before opening other account controls.</p>}
          {!preview && profile && !overview?.capabilities.editProfile && <p className="cw-page-insights__caption">Profile editing is unavailable for this account.</p>}
        </section>
        <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Visibility</h3>
          <p className="cw-page-insights__row-title">{overview?.sharing ? overview.sharing.visibility === "public" ? "Anyone with a link" : "Only visible to you" : "Profile sharing is unavailable"}</p>
          <p className="cw-page-insights__caption">{preview ? "This preview shows your name, username, bio, token totals and streaks." : "Your email, chats, task details and plugin activity stay private."}</p>
          {!preview && <div className="cw-page-insights__actions">
            {overview?.sharing && bridge.cursorAccount.updateProfileSharing && <button type="button" disabled={insightsActionDisabled} onClick={() => setSharing(true)}>Share profile</button>}
            {profile && activity && <button type="button" disabled={insightsActionDisabled} onClick={() => setPreview(true)}>Preview profile</button>}
          </div>}
          {!preview && overview?.errors.sharing && <p className="cw-page-insights__error">{overview.errors.sharing}</p>}
        </section>
        {!preview && <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Privacy & settings</h3>
          <dl className="cw-page-insights__detail-list"><dt>Privacy mode</dt><dd>{privacy == null ? "Not reported" : privacy ? "Enabled" : "Disabled"}</dd></dl>
          <p className={privacyError ? "cw-page-insights__error" : "cw-page-insights__caption"}>{privacyError ?? "Effective privacy mode is reported by your account service."}</p>
          {overview && onOpenSettings && <div className="cw-page-insights__actions"><button type="button" disabled={insightsActionDisabled} onClick={onOpenSettings}>Open settings</button></div>}
        </section>}
        {!preview && <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Usage & billing</h3>
          {overview?.billing ? <dl className="cw-page-insights__detail-list">
            <dt>Plan</dt><dd>{overview.billing.plan}</dd>
            <dt>Subscription</dt><dd>{overview.billing.status === "active" ? "Active" : overview.billing.status === "free" ? "Free plan" : overview.billing.status === "past_due" ? "Payment past due" : "Cancelled"}</dd>
          </dl> : <p className="cw-page-insights__empty">{overview?.errors.billing ?? "Subscription details are unavailable."}</p>}
          {overview?.usage?.modelTokens != null && <p className="cw-page-insights__caption">{formatProfileCount(overview.usage.modelTokens)} recorded tokens in the current billing period.</p>}
          {!overview?.usage && <p className="cw-page-insights__caption">{overview?.errors.usage ?? "Current usage is unavailable."}</p>}
          {onOpenUsage && (overview?.billing || overview?.usage) && <div className="cw-page-insights__actions"><button type="button" disabled={insightsActionDisabled} onClick={onOpenUsage}>{overview?.capabilities.manageSubscription ? "Manage subscription" : "View usage & billing"}</button></div>}
        </section>}
        {activity ? <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Recorded activity</h3>
          <div className="cw-page-insights__stats"><div className="cw-page-insights__stat"><strong className="cw-page-insights__stat-value">{formatProfileCount(activity.lifetimeTokens)}</strong><span className="cw-page-insights__stat-label">Lifetime tokens</span></div>{!preview && <div className="cw-page-insights__stat"><strong className="cw-page-insights__stat-value">{formatProfileCount(activity.totalChats)}</strong><span className="cw-page-insights__stat-label">Chats</span></div>}</div>
          <p className="cw-page-insights__caption">Totals cover recorded provider receipts. Unrecorded historical calls are excluded.</p>
          {!preview && activity.pendingCalls > 0 && <p className="cw-page-insights__caption">{formatProfileCount(activity.pendingCalls)} {activity.pendingCalls === 1 ? "call is" : "calls are"} awaiting a receipt.</p>}
        </section> : <p className="cw-page-insights__empty">{overview?.errors.activity ?? "Historical activity is unavailable for this account."}</p>}
      </>}
    </PageInsights>}
    {!embedded && <header className="praxa-profile__toolbar"><h1>{title}</h1>{!preview && <span>{overview?.sharing?.visibility === "public" ? "Public profile" : "Only visible to you"}</span>}</header>}
    {preview && <div className="praxa-profile__preview"><span>Preview of your public profile</span><SandButton size="sm" variant="secondary" onClick={() => setPreview(false)}>Exit preview</SandButton></div>}
    <div className="praxa-profile__layout"><div className="praxa-profile__scroll"><div className="praxa-profile__content">
      {loading ? <p role="status" className="praxa-profile__muted">Loading your profile…</p> : account?.kind !== "logged-in" ? <div className="praxa-profile__status"><h2>{account?.kind === "logging-in" ? "Complete sign-in in your browser" : "Sign in to Praxa"}</h2><p className="praxa-profile__muted">Sign in to view your profile and account activity.</p><div className="praxa-profile__identity-actions"><SandButton pending={accountPending && account?.kind !== "logging-in"} onClick={() => void accountAction("login")}>{account?.kind === "logging-in" ? "Reopen sign-in" : "Sign in"}</SandButton>{account?.kind === "logging-in" && <SandButton variant="secondary" onClick={() => void accountAction("cancel")}>Cancel</SandButton>}</div></div> : profile ? <>
        <section className="praxa-profile__identity" aria-label="Profile"><div className="praxa-profile__avatar" aria-hidden="true">{image ? <img src={image} alt="" onError={() => setAvatarFailed(true)} /> : name.slice(0, 1).toUpperCase()}</div><div className="praxa-profile__identity-copy"><h2>{name}</h2>{profile.username && <div className="praxa-profile__username">@{profile.username}</div>}{!preview && overview?.billing?.plan && <span className="praxa-profile__plan">{overview.billing.plan}</span>}{profile.bio && <p className="praxa-profile__bio">{profile.bio}</p>}{!preview && <div className="praxa-profile__identity-actions">{overview?.capabilities.editProfile && <SandButton size="sm" variant="secondary" disabled={editing} onClick={() => { setEditing(true); setNotice(""); }}>Edit</SandButton>}{activity && <SandButton size="sm" variant="secondary" disabled={editing} onClick={() => setPreview(true)}>Preview</SandButton>}{overview?.sharing && bridge.cursorAccount.updateProfileSharing && <SandButton size="sm" variant="secondary" disabled={editing} onClick={() => setSharing(true)}>Share</SandButton>}<SandButton size="sm" variant="secondary" disabled={editing} onClick={() => setReload(value => value + 1)}>Refresh</SandButton></div>}</div></section>
        <ProfileStats activity={activity} preview={preview} />
        {!preview && (activity ? <ProfileTokenActivity activity={activity} /> : <section className="praxa-profile__section"><h3>Token activity</h3>{overview?.usage?.modelTokens != null && <p className="praxa-profile__muted">{formatProfileCount(overview.usage.modelTokens)} recorded tokens in the current billing period.</p>}<p className="praxa-profile__muted">{overview?.errors.activity ?? "Historical token activity is unavailable for this account."}</p></section>)}
        {!preview && <ProfileInsights activity={activity} />}
        {preview && <p className="praxa-profile__coverage">Token totals cover recorded provider receipts. Unrecorded historical calls are excluded.</p>}
        {!preview && <section className="praxa-profile__section praxa-profile__privacy" aria-label="Account privacy"><div><h3>Privacy</h3><p>Effective privacy mode returned by your account service.</p>{privacyError && <p role="alert" className="praxa-profile__error">{privacyError}</p>}</div><span>{privacy == null ? "Unavailable" : privacy ? "Enabled" : "Disabled"}</span></section>}
        {!preview && embedded && <section className="praxa-profile__privacy" aria-label="Account"><div><strong>{profile.email ?? "Signed in"}</strong><p>Your connected account.</p></div><SandButton size="sm" variant="secondary" disabled={editing || accountPending} pending={accountPending} onClick={() => void accountAction("logout")}>Sign out</SandButton></section>}
        {!preview && overview?.errors.profile && <p role="alert" className="praxa-profile__error">{overview.errors.profile}</p>}
        {!preview && overview?.errors.sharing && <p role="alert" className="praxa-profile__error">{overview.errors.sharing}</p>}
        {!preview && overview?.errors.avatar && <p role="alert" className="praxa-profile__error">{overview.errors.avatar}</p>}
      </> : <div className="praxa-profile__status"><p role="alert" className="praxa-profile__error">{overview?.errors.profile ?? error ?? "Your profile is unavailable."}</p><SandButton variant="secondary" onClick={() => setReload(value => value + 1)}>Retry</SandButton></div>}
      {!preview && error && <p role="alert" className="praxa-profile__error">{error}</p>}
      {!preview && notice && <p className="praxa-profile__notice" role="status" aria-live="polite">{notice}</p>}
    </div></div>{editing && profile && <ProfileEditPane key={`${profile.userId}:${profile.revision}`} bridge={bridge} profile={profile} canEditIdentity={overview?.provider === "praxa" && typeof bridge.cursorAccount.updateProfile === "function"} canEditAvatar={overview?.capabilities.editAvatar === true} onCancel={() => setEditing(false)} onSaved={saved} />}</div>
    {sharing && overview?.sharing && <ProfileSharingDialog bridge={bridge} sharing={overview.sharing} onChanged={value => setOverview(previous => previous ? { ...previous, sharing: value } : previous)} onClose={() => setSharing(false)} />}
  </div>;
}

export default AccountProfilePage;
