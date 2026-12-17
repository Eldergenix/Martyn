import { useEffect, useState } from "react";
import { FolderOpen, GitBranch, Globe } from "lucide-react";
import { monitorLimits, type MonitorInfo, type MonitorKind, type MonitorsBridge } from "../../../source/shared/monitors";
import { message } from "./reports";

const icons: Record<MonitorKind, typeof Globe> = { url: Globe, github: GitBranch, folder: FolderOpen };
const kinds: { id: MonitorKind; label: string; target: string; placeholder: string }[] = [
  { id: "url", label: "Web page", target: "URL", placeholder: "https://example.com/status" },
  { id: "github", label: "GitHub", target: "Repository", placeholder: "owner/repo or a github.com link" },
  { id: "folder", label: "Folder", target: "Folder path", placeholder: "/Users/you/project" },
];

function when(time?: number) {
  return time ? new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Not yet";
}

/** The site's favicon or the repository owner's avatar, else the kind's symbol. */
function MonitorIcon({ monitor }: { monitor: MonitorInfo }) {
  const [broken, setBroken] = useState(false);
  const Icon = icons[monitor.kind];
  return monitor.icon && !broken
    ? <img className="monitorIcon" src={monitor.icon} alt="" width={20} height={20} onError={() => setBroken(true)}/>
    : <Icon aria-hidden="true"/>;
}

/** Sets up a monitor directly. Its changes reply in a chat of its own. */
function NewMonitor({ bridge, done }: { bridge: MonitorsBridge; done: (list: MonitorInfo[]) => void }) {
  const [kind, setKind] = useState<MonitorKind>("url");
  const [target, setTarget] = useState("");
  const [instruction, setInstruction] = useState("");
  const [minutes, setMinutes] = useState(15);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const floor = monitorLimits.minutes[kind];
  const field = kinds.find(k => k.id === kind)!;

  async function submit() {
    setBusy(true);
    setError("");
    try {
      done(await bridge.createMonitor({ kind, target: target.trim(), instruction: instruction.trim(), intervalMinutes: Math.max(floor, minutes) }));
      setTarget("");
      setInstruction("");
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  return <form className="group monitorForm" onSubmit={e => { e.preventDefault(); void submit(); }}>
    <header className="actions"><h2>New monitor</h2><span className="spacer"/>
      <div className="segments" role="group" aria-label="What to watch">{kinds.map(k =>
        <button type="button" key={k.id} aria-pressed={kind === k.id} disabled={busy} onClick={() => setKind(k.id)}>{k.label}</button>)}</div>
    </header>
    <label>{field.target}
      <input required spellCheck={false} autoComplete="off" disabled={busy} value={target} placeholder={field.placeholder}
        type={kind === "url" ? "url" : "text"} maxLength={2048} onChange={e => setTarget(e.target.value)}/>
    </label>
    <label>When it changes
      <textarea required rows={2} disabled={busy} value={instruction} maxLength={monitorLimits.instruction}
        placeholder="Summarize what changed and flag anything about pricing." onChange={e => setInstruction(e.target.value)}/>
    </label>
    <label>{kind === "folder" ? "Reply at most every (minutes)" : "Check every (minutes)"}
      <input type="number" required disabled={busy} min={floor} max={monitorLimits.maxMinutes} value={minutes}
        onChange={e => setMinutes(Number(e.target.value))}/>
    </label>
    {error && <p role="alert">{error}</p>}
    <div className="actions">
      <p>Each change starts a reply in this monitor's own chat, using the model selected in the chat box.</p><span className="spacer"/>
      <button className="primary" disabled={busy || !target.trim() || !instruction.trim()}>{busy ? "Starting…" : "Start monitoring"}</button>
    </div>
  </form>;
}

/** Settings → Monitors: set up a monitor, or check, pause and delete what agents are watching. */
export function Monitors({ bridge }: { bridge: MonitorsBridge }) {
  const [list, setList] = useState<MonitorInfo[]>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState("");

  useEffect(() => {
    let alive = true;
    bridge.monitors().then(value => { if (alive) setList(value); }, err => { if (alive) setError(message(err)); });
    const unsubscribe = bridge.onMonitors(value => { if (alive) setList(value); });
    return () => { alive = false; unsubscribe(); };
  }, [bridge]);

  async function run(id: string, action: () => Promise<MonitorInfo[]>) {
    setBusy(id);
    setError("");
    try { setList(await action()); setRemoving(""); }
    catch (err) { setError(message(err)); }
    finally { setBusy(""); }
  }

  return <>
    <h1>Monitors</h1>
    <p>Watch a web page, a public GitHub repository or a folder on this computer. When it changes, Nullwright starts a reply with your instruction and a summary of the change. Set one up below, or ask an agent in chat to watch something for that chat. Checks run only while Nullwright is open.</p>
    <NewMonitor bridge={bridge} done={setList}/>
    {error && <p role="alert">{error}</p>}
    {!list ? <p role="status">Loading monitors…</p> : !!list.length && <div className="group">
      <header className="actions"><h2>Watching</h2><span className="spacer"/>
        <p role="status">{list.filter(m => m.state === "active").length} of {list.length} active</p></header>
      {list.map(monitor => {
        const disabled = busy === monitor.id;
        return <section key={monitor.id} className="provider monitorRow" aria-label={monitor.label}>
          <div className="row">
            <MonitorIcon monitor={monitor}/>
            <div className="grow">
              <strong>{monitor.label}{monitor.state === "paused" && " · Paused"}</strong>
              <p title={monitor.target}>{monitor.target}</p>
              <p>“{monitor.instruction}”</p>
              <p>{monitor.kind === "folder" ? "Watches for file changes · wakes at most every " : "Checks every "}{monitor.intervalMinutes} min
                {" · Last check: "}{when(monitor.lastCheckedAt)}{" · Changes: "}{monitor.changes}
                {monitor.lastChangedAt ? " · Last change: " + when(monitor.lastChangedAt) : ""}</p>
              {monitor.issue && <p role="alert">{monitor.issue}</p>}
            </div>
          </div>
          {removing === monitor.id ? <div className="actions">
            <p>Delete this monitor? Its chat won't be woken again.</p><span className="spacer"/>
            <button autoFocus className="secondary" disabled={disabled} onClick={() => setRemoving("")}>Cancel</button>
            <button className="secondary danger" disabled={disabled} onClick={() => void run(monitor.id, () => bridge.deleteMonitor(monitor.id))}>Delete</button>
          </div> : <div className="actions"><span className="spacer"/>
            <button className="secondary" disabled={disabled} onClick={() => void run(monitor.id, () => bridge.checkMonitor(monitor.id))}>
              {disabled ? "Checking…" : "Check now"}</button>
            <button className="secondary" disabled={disabled}
              onClick={() => void run(monitor.id, () => bridge.pauseMonitor(monitor.id, monitor.state === "active"))}>
              {monitor.state === "active" ? "Pause" : "Resume"}</button>
            <button className="secondary danger" disabled={disabled} onClick={() => setRemoving(monitor.id)}>Delete</button>
          </div>}
        </section>;
      })}
    </div>}
  </>;
}
