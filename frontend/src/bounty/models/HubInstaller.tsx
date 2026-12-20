import { useEffect, useRef, useState } from "react";
import { Cloud, Download, X } from "lucide-react";
import { glimmerRepo, hubRepo, type HubPlan, type HubProgress } from "../../../../source/shared/gguf";
import type { Connection, Model, NullwrightBridge } from "../../../../source/shared/nullwright";
import { message } from "../reports";
import { ProviderLogo } from "../ProviderLogo";

export const weightSize = (bytes: number) => bytes >= 1e9 ? (bytes / 1e9).toFixed(2) + " GB" : Math.ceil(bytes / 1e6) + " MB";

// The workspace owns the transfer so leaving Settings doesn't lose progress or the completed model.
export function useHubInstall(bridge: NullwrightBridge, update: (info: Connection) => void) {
  const [query, setQuery] = useState("");
  const [plan, setPlan] = useState<HubPlan>();
  const [file, setFile] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<HubProgress>();
  const panel = useRef<HTMLElement>(null);
  const busy = checking || !!progress;
  useEffect(() => bridge.onHubProgress(setProgress), [bridge]);
  function edit(value: string) { setQuery(value); setError(""); setPlan(undefined); }
  async function check(input: string) {
    panel.current?.scrollIntoView({ block: "nearest" });
    if (busy) return;
    edit(input);
    setChecking(true);
    try {
      const result = await bridge.inspectHubModel(input);
      setPlan(result);
      setFile((result.choices.find(item => !item.reason) ?? result.choices[0])?.file ?? "");
    } catch (err) { setError(message(err)); }
    finally { setChecking(false); }
  }
  const choice = plan?.choices.find(item => item.file === file);
  async function install(selected = plan, weight = choice) {
    if (!selected || !weight || weight.reason || busy) return;
    setQuery(selected.repo);
    setPlan(selected);
    setFile(weight.file);
    setError("");
    setProgress({ phase: "download", bytes: 0, total: weight.bytes });
    try {
      const next = await bridge.installHubModel({ repo: selected.repo, source: selected.source, revision: selected.revision, file: weight.file });
      update(next);
      if (!next.models.some(m => m.id === "local:llamacpp:" + selected.source))
        setError("Download complete. Refresh Local to check model discovery.");
    } catch (err) { setError(message(err)); }
    finally { setProgress(undefined); }
  }
  function stop() { void bridge.cancelHubInstall().catch(err => setError(message(err))); }
  return { query, edit, panel, progress, error, plan, choice, setFile, check, checking, busy, install, stop };
}

export type HubControls = {
  hub: ReturnType<typeof useHubInstall>; installed: Model[]; deploy: (repo: string) => void; choose: (model: Model) => void;
};

export function HubTransfer({ hub }: Pick<HubControls, "hub">) {
  const { progress } = hub;
  if (!progress) return null;
  const percent = Math.floor(progress.bytes / progress.total * 100);
  return <div className="hubActions">
    <div className="grow" role="status">
      <p>{hub.choice?.file}</p>
      {progress.phase === "runtime" ? "Installing llama.cpp · " + percent + "%" : progress.phase === "verify" ? "Verifying weights…" :
        percent + "% · " + weightSize(progress.bytes) + " of " + weightSize(progress.total)}
      <progress max={progress.total} value={progress.phase === "verify" ? undefined : progress.bytes}/>
    </div>
    <button type="button" className="secondary" onClick={hub.stop}><X/>Stop</button>
  </div>;
}

export function HubInstaller({ hub, installed, deploy, choose }: HubControls) {
  const { plan, choice, progress, busy } = hub;
  const local = installed.find(model => model.id === "local:llamacpp:" + (plan?.source ?? hubRepo(hub.query)));
  const reason = plan?.reason ?? choice?.reason;
  return <section className="hubInstall" ref={hub.panel} aria-label="Hugging Face local models">
    <header><ProviderLogo provider="huggingface" size={19}/><h3>Install from Hugging Face</h3></header>
    <form onSubmit={event => { event.preventDefault(); void hub.check(hub.query); }}>
      <input aria-label="Hugging Face model URL or ID" placeholder="Paste a model URL or owner/model" disabled={busy}
        value={hub.query} onChange={e => hub.edit(e.target.value)} spellCheck={false}/>
      <button type="submit" className="secondary" disabled={busy || !hub.query.trim()}>{hub.checking ? "Checking…" : "Check fit"}</button>
    </form>
    {!hub.query && <p>Check memory and storage for GGUF chat models. <button type="button" className="hubExample"
      onClick={() => void hub.check(glimmerRepo)}>Muse Glimmer 1.5 30B Uncensored</button></p>}
    {plan && <p>{Math.round(plan.memoryGB)} GB memory{plan.freeDiskGB !== undefined && " · " + Math.floor(plan.freeDiskGB) + " GB free on disk"}
      {plan.source !== plan.repo && <><br/>GGUF conversion by {plan.source}</>}</p>}
    {progress ? <HubTransfer hub={hub}/> : local ? <div className="hubActions">
      <p className="grow">{local.label} · Installed</p>
      <button type="button" className="secondary" onClick={() => choose(local)}>Use in chat</button>
    </div> : plan && <>
      <div className="hubActions">
        {choice && <select aria-label="GGUF file" className="grow" value={choice.file} onChange={e => hub.setFile(e.target.value)}>
          {plan.choices.map(row => <option value={row.file} key={row.file}>{row.file} · {weightSize(row.bytes)}{row.reason ? " · Does not fit" : ""}</option>)}
        </select>}
        {!choice && <span className="grow">Local inference unavailable</span>}
        {reason ? <button className="secondary" type="button" onClick={() => deploy(plan.repo)}><Cloud/>Deploy</button> :
          choice && <button type="button" className="secondary" onClick={() => void hub.install()}><Download/>Install · {weightSize(choice.bytes)}</button>}
      </div>
      <p role="status" className={reason ? "localWarn" : undefined}>{reason || "Estimated to fit. Martyn installs llama.cpp if needed and starts the model when selected."}</p>
    </>}
    {hub.error && <p role="alert">{hub.error}</p>}
  </section>;
}
