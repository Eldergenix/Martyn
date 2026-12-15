import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { BrowserDataKind, BrowserSettingsState, ComputerPermission, ComputerPermissionStatus, DesktopBridge } from "../../../contracts/desktop-bridge";
import { useSettingsDirty } from "./navigation-guard";
import "./browser-settings.css";

function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }

function useBrowserSettings(bridge: DesktopBridge) {
  const [state, setState] = useState<BrowserSettingsState | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    if (!bridge.browserSettings) { setLoading(false); return; }
    try {
      const next = await bridge.browserSettings.get();
      if (id === request.current) { setState(next); setError(""); }
    } catch (reason: unknown) { if (id === request.current) setError(errorText(reason)); }
    finally { if (id === request.current) setLoading(false); }
  }, [bridge]);
  useEffect(() => { void refresh(); return () => { request.current += 1; }; }, [refresh]);
  return { state, setState, error, setError, loading, refresh };
}

const DATA_LABELS: Record<BrowserDataKind, string> = { cache: "cached images and files", "site-data": "cookies and site data", all: "all browser data" };

export function BrowserSettingsPanel({ bridge }: { bridge: DesktopBridge }) {
  const { state, setState, error, setError, loading } = useBrowserSettings(bridge);
  const [homePage, setHomePage] = useState("");
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  useSettingsDirty(dirty);
  const [confirmation, setConfirmation] = useState<BrowserDataKind | null>(null);
  const [notice, setNotice] = useState("");
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (state && !dirty) setHomePage(state.homePageUrl ?? ""); }, [state, dirty]);
  useEffect(() => { if (confirmation) cancelRef.current?.focus(); }, [confirmation]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!bridge.browserSettings || pending) return;
    setPending(true); setError(""); setNotice("");
    try {
      const next = await bridge.browserSettings.setHomePage(homePage.trim() || null);
      setState(next); setHomePage(next.homePageUrl ?? ""); setDirty(false);
      setNotice("New browser tabs will use this page.");
    } catch (reason: unknown) { setError(errorText(reason)); }
    finally { setPending(false); }
  };
  const clear = async () => {
    if (!bridge.browserSettings || !confirmation || pending) return;
    const kind = confirmation;
    setPending(true); setError(""); setNotice("");
    try {
      setState(await bridge.browserSettings.clearBrowsingData(kind));
      setConfirmation(null);
      setNotice(`${DATA_LABELS[kind][0].toUpperCase()}${DATA_LABELS[kind].slice(1)} cleared. Reload open browser tabs to apply the change.`);
    } catch (reason: unknown) { setError(errorText(reason)); }
    finally { setPending(false); }
  };

  if (!bridge.browserSettings) return <p className="sand-browser-settings__muted">Browser settings are unavailable in this desktop runtime.</p>;
  if (loading) return <p role="status">Loading browser settings…</p>;
  return <div className="sand-browser-settings">
    <section className="sand-browser-settings__section" aria-labelledby="browser-homepage-title">
      <h3 id="browser-homepage-title">New tabs</h3>
      <form onSubmit={(event) => void save(event)}>
        <label htmlFor="browser-homepage">Homepage</label>
        <p id="browser-homepage-description" className="sand-browser-settings__muted">Choose the website that opens in new browser tabs. Leave this blank to start with an empty address bar.</p>
        <div className="sand-browser-settings__input-row">
          <input id="browser-homepage" aria-describedby="browser-homepage-description" value={homePage} placeholder="https://example.com" spellCheck={false} autoComplete="off" onChange={(event) => { setHomePage(event.target.value); setDirty(true); setNotice(""); }} />
          <button className="sand-settings-primary" type="submit" disabled={pending || !dirty}>{pending && !confirmation ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </section>
    <section className="sand-browser-settings__section" aria-labelledby="browser-data-title">
      <h3 id="browser-data-title">Browsing data</h3>
      <p className="sand-browser-settings__muted">Manage data stored by this account’s browser tabs. Your Praxa sign-in, chats, and other browsers are kept separately.</p>
      {!state?.canClearBrowsingData && <p className="sand-browser-settings__muted">Sign in to manage browser data for your account.</p>}
      <div className="sand-browser-settings__row">
        <div><strong>Cached images and files</strong><p>Free space used by website resources.</p></div>
        <button type="button" disabled={pending || !state?.canClearBrowsingData} onClick={() => { setConfirmation("cache"); setNotice(""); }}>Clear</button>
      </div>
      <div className="sand-browser-settings__row">
        <div><strong>Cookies and site data</strong><p>Remove saved website sign-ins, local storage, and offline content.</p></div>
        <button type="button" disabled={pending || !state?.canClearBrowsingData} onClick={() => { setConfirmation("site-data"); setNotice(""); }}>Clear</button>
      </div>
      {confirmation && <div className="sand-browser-settings__confirmation" role="alertdialog" aria-labelledby="browser-clear-title" aria-describedby="browser-clear-description" onKeyDown={(event) => { if (event.key === "Escape" && !pending) { event.stopPropagation(); setConfirmation(null); } }}>
        <strong id="browser-clear-title">Clear {DATA_LABELS[confirmation]}?</strong>
        <p id="browser-clear-description">{confirmation === "cache" ? "Websites may load more slowly the next time you visit them." : "You will be signed out of websites in Praxa’s browser. This cannot be undone."}</p>
        <div className="sand-browser-settings__actions">
          <button ref={cancelRef} type="button" disabled={pending} onClick={() => setConfirmation(null)}>Cancel</button>
          <button type="button" className="sand-browser-settings__destructive" disabled={pending} onClick={() => void clear()}>{pending ? "Clearing…" : "Clear"}</button>
        </div>
      </div>}
    </section>
    {error && <p role="alert" className="sand-browser-settings__error">{error}</p>}
    {notice && <p role="status" className="sand-browser-settings__muted">{notice}</p>}
  </div>;
}

