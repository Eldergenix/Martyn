import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  parseCoordinatorLocalBridgeStatus,
  type CoordinatorLocalBridgeStatus,
  type CoordinatorLocalBridgeTransport
} from "../../../source/shared/rpc/coordinator";
import type { ProductionCoordinatorClient } from "./coordinator-client";
import { SettingsGroup } from "../recovered/features/settings/overlay/computer-view-internals";
import { useSettingsDirty } from "../recovered/features/settings/overlay/navigation-guard";
import { SandButton } from "../recovered/ui/sand-kit-primitives";
import { SandSelect } from "../recovered/ui/sand-floating-primitives";
import "./LocalBridgeSettings.css";

const CAPABILITIES = [
  { value: "files.read", label: "Read documents", detail: "Retrieve documents from the folders you select." },
  { value: "files.write", label: "Edit documents", detail: "Create and change documents in your selected folders." },
  { value: "projects.transfer", label: "Transfer projects", detail: "Save projects from the agent computer into your selected folders." },
  { value: "commands.run", label: "Run local programs", detail: "Commands run as your computer user and can access resources beyond selected folders. Enable only when needed." },
  { value: "browser.act", label: "Use signed-in browser accounts", detail: "Allow browser actions only on the HTTPS sites you add below. Sign-in sessions stay on this computer." }
] as const;

function originsFromText(text: string): string[] {
  return [...new Set(text.split(/[\n,]/).map(value => value.trim()).filter(Boolean).map(value => {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error(`Enter a complete HTTPS site address: ${value}`); }
    if (url.protocol !== "https:" || url.username || url.password || !["", "/"].includes(url.pathname) || url.search || url.hash) {
      throw new Error("Browser sites must be HTTPS origins, such as https://example.com, without a path or credentials.");
    }
    return url.origin;
  }))];
}

const sameStrings = (first: readonly string[], second: readonly string[]) => {
  const sortedSecond = [...second].sort();
  return first.length === second.length && [...first].sort().every((value, index) => value === sortedSecond[index]);
};
const stateLabels: Record<CoordinatorLocalBridgeStatus["state"], string> = {
  disconnected: "Disconnected", connecting: "Connecting", online: "Connected", offline: "Offline", blocked: "Connection blocked"
};

