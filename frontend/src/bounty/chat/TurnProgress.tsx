import { useEffect, useState, useSyncExternalStore } from "react";
import { ThinkingOrb, type OrbState } from "thinking-orbs";
import { ChevronRight } from "lucide-react";
import { documentEvidence, outcomeLabel, type Turn } from "./history";
import { RichText } from "./RichText";
import { maxWorkers } from "./swarm";
import { StepList } from "./Tasks";

export { StepList };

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
    name: (r.reused ? "Reused note " : "Reader ") + r.source + " · " + (turn.sources?.[r.source - 1]?.title || "Journal record"), text: r.note }));
  if (!children.length) return null;
  return <div className="childThreads" role="group" aria-label="Subagents">
    {children.slice(0, all || full ? undefined : 4).map(r => r.text === undefined ?
      <div key={r.id} className="childRunning" title={r.name + " · Awaiting reply"}>
        <span>{r.name}</span><span className="childDots" role="img" aria-label="Awaiting reply"><i/><i/><i/><i/></span>
      </div> :
      <details key={r.id} open={full}>
        <summary><span title={r.name}>{r.name}</span><ChevronRight/></summary>
        {r.markdown ? <RichText text={r.text}/> : <p>{r.text}</p>}
      </details>)}
    {!full && children.length > 4 && <button className="showChildren" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? "Show less" : "Show " + (children.length - 4) + " more"}
    </button>}
  </div>;
}

export function TurnProgress({ turn, show }: { turn: Turn; show: () => void }) {
  const running = turn.status === "pending";
  const evidence = turn.status === "verified" ? documentEvidence(turn) : undefined;
  return <>
    {running && (turn.kind === "Artifact" || turn.swarm || turn.readings) && <div className="progressNote">
      <p>{turn.kind === "Artifact" ? "Preparing your document" : turn.swarm ?
        (turn.swarm.plan ? "Reviewing responses" : "Preparing the review plan") : "Preparing your research brief"}</p>
      <StepList turn={turn} inline/>
    </div>}
    <button className="turnProgress" data-state={turn.status} onClick={show} title={evidence || "Open activity"}
      aria-label={workLabel(turn) + " · Open activity"}>
      {running && <TurnOrb turn={turn}/>}<span role="status">{workLabel(turn)}</span><Elapsed turn={turn}/><ChevronRight/>
    </button>
  </>;
}
