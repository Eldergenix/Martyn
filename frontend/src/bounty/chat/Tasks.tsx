import { useState, useSyncExternalStore } from "react";
import { ArrowUpRight, ChevronRight, Plus, Square, Trash2, UsersRound } from "lucide-react";
import { parseCard, type Checklist } from "../../../../source/shared/chart";
import { documentEvidence, outcomeLabel, type Thread, type Turn } from "./history";
import { useReadingPosition, useTabField } from "../TabState";
import "./tasks.css";

const event = "nullwright-tasks-changed";
function subscribe(fn: () => void) {
  window.addEventListener(event, fn);
  window.addEventListener("storage", fn);
  return () => { window.removeEventListener(event, fn); window.removeEventListener("storage", fn); };
}

function useItems<T>(key: string) {
  const [error, setError] = useState("");
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(key));
  let items: T[] = [];
  try { const list = JSON.parse(raw || "[]"); if (Array.isArray(list)) items = list; }
  catch { return { items, error: "Cannot read these saved tasks.", save: (_: T[]) => false }; }
  function save(next: T[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new Event(event)); setError(""); return true;
    } catch { setError("Could not save tasks on this device."); return false; }
  }
  return { items, save, error };
}

export function blocks(text: string) {
  return text.split(/(^\x60{3}nullwright[ \t]*\r?\n[\s\S]*?^\x60{3}[ \t]*$)/gm);
}
export function blockText(part: string) {
  return part.slice(part.indexOf("\n")+1,part.lastIndexOf("\x60\x60\x60"));
}

