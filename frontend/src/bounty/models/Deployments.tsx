import { useEffect, useRef, useState } from "react";
import { CirclePause, Cloud, RefreshCw, Search, Trash2, X } from "lucide-react";
import { modelLabel, type Connection, type Model, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { endpointStatus, rateText, type HFAction, type HFOverview, type HFRecipe } from "../../../../source/shared/deployments";
import { ProviderLogo } from "../ProviderLogo";
import { message } from "../reports";
import { useProviderLogin } from "./useProviderLogin";

type Props = {
  bridge: NullwrightBridge; account?: Connection; initial: string;
  update: (next: Connection) => void; choose: (model: Model) => void; providers: () => void;
};
const date = (value: string) => new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
function hardware(id: string) { return id.replace(/^nvidia-/, "NVIDIA ").replace(/-x(\d+)$/, " × $1").toUpperCase(); }

export function Deployments({ bridge, account, initial, update, choose, providers }: Props) {
  const login = useProviderLogin(bridge);
  const [query, setQuery] = useState(initial);
  const [models, setModels] = useState<HFRecipe[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [state, setState] = useState<HFOverview>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const [limit, setLimit] = useState(10);
  const active = useRef(false);
  const mounted = useRef(false);
  const connected = !!account?.connected;
  const namespace = state?.namespace;
  const endpoints = state?.endpoints ?? [];
  const starting = endpoints.some(e => ["pending","initializing","updating"].includes(e.state));
  const logKey = "nullwright:hf:activity:" + namespace;
  const [history, setHistory] = useState<string[]>([]);
  useEffect(() => {
    if (!namespace) return;
    try { setHistory(JSON.parse(localStorage.getItem(logKey) || "[]")); } catch { setHistory([]); }
  }, [namespace, logKey]);

  useEffect(() => {
    let stopped = false;
    setCatalogError(""); setLoaded(false);
    bridge.hfRecipes().then(rows => { if (!stopped) setModels(rows); },
      err => { if (!stopped) setCatalogError(message(err)); }).finally(() => { if (!stopped) setLoaded(true); });
    return () => { stopped = true; };
  }, [bridge, reload]);

  async function sync(action?: HFAction, signIn = false, silent = false) {
    if (active.current) return;
    active.current = true;
    if (!silent) { setBusy(true); setIssue(""); setNotice(""); }
    try {
      if (signIn) {
        const next = await login.start("huggingface", { manageEndpoints: true, namespace: connected ? account?.namespace : "" });
        if (!mounted.current) return;
        update(next);
        setState(undefined);
      }
      const view = await bridge.hfDeployments(action);
      if (!mounted.current) return;
      update(view.connection);
      setState(view);
      setIssue("");
      if (action && view.changed) {
        const verb = { deploy: "Deployment requested", resume: "Resume requested", pause: "Pause requested", delete: "Deletion requested" }[action.kind];
        const line = verb + " · " + modelLabel("huggingface", action.repo);
        setNotice(line);
        const log = [date(new Date().toISOString()) + " · " + line, ...history].slice(0,30);
        setHistory(log);
        try { localStorage.setItem(logKey, JSON.stringify(log)); } catch { setIssue("Could not save local activity."); }
      }
    } catch (err) {
      if (mounted.current) setIssue(message(err));
    } finally { active.current = false; if (mounted.current) setBusy(false); }
  }
  useEffect(() => {
    mounted.current = true;
    if (connected) void sync();
    return () => { mounted.current = false; };
  }, [connected, bridge]);
  useEffect(() => {
    if (!connected || issue || !namespace) return;
    const timer = window.setInterval(() => { if (!document.hidden) void sync(undefined, false, true); }, starting ? 5000 : 30000);
    return () => clearInterval(timer);
  }, [connected, issue, namespace, starting]);

  const direct = initial && query === initial;
  const filtered = direct ? models.filter(row => row.repo.toLowerCase() === initial.toLowerCase()) : models.filter(m => (m.repo + " " + m.hardware + " " + m.engine).toLowerCase().includes(query.trim().toLowerCase()));
  const selected = account?.models ?? [];
  return <div className="hfDeploy">
    <div className="actions"><h1 className="grow">Deployments</h1>
      <button className="icon" title="Refresh deployments and prices" disabled={busy} onClick={() => {
        setReload(x => x + 1); if (connected) void sync();
      }}><RefreshCw className={busy && !login.pending ? "spin" : ""}/></button>
    </div>
    <p>Run a private model on Hugging Face. Each endpoint sleeps after 15 idle minutes and wakes on a message.</p>
    <div className="group">
      <div className="row">
        <ProviderLogo provider="huggingface" size={24}/>
        <div className="grow"><strong>{namespace ?? "Hugging Face"}</strong>
          <p role="status">{login.pending ? login.status : namespace ? "Billing account · " + endpoints.length + (endpoints.length === 1 ? " endpoint" : " endpoints") :
            connected ? "Checking endpoint access…" : "Sign in to manage endpoints and review costs."}</p></div>
        {login.pending ? <button className="secondary" onClick={login.cancel}>Cancel sign-in</button> :
          <button className="secondary" disabled={busy} onClick={() => void sync(undefined,true)}>
            {connected ? "Reconnect" : "Continue with Hugging Face"}</button>}
        <button className="subtle" onClick={providers}>Providers</button>
      </div>
      {issue && <p role="alert">{issue}</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
    {!!endpoints.length && <div className="group">
      <header><h2>Endpoints</h2><p>Only endpoints created by Martyn can be changed here.</p></header>
      {endpoints.map(endpoint => {
        const { repo, name, state, created, managed } = endpoint;
        const model = selected.find(m => m.id === endpoint.modelId);
        const price = models.find(m => m.hardware === endpoint.hardware)?.rate;
        const change = (kind: "pause" | "resume" | "delete") =>
          namespace && created && void sync({ kind, repo, name, created, namespace });
        return <section key={name} className="hfRow">
          <div className="actions"><strong className="grow" title={repo}>{modelLabel("huggingface",repo)}</strong>
            <span className="hfStatus" data-state={state}>{endpointStatus(state)}</span></div>
          <p>{name} · {hardware(endpoint.hardware)}{price ? " · " + rateText(price) + "/hour active" : ""}
            {endpoint.idle ? " · Sleeps after " + endpoint.idle + " min" : ""}</p>
          {created && <p>Created {date(created)}{endpoint.lastUsed && " · Last used " + date(endpoint.lastUsed)}</p>}
          {managed && state !== "paused" && (!endpoint.protected || !endpoint.configured) &&
            <p role="alert">Check privacy and autoscaling on Hugging Face. Billing may continue.</p>}
          <div className="actions">
            {model && <button className="secondary" disabled={busy} onClick={() => choose(model)}>Use in chat</button>}
            {managed && created && <>
              {state === "paused" ? <button className="secondary" disabled={busy} onClick={() => change("resume")}>Review &amp; resume</button> :
                <button className="subtle" disabled={busy} onClick={() => change("pause")}><CirclePause/> Pause</button>}
              <button className="icon danger" title={"Delete " + name} disabled={busy} onClick={() => change("delete")}><Trash2/></button>
            </>}
          </div>
        </section>;
      })}
    </div>}
    <div className="group modelLibrary">
      <header><h2>Deploy a model</h2>
        <p>Hugging Face catalog · Automatic region · One replica maximum. Review the account rate before deployment. Serverless models use per-token billing.</p></header>
      <label className="search"><Search/><input aria-label="Search deployment models" placeholder="Search by model, hardware or engine"
        value={query} onChange={e => { setQuery(e.target.value); setLimit(10); }}/>
        {query && <button className="icon" title="Clear search" onClick={() => setQuery("")}><X/></button>}
      </label>
      {direct && loaded && !filtered.length ? <div className="row mlRow">
        <div className="grow"><strong>{initial}</strong>
          <p>{catalogError || "No managed recipe for this model."} Review available hardware and costs on Hugging Face. Nothing is deployed automatically.</p></div>
        <button className="secondary" type="button" onClick={() => void bridge.openEndpointSetup(initial).catch(e => setIssue(message(e)))}>
          Set up on Hugging Face</button>
      </div> : catalogError ? <p role="alert">{catalogError}</p> : !loaded ? <p>Loading hardware and prices…</p> :
        !filtered.length ? <p>No matching chat deployments in the Hugging Face catalog.</p> : null}
      {filtered.slice(0,limit).map(row => {
        const { repo, rate } = row;
        const endpoint = endpoints.find(e => e.repo === repo);
        const router = selected.find(m => m.source === "router" && m.modelId === repo);
        return <div className="row mlRow" key={repo}>
          <Cloud/><div className="grow"><strong title={repo}>{modelLabel("huggingface",repo)}</strong>
            <p>{hardware(row.hardware)} · {row.engine === "vllm" ? "vLLM" : "SGLang"}{rate && " · " + rateText(rate) + "/hour"}</p>
            {row.unavailable && <p>{row.unavailable}</p>}
          </div>
          {router && <button className="subtle" disabled={busy} onClick={() => choose(router)}>Use serverless</button>}
          {endpoint ? <span className="hfStatus" data-state={endpoint.state}>{endpointStatus(endpoint.state)}</span> :
            <button className="secondary" disabled={busy || !!row.unavailable || connected && !namespace}
              onClick={() => {
                if (namespace) void sync({ kind: "deploy", namespace, repo });
                else { setQuery(modelLabel("huggingface",repo)); void sync(undefined,true); }
              }}>{row.unavailable ? "Unavailable" : namespace ? "Review cost" : "Sign in"}</button>}
        </div>;
      })}
      {filtered.length > limit && <button className="subtle" onClick={() => setLimit(n => n + 20)}>Show more</button>}
    </div>
    {!!history.length && namespace && <details className="group"><summary>Recent changes on this device</summary>
      {history.map((line,i) => <p key={i}>{line}</p>)}</details>}
  </div>;
}