const PERMISSIONS: Array<{ id: ComputerPermission; label: string; description: string }> = [
  { id: "screen", label: "Screen recording", description: "Capture your screen or a window to attach to a chat." },
  { id: "microphone", label: "Microphone", description: "Record voice messages and transcribe speech." },
  { id: "accessibility", label: "Accessibility", description: "Allow supported computer tools to interact with apps on this Mac." },
];
const PERMISSION_LABELS: Record<ComputerPermissionStatus, string> = {
  granted: "Allowed", denied: "Not allowed", restricted: "Restricted", "not-determined": "Not requested", unknown: "Unavailable", unsupported: "Managed by your system",
};

export function ComputerPermissionsPanel({ bridge }: { bridge: DesktopBridge }) {
  const { state, error, setError, loading, refresh } = useBrowserSettings(bridge);
  const [opening, setOpening] = useState<ComputerPermission | null>(null);
  useEffect(() => {
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);
  const open = async (permission: ComputerPermission) => {
    if (!bridge.browserSettings || opening) return;
    setOpening(permission); setError("");
    try { await bridge.browserSettings.openPermissionSettings(permission); }
    catch (reason: unknown) { setError(errorText(reason)); }
    finally { setOpening(null); }
  };
  if (!bridge.browserSettings) return <p className="sand-browser-settings__muted">Computer permissions are unavailable in this desktop runtime.</p>;
  if (loading) return <p role="status">Checking computer permissions…</p>;
  return <section className="sand-browser-settings" aria-label="Computer permissions">
    <p className="sand-browser-settings__muted">Permissions apply to this desktop app. Changes take effect through your operating system and may require restarting Praxa.</p>
    <div className="sand-browser-settings__permission-list">
      {PERMISSIONS.map(({ id, label, description }) => <div key={id} className="sand-browser-settings__row">
        <div><strong>{label}</strong><p>{description}</p><span className="sand-browser-settings__permission-status" data-status={state?.permissions[id]}>{state ? PERMISSION_LABELS[state.permissions[id]] : "Unavailable"}</span></div>
        {state?.canOpenPermissionSettings && <button type="button" disabled={opening != null} onClick={() => void open(id)} aria-label={`Open ${label.toLowerCase()} settings`}>{opening === id ? "Opening…" : "Settings"}</button>}
      </div>)}
    </div>
    <div className="sand-browser-settings__actions"><button type="button" onClick={() => void refresh()}>Refresh</button></div>
    {error && <p role="alert" className="sand-browser-settings__error">{error}</p>}
  </section>;
}
