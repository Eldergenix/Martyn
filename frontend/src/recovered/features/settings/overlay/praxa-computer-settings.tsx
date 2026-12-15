import { useEffect, useId, useState } from "react";
import type { DesktopBridge } from "../../../contracts/desktop-bridge";
import type { SandBoxRuntime } from "../../../../../../source/shared/box-runtime";
import { SettingsGroup } from "./computer-view-internals";
import { SettingsComputerPanel } from "./computer-view";
import type { SettingsComputerMount } from "./computer";
import { SandButton } from "../../../ui/sand-kit-primitives";
import { SandSelect } from "../../../ui/sand-floating-primitives";
import { PRAXA_RUNTIME_CHANGED } from "../../../../production/codex-workspace/praxa-runtime";
import type { ProductionCoordinatorClient } from "../../../../production/coordinator-client";
import { PraxaDesktopImportSettings } from "./praxa-desktop-import-settings";
import "./praxa-computer-settings.css";

export function PraxaComputerSettings({ bridge, computer, coordinatorClient }: {
  bridge: DesktopBridge; computer?: SettingsComputerMount; coordinatorClient?: ProductionCoordinatorClient | null;
}) {
  const [mode, setMode] = useState<SandBoxRuntime | null>(null);
  const [selected, setSelected] = useState<SandBoxRuntime>("e2b");
  const [apiUrl, setApiUrl] = useState("");
  const [productId, setProductId] = useState("praxa-ios");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fieldId = useId();
  useEffect(() => {
    let live = true;
    if (!bridge.agent.getBoxRuntime) return;
    void bridge.agent.getBoxRuntime().then(value => {
      if (!live) return;
      setMode(value.mode); setSelected(value.mode);
      setApiUrl(value.configuration?.apiUrl ?? ""); setProductId(value.configuration?.productId ?? "praxa-ios");
    }).catch(reason => { if (live) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { live = false; };
  }, [bridge]);
  const save = async () => {
    if (!bridge.agent.setBoxRuntime || busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await bridge.agent.setBoxRuntime(selected, selected === "e2b" ? { apiUrl: apiUrl.trim(), productId: productId.trim() } : undefined);
      setMode(result.mode);
      setNotice(result.mode === "e2b" ? "Connecting to your Praxa account’s shared Computer…" : "Computer runtime changed.");
      window.dispatchEvent(new Event(PRAXA_RUNTIME_CHANGED));
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  return <>
    <SettingsGroup title="Computer workspace">
      <div className="sand-settings-row"><div className="sand-settings-copy"><strong>Computer runtime</strong><span className="sand-settings-field__hint">E2B shares your Praxa agents and files with the mobile app. Sign in to the same account on both devices.</span></div>
        <SandSelect<SandBoxRuntime> ariaLabel="Computer runtime" value={selected} disabled={busy || !bridge.agent.setBoxRuntime} onValueChange={setSelected} options={[
          { value: "e2b", label: "Praxa E2B workspace" }, { value: "local-docker", label: "Local Docker computer" }, { value: "remote", label: "Legacy remote computer" },
        ]} /></div>
      {selected === "e2b" ? <div className="praxa-computer-settings__fields">
        <label htmlFor={`${fieldId}-api`}><span>Praxa Agent API URL</span><input id={`${fieldId}-api`} type="url" autoComplete="off" placeholder="https://agent.praxa.io" value={apiUrl} disabled={busy} onChange={event => setApiUrl(event.currentTarget.value)} /></label>
        <label htmlFor={`${fieldId}-product`}><span>Shared product</span><input id={`${fieldId}-product`} autoComplete="off" value={productId} disabled={busy} onChange={event => setProductId(event.currentTarget.value)} /><span className="sand-settings-field__hint">Keep the product configured for mobile to use the same agents and conversations.</span></label>
        <p className="sand-settings-description">The E2B connection uses Praxa’s server credentials. Existing local agents and history are retained until the account import is confirmed.</p>
      </div> : null}
      <SandButton disabled={busy || !bridge.agent.setBoxRuntime} onClick={() => void save()} size="md" variant="primary">{busy ? "Connecting…" : "Use"}</SandButton>
      {error ? <p role="alert" className="sand-settings-error">{error}</p> : null}
      {notice ? <p role="status" className="sand-settings-description">{notice}</p> : null}
    </SettingsGroup>
    {mode === "e2b" ? <><p className="sand-settings-description">Open Computer in a chat to wake, view, or take control of your shared E2B Computer.</p><PraxaDesktopImportSettings client={coordinatorClient ?? null} /></>
      : computer ? <SettingsComputerPanel {...computer} /> : <p className="sand-settings-description">Open a chat to manage the agent computer.</p>}
  </>;
}
