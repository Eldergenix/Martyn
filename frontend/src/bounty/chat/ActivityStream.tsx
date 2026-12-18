import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Bot, ChevronRight, FilePen, FilePlus2, FileText, FolderSearch, Globe, Link2, ListChecks, MousePointer2, SquareTerminal,
  TextSearch, TriangleAlert, Wrench, CircleCheck } from "lucide-react";
import type { ActivityItem, ActivityKind } from "../../../../source/shared/activity";
import { RichText } from "./RichText";
import "./agent-activity.css";

const kindIcon: Record<ActivityKind, typeof FileText> = {
  read: FileText, edit: FilePen, write: FilePlus2, run: SquareTerminal, search: TextSearch, web: Globe, fetch: Link2,
  desktop: MousePointer2, tool: Wrench,
};

function seconds(item: ActivityItem, now: number) {
  const end = item.endedAt ?? (item.status === "running" ? now : undefined);
  return end === undefined ? 0 : Math.max(0, Math.round((end - item.startedAt) / 1000));
}
function took(s: number) { return s < 1 ? "" : s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60) + "s"; }
const base = (path = "") => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };

/** Ticks once a second while something runs, for live durations. */
function useNow(running: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  return now;
}

/** What the reply is doing right now, for the line beside the orb. */
export function activityLabel(items: readonly ActivityItem[]): string | undefined {
  const live = [...items].reverse().find(item => item.status === "running" && !item.parent)
    ?? [...items].reverse().find(item => item.status === "running");
  if (!live) return;
  if (live.type === "thinking") return "Thinking";
  if (live.type === "text") return "Writing";
  if (live.type === "agent") return "Running a sub-agent";
  if (live.type === "goal") return "Working toward the goal";
  const target = live.kind === "run" || live.kind === "web" ? live.target : base(live.target);
  return [live.status === "running" ? present(live) : live.title, target].filter(Boolean).join(" ");
}
// Verbs in the present while a call runs: Reading, Editing, Running.
function present(item: ActivityItem) {
  switch (item.kind) {
    case "read": case "fetch": return "Reading";
    case "edit": return "Editing";
    case "write": return "Writing";
    case "run": return "Running";
    case "search": return item.title === "Found files" ? "Finding files" : "Searching";
    case "web": return "Searching the web for";
    default: return item.title ?? "Working";
  }
}

function StatusIcon({ item }: { item: ActivityItem }) {
  if (item.status === "running") return <span className="actSpin" role="img" aria-label="Running"/>;
  if (item.status === "failed") return <TriangleAlert className="actFailed" aria-label="Failed"/>;
  const Icon = item.type === "agent" ? Bot : item.type === "goal" ? ListChecks : kindIcon[item.kind ?? "tool"];
  return <Icon aria-hidden/>;
}

/** Input or result text in a card; the text scrolls inside so the card's edge stays put. */
function Code({ label, children }: { label: string; children: string }) {
  return <div className="actCode" data-label={label}><pre>{children}</pre></div>;
}

function Diff({ item }: { item: ActivityItem }) {
  if (!item.diff) return null;
  return <div className="patchView actDiff" role="region" aria-label={"Changes to " + item.diff.path}><div>
    {item.diff.lines.map((line, i) => <div key={i} className="patchLine" data-line={line[0] === " " ? undefined : line[0]}>
      <span>{line[0] === " " ? "" : line[0]}</span>{line.slice(1) || " "}
    </div>)}
  </div></div>;
}

/** Opens a source the reply found. The app's window opens no pages itself, so links go through the chat's browser. */
export const OpenLink = createContext<((url: string) => void) | undefined>(undefined);

