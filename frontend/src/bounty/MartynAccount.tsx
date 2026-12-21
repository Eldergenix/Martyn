import { hostedReply } from "../../../apps/shared/plans";
import { BillingPanel } from "../../../apps/shared/BillingPanel";
import { ProfileAvatar, ProfileEditor } from "../../../apps/shared/ProfileEditor";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, Cloud, Globe, Keyboard, LogOut, Mail, Settings, UserRound, X } from "lucide-react";
import type { AccountProvider, MartynAccount, NullwrightBridge } from "../../../source/shared/nullwright";
import { MenuAction, ProjectMenu } from "./projects/ProjectMenu";
import { message } from "./reports";
import type { SettingsSection } from "./Settings";
import { UpdateButton } from "./UpdateButton";
import mark from "./brand/martyn-light.png";
import "./martynAccount.css";

type Page = "login" | "logout" | "keys";
type User = NonNullable<MartynAccount["user"]>;

function Avatar({ user }: { user?: User | null }) {
  return user ? <ProfileAvatar className="ma-avatar" user={user}/> : <span className="ma-avatar" aria-hidden><UserRound/></span>;
}
const displayName = (user: User) => user.username ? "@" + user.username : user.name || user.email;

export function useMartynAccount(bridge: NullwrightBridge) {
  const [session, setSession] = useState<MartynAccount>();
  const [error, setError] = useState("");
  const [page, setPage] = useState<Page>();
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++revision.current;
    try {
      const current = await bridge.cloudAccount();
      if (revision.current === request) {
        setSession(current);
        setError("");
        if (current.user) setPage(old => old === "login" ? undefined : old);
      }
    } catch (err) {
      if (revision.current === request) setError(message(err));
    }
  }, [bridge]);
  useEffect(() => {
    // The hosted window and the desktop use one persistent cloud session.
    // Always re-read it when returning from email or browser authorization.
    void refresh();
    const focus = () => { void refresh(); };
    window.addEventListener("focus", focus);
    return () => { revision.current++; window.removeEventListener("focus", focus); };
  }, [refresh]);
  async function logout() {
    revision.current++;
    await bridge.signOutCloud();
    revision.current++;
    setSession(old => old && { ...old, user: null });
    setError("");
    setPage(undefined);
  }
  return { session, user: session?.user, page, setPage, error, refresh, logout, bridge };
}
type Profile = ReturnType<typeof useMartynAccount>;

export function SidebarProfile({ account, settings, cloud }: {
  account: Profile; settings(page: SettingsSection): void; cloud(): void;
}) {
  const { user, setPage, bridge } = account;
  const shortcut = bridge.platform === "darwin" ? "⌘" : "Ctrl+";
  return <div className="settingsRow ma-tray">
    <ProjectMenu align="start" className="ma-trigger" label={user ? "Account menu, " + displayName(user) : "Account menu, Local workspace"}
      icon={<><Avatar user={user}/><span className="ma-name">{user ? displayName(user) : "Local workspace"}</span>
        {user && <small>Martyn</small>}<ChevronDown/></>}>
      <div className="ma-caption">{user ? <><strong>{displayName(user)}</strong><small>{user.email}</small></> : "Local workspace"}</div>
      <MenuAction onClick={() => user ? settings("account") : setPage("login")}><UserRound/>{user ? "Account" : "Sign in or sign up"}</MenuAction>
      <hr/>
      <MenuAction onClick={() => settings("general")}><Settings/>Settings<kbd>{shortcut},</kbd></MenuAction>
      <MenuAction onClick={cloud}><Cloud/>Cloud workspace</MenuAction>
      <MenuAction onClick={() => settings("language")}><Globe/>Language</MenuAction>
      <MenuAction onClick={() => setPage("keys")}><Keyboard/>Keyboard shortcuts</MenuAction>
      {user && <><hr/><MenuAction onClick={() => setPage("logout")}><LogOut/>Log out</MenuAction></>}
    </ProjectMenu>
    {!user && <button className="ma-sign" onClick={() => setPage("login")}>Sign in</button>}
    <button className="icon ma-settings" aria-label="Settings" title={"Settings " + shortcut + ","} onClick={() => settings("general")}><Settings/></button>
    <UpdateButton bridge={bridge}/>
  </div>;
}

export function AccountSettings({ account, cloud }: { account: Profile; cloud(): void }) {
  const { session, user, error, setPage, refresh } = account;
  return <div className="ma-settings-page">
    <h1>Account</h1>
    <div className="ma-profile">
      <Avatar user={user}/>
      <div><strong>{user ? displayName(user) : !session && !error ? "Checking account…" : "Local workspace"}</strong>
        <p>{user ? user.email : "Sign in to use your Martyn cloud workspace."}</p></div>
      <button className="secondary" onClick={() => setPage(user ? "logout" : "login")}>{user ? "Log out" : "Sign in or sign up"}</button>
    </div>
    {error && <p role="alert">{error} <button className="subtle" onClick={() => void refresh()}>Retry</button></p>}
    {user && <ProfileEditor user={user} onSave={async patch => {
      await account.bridge.updateCloudProfile(user.id, patch);
      await refresh();
    }}/>}
    {user && <BillingPanel key={user.id} send={(request,signal) => hostedReply(action => account.bridge.hostedChat(user.id,action),request,signal)} request={action => account.bridge.cloudBilling(user.id, action)}/>}
    {user && <div className="ma-account-row"><strong>Sign-in method</strong>
      <span>{user.provider === "google" ? "Google" : user.provider === "apple" ? "Apple" : "Email and password"}</span>
    </div>}
    <div className="ma-account-row">
      <div><strong>Cloud workspace</strong><p>Access cloud projects on your devices. Local chats, projects and model connections stay on this device.</p></div>
      <button className="secondary" onClick={cloud}>Open<ArrowUpRight/></button>
    </div>
    <div className="ma-account-row"><strong>Account status</strong>
      <button className="secondary" onClick={() => void refresh()}>Refresh</button>
    </div>
  </div>;
}