export function LocalBridgeSettings({ client }: { client: ProductionCoordinatorClient | null }) {
  const id = useId();
  const [status, setStatus] = useState<CoordinatorLocalBridgeStatus | null>(null);
  const [capabilities, setCapabilities] = useState<string[]>(["files.read"]);
  const [browserSites, setBrowserSites] = useState("");
  const [transport, setTransport] = useState<CoordinatorLocalBridgeTransport>("cloudflare-tunnel");
  const [backgroundEnabled, setBackgroundEnabled] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const dirtyRef = useRef(false);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const refreshSequenceRef = useRef(0);
  const initialRef = useRef(true);
  const controllers = useRef(new Set<AbortController>());
  let origins: string[] = [], originError: string | null = null;
  try { origins = originsFromText(browserSites); } catch (reason) { originError = reason instanceof Error ? reason.message : String(reason); }
  const permissionsDirty = status != null && (!sameStrings(capabilities, status.capabilities) || originError != null || !sameStrings(origins, status.browserOrigins));
  const connectionDirty = status != null && !status.enabled && (transport !== status.transport || backgroundEnabled !== status.backgroundEnabled);
  const dirty = permissionsDirty || connectionDirty;
  dirtyRef.current = dirty;
  useSettingsDirty(dirty);

  const apply = useCallback((value: unknown, updateForm: boolean) => {
    const next = parseCoordinatorLocalBridgeStatus(value);
    if (next == null) throw new Error("This computer returned an invalid connection status.");
    setStatus(next);
    if (updateForm || initialRef.current || !dirtyRef.current) {
      setCapabilities([...next.capabilities]);
      setBrowserSites(next.browserOrigins.join("\n"));
      setTransport(next.transport);
      setBackgroundEnabled(next.backgroundEnabled);
    }
    if (next.enabled) setBackgroundEnabled(next.backgroundEnabled);
    initialRef.current = false;
    return next;
  }, []);

  const refresh = useCallback(async () => {
    if (client == null || pendingRef.current) return;
    const generation = generationRef.current;
    const sequence = ++refreshSequenceRef.current;
    const controller = new AbortController();
    controllers.current.add(controller);
    try {
      const value = await client.call("getLocalBridgeStatus", {}, { signal: controller.signal });
      if (mountedRef.current && generation === generationRef.current && sequence === refreshSequenceRef.current && !pendingRef.current) apply(value, false);
    } catch (reason) {
      if (mountedRef.current && !controller.signal.aborted && generation === generationRef.current && sequence === refreshSequenceRef.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally { controllers.current.delete(controller); }
  }, [client, apply]);

  useEffect(() => {
    mountedRef.current = true;
    initialRef.current = true;
    pendingRef.current = false;
    setPending(null);
    setStatus(null);
    setError(null);
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5_000);
    const unsubscribe = client?.subscribeTransport(state => { if (state === "connected") void refresh(); });
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      window.clearInterval(timer);
      unsubscribe?.();
      for (const controller of controllers.current) controller.abort();
      controllers.current.clear();
    };
  }, [client, refresh]);

  const perform = async (method: string, args?: unknown, success?: string) => {
    if (client == null || pendingRef.current) return;
    pendingRef.current = true;
    const generation = ++generationRef.current;
    const controller = new AbortController();
    controllers.current.add(controller);
    setPending(method); setError(null); setNotice(null);
    try {
      const value = await client.call(method, args ?? {}, { signal: controller.signal });
      if (mountedRef.current && generation === generationRef.current) {
        apply(value, ["updateLocalBridgePermissions", "connectLocalBridge", "disconnectLocalBridge"].includes(method));
        if (success) setNotice(success);
      }
    } catch (reason) {
      if (mountedRef.current && !controller.signal.aborted && generation === generationRef.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      controllers.current.delete(controller);
      if (generation === generationRef.current) {
        pendingRef.current = false;
        if (mountedRef.current) setPending(null);
      }
    }
  };

  const savePermissions = () => {
    if (originError != null) { setError(originError); return; }
    void perform("updateLocalBridgePermissions", { capabilities, browserOrigins: origins }, "Permissions saved.");
  };
  const connect = () => {
    if (originError != null) { setError(originError); return; }
    void perform("connectLocalBridge", { transport, capabilities, browserOrigins: origins, backgroundEnabled });
  };
  const toggleCapability = (capability: string, enabled: boolean) => {
    setCapabilities(previous => enabled ? [...new Set([...previous, capability])] : previous.filter(value => value !== capability));
    if (capability === "browser.act" && !enabled) setBrowserSites("");
    setNotice(null);
  };
  const busy = pending != null;
  const unavailable = client == null;
  const hasBrowser = capabilities.includes("browser.act");

  return <div className="sand-settings-stack praxa-local-bridge">
    <SettingsGroup title="Connect this computer">
      <p className="sand-settings-description">Let your Praxa agents retrieve documents, edit files, transfer projects, and use approved accounts on this computer.</p>
      <div className="sand-settings-row">
        <div className="sand-settings-copy"><strong>{status?.label ?? "This computer"}</strong><span className="sand-settings-field__hint" role="status" aria-live="polite">{unavailable ? "Desktop connection unavailable" : status == null ? "Loading connection…" : stateLabels[status.state]}</span></div>
        <SandButton size="sm" variant="secondary" disabled={busy || unavailable} onClick={() => { setError(null); void refresh(); }}>Refresh</SandButton>
      </div>
      {status ? <p className="sand-settings-description" role={status.state === "blocked" ? "alert" : undefined}>{status.detail}</p> : null}
      {status?.deviceId ? <p className="sand-settings-field__hint praxa-local-bridge__device">Device: {status.deviceId}</p> : null}
      <label className="sand-settings-row" htmlFor={`${id}-transport`}><span className="sand-settings-copy"><strong>Connection</strong><span className="sand-settings-field__hint">Connections start from this computer.</span></span><SandSelect<CoordinatorLocalBridgeTransport> ariaLabel="Connection" id={`${id}-transport`} value={transport} disabled={busy || unavailable || status?.enabled === true} onValueChange={setTransport} options={[
        { value: "cloudflare-tunnel", label: "Cloudflare Tunnel" },
        { value: "outbound", label: "Cloudflare outbound connection" },
      ]} /></label>
      {transport === "cloudflare-tunnel" && status && !status.cloudflaredAvailable ? <p className="sand-settings-field__hint">Cloudflare Tunnel support is unavailable on this computer. Connecting will show what is required.</p> : null}
      <label className="praxa-local-bridge__permission" htmlFor={`${id}-background`}><input id={`${id}-background`} type="checkbox" checked={backgroundEnabled} disabled={busy || unavailable} onChange={event => {
        const enabled = event.currentTarget.checked;
        if (status?.enabled) void perform("setLocalBridgeBackgroundEnabled", { enabled });
        else setBackgroundEnabled(enabled);
      }} /><span><strong>Allow background access</strong><span className="sand-settings-field__hint">Keep approved tasks available when the Praxa window is closed. This computer must be awake and connected.</span></span></label>
      <p className="sand-settings-field__hint">Sleeping or offline computers cannot execute tasks until they reconnect. Closing a laptop lid may put it to sleep. Work that needs an unlocked browser pauses for you.</p>
    </SettingsGroup>

    <SettingsGroup title="Local permissions">
      {CAPABILITIES.map(capability => <label key={capability.value} className="praxa-local-bridge__permission" htmlFor={`${id}-${capability.value}`}><input id={`${id}-${capability.value}`} type="checkbox" checked={capabilities.includes(capability.value)} disabled={busy || unavailable} onChange={event => toggleCapability(capability.value, event.currentTarget.checked)} /><span><strong>{capability.label}</strong><span className="sand-settings-field__hint">{capability.detail}</span></span></label>)}
      {hasBrowser ? <div className="praxa-local-bridge__browser-sites"><label htmlFor={`${id}-origins`}><strong>Approved browser sites</strong><span className="sand-settings-field__hint">Enter one HTTPS site per line. Each site needs its own permission.</span></label><textarea id={`${id}-origins`} rows={3} placeholder="https://example.com" autoComplete="off" spellCheck={false} value={browserSites} disabled={busy || unavailable} onChange={event => { setBrowserSites(event.currentTarget.value); setNotice(null); }} aria-invalid={originError != null} />
      {originError ? <p className="sand-settings-error" role="alert">{originError}</p> : null}
      {status?.enabled && status.capabilities.includes("browser.act") ? status.browserOrigins.map(origin => <div className="sand-settings-row" key={origin}><span className="praxa-local-bridge__origin">{origin}</span><SandButton size="sm" variant="secondary" disabled={busy || unavailable || permissionsDirty} onClick={() => void perform("openLocalBridgeBrowserSignIn", { origin }, "Browser opened on this computer. Complete sign-in there.")}>Sign in</SandButton></div>) : null}</div> : null}
      {status?.enabled ? <SandButton size="sm" variant="primary" disabled={busy || unavailable || !permissionsDirty || originError != null} onClick={savePermissions}>{pending === "updateLocalBridgePermissions" ? "Saving…" : "Save permissions"}</SandButton> : null}
    </SettingsGroup>

    <SettingsGroup title="Selected folders">
      <p className="sand-settings-description">Choose folders using this computer’s folder picker. File tools are limited to these grants; you can revoke each folder.</p>
      {status?.folders.length ? <ul className="praxa-local-bridge__folders">{status.folders.map(folder => <li key={folder.id}><span>{folder.label}</span><SandButton size="sm" variant="secondary" disabled={busy || unavailable} aria-label={`Revoke access to ${folder.label}`} onClick={() => void perform("removeLocalBridgeFolder", { folderId: folder.id }, "Folder access revoked.")}>Revoke</SandButton></li>)}</ul> : <p className="sand-settings-field__hint">No folders selected. Connecting opens the folder picker.</p>}
      {status?.enabled ? <SandButton size="sm" variant="secondary" disabled={busy || unavailable} onClick={() => void perform("addLocalBridgeFolder")}>{pending === "addLocalBridgeFolder" ? "Choosing…" : "Add folder"}</SandButton> : null}
    </SettingsGroup>

    <div className="sand-settings-action-row">
      {status?.enabled ? <><SandButton size="md" variant="secondary" disabled={busy || unavailable || permissionsDirty} onClick={() => void perform("connectLocalBridge", { transport: status.transport, capabilities: status.capabilities, browserOrigins: status.browserOrigins, backgroundEnabled: status.backgroundEnabled })}>{pending === "connectLocalBridge" ? "Reconnecting…" : "Reconnect"}</SandButton><SandButton size="md" variant="secondary" disabled={busy || unavailable} onClick={() => void perform("disconnectLocalBridge", undefined, "This computer is disconnected and its remote access is revoked.")}>{pending === "disconnectLocalBridge" ? "Disconnecting…" : "Disconnect and revoke"}</SandButton></>
        : <SandButton size="md" variant="primary" disabled={busy || unavailable || status == null || capabilities.length === 0 || originError != null} onClick={connect}>{pending === "connectLocalBridge" ? "Connecting…" : "Connect this computer"}</SandButton>}
    </div>
    {error ? <p className="sand-settings-error" role="alert">{error}</p> : null}
    {notice ? <p className="sand-settings-description" role="status">{notice}</p> : null}
  </div>;
}