function Sources({ item, all = false }: { item: ActivityItem; all?: boolean }) {
  const openLink = useContext(OpenLink);
  const list = item.sources ?? [];
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 4);
  return <div className="actSources" role="list" aria-label="Sources">
    {shown.map(source => <a role="listitem" key={source.url} href={source.url} rel="noreferrer noopener"
      title={source.title + "\n" + source.url} onClick={event => { event.preventDefault(); openLink?.(source.url); }}>
      <span className="actFavicon" aria-hidden>{host(source.url).charAt(0).toUpperCase()}</span>
      <span>{all ? source.title : host(source.url)}</span>
    </a>)}
    {!all && list.length > shown.length && <span className="actMore">+{list.length - shown.length}</span>}
  </div>;
}

/** One step: a line that opens to its details. */
function Row({ item, items, now, children }: { item: ActivityItem; items: readonly ActivityItem[]; now: number; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const time = took(seconds(item, now));
  const steps = item.type === "agent" ? items.filter(child => child.parent === item.id && child.type === "tool").length : 0;
  const title = item.type === "agent" ? "Sub-agent" : item.type === "goal" ? "Goal" : item.status === "running" ? present(item) : item.title;
  const target = item.type === "agent" || item.type === "goal" ? item.text : item.target;
  const details = !!(item.input || item.output || item.diff || item.sources?.length || children);
  return <div className="actRow" data-type={item.type} data-status={item.status} data-open={open || undefined}>
    <button className="actLine" aria-expanded={details ? open : undefined} disabled={!details} onClick={() => setOpen(!open)}>
      <StatusIcon item={item}/>
      <span className="actTitle">{title}</span>
      {target && <span className="actTarget" data-code={item.kind === "run" || item.kind === "search" || undefined} title={target}>
        {item.kind === "read" || item.kind === "edit" || item.kind === "write" ? base(target) : target}
      </span>}
      <span className="actMeta">
        {item.diff && <><span className="diffAdded">+{item.diff.added}</span><span className="diffRemoved">−{item.diff.removed}</span></>}
        {item.kind === "web" && !!item.sources?.length && <span>{item.sources.length} {item.sources.length === 1 ? "source" : "sources"}</span>}
        {item.type === "agent" && !!steps && <span>{steps} {steps === 1 ? "step" : "steps"}</span>}
        {time && <time>{time}</time>}
      </span>
      {details && <ChevronRight className="actChevron" aria-hidden/>}
    </button>
    {item.kind === "web" && !open && <Sources item={item}/>}
    {item.type === "goal" && item.output && item.status !== "running" && <p className="actNote">{item.output}</p>}
    {open && <div className="actDetail">
      {item.diff ? <Diff item={item}/> : item.input && <Code label={item.kind === "run" ? "Command" : "Input"}>{item.input}</Code>}
      {item.kind === "web" && <Sources item={item} all/>}
      {children}
      {item.output && item.type !== "goal" && (item.type === "agent"
        ? <div className="actReport"><RichText text={item.output}/></div>
        : <Code label={item.status === "failed" ? "Error" : "Result"}>{item.output}</Code>)}
    </div>}
  </div>;
}

function Thinking({ item, now }: { item: ActivityItem; now: number }) {
  const [open, setOpen] = useState(false);
  const running = item.status === "running";
  const time = took(seconds(item, now));
  return <div className="actRow" data-type="thinking" data-status={item.status} data-open={open || undefined}>
    <button className="actLine" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="actTitle" data-shimmer={running || undefined}>{running ? "Thinking" : time ? "Thought for " + time : "Thought"}</span>
      <ChevronRight className="actChevron" aria-hidden/>
    </button>
    {open && <div className="actThought">{item.text}</div>}
  </div>;
}

type Block = { item: ActivityItem } | { group: ActivityItem[] };
const groupable = new Set<ActivityKind>(["read", "search", "fetch"]);

/** Runs of three or more finished reads and searches fold into one line, as "Read 4 files, searched 2 patterns". */
function blocks(items: readonly ActivityItem[]): Block[] {
  const out: Block[] = [];
  let run: ActivityItem[] = [];
  const flush = () => {
    if (run.length >= 3) out.push({ group: run });
    else run.forEach(item => out.push({ item }));
    run = [];
  };
  for (const item of items) {
    if (item.type === "tool" && item.status === "done" && groupable.has(item.kind!)) run.push(item);
    else { flush(); out.push({ item }); }
  }
  flush();
  return out;
}

function groupLabel(group: ActivityItem[]) {
  const reads = group.filter(item => item.kind === "read" || item.kind === "fetch").length;
  const searches = group.length - reads;
  const parts = [reads && "Read " + reads + (reads === 1 ? " file" : " files"),
    searches && (reads ? "searched " : "Searched ") + searches + (searches === 1 ? " pattern" : " patterns")];
  return parts.filter(Boolean).join(", ");
}

function Group({ group, items, now }: { group: ActivityItem[]; items: readonly ActivityItem[]; now: number }) {
  const [open, setOpen] = useState(false);
  return <div className="actRow" data-type="group" data-open={open || undefined}>
    <button className="actLine" aria-expanded={open} onClick={() => setOpen(!open)}>
      <FolderSearch aria-hidden/><span className="actTitle">{groupLabel(group)}</span>
      <ChevronRight className="actChevron" aria-hidden/>
    </button>
    {open && <div className="actNested">{group.map(item => <Row key={item.id} item={item} items={items} now={now}/>)}</div>}
  </div>;
}

function Steps({ items, all, parent, now, live }: { items: readonly ActivityItem[]; all: readonly ActivityItem[]; parent?: string; now: number; live: boolean }) {
  // Once a reply ends, its answer text appears on its own, so the steps leave it out.
  const own = items.filter(item => item.parent === parent && !(item.final && !live));
  return <>{blocks(own).map(block => {
    if ("group" in block) return <Group key={block.group[0]!.id} group={block.group} items={all} now={now}/>;
    const item = block.item;
    if (item.type === "thinking") return <Thinking key={item.id} item={item} now={now}/>;
    if (item.type === "text") return item.text?.trim()
      ? <div key={item.id} className="actText"><RichText text={item.text} streaming={item.status === "running"}/></div> : null;
    return <Row key={item.id} item={item} items={all} now={now}>
      {item.type === "agent" && <div className="actNested"><Steps items={all} all={all} parent={item.id} now={now} live={live}/></div>}
    </Row>;
  })}</>;
}

/**
 * A reply's work as it happens: thinking, what it says between steps, each tool call with its target and result,
 * its goal and its sub-agents. A finished reply folds it into one line above the answer.
 */
export function ActivityStream({ items, live, startedAt, endedAt, answered = true }: {
  items: readonly ActivityItem[]; live: boolean; startedAt?: number; endedAt?: number;
  /** Whether the turn kept an answer. A reply stopped after its answer began streaming keeps that text here instead. */
  answered?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const now = useNow(live);
  const visible = items.filter(item => !(item.final && !live));
  const unsaved = live || answered ? [] : items.filter(item => item.final && !item.parent && item.text?.trim());
  if (!visible.length && !unsaved.length) return null;
  if (live) return <div className="actStream" aria-live="polite" aria-busy="true">
    <Steps items={items} all={items} now={now} live/>
  </div>;
  const calls = items.filter(item => item.type === "tool" || item.type === "agent").length;
  const time = startedAt && endedAt ? took(Math.round((endedAt - startedAt) / 1000)) : "";
  return <div className="actStream" data-done>
    <button className="actSummary" aria-expanded={open} onClick={() => setOpen(!open)}>
      <CircleCheck className="actDone" aria-hidden/>
      <span>{time ? "Worked for " + time : "Worked"}{calls ? " · " + calls + (calls === 1 ? " step" : " steps") : ""}</span>
      <ChevronRight className="actChevron" aria-hidden/>
    </button>
    {open && <div className="actBody"><Steps items={items} all={items} now={now} live={false}/></div>}
    {unsaved.map(item => <div key={item.id} className="actText"><RichText text={item.text!} streaming={false}/></div>)}
  </div>;
}
