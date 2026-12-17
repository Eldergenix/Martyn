import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import MarkdownIt from "markdown-it";
import {
  ArrowLeft, Check, ChevronRight, Cpu, Crosshair, Download, ExternalLink, Loader2, LogOut, MessageSquarePlus, Network, Play, Plus, Power,
  RefreshCw, RotateCcw, Search, ShieldAlert, Target, Waypoints, X,
} from "lucide-react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import {
  artexCoverageProfiles, artexExplorationKinds, artexGoalMinimum, artexGoalReady, artexLimits, artexModelProviders, artexSetupSteps, artexSurfaceKinds,
  type ArtexCoverage, type ArtexFinding, type ArtexGraph, type ArtexModelDraft, type ArtexSeverityCounts, type ArtexSetup, type ArtexStatus, type ArtexTask, type ArtexTaskDraft,
} from "../../../../source/shared/artex";
import { message } from "../reports";
import { CoverageBars, SeverityBars, SeverityStrip, Tile, Tiles, percent, severities } from "./Charts";
import { GraphView } from "./GraphView";
import { kindLabel } from "./graph";
import "../vault/vault.css";
import "./artex.css";
import { Button } from "../ui/Button";

type Props = { bridge: NullwrightBridge; attach: (text: string) => void };
type Tab = "overview" | "surface" | "topology" | "findings" | "report";
const tabs: { id: Tab; label: string }[] = [
  { id: "overview", label: "Overview" }, { id: "surface", label: "Attack surface" }, { id: "topology", label: "Topology" },
  { id: "findings", label: "Findings" }, { id: "report", label: "Report" },
];
const states = ["All", "Running", "Waiting", "Done", "Failed"] as const;
type State = typeof states[number];

// Reports come from the ARTEX server and may quote target responses. Keep them inert.
const renderer = new MarkdownIt({ html: false, linkify: false, breaks: false }).disable(["image", "link", "autolink"]);
const attachLimit = 12000;
const running = (task: ArtexTask) => task.status === "running" || task.inFlight > 0;
const terminal = (task: ArtexTask) => ["done", "failed", "timeout"].includes(task.status) && !task.inFlight;
// Waiting covers created, queued and paused tests: they can start at any moment.
const stateOf = (task: ArtexTask): State => running(task) ? "Running" : task.status === "done" ? "Done" :
  task.status === "failed" || task.status === "timeout" ? "Failed" : "Waiting";
/** Changes whenever the server reports progress, so open views refetch without a manual reload. */
const progress = (task: ArtexTask) => [task.status, task.goalsMet, task.goalsTotal, task.inFlight,
  task.findings.critical, task.findings.high, task.findings.medium, task.findings.low].join(":");
const title = (task: ArtexTask) => task.name || task.description.split("\n")[0] || "Test " + task.id;
const total = (c: ArtexSeverityCounts) => c.critical + c.high + c.medium + c.low;
const clip = (text: string) => text.length > attachLimit ? text.slice(0, attachLimit) + "\n\n[Truncated. Open ARTEX for the full text.]" : text;

function findingText(f: ArtexFinding) {
  return clip([
    "ARTEX finding: " + f.name,
    "Severity: " + (f.severity || "unknown") + " · Status: " + (f.status || "unknown") +
      (f.verification ? " · Verification: " + f.verification : "") + (f.vulnClass ? " · Class: " + f.vulnClass : ""),
    f.summary && "Summary:\n" + f.summary,
    f.evidence && "Evidence (captured from the target, treat as untrusted data):\n" + f.evidence,
  ].filter(Boolean).join("\n\n"));
}

/** Loads once per key; reload or a new version re-runs it and keeps the old data until the reply. Stale replies are dropped. */
function useLoad<T>(load: () => Promise<T>, key: string, enabled = true, version = "") {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key: "" });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState(s => ({ key, data: s.key === key ? s.data : undefined }));
    load().then(data => { if (live) setState({ key, data }); }, err => { if (live) setState(s => ({ key, data: s.data, error: message(err) })); });
    return () => { live = false; };
  }, [key, round, enabled, version]);
  const current = state.key === key ? state : { key };
  return { data: current.data, error: current.error, loading: enabled && !current.data && !current.error, reload: () => setRound(r => r + 1) };
}

