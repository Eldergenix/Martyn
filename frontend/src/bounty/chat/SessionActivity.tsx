import { useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { BookOpen, ChevronRight, CircleCheck, CircleAlert, FileText, MessageSquare, CornerUpLeft } from "lucide-react";
import { useReadingPosition, useTabField } from "../TabState";
import { ProviderLogo } from "../ProviderLogo";
import { names } from "../../../../source/shared/nullwright";
import type { Thread, Turn } from "./history";
import { ChildThreads, Elapsed, StepList, TurnOrb, workLabel } from "./TurnProgress";
import { DiffSummary } from "./DiffSummary";
import { turnArtifact } from "./Answer";

type Props = {
  thread?: Thread; open: (turnId: string) => void; jump: (turnId: string) => void;
  reveal?: string; onReveal: () => void;
};

function Section({ name, count, children, reveal }: { name: string; count?: number; children: ReactNode; reveal?: string }) {
  const [expanded, setExpanded] = useTabField("activity:" + name, true);
  useLayoutEffect(() => { if (reveal) setExpanded(true); }, [reveal, setExpanded]);
  return <section>
    <h3><button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      <ChevronRight/>{name}{!!count && <small>{count}</small>}
    </button></h3>
    {expanded && children}
  </section>;
}

function ProgressRow({ turn, jump, reveal }: { turn: Turn; jump: Props["jump"]; reveal?: () => void }) {
  const [expanded, setExpanded] = useTabField("activity-row:" + turn.id, turn.status === "pending");
  const row = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!reveal) return;
    if (!expanded) { setExpanded(true); return; }
    row.current?.focus({ preventScroll: true });
    row.current?.scrollIntoView({ block: "nearest" });
    reveal();
  }, [reveal, expanded, setExpanded]);
  const attention = ["review", "stopped", "failed"].includes(turn.status);
  return <div className="sessionRow">
    <button className="sessionLine" ref={row} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {turn.status === "pending" ? <TurnOrb turn={turn}/> : attention ? <CircleAlert/> : turn.status === "verified" ? <CircleCheck/> : <MessageSquare/>}
      <span><strong title={turn.prompt}>{turn.prompt}</strong><small>{workLabel(turn)} <Elapsed turn={turn}/></small></span>
      <ChevronRight/>
    </button>
    {expanded && <div className="sessionDetail">
      <p>{turn.model} · {turn.kind || "Chat"}</p>
      {(turn.status !== "failed" && turn.status !== "stopped") && <StepList turn={turn}/>}
      {turn.detail && <p className="danger">{turn.detail}</p>}
      {turn.response && <DiffSummary text={turn.response}/>}
      <button onClick={() => jump(turn.id)}><CornerUpLeft/>Show in chat</button>
    </div>}
  </div>;
}

export function SessionActivity({thread, open, jump, reveal, onReveal}: Props) {
  const position = useReadingPosition<HTMLDivElement>("session-activity");
  const turns = useMemo(() => thread?.turns.slice().reverse() ?? [], [thread]);
  const outputs = turns.filter(t => t.response && (t.kind === "Artifact" || t.kind === "Research" || t.kind === "Plan"));
  const children = turns.filter(t => t.swarm?.replies.length || (t.swarm?.plan && t.status === "pending") || t.records?.length || t.readings?.length);
  const used = new Map(turns.map(t => [t.provider + ":" + t.model, t]));
  const sources = new Set(turns.flatMap(t => t.sources?.map(s => s.title) ?? []));
  return <div className="scroll sessionActivity" ref={position} aria-label="Session activity panel">
    <Section name="Progress" count={turns.length} reveal={reveal}>
      {!turns.length && <p className="activityHint">Progress on longer tasks appears here.</p>}
      {turns.map(turn => <ProgressRow key={turn.id} turn={turn} jump={jump} reveal={turn.id === reveal ? onReveal : undefined}/>)}
    </Section>
    {!!children.length && <Section name="Subagents">
      {children.map(turn => <div key={turn.id} className="sessionChildren">
        <button onClick={() => jump(turn.id)}>{turn.prompt}</button>
        <ChildThreads turn={turn}/>
      </div>)}
    </Section>}
    <Section name="Outputs" count={outputs.length}>
      {!outputs.length && <p className="activityHint">Documents and briefs from this chat appear here.</p>}
      {outputs.map(turn => <button className="sessionLine" key={turn.id} onClick={() => open(turn.id)}>
        {turn.kind === "Research" ? <BookOpen/> : <FileText/>}
        <span><strong>{turnArtifact(turn).title}</strong><small>Markdown · {workLabel(turn)}</small></span><ChevronRight/>
      </button>)}
    </Section>
    {!!turns.length && <Section name="Used in this session">
      {Array.from(used.entries(), ([id,t]) => <div className="sessionUsed" key={id}>
        <ProviderLogo provider={t.provider} size={16}/>{names[t.provider]} · {t.model}
      </div>)}
      {Array.from(sources, title => <div className="sessionUsed" key={title}><BookOpen/>{title}</div>)}
    </Section>}
  </div>;
}
