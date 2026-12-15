import { useEffect, useState } from "react";
import type { DesktopBridge } from "../../../contracts/desktop-bridge";
import type { DesktopPreferences, DesktopPreferencesState } from "../../../../../../source/shared/desktop-preferences";

export function NativePreferencesPanel({ bridge, section }: { bridge: DesktopBridge; section: "general" | "notifications" }) {
  const [state, setState] = useState<DesktopPreferencesState | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    if (bridge.preferences == null) return;
    setError(null);
    void bridge.preferences.get().then((next) => { if (active) setState(next); }, (reason) => { if (active) setError(String(reason instanceof Error ? reason.message : reason)); });
    const unsubscribe = bridge.preferences.onChanged((next) => { if (active) setState(next); });
    return () => { active = false; unsubscribe(); };
  }, [bridge, revision]);
  const update = async (key: keyof DesktopPreferences, value: boolean) => {
    if (pending || bridge.preferences == null) return;
    setPending(true); setError(null);
    try { setState(await bridge.preferences.update({ [key]: value })); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setPending(false); }
  };
  if (bridge.preferences == null) return <p className="sand-settings-description">Restart Praxa to load desktop preferences.</p>;
  if (state == null) return <div role="status">{error ?? "Loading desktop preferences…"}{error ? <button type="button" onClick={() => setRevision((value) => value + 1)}>Retry</button> : null}</div>;
  const row = (key: keyof DesktopPreferences, title: string, description: string, supported = true) => <div className="sand-settings-row" key={key}>
    <div className="sand-settings-copy"><strong>{title}</strong><small>{description}</small></div>
    <button className="sand-settings-toggle" type="button" role="switch" aria-label={title} aria-checked={state.preferences[key]} disabled={pending || !supported} onClick={() => void update(key, !state.preferences[key])}><span /></button>
  </div>;
  return <section className="sand-settings-group">
    <h3>{section === "general" ? "Desktop" : "Agent notifications"}</h3>
    {section === "general" ? <>
      {row("launchAtLogin", "Launch at login", state.capabilities.launchAtLogin ? "Open Praxa when you sign in to your computer." : "Available in the installed macOS or Windows app. Development previews do not register a login item.", state.capabilities.launchAtLogin)}
      {row("preventSleepWhileRunning", "Prevent sleep while running", "Keep your computer awake while an agent is working. Sleep resumes when work finishes or waits for your input.", state.capabilities.preventSleepWhileRunning)}
    </> : <>
      <p className="sand-settings-description">Desktop alerts follow each agent’s notification setting. Messages in the focused chat stay quiet.</p>
      {row("notifyOnCompletion", "Task completion", "Notify when an agent finishes work while its chat is not focused.", state.capabilities.notifications)}
      {row("notifyOnAttention", "Needs your attention", "Notify when an agent needs permission or a reply to continue.", state.capabilities.notifications)}
      {row("notificationSound", "Notification sound", "Play the system notification sound with desktop alerts.", state.capabilities.notifications)}
      {!state.capabilities.notifications ? <p className="sand-settings-description">Desktop notifications are unavailable on this system.</p> : null}
    </>}
    {state.errors.map((message) => <p className="sand-settings-error" role="alert" key={message}>{message}</p>)}
    {error ? <p className="sand-settings-error" role="alert">{error}</p> : null}
    <div className="sand-settings-status" role="status">{pending ? "Saving…" : section === "general" && state.runtime.sleepPrevented ? "Keeping your computer awake while an agent works." : ""}</div>
  </section>;
}