export function SavedChecklist({ data, id }: { data: Checklist; id: string }) {
  const { items: done, save, error } = useItems<number>("nullwright:checklist:" + id);
  return <section className="nwGenerated">
    <header><strong>{data.title}</strong><small>{done.length} of {data.items.length}</small></header>
    {data.items.map((m,i) => <label key={i}><input type="checkbox" checked={done.includes(i)}
      onChange={e => save(e.target.checked ? [...done,i] : done.filter(n => n!==i))}/><span>{m.label}</span></label>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}

type Task = { id: string; title: string; done: boolean };
type Actions = { open: (id: string) => void; stop?: (turn: Turn) => void };

function TaskOutput({ id, label, text }: { id: string; label: string; text: string }) {
  const [expanded, setExpanded] = useTabField("output:" + id, false);
  return <div className="taskOutput">
    <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{label}<ChevronRight/></button>
    {expanded && <p>{text}</p>}
  </div>;
}

function Activity({ turn, open, stop }: Actions & { turn: Turn }) {
  const running = turn.status === "pending";
  const [expanded, setExpanded] = useTabField("activity:" + turn.id, running);
  const [stopping, setStopping] = useState(false);
  const label = outcomeLabel(turn);
  return <div className="taskActivity" data-status={turn.status}>
    <div className="taskLine">
      <button className="taskDisclosure" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span title={turn.prompt}>{turn.prompt}</span><ChevronRight/>
        <small>{label}</small>
      </button>
      {running && stop && <button className="icon taskStop" title={stopping ? "Stopping…" : "Stop this task"}
        disabled={stopping} onClick={() => { setStopping(true); stop(turn); }}><Square fill="currentColor"/></button>}
    </div>
    {expanded && <div className="taskDetails">
      <p>{turn.model} · {turn.kind || "Chat"}</p>
      {turn.status === "verified" && <p>{documentEvidence(turn)}</p>}
      {running && <p role="status">{stopping ? "Stop requested…" : (turn.progress || "Working") + "…"}</p>}
      {turn.detail && <p>{turn.detail}</p>}
      {turn.kind === "Research" && <p>{turn.sources?.length ?? 0} sources approved</p>}
      {turn.readings?.map(row => <TaskOutput key={row.source} id={turn.id + ":reading:" + row.source}
        label={"[" + row.source + "] " + (turn.sources?.[row.source - 1]?.title || "Source")} text={row.note}/>)}
      {turn.swarm && <>
        <p>{turn.swarm.worker} · {turn.swarm.replies.length} of {turn.swarm.total} reviews</p>
        {turn.swarm.plan && <TaskOutput id={turn.id + ":plan"} label="Orchestrator plan" text={turn.swarm.plan}/>}
        {turn.swarm.replies.map(row => <TaskOutput key={row.index} id={turn.id + ":reply:" + row.index}
          label={"Sub-agent " + (row.index + 1)} text={row.text}/>)}
      </>}
      {turn.records?.map((row, i) => <TaskOutput key={i} id={turn.id + ":record:" + i}
        label={row.phase + " · " + row.model} text={row.text}/>)}
      {turn.response && <button className="taskLink" onClick={() => open(turn.id)}>
        {turn.kind === "Research" ? "Open brief" : "View output"}<ArrowUpRight/>
      </button>}
    </div>}
  </div>;
}

export function Tasks({ project, threads, currentId, open, stop }: Actions & {
  project: string; threads: Thread[]; currentId?: string;
}) {
  const { items, save, error } = useItems<Task>("nullwright:tasks:" + (project || "personal"));
  const [input, setInput] = useTabField("draft:" + project, "");
  const position = useReadingPosition<HTMLDivElement>("tasks:" + project);
  const [hide, setHide] = useTabField("hide:" + project, false);
  const [expanded, setExpanded] = useTabField("replies:" + project, true);
  const [cleared, setCleared] = useTabField<string[]>("dismissed:" + project, []);
  const complete = items.filter(t => t.done).length;

  // Active work belongs to this conversation. Keep other project briefs available for reference.
  const current = threads.find(t => t.id === currentId);
  const activity = current?.turns.slice().reverse() ?? [];
  const running = activity.filter(t => t.status === "pending");
  const attention = activity.filter(t => t.status === "failed" || t.status === "stopped" || t.status === "review");
  const verified = activity.filter(t => t.status === "verified" && !cleared.includes(t.id));
  const replies = activity.filter(t => (t.status === "answered" || t.status === "complete") && !cleared.includes(t.id));
  const reviews = threads.filter(t => t !== current).flatMap(t => t.turns.filter(r => r.kind === "Research").reverse());
  const turns = threads.flatMap(t => t.turns.slice().reverse());
  const checklists = turns.flatMap(t => t.response?.includes("```nullwright") ? blocks(t.response).flatMap((part,i) => {
    const data = i%2 ? parseCard(blockText(part)) : undefined;
    return data?.type === "checklist" ? [{ id:t.id + ":" + i, data }] : [];
  }) : []);

  return <div className="scroll taskScroll" ref={position}><div className="taskBody">
    {!!running.length && <section>
      <h3>Running <span>{running.length}</span></h3>
      {running.map(turn => <Activity key={turn.id} turn={turn} open={open} stop={stop}/>)}
    </section>}

    {!!attention.length && <section>
      <h3>Needs attention <span>{attention.length}</span></h3>
      {attention.map(turn => <Activity key={turn.id} turn={turn} open={open}/>)}
    </section>}
    {!!verified.length && <section>
      <div className="taskHeading">
        <h3>Verified documents <span>{verified.length}</span></h3>
        <button className="icon" title="Clear verified documents from list"
          onClick={() => setCleared([...cleared, ...verified.map(t => t.id)])}><Trash2/></button>
      </div>
      {verified.map(turn => <Activity key={turn.id} turn={turn} open={open}/>)}
    </section>}
    {(!!replies.length || !!cleared.length) && <section>
      <div className="taskHeading">
        {!!replies.length && <h3>
          <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            Replies <span>{replies.length}</span>
            <ChevronRight/>
          </button>
        </h3>}
        {!!cleared.length && <button className="taskLink" onClick={() => setCleared([])}>Restore cleared</button>}
        {!!replies.length && <button className="icon" title="Clear replies from list"
          onClick={() => setCleared([...cleared, ...replies.map(t => t.id)])}><Trash2/></button>}
      </div>
      {expanded && replies.map(turn => <Activity key={turn.id} turn={turn} open={open}/>)}
    </section>}

    <section>
      <div className="taskHeading">
        <h3>My tasks <span>{complete} of {items.length}</span></h3>
        {!!complete && <button className="taskLink" onClick={() => setHide(!hide)}>
          {hide ? "Show completed" : "Hide completed"}
        </button>}
      </div>
      <form className="taskAdd" onSubmit={e => {
        e.preventDefault();
        if (input.trim() && save([...items, { id: crypto.randomUUID(), title: input.trim(), done: false }])) setInput("");
      }}>
        <input placeholder="Add a task…" aria-label="Task name" maxLength={240} value={input} onChange={e => setInput(e.target.value)}/>
        <button className="icon" title="Add task" disabled={!input.trim()}><Plus/></button>
      </form>
      {error && <p role="alert">{error}</p>}
      {items.filter(t => !hide || !t.done).map(t => <div className="taskRow" key={t.id}>
        <label><input type="checkbox" checked={t.done} onChange={() => save(items.map(i => i === t ? { ...t, done: !t.done } : i))}/>
          <span>{t.title}</span></label>
        <button className="icon" title={"Remove " + t.title} onClick={() => save(items.filter(i => i !== t))}><Trash2/></button>
      </div>)}
    </section>
    {!!checklists.length && <section>
      <h3>From conversations</h3>
      {checklists.map(row => <SavedChecklist key={row.id} {...row}/>)}
    </section>}
    {!!reviews.length && <section>
      <h3>Research activity <span>{reviews.length}</span></h3>
      {reviews.map(turn => <Activity key={turn.id} turn={turn} open={open}/>)}
    </section>}
    {!activity.length && !reviews.length && <div className="taskHint"><UsersRound/>Background tasks appear here</div>}
  </div></div>;
}