export function AccountDialog({ account }: { account: Profile }) {
  const { page, user, session, setPage, bridge, refresh } = account;
  const dialog = useRef<HTMLDialogElement>(null);
  const [problem, report] = useState("");
  const [busy, wait] = useState(false);
  const [code, setCode] = useState("");
  const [hosted, setHosted] = useState(false);
  const command = bridge.platform === "darwin" ? "⌘" : "Ctrl+";
  function close() { if (!busy) setPage(undefined); }
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => {
    if (!code) return;
    let live = true;
    let timer: number;
    async function check() {
      try {
        const done = await bridge.cloudPair("check");
        if (!live) return;
        if (done) { setCode(""); await refresh(); }
        else timer = window.setTimeout(check, 2500);
      } catch (err) {
        if (live) { setCode(""); report(message(err)); }
      }
    }
    timer = window.setTimeout(check, 2500);
    return () => {
      live = false;
      window.clearTimeout(timer);
      void bridge.cloudPair("cancel").catch(() => {});
    };
  }, [bridge, code, refresh]);
  async function act(action: () => Promise<unknown>) {
    if (busy) return;
    report(""); wait(true);
    try { await action(); } catch (err) { report(message(err)); }
    finally { wait(false); }
  }
  function pair(provider: AccountProvider) {
    void act(async () => {
      setCode(await bridge.linkCloud(provider));
      await bridge.cloudPair("reopen");
    });
  }
  function email(mode: "login" | "signup") {
    void act(async () => { await bridge.openCloudWorkspace(mode); setHosted(true); });
  }
  return <dialog ref={dialog} className="ma-dialog" aria-labelledby="ma-title" data-login={page === "login"}
    onCancel={e => { e.preventDefault(); close(); }} onClick={e => { if (e.target === dialog.current && page === "login") close(); }}>
    <button className="icon ma-close" aria-label="Close" disabled={busy} onClick={close}><X/></button>
    {page === "login" ? <div className="ma-login">
      <img src={mark} alt="Martyn"/>
      <h1 id="ma-title">{code ? "Check your browser" : hosted ? "Continue in Martyn" : "Welcome to Martyn"}</h1>
      <div className="ma-card">
        {code ? <>
          <p>Approve this desktop only if your browser displays the same code. It expires in five minutes.</p>
          <strong className="ma-code">{code}</strong>
          <button className="primary" disabled={busy} onClick={() => void act(() => bridge.cloudPair("reopen"))}>Open browser<ArrowUpRight/></button>
          <p role="status">Waiting for approval…</p>
        </> : hosted ? <>
          <p>Finish signing in or creating your account in the Cloud workspace window. Then return here.</p>
          <button className="primary" disabled={busy} onClick={() => void act(refresh)}>Check sign-in</button>
          <button className="secondary" disabled={busy} onClick={() => void act(() => bridge.openCloudWorkspace())}>Reopen window<ArrowUpRight/></button>
        </> : <>
          {session?.providers.google && <button className="secondary" disabled={busy} onClick={() => pair("google")}>Continue with Google</button>}
          {session?.providers.apple && <button className="secondary" disabled={busy} onClick={() => pair("apple")}>Continue with Apple</button>}
          <button className="secondary" disabled={busy} onClick={() => pair("browser")}><Globe/>Sign in through your browser</button>
          <div className="ma-or">or</div>
          <button className="primary" disabled={busy} onClick={() => email("login")}><Mail/>Continue with email</button>
          <p>New to Martyn? <button className="ma-link" disabled={busy} onClick={() => email("signup")}>Sign up</button></p>
        </>}
        {(problem || account.error) && <p role="alert">{problem || account.error}</p>}
        {account.error && <button className="secondary" onClick={() => void act(refresh)}>Retry</button>}
      </div>
      {code || hosted ? <button className="ma-link" disabled={busy} onClick={() => { setCode(""); setHosted(false); report(""); }}>Back to sign in</button>
        : <button className="ma-link" disabled={busy} onClick={close}>Continue locally</button>}
    </div> : page === "keys" ? <>
      <h1 id="ma-title">Keyboard shortcuts</h1>
      {[["New chat", "N"], ["Find", "K"], ["Toggle sidebar", "B"], ["Import report", "O"], ["Settings", ","]].map(([name, key]) =>
        <div className="ma-account-row" key={key}>{name}<kbd>{command}{key}</kbd></div>)}
    </> : <>
      <h1 id="ma-title">Log out of Martyn?</h1>
      <p>Save any edits in Cloud workspace before logging out of {user?.email}. Your local projects and provider connections will stay on this device.</p>
      {problem && <p role="alert">{problem}</p>}
      <footer><button className="secondary" disabled={busy} onClick={close}>Cancel</button>
        <button className="primary" disabled={busy} onClick={() => void act(account.logout)}>Log out</button></footer>
    </>}
  </dialog>;
}