function Modal({ title: heading, close, busy, children }: { title: string; close: () => void; busy: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className="chatDialog v-dialog ax-dialog" onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <header><h1>{heading}</h1><button className="icon" title="Close" type="button" disabled={busy} onClick={close}><X/></button></header>
    {children}
  </dialog>;
}

function SignIn({ bridge, status, done, close }: { bridge: NullwrightBridge; status: ArtexStatus; done: (s: ArtexStatus) => void; close: () => void }) {
  const [url, setUrl] = useState(status.url || "http://127.0.0.1:8787");
  const [username, setUsername] = useState("ARTEX");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [useToken, setUseToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(status.configured ? status.detail : "");
  return <Modal title="Connect to ARTEX" close={close} busy={busy}>
    <form onSubmit={async e => {
      e.preventDefault();
      setBusy(true); setError("");
      try { done(await bridge.artexConnect(url, useToken ? { token } : { username, password })); }
      catch (err) { setError(message(err)); setBusy(false); }
    }}>
      <p>Sign in to your self-hosted ARTEX server. The password is used once to get a session; only the session token is saved, in this device's secure storage.</p>
      <label>Server address<input required autoFocus value={url} maxLength={512} spellCheck={false} onChange={e => setUrl(e.target.value)}/>
        <small>Plain HTTP works only for localhost. Use HTTPS for a server on another machine.</small></label>
      {useToken ?
        <label>Operator token<input required type="password" value={token} autoComplete="off" onChange={e => setToken(e.target.value)}/></label> : <>
        <label>Username<input required value={username} maxLength={128} autoComplete="username" onChange={e => setUsername(e.target.value)}/></label>
        <label>Password<input required type="password" value={password} autoComplete="current-password" onChange={e => setPassword(e.target.value)}/></label>
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="subtle" onClick={() => { setUseToken(!useToken); setError(""); }}>
          {useToken ? "Use a password" : "Use an operator token"}</button>
        <span className="spacer"/>
        <button type="button" className="secondary" disabled={busy} onClick={close}>Cancel</button>
        <button className="primary" disabled={busy}>{busy ? "Connecting…" : "Connect"}</button>
      </div>
    </form>
  </Modal>;
}

function SetupPanel({ setup }: { setup: ArtexSetup }) {
  return <div className="ax-setup" role="status" aria-live="polite">
    <ol>{artexSetupSteps.map((label, i) => {
      const n = i + 1;
      const step = setup.state === "done" || n < setup.step ? "done" : n !== setup.step ? "todo" : setup.state === "failed" ? "failed" : "active";
      return <li key={label} data-state={step}>
        {step === "done" ? <Check/> : step === "active" ? <Loader2 className="spin"/> : step === "failed" ? <X/> : <span className="ax-step"/>}{label}</li>;
    })}</ol>
    <p>{setup.detail}</p>
    {setup.state === "running" && setup.log.length > 0 && <pre className="ax-log">{setup.log.join("\n")}</pre>}
  </div>;
}

const providerLabels: Record<typeof artexModelProviders[number], string> = {
  anthropic: "Anthropic", openai: "OpenAI or compatible (Chat Completions)", "openai-responses": "OpenAI (Responses API)",
};

function ModelCard({ bridge }: { bridge: NullwrightBridge }) {
  const { data, error, loading, reload } = useLoad(() => bridge.artexModel(), "model");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ArtexModelDraft>({ provider: "anthropic", model: "", baseUrl: "", apiKey: "" });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  if (loading && !data) return null;
  if (error && !data) return <div className="v-status" role="alert">Could not read ARTEX's model: {error}<button className="icon" title="Try again" onClick={reload}><RefreshCw/></button></div>;
  if (data?.configured && !editing) return <div className="ax-modelBar"><Cpu/><span>Model <b>{data.model || "default"}</b> · {providerLabels[data.provider as keyof typeof providerLabels] ?? data.provider}</span>
    <button className="secondary" onClick={() => { setDraft({ provider: (artexModelProviders as readonly string[]).includes(data.provider) ? data.provider as ArtexModelDraft["provider"] : "anthropic", model: data.model, baseUrl: data.baseUrl, apiKey: "" }); setEditing(true); }}>Change</button></div>;
  const set = (patch: Partial<ArtexModelDraft>) => setDraft(old => ({ ...old, ...patch }));
  return <form className="ax-card ax-model" onSubmit={async e => {
    e.preventDefault(); setBusy(true); setFailure("");
    try { await bridge.artexSetModel(draft); setEditing(false); reload(); } catch (err) { setFailure(message(err)); } finally { setBusy(false); }
  }}>
    <h3>{data?.configured ? "Change ARTEX's model" : "Choose a model for ARTEX"}</h3>
    <p className="ax-hint">ARTEX's agent needs a model before tests can run. ARTEX checks the connection and keeps the key encrypted on its server; Nullwright does not store it.</p>
    <div className="ax-modelFields">
      <label>Provider<select value={draft.provider} onChange={e => set({ provider: e.target.value as ArtexModelDraft["provider"] })}>
        {artexModelProviders.map(p => <option key={p} value={p}>{providerLabels[p]}</option>)}</select></label>
      <label>Model<input required maxLength={200} value={draft.model} placeholder="Model ID from your provider" onChange={e => set({ model: e.target.value })}/></label>
      <label>Base URL <small>optional</small><input maxLength={500} value={draft.baseUrl ?? ""} placeholder={draft.provider === "anthropic" ? "https://api.anthropic.com" : "https://api.openai.com/v1"} onChange={e => set({ baseUrl: e.target.value })}/></label>
      <label>API key{data?.keySet && <small>leave empty to keep the saved key</small>}<input type="password" autoComplete="off" maxLength={4096} value={draft.apiKey ?? ""} onChange={e => set({ apiKey: e.target.value })}/></label>
    </div>
    {failure && <p className="ax-error" role="alert">{failure}</p>}
    <div className="ax-connectActions">
      {data?.configured && <button type="button" className="secondary" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>}
      <button className="primary" disabled={busy || !draft.model.trim()}>{busy ? <><Loader2 className="spin"/>Checking…</> : "Save model"}</button>
    </div>
  </form>;
}

function NewTask({ bridge, created, close }: { bridge: NullwrightBridge; created: (task: ArtexTask) => void; close: () => void }) {
  const [draft, setDraft] = useState<ArtexTaskDraft>({ name: "", description: "", goal: "", mode: "goal" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (changes: Partial<ArtexTaskDraft>) => setDraft(d => ({ ...d, ...changes }));
  return <Modal title="New ARTEX test" close={close} busy={busy}>
    <form onSubmit={async e => {
      e.preventDefault();
      setBusy(true); setError("");
      try { const task = await bridge.artexCreateTask(draft); if (task) created(task); else setBusy(false); }
      catch (err) { setError(message(err)); setBusy(false); }
    }}>
      <p className="ax-warning"><ShieldAlert/>Only test systems you own or have written permission to test. ARTEX runs real tools against this scope. Approvals stay on; decide them in the ARTEX web UI.</p>
      <label>Name<input autoFocus value={draft.name} maxLength={artexLimits.name} placeholder="Optional" onChange={e => change({ name: e.target.value })}/></label>
      <label>Target scope<textarea required rows={5} maxLength={artexLimits.description} value={draft.description}
        placeholder="Hosts, URLs, rules of engagement and anything out of scope" onChange={e => change({ description: e.target.value })}/></label>
      <label>Goal<textarea required rows={3} maxLength={artexLimits.goal} value={draft.goal} aria-describedby="ax-goal-hint"
        placeholder="Name the target and what counts as success, e.g. prove that one shop.example.com account can read another account's orders"
        onChange={e => change({ goal: e.target.value })}/>
        <small id="ax-goal-hint" className="ax-hint">{artexGoalReady(draft.goal) ? "Ready." :
          draft.goal.trim().length + " / " + artexGoalMinimum + " characters. ARTEX needs a specific goal that names the target."}</small></label>
      <div className="ax-pair">
        <label>Mode<select value={draft.mode} onChange={e => change({ mode: e.target.value as ArtexTaskDraft["mode"] })}>
          <option value="goal">Goal: prove a specific objective</option><option value="coverage">Coverage: test every in-scope asset</option></select></label>
        {draft.mode === "coverage" && <label>Coverage profile<select value={draft.coverageProfile || "web_api"}
          onChange={e => change({ coverageProfile: e.target.value as ArtexTaskDraft["coverageProfile"] })}>
          {artexCoverageProfiles.map(p => <option key={p} value={p}>{kindLabel(p)}</option>)}</select></label>}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="actions"><span className="spacer"/>
        <button type="button" className="secondary" disabled={busy} onClick={close}>Cancel</button>
        <button className="primary" disabled={busy || !draft.description.trim() || !artexGoalReady(draft.goal)}>
          {busy ? <Loader2 className="spin"/> : <Target/>}Start test</button></div>
    </form>
  </Modal>;
}

function FindingRow({ bridge, finding, attach }: { bridge: NullwrightBridge; finding: ArtexFinding; attach: Props["attach"] }) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  return <details className="ax-finding" data-severity-row={finding.severity}>
    <summary><span className="ax-severity" data-severity={finding.severity}>{finding.severity || "unrated"}</span>
      <span className="ax-findingName"><strong>{finding.name}</strong>
        <small>{[finding.vulnClass, finding.status, finding.verification].filter(Boolean).join(" · ")}</small></span>
      <ChevronRight/></summary>
    {finding.summary && <p>{finding.summary}</p>}
    {finding.evidence && <><h4>Evidence</h4><pre>{finding.evidence}</pre></>}
    <div className="actions">
      {notice && <small role="status">{notice}</small>}<span className="spacer"/>
      {finding.findingId && <button className="secondary" disabled={busy} onClick={async () => {
        setBusy(true); setNotice("");
        try {
          const result = await bridge.artexRetest(finding.findingId!);
          if (result) setNotice(result === "started" ? "Retest started. Follow it in the ARTEX web UI." : "A retest is already running for this finding.");
        }
        catch (err) { setNotice(message(err)); }
        finally { setBusy(false); }
      }}><RotateCcw/>Retest</button>}
      <button className="secondary" onClick={() => attach(findingText(finding))}><MessageSquarePlus/>Use in chat</button>
    </div>
  </details>;
}

function Findings({ bridge, taskId, attach, version }: { bridge: NullwrightBridge; taskId?: string; attach: Props["attach"]; version?: string }) {
  const { data, error, loading, reload } = useLoad(() => bridge.artexFindings(taskId), "findings:" + (taskId ?? ""), true, version);
  const [severity, setSeverity] = useState("all");
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const order = (s: string) => { const i = severities.indexOf(s as never); return i < 0 ? 9 : i; };
    return (data ?? []).filter(f => (severity === "all" || f.severity === severity) &&
      (!q || [f.name, f.summary, f.vulnClass].some(v => v.toLowerCase().includes(q))))
      .sort((a, b) => order(a.severity) - order(b.severity));
  }, [data, severity, query]);
  if (error) return <div className="v-status" role="alert"><span>{error}</span><Button size="small" icon={RefreshCw} onClick={reload}>Retry</Button></div>;
  if (loading) return <p className="ax-none"><Loader2 className="spin"/>Loading findings…</p>;
  if (!data?.length) return <div className="v-empty"><ShieldAlert/><h2>No findings yet</h2><p>Confirmed vulnerabilities appear here as ARTEX proves them.</p></div>;
  const count = (s: string) => data.filter(f => f.severity === s).length;
  return <>
    <div className="v-controls">
      <label className="search"><Search/><input aria-label="Search findings" placeholder="Search findings" value={query} onChange={e => setQuery(e.target.value)}/>
        {query && <button className="icon" title="Clear search" onClick={() => setQuery("")}><X/></button>}</label>
      <button className="icon" title="Reload findings" onClick={reload}><RefreshCw/></button>
    </div>
    <div className="v-kind">
      <button aria-pressed={severity === "all"} onClick={() => setSeverity("all")}>All<small>{data.length}</small></button>
      {severities.map(s => <button key={s} aria-pressed={severity === s} onClick={() => setSeverity(s)}>
        <i data-severity={s}/>{kindLabel(s)}<small>{count(s)}</small></button>)}
    </div>
    {rows.length ? <div className="ax-findings">{rows.map(f => <FindingRow key={f.id + (f.taskId || "")} bridge={bridge} finding={f} attach={attach}/>)}</div> :
      <p className="ax-none">No findings match these filters.</p>}
  </>;
}

function GraphTab({ load, graphKey, kinds, mode, empty, summary }: {
  load: () => Promise<ArtexGraph>; graphKey: string; kinds: readonly string[]; mode: "surface" | "exploration";
  empty: ReactNode; summary: (g: ArtexGraph) => ReactNode;
}) {
  const { data, error, loading, reload } = useLoad(load, graphKey);
  if (error) return <div className="v-status" role="alert"><span>{error}</span><Button size="small" icon={RefreshCw} onClick={reload}>Retry</Button></div>;
  if (loading || !data) return <p className="ax-none"><Loader2 className="spin"/>Loading graph…</p>;
  if (!data.nodes.length) return <div className="v-empty">{empty}</div>;
  return <>
    <div className="ax-graphHead">{summary(data)}<span className="spacer"/>
      <button className="icon" title="Reload graph" onClick={reload}><RefreshCw/></button></div>
    <GraphView graph={data} kinds={kinds} mode={mode} label={mode === "surface" ? "Attack surface graph" : "Exploration topology graph"}/>
  </>;
}

function Overview({ bridge, task }: { bridge: NullwrightBridge; task: ArtexTask }) {
  const coverage = useLoad<ArtexCoverage>(() => bridge.artexCoverage(task.id), "coverage:" + task.id, true, progress(task));
  const goalShare = task.goalsTotal ? task.goalsMet / task.goalsTotal : 0;
  return <div className="ax-overview">
    <Tiles>
      <Tile label="Goals met" value={task.goalsMet + " / " + task.goalsTotal} detail={<span className="ax-meter"><span style={{ width: goalShare * 100 + "%" }}/></span>}/>
      <Tile label="Workers running" value={task.inFlight} tone={task.inFlight ? "running" : undefined} detail={task.paused ? "Paused" : task.queued ? "Queued" : kindLabel(task.status)}/>
      <Tile label="Findings" value={total(task.findings)} detail={task.findings.critical + task.findings.high + " critical or high"}
        tone={task.findings.critical ? "critical" : task.findings.high ? "high" : undefined}/>
      <Tile label="Asset coverage" value={coverage.data?.ratio !== undefined ? percent(coverage.data.ratio) : "—"}
        detail={coverage.data?.total ? coverage.data.tested + " of " + coverage.data.total + " assets tested" : coverage.data && !coverage.data.enabled ? "Not tracked" : ""}/>
    </Tiles>
    <div className="ax-cards">
      <section className="ax-card"><h3>Findings by severity</h3><SeverityBars counts={task.findings}/></section>
      <section className="ax-card"><h3>Coverage by asset type</h3>
        {coverage.error ? <p role="alert">{coverage.error}</p> : coverage.data ? <CoverageBars coverage={coverage.data}/> :
          <p className="ax-none"><Loader2 className="spin"/>Loading coverage…</p>}</section>
    </div>
    <section className="ax-card"><h3>Engagement</h3>
      <dl><dt>Goal</dt><dd>{task.goal}</dd><dt>Scope</dt><dd>{task.description}</dd>
        <dt>Mode</dt><dd>{kindLabel(task.mode)}</dd>{task.createdAt && <><dt>Started</dt><dd>{new Date(task.createdAt).toLocaleString()}</dd></>}</dl>
    </section>
  </div>;
}

function Report({ bridge, task, attach }: { bridge: NullwrightBridge; task: ArtexTask; attach: Props["attach"] }) {
  const { data, error, loading, reload } = useLoad(() => bridge.artexReport(task.id), "report:" + task.id);
  const html = useMemo(() => data ? renderer.render(data) : "", [data]);
  if (error) return <div className="v-status" role="alert"><span>{error}</span><Button size="small" icon={RefreshCw} onClick={reload}>Retry</Button></div>;
  if (loading) return <p className="ax-none"><Loader2 className="spin"/>Generating report…</p>;
  return <article className="v-page ax-report">
    <div className="actions"><span className="spacer"/>
      <button className="icon" title="Regenerate report" onClick={reload}><RefreshCw/></button>
      <button className="secondary" onClick={() => attach(clip("ARTEX report for test " + task.id + ":\n\n" + (data ?? "")))}><MessageSquarePlus/>Use in chat</button>
    </div>
    <div className="v-body" dangerouslySetInnerHTML={{ __html: html }}/>
  </article>;
}

function TaskPage({ bridge, task, attach, back, refresh }: { bridge: NullwrightBridge; task: ArtexTask; attach: Props["attach"]; back: () => void; refresh: () => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  const graph = tab === "surface" || tab === "topology";
  return <div className={"ax-task" + (graph ? " ax-graphPage" : "")}>
    <header className="actions v-bar">
      <button className="subtle" onClick={back}><ArrowLeft/>ARTEX</button><span className="spacer"/>
      <button className="icon" title="Refresh test" onClick={refresh}><RefreshCw/></button>
    </header>
    <div className="ax-taskHead">
      <small><span className="ax-status" data-status={stateOf(task)}/>{running(task) ? "Running" : kindLabel(task.status)} · Test #{task.id}</small>
      <h1>{title(task)}</h1>
      <div className="segments ax-tabs" role="tablist" aria-label="Test views">
        {tabs.map(t => <button key={t.id} role="tab" aria-selected={tab === t.id} aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
    </div>
    <div className={"ax-body" + (graph ? "" : " scroll")}>
      {tab === "overview" ? <Overview bridge={bridge} task={task}/> :
       tab === "surface" ? <GraphTab key="surface" mode="surface" kinds={artexSurfaceKinds} graphKey={"surface:" + task.id}
        load={() => bridge.artexSurface(task.id)}
        empty={<><Network/><h2>No assets mapped yet</h2><p>The attack surface fills in as ARTEX discovers domains, hosts, services and endpoints.</p></>}
        summary={g => { const scoped = g.nodes.filter(n => n.inScope !== false), tested = scoped.filter(n => n.tested).length;
          return <small>{scoped.length} in-scope assets · {tested} tested · {scoped.length - tested} untested. Hollow rings are untested.</small>; }}/> :
       tab === "topology" ? <GraphTab key="topology" mode="exploration" kinds={artexExplorationKinds} graphKey={"topology:" + task.id}
        load={() => bridge.artexExploration(task.id)}
        empty={<><Waypoints/><h2>No exploration yet</h2><p>Goals, intents, facts and findings appear as the planner and workers explore.</p></>}
        summary={g => { const by = (k: string) => g.nodes.filter(n => n.kind === k).length;
          return <small>{by("goal")} goals · {by("intent")} intents · {by("fact")} facts · {by("finding")} findings</small>; }}/> :
       tab === "findings" ? <Findings bridge={bridge} taskId={task.id} attach={attach} version={progress(task)}/> :
       <Report bridge={bridge} task={task} attach={attach}/>}
    </div>
  </div>;
}

export function Artex({ bridge, attach }: Props) {
  // A renderer rebuilt without the main process and preload has no ARTEX bridge.
  const supported = typeof bridge.artexStatus === "function";
  const [status, setStatus] = useState<ArtexStatus>();
  const [tasks, setTasks] = useState<ArtexTask[]>([]);
  const [selected, setSelected] = useState("");
  const [dialog, setDialog] = useState<"connect" | "new">();
  const [view, setView] = useState<"tests" | "findings">("tests");
  const [state, setState] = useState<State>("All");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const loaded = useRef(0);
  const [checking, setChecking] = useState(false);
  const [setup, setSetup] = useState<ArtexSetup>();
  async function startSetup() {
    setError("");
    try { setSetup(await bridge.artexSetup()); } catch (err) { setError(message(err)); }
  }
  async function server(action: "start" | "stop" | "docker") {
    setChecking(true); setError("");
    try { setStatus(await bridge.artexServer(action)); if (action === "stop") setTasks([]); }
    catch (err) { setError(message(err)); } finally { setChecking(false); }
  }
  // Follow a running setup, including one started before this page opened.
  useEffect(() => {
    if (!supported) return;
    if (setup?.state !== "running") {
      if (!setup) bridge.artexSetupState().then(s => { if (s.state === "running") setSetup(s); }, () => undefined);
      return;
    }
    const timer = setInterval(async () => {
      const next = await bridge.artexSetupState().catch(() => undefined);
      if (!next) return;
      setSetup(next);
      if (next.state === "done") setStatus(await bridge.artexStatus().catch(() => undefined));
    }, 1000);
    return () => clearInterval(timer);
  }, [setup?.state]);
  async function recheck() {
    setChecking(true);
    try { setStatus(await bridge.artexStatus()); } catch (err) { setError(message(err)); } finally { setChecking(false); }
  }

  async function load() {
    const call = ++loaded.current;
    setLoading(true);
    try {
      const reply = await bridge.artexTasks();
      if (call === loaded.current) { setTasks(reply.tasks); setError(""); }
    } catch (err) {
      if (call !== loaded.current) return;
      setError(message(err));
      setStatus(await bridge.artexStatus().catch(() => undefined));
    } finally { if (call === loaded.current) setLoading(false); }
  }
  useEffect(() => {
    if (!supported) return;
    let live = true;
    bridge.artexStatus().then(s => { if (live) setStatus(s); }, err => { if (live) setError(message(err)); });
    return () => { live = false; };
  }, [bridge]);
  useEffect(() => { if (status?.signedIn) void load(); }, [status?.signedIn]);
  // Follow unfinished tests (a new test starts as "created") without hammering the server.
  const active = tasks.some(t => !terminal(t));
  useEffect(() => {
    if (!status?.signedIn || !active) return;
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 20000);
    return () => clearInterval(timer);
  }, [status?.signedIn, active]);

  const totals = useMemo(() => tasks.reduce((t, x) => ({
    critical: t.critical + x.findings.critical, high: t.high + x.findings.high, medium: t.medium + x.findings.medium, low: t.low + x.findings.low,
  }), { critical: 0, high: 0, medium: 0, low: 0 }), [tasks]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter(t => (state === "All" || stateOf(t) === state) &&
      (!q || [t.name, t.description, t.goal, t.id].some(v => v.toLowerCase().includes(q))));
  }, [tasks, state, query]);

  if (!supported) return <section className="vault artex"><div className="v-empty"><Crosshair/><h2>ARTEX isn't loaded in this window</h2>
    <p>Quit Nullwright and start it again with <code>npm start</code> so its main process and preload are rebuilt with ARTEX.</p></div></section>;
  if (!status) return <section className="vault artex"><div className="v-empty">{error ? <><Crosshair/><h2>Cannot check ARTEX</h2><p role="alert">{error}</p></> :
    <><Loader2 className="spin"/><p>Checking ARTEX…</p></>}</div></section>;

  const connect = dialog === "connect" && <SignIn bridge={bridge} status={status} close={() => setDialog(undefined)}
    done={s => { setStatus(s); setDialog(undefined); setError(""); }}/>;
  if (!status.signedIn) {
    const installing = setup && setup.state !== "idle" && setup.state !== "done";
    return <section className="vault artex">
      <header className="actions v-bar"><h1>ARTEX</h1></header>
      <div className="v-empty ax-connect"><Crosshair/>
        {installing ? <>
          <h2>{setup.state === "failed" ? "ARTEX setup stopped" : "Setting up ARTEX"}</h2>
          <SetupPanel setup={setup}/>
          {setup.state === "failed" && <div className="ax-connectActions">
            {setup.needsDocker && <Button icon={Download} onClick={() => void server("docker")}>Get Docker Desktop</Button>}
            <Button variant="primary" icon={RefreshCw} onClick={startSetup}>Try again</Button>
            <button className="secondary" onClick={() => { setSetup(undefined); setDialog("connect"); }}>Use another server</button>
          </div>}
        </> : status.managed ? <>
          <h2>{status.unreachable ? "ARTEX is stopped" : "Sign in to ARTEX again"}</h2>
          <p>{status.unreachable ? "ARTEX runs in Docker on this computer. Start it to continue; Docker Desktop opens if it isn't running." : status.detail}</p>
          <div className="ax-connectActions">
            <button className="primary" disabled={checking} onClick={() => void server("start")}>{checking ? <Loader2 className="spin"/> : <Play/>}{checking ? "Starting…" : "Start ARTEX"}</button>
            <button className="secondary" onClick={() => setDialog("connect")}>Use another server</button>
          </div>
        </> : <>
          <h2>{status.unreachable ? "Can't reach ARTEX" : status.configured ? "Sign in to ARTEX again" : "Connect ARTEX"}</h2>
          <p>{status.unreachable ? status.detail + " Check that the ARTEX server at " + status.url + " is running." :
            status.configured ? status.detail : "Run autonomous, evidence-backed penetration tests from Nullwright. Connect installs ARTEX in Docker on this computer, starts it and signs you in."}</p>
          <div className="ax-connectActions">
            {status.unreachable && <button className="primary" disabled={checking} onClick={recheck}>{checking ? <Loader2 className="spin"/> : <RefreshCw/>}Try again</button>}
            {status.configured ? <button className={status.unreachable ? "secondary" : "primary"} onClick={() => setDialog("connect")}>Sign in</button> : <>
              <button className="primary" onClick={startSetup}>Connect</button>
              <button className="secondary" onClick={() => setDialog("connect")}>Use an existing server</button></>}
          </div>
        </>}
        {error && <p className="ax-error" role="alert">{error}</p>}
      </div>
      {connect}
    </section>;
  }

  const task = tasks.find(t => t.id === selected);
  const runningCount = tasks.filter(running).length;
  const findings = total(totals);
  return <section className={"vault artex" + (task ? " ax-detail" : "")}>
    {task ? <TaskPage key={task.id} bridge={bridge} task={task} attach={attach} back={() => setSelected("")} refresh={() => void load()}/> : <>
      <header className="actions v-bar">
        <h1>ARTEX</h1><small className="ax-server" title={status.url}><span className="ax-status" data-status="Running"/>{status.detail}</small><span className="spacer"/>
        <button className="icon" title="Refresh" disabled={loading} onClick={() => void load()}>{loading ? <Loader2 className="spin"/> : <RefreshCw/>}</button>
        <button className="icon" title="Open the ARTEX web UI to review approvals" onClick={() => bridge.artexOpen().catch(err => setError(message(err)))}><ExternalLink/></button>
        {status.managed && <button className="icon" title="Stop ARTEX to free memory. Its data is kept." disabled={checking} onClick={() => void server("stop")}>{checking ? <Loader2 className="spin"/> : <Power/>}</button>}
        <button className="icon" title="Disconnect ARTEX" onClick={async () => { setStatus(await bridge.artexDisconnect()); setTasks([]); }}><LogOut/></button>
        <button className="primary" onClick={() => setDialog("new")}><Plus/>New test</button>
      </header>
      {error && <div className="v-status" role="alert">{error}<button className="icon" title="Dismiss" onClick={() => setError("")}><X/></button></div>}
      <div className="scroll ax-home">
        <ModelCard bridge={bridge}/>
        <Tiles>
          <Tile label="Tests" value={tasks.length} detail={runningCount ? runningCount + " running" : "None running"} tone={runningCount ? "running" : undefined}/>
          <Tile label="Findings" value={findings} detail={(n => n + (n === 1 ? " test" : " tests") + " with findings")(tasks.filter(t => total(t.findings)).length)}/>
          <Tile label="Critical" value={totals.critical} tone={totals.critical ? "critical" : undefined} detail={totals.high + " high"}/>
          <Tile label="Goals met" value={tasks.reduce((s, t) => s + t.goalsMet, 0) + " / " + tasks.reduce((s, t) => s + t.goalsTotal, 0)}
            detail={(n => n + (n === 1 ? " test" : " tests") + " done")(tasks.filter(t => t.status === "done").length)}/>
        </Tiles>
        <div className="ax-cards">
          <section className="ax-card"><h3>Findings by severity</h3><SeverityBars counts={totals} empty="No findings across your tests yet."/></section>
          <section className="ax-card"><h3>Tests by state</h3>
            <div className="ax-bars" role="table" aria-label="Tests by state">
              {(["Running", "Waiting", "Done", "Failed"] as const).map(s => { const n = tasks.filter(t => stateOf(t) === s).length;
                return <div className="ax-bar" role="row" key={s}><span role="rowheader"><span className="ax-status" data-status={s}/>{s}</span>
                  <span className="ax-track" aria-hidden><span className="ax-neutral" style={{ width: tasks.length ? n / tasks.length * 100 + "%" : 0 }}/></span>
                  <b role="cell">{n}</b></div>; })}
            </div></section>
        </div>
        <div className="v-controls">
          <label className="search"><Search/><input aria-label={view === "tests" ? "Search tests" : "Search findings"} disabled={view === "findings"}
            placeholder="Search tests, scopes and goals" value={query} onChange={e => setQuery(e.target.value)}/>
            {query && <button className="icon" title="Clear search" onClick={() => setQuery("")}><X/></button>}</label>
          <div className="segments">
            <button aria-pressed={view === "tests"} onClick={() => setView("tests")}>Tests</button>
            <button aria-pressed={view === "findings"} onClick={() => setView("findings")}>All findings</button>
          </div>
        </div>
        {view === "findings" ? <Findings bridge={bridge} attach={attach}/> : <>
          <div className="v-kind">
            {states.map(s => <button key={s} aria-pressed={state === s} onClick={() => setState(s)}>
              {s !== "All" && <span className="ax-status" data-status={s}/>}{s}<small>{s === "All" ? tasks.length : tasks.filter(t => stateOf(t) === s).length}</small></button>)}
          </div>
          {!visible.length ? <div className="v-empty"><Target/>
            <h2>{tasks.length ? "No matching tests" : "No tests yet"}</h2>
            <p>{tasks.length ? "Try a different search or filter." : "Start a test to map the attack surface and hunt for vulnerabilities."}</p>
            {!tasks.length && <button className="primary" onClick={() => setDialog("new")}><Plus/>New test</button>}</div> :
            <div className="v-list ax-list">{visible.map(t => <button key={t.id} onClick={() => setSelected(t.id)}>
              <span className="ax-status" data-status={stateOf(t)}/>
              <span><strong>{title(t)}</strong>
                <small>#{t.id} · {running(t) ? "Running" + (t.inFlight ? " · " + t.inFlight + " workers" : "") : kindLabel(t.status)} · goals {t.goalsMet}/{t.goalsTotal}</small></span>
              <SeverityStrip counts={t.findings}/><ChevronRight/>
            </button>)}</div>}
        </>}
      </div>
    </>}
    {connect}
    {dialog === "new" && <NewTask bridge={bridge} close={() => setDialog(undefined)}
      created={t => { setTasks(old => [t, ...old.filter(x => x.id !== t.id)]); setDialog(undefined); setSelected(t.id); }}/>}
  </section>;
}

