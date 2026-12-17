import { useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  sandboxKeyFields, sandboxKeyProblem, sandboxProviders, type SandboxKeyChange, type SandboxKeyDates, type SandboxProvider, type SandboxSettingsBridge,
} from "../../../source/shared/sandboxCredentials";
import { message } from "./reports";
import { ProviderLogo } from "./ProviderLogo";

export function Sandboxes({ bridge }: { bridge: SandboxSettingsBridge }) {
  const [dates, setDates] = useState<SandboxKeyDates>();
  const [editing, setEditing] = useState<SandboxProvider>();
  const [removing, setRemoving] = useState(false);
  const [sample, setSample] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function edit(provider?: SandboxProvider) {
    setError("");
    setRemoving(false);
    setSample("");
    setEditing(provider);
  }

  async function update(change?: SandboxKeyChange) {
    setBusy(true);
    setError("");
    try {
      setDates(await bridge.sandboxKeys(change));
      edit();
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void update(); }, [bridge]);

  async function runSample(provider: SandboxProvider) {
    setBusy(true);
    setSample("");
    setError("");
    try {
      const output = await bridge.sandboxSample(provider);
      if (!output.startsWith("{")) return setSample(output);
      if (!output.endsWith("}")) return setSample("The calculation ended, but deletion was not confirmed. Check the provider dashboard.");
      const stats = JSON.parse(output);
      setSample(stats.count === 3 && stats.mean === 4 ? "Sample complete · Mean of 2, 4 and 6 is 4." : "Unexpected sample result.");
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  return <>
    <h1>Sandboxes</h1>
    {process.env.MARTYN_RESEARCH ? <p>Connect a provider to calculate statistics in temporary sandboxes. Ask a tool-capable API model to summarize up to 100 numbers in a sandbox. Review the numbers and cost notice before each run. Saving a key encrypts it on this device without contacting the provider.</p> :
    <p>With a key saved here, agents can start throwaway cloud sandboxes on your account to run code. You approve each sandbox and whether it can reach the internet. It’s deleted when the reply ends. Keys are encrypted on this device, and saving one doesn’t contact the provider.</p>}
    {!dates && (error ? <div className="row">
      <p role="alert">{error}</p><button className="secondary" onClick={() => void update()}>Retry</button>
    </div> : <p role="status">Checking local keys…</p>)}
    {dates && <div className="group">
      <header className="actions">
        <h2>Provider keys</h2><span className="spacer"/>
        <p role="status">{Object.keys(dates).length} of {Object.keys(sandboxProviders).length} saved locally</p>
      </header>
      {(Object.keys(sandboxProviders) as SandboxProvider[]).map(provider => {
        const name = sandboxProviders[provider];
        const saved = dates[provider];
        const active = editing === provider;
        const modal = provider === "modal";
        const { label, placeholder, note } = sandboxKeyFields[provider];
        const action = active ? "Close" : saved ? "Manage" : "Add key";
        return <section key={provider} className="provider" aria-label={name}>
          <div className="row">
            <ProviderLogo provider={provider}/>
            <div className="grow"><strong>{name}</strong>
              <p>{saved ? "Saved locally · " + new Date(saved).toLocaleString() : modal ? "Token ID and secret" : label}
                {note && " · " + note}</p>
            </div>
            <button className="secondary" disabled={busy} aria-label={action + " for " + name} aria-expanded={active}
              onClick={() => edit(active ? undefined : provider)}>{active ? <X/> : action}</button>
          </div>
          {active && <form autoComplete="off" onKeyDown={event => {
            if (event.key === "Escape") { event.stopPropagation(); if (!busy) edit(); }
          }} onSubmit={event => {
            event.preventDefault();
            if (busy) return;
            const fields = new FormData(event.currentTarget);
            const problem = sandboxKeyProblem(provider, String(fields.get("secret") ?? "").trim());
            if (problem) { setError(problem); return; }
            void update({ action: "save", provider, secret: String(fields.get("secret") ?? ""),
              tokenId: modal ? String(fields.get("tokenId") ?? "") : undefined });
          }}>
            {removing ? <>
              <p>Remove the {name} key from this device? It will remain active with the provider.</p>
              <div className="actions"><span className="spacer"/>
                <button autoFocus type="button" className="secondary" disabled={busy} onClick={() => setRemoving(false)}>Cancel</button>
                <button type="button" className="secondary danger" disabled={busy}
                  onClick={() => void update({ action: "remove", provider })}>Remove from device</button>
              </div>
            </> : <>
              {saved && !modal && <div className="actions">
                <button type="button" className="secondary" disabled={busy} onClick={() => void runSample(provider)}>Run sample</button>
                <span role="status">{sample || "Test with 2, 4 and 6. Provider charges may apply."}</span>
              </div>}
              {modal && <label>Token ID
                <input autoFocus type="password" name="tokenId" autoComplete="off" required maxLength={4096} disabled={busy}/>
              </label>}
              <label>{label}
                <input autoFocus={!modal} type="password" name="secret" autoComplete="off" required maxLength={4096}
                  disabled={busy} placeholder={saved ? "Enter a replacement" : placeholder}/>
              </label>
              <div className="actions">
                {saved && <button type="button" className="danger" disabled={busy}
                  onClick={() => { setError(""); setRemoving(true); }}>Remove key</button>}
                <span className="spacer"/>
                <button type="button" className="secondary" disabled={busy} onClick={() => edit()}>Cancel</button>
                <button type="submit" className="primary" disabled={busy}>{busy ? "Saving…" : saved ? "Replace key" : "Save key"}</button>
              </div>
            </>}
          </form>}
          {active && error && <p role="alert">{error}</p>}
        </section>;
      })}
    </div>}
  </>;
}
