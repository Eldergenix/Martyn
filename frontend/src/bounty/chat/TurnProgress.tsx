import { useEffect, useState, useSyncExternalStore } from "react";
import { ThinkingOrb, type OrbState } from "thinking-orbs";
import { Check, ChevronRight, CircleAlert, CircleDashed, LoaderCircle } from "lucide-react";
import { documentEvidence, outcomeLabel, type Turn } from "./history";
import { RichText } from "./RichText";
import { maxWorkers } from "./swarm";

// Match reported activity only. A long wait is not evidence of a new phase.
function orbState(turn: Turn): OrbState {
  if (/^(Waking|Connecting|Reconnecting)\b/i.test(turn.progress ?? "")) return "connecting";
  if (/^(Searching|Reading journal record)\b/i.test(turn.progress ?? "")) return "searching";
  if (turn.kind === "Plan" || turn.kind === "Council" ||
      (turn.kind === "Swarm" && !turn.progress?.startsWith("Writing"))) return "solving";
  return "working";
}

export function TurnOrb({ turn }: { turn: Turn }) {
  return <ThinkingOrb className="turnOrb" state={orbState(turn)} size={20} aria-hidden/>;
}

// One timer for the transcript. Only timestamps subscribe to its updates.
const listeners = new Set<() => void>();
let timer: number;
function subscribeMinute(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) timer = window.setInterval(() => listeners.forEach(fn => fn()), 60_000);
  return () => {
    listeners.delete(notify);
    if (!listeners.size) window.clearInterval(timer);
  };
}
export function ReplyTime({ date }: { date: Date }) {
  const minutes = useSyncExternalStore(subscribeMinute, () => Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000)));
  const label = minutes === 0 ? "Just now" : minutes < 60 ? minutes + "m ago" :
    minutes < 1440 ? Math.floor(minutes / 60) + "h ago" : date.toLocaleDateString();
  return <time dateTime={date.toISOString()} title={date.toLocaleString()}>{label}</time>;
}

function duration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return (s >= 60 ? Math.floor(s / 60) + "m " : "") + (s % 60) + "s";
}

export function Elapsed({ turn }: { turn: Turn }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!turn.startedAt || turn.status !== "pending") return;
    const id = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [turn.startedAt, turn.status]);
  const end = turn.endedAt ?? (turn.status === "pending" ? now : undefined);
  if (!turn.startedAt || !end) return null;
  return <time title={new Date(turn.startedAt).toLocaleString()}>{duration(end - turn.startedAt)}</time>;
}

export function workLabel(turn: Turn) {
  if (turn.status !== "pending") return outcomeLabel(turn);
  if (turn.progress) return turn.progress;
  if (turn.kind === "Artifact") return "Writing document";
  if (turn.kind === "Plan") return "Preparing a plan";
  if (turn.kind === "Research") return "Preparing brief";
  return "Thinking";
}

type Step = { label: string; state: "done" | "working" | "waiting" | "attention" };
function checklist(turn: Turn): Step[] {
  const running = turn.status === "pending";
  const current = running ? "working" : "attention";
  const rows: Step[] = [];
  if (turn.kind === "Artifact" && (running || turn.requiredSections)) {
    rows.push({ label: "Write the Markdown document", state: turn.response ? "done" : current });
    rows.push({ label: "Save and reopen the document", state: turn.status === "verified" ? "done" : running ? "waiting" : "attention" });
    rows.push({ label: turn.requiredSections?.length ? "Check the title, body and sections — " + turn.requiredSections.join(", ") : "Check the title and body",
      state: turn.status === "verified" ? "done" : running ? "waiting" : "attention" });
  }
  if (turn.swarm) {
    const { replies, plan, total } = turn.swarm;
    rows.push({ label: "Prepare the review plan", state: plan ? "done" : current });
    rows.push({ label: "Collect reviews · " + replies.length + " of " + total,
      state: replies.length === total ? "done" : plan ? current : "waiting" });
    rows.push({ label: "Combine the replies", state: turn.response ? "done" : replies.length === total ? current : "waiting" });
  }
  if (turn.kind === "Research" && turn.readings) {
    const total = turn.sources?.filter(x => x.index).length ?? 0;
    rows.push({ label: "Read journal records · " + turn.readings.length + " of " + total,
      state: turn.readings.length === total ? "done" : current });
    rows.push({ label: "Write the brief", state: turn.response ? "done" : turn.readings.length === total ? current : "waiting" });
  }
  return rows;
}

export function StepList({ turn }: { turn: Turn }) {
  const rows = checklist(turn);
  if (!rows.length) return null;
  return <ul className="stepList" aria-label="Progress">{rows.map(row =>
    <li key={row.label} data-state={row.state}>
      {row.state === "done" ? <span><Check/></span> : row.state === "waiting" ? <CircleDashed/> :
        row.state === "attention" ? <CircleAlert/> : <LoaderCircle className="spin"/>}
      {row.label}
    </li>)}</ul>;
}

export function ChildThreads({ turn, full = false }: { turn: Turn; full?: boolean }) {
  const [all, setAll] = useState(false);
  const children: { id: string; name: string; text?: string; markdown?: boolean }[] = [];
  const swarm = turn.swarm;
  if (swarm) {
    const replies = new Map(swarm.replies.map(r => [r.index, r.text]));
    // The report identifies requested reviews and replies, not individual start times.
    for (let i = 0; i < Math.min(swarm.total, maxWorkers); i++) {
      if (replies.has(i) || (swarm.plan && turn.status === "pending"))
        children.push({ id: "review-" + i, name: "Sub-agent " + (i + 1) + " · " + swarm.worker, text: replies.get(i) });
    }
  }
  turn.records?.forEach((r,i) => children.push({ id: "opinion-" + i, name: r.phase + " · " + r.model, text: r.text, markdown: true }));
  turn.readings?.forEach(r => children.push({ id: "reader-" + r.source,
    name: "Reader " + r.source + " · " + (turn.sources?.[r.source - 1]?.title || "Journal record"), text: r.note }));
  if (!children.length) return null;
  return <div className="childThreads">
    {children.slice(0, all || full ? undefined : 6).map(r => r.text === undefined ?
      <div key={r.id} className="childRunning" title={r.name + " · Awaiting reply"}>
        <span>{r.name}</span><span className="childDots" aria-hidden><i/><i/><i/><i/></span>
      </div> :
      <details key={r.id} open={full}>
        <summary><span title={r.name}>{r.name}</span><ChevronRight/></summary>
        {r.markdown ? <RichText text={r.text}/> : <p>{r.text}</p>}
      </details>)}
    {!full && children.length > 6 && <button onClick={() => setAll(!all)}>{all ? "Show fewer" : "Show " + (children.length - 6) + " more"}</button>}
  </div>;
}

export function TurnProgress({ turn, show }: { turn: Turn; show: () => void }) {
  const running = turn.status === "pending";
  const evidence = turn.status === "verified" ? documentEvidence(turn) : undefined;
  return <>
    {running && (turn.kind === "Artifact" || turn.swarm || turn.readings) && <div className="progressNote">
      <p>{turn.kind === "Artifact" ? "Preparing your document" : turn.swarm ? "Reviewing responses" : "Preparing your research brief"}</p>
      <StepList turn={turn}/>
    </div>}
    <button className="turnProgress" data-state={turn.status} onClick={show} title={evidence || "Open activity"}
      aria-label={workLabel(turn) + " · Open activity"}>
      {running && <TurnOrb turn={turn}/>}<span role="status">{workLabel(turn)}</span><Elapsed turn={turn}/><ChevronRight/>
    </button>
  </>;
}
