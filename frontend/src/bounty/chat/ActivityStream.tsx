import { useContext, useEffect, useState, type ReactNode } from "react";
import { Bot, ChevronRight, FilePen, FilePlus2, FileText, FolderSearch, Globe, Link2, ListChecks, MousePointer2, SquareTerminal,
  BookOpen, Circle, CircleDashed, CircleStop, ListTodo, MessageCircleQuestion, Plug, ShieldCheck, ShieldX, TextSearch, TriangleAlert, Wrench, CircleCheck } from "lucide-react";
import type { ActivityItem, ActivityKind } from "../../../../source/shared/activity";
import { OpenLink, RichText } from "./RichText";
import "./agent-activity.css";

const kindIcon: Record<ActivityKind, typeof FileText> = {
  read: FileText, edit: FilePen, write: FilePlus2, run: SquareTerminal, search: TextSearch, web: Globe, fetch: Link2,
  desktop: MousePointer2, tool: Wrench, skill: BookOpen, mcp: Plug, task: ListTodo,
  question: MessageCircleQuestion, approval: ShieldCheck,
};

function seconds(item: ActivityItem, now: number) {
  const end = item.endedAt ?? (item.status === "running" ? now : undefined);
  return end === undefined ? 0 : Math.max(0, Math.round((end - item.startedAt) / 1000));
}
function took(s: number) { return s < 1 ? "" : s < 60 ? s + "s" : s < 3600 ? Math.floor(s / 60) + "m " + (s % 60) + "s" : Math.floor(s / 3600) + "h " + Math.floor(s / 60 % 60) + "m"; }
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
  const waiting = items.find(item => item.request)?.request;
  if (waiting) return waiting.kind === "question" ? "Waiting for your answer" : "Waiting for permission";
  const live = items.findLast(item => item.status === "running" && item.type !== "goal")
    ?? items.findLast(item => item.status === "running");
  if (!live) return;
  if (live.type === "thinking") return "Thinking";
  if (live.type === "text") return "Writing";
  if (live.type === "agent") return "Running subagent";
  if (live.type === "goal") return "Working toward the goal";
  if (live.kind === "mcp") return [present(live), live.target?.split(" · ")[0]].filter(Boolean).join(" ");
  const target = live.kind === "run" || live.kind === "web" || live.kind === "skill" ? live.target : base(live.target);
  return [present(live), target].filter(Boolean).join(" ");
}
// Verbs in the present while a call runs: Reading, Editing, Running.
function present(item: ActivityItem) {
  switch (item.kind) {
    case "read": case "fetch": return "Reading";
    case "edit": return "Editing";
    case "write": return "Writing";
    case "run":
      if (item.id.startsWith("local-start-")) return item.title === "Waiting for device" ? "Waiting for GPU ·" : "Starting";
      return item.title === "Installed" ? "Installing" : "Running";
    case "mcp": return item.title === "Called" ? "Calling" : item.title === "Installed MCP server" ? "Installing MCP server" : "Connecting to";
    case "question": return "Asking a question";
    case "approval": return "Requesting permission";
    case "task": return "Updating tasks";
    case "skill": return item.title === "Read skill" ? "Reading skill" : item.title === "Ran skill script" ? "Running skill script" : "Running skill";
    case "search": return item.title === "Found files" ? "Finding files" : "Searching";
    case "web": return "Searching web";
    default: return item.title ?? "Working";
  }
}

function StatusIcon({ item }: { item: ActivityItem }) {
  if (item.status === "running") return <span className="actSpin" role="img" aria-label="Running"/>;
  if (item.outcome === "denied") return <ShieldX aria-label="Denied"/>;
  if (item.outcome === "stopped") return <CircleStop aria-label="Stopped"/>;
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
function Sources({ list = [], all = false }: { list?: ActivityItem["sources"]; all?: boolean }) {
  const openLink = useContext(OpenLink);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 4);
  const repeated = new Set(shown.map(s => host(s.url))).size !== shown.length;
  return <div className="actSources" data-expanded={all || undefined} role="group" aria-label="Sources">
    {shown.map(source => <a key={source.url} href={source.url} rel="noreferrer noopener"
      title={source.title + "\n" + source.url} onClick={event => { event.preventDefault(); openLink?.(source.url); }}>
      <span className="actFavicon" aria-hidden>{host(source.url).charAt(0).toUpperCase()}</span>
      <span>{all || repeated ? source.title : host(source.url)}{all && <small>{host(source.url)}</small>}</span>
    </a>)}
    {!all && list.length > shown.length && <span className="actMore">+{list.length - shown.length}</span>}
  </div>;
}

function Tasks({ item }: { item: ActivityItem }) {
  const tasks = item.tasks ?? [];
  const count = tasks.filter(t => t.status === "completed").length;
  const [open, setOpen] = useState(true);
  if (!tasks.length) return null;
  return <div className="actTasks" data-open={open || undefined}>
    <button className="actLine" aria-expanded={open} onClick={() => setOpen(!open)}>
      <ListTodo aria-hidden/><span className="actTitle">Tasks</span>
      <span className="actMeta">{count} of {tasks.length} completed</span>
      <ChevronRight className="actChevron" aria-hidden/>
    </button>
    {open && <ol>{tasks.map(task => {
      const done = task.status === "completed";
      const active = task.status === "in_progress";
      const blocked = task.blockedBy.filter(id => tasks.some(t => t.id === id && t.status !== "completed"));
      const Icon = done ? CircleCheck : active ? CircleDashed : Circle;
      return <li key={task.id} data-status={task.status}>
        <Icon aria-label={done ? "Completed" : active ? "In progress" : "Pending"}/>
        <details>
          <summary><span>{task.subject}</span>{task.owner && <small>{task.owner}</small>}
            {!!blocked.length && <small>Waiting for {blocked.map(id => "#" + id).join(", ")}</small>}
          </summary>
          <p>#{task.id} {task.description}</p>
        </details>
      </li>;
    })}</ol>}
  </div>;
}

function rowTitle(item: ActivityItem) {
  const running = item.status === "running";
  if (item.type === "agent") return running ? "Running subagent" : item.status === "failed" ? "Subagent failed" : "Ran subagent";
  if (item.type === "goal") return "Goal";
  if (item.type === "decision" && item.outcome) {
    return { approved: "Permission granted", denied: "Permission denied", stopped: "Dismissed",
      answered: "Question answered", skipped: "Skipped question" }[item.outcome];
  }
  if (item.outcome === "denied") return "Denied";
  if (item.outcome === "stopped") return "Stopped";
  if (item.kind === "web") return running ? "Searching web" : "Searched web";
  return running ? present(item) : item.title;
}

function Row({ item, items, now, children }: { item: ActivityItem; items: readonly ActivityItem[]; now: number; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const time = took(seconds(item, now));
  const agent = item.type === "agent";
  const nested = agent ? items.filter(child => child.parent === item.id) : [];
  const tools = nested.filter(child => child.type === "tool" && child.kind !== "question").length;
  const latest = agent && item.status === "running" && nested.findLast(child => child.status === "running");
  const role = agent && item.title !== "Sub-agent" ? item.title : undefined;
  const target = agent ? [role, item.text].filter(Boolean).join(" · ") : item.type === "goal" ? item.text : item.target;
  const details = !!(item.input || item.output || item.diff || item.sources?.length || children);
  return <div className="actRow" data-type={item.type} data-status={item.status} data-outcome={item.outcome} data-open={open || undefined}>
    <button className="actLine" aria-expanded={details ? open : undefined} disabled={!details} onClick={() => setOpen(!open)}>
      <StatusIcon item={item}/>
      <span className="actTitle">{rowTitle(item)}</span>
      {target && <span className="actTarget" data-code={["run", "search", "web", "skill", "mcp"].includes(item.kind ?? "") || undefined} title={target}>
        {item.kind === "read" || item.kind === "edit" || item.kind === "write" ? base(target) : target}
      </span>}
      <span className="actMeta">
        {item.diff && <><span className="diffAdded">+{item.diff.added}</span><span className="diffRemoved">−{item.diff.removed}</span></>}
        {!!item.sources?.length && <span>{item.sources.length} {item.sources.length === 1 ? "source" : "sources"}</span>}
        {!!tools && <span>{tools} {tools === 1 ? "tool use" : "tool uses"}</span>}
        {time && <time>{time}</time>}
      </span>
      {details && <ChevronRight className="actChevron" aria-hidden/>}
    </button>
    {latest && !open && <p className="actNote">{activityLabel(nested)}</p>}
    {!open && !!item.sources?.length && <Sources list={item.sources}/>}
    {item.type === "goal" && item.output && item.status !== "running" && <p className="actNote">{item.output}</p>}
    {open && <div className="actDetail">
      {agent && <div className="actAssignment">{item.target && <small>{item.target}</small>}{item.text}</div>}
      {item.diff ? <Diff item={item}/> : item.input && <Code label={item.kind === "run" ? "Command" : "Input"}>{item.input}</Code>}
      <Sources list={item.sources} all/>
      {children}
      {item.output && item.type !== "goal" && (agent
        ? <div className="actReport"><RichText text={item.output} streaming={item.status === "running"}/></div>
        : item.type === "decision" ? <div className="actAssignment">{item.output}</div>
        : <Code label={item.status === "failed" ? "Error" : "Result"}>{item.output}</Code>)}
    </div>}
  </div>;
}

function Thinking({ item, now }: { item: ActivityItem; now: number }) {
  const [open, setOpen] = useState(false);
  const running = item.status === "running";
  const time = took(seconds(item, now));
  return <div className="actRow" data-type="thinking" data-status={item.status} data-open={open || undefined}>
    <button className="actLine" disabled={!item.text} aria-expanded={item.text ? open : undefined} onClick={() => setOpen(!open)}>
      <span className="actTitle" data-shimmer={running || undefined}>{running ? "Thinking" : time ? "Thought for " + time : "Thought"}</span>
      {item.text && <ChevronRight className="actChevron" aria-hidden/>}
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
  const own = items.filter(item => item.parent === parent && !(item.final && (!live || parent)));
  return <>{blocks(own).map(block => {
    if ("group" in block) return <Group key={block.group[0]!.id} group={block.group} items={all} now={now}/>;
    const item = block.item;
    if (item.type === "tasks") return <Tasks key={item.id} item={item}/>;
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
export function ActivityStream({ items, live, startedAt, endedAt, answered = true, stopped, failed, full = false }: {
  items: readonly ActivityItem[]; live: boolean; startedAt?: number; endedAt?: number;
  answered?: boolean; stopped?: boolean; failed?: boolean; full?: boolean;
}) {
  const [open, setOpen] = useState(full);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  useEffect(() => setOpen(full), [full]);
  const now = useNow(live);
  // A decision already represents ask_user_question. Task snapshots replace
  // successful bookkeeping calls, while rejected edits keep their errors.
  const tasks = items.some(item => item.type === "tasks");
  const steps = items.filter(item => !(item.type === "tool" &&
    ((item.kind === "question" && (item.status !== "failed" || item.outcome === "stopped")) || (tasks && item.kind === "task" && item.status === "done"))));
  const visible = steps.filter(item => !(item.final && !live));
  const unsaved = live || answered ? [] : steps.filter(item => item.final && !item.parent && item.text?.trim());
  if (!visible.length && !unsaved.length) return null;
  if (live) return <div className="actStream" aria-label="Live activity">
    <Steps items={steps} all={steps} now={now} live/>
  </div>;
  const sources = [...new Map(visible.flatMap(item => item.sources ?? []).map(source => [source.url, source])).values()];
  const work = visible.filter(item => item.type !== "text" && item.type !== "thinking");
  // The refusal and the tool result describe the same decision.
  const denied = Math.max(...["decision", "tool"].map(type => work.filter(item => item.type === type && item.outcome === "denied").length));
  const failedAgents = new Set(work.filter(item => item.type === "agent" && item.status === "failed").map(item => item.id));
  const rejected = work.filter(item => item.status === "failed" && !item.outcome && !(item.parent && failedAgents.has(item.parent))).length;
  const stoppedCount = work.filter(item => item.outcome === "stopped").length;
  const time = startedAt && endedAt ? took(Math.round((endedAt - startedAt) / 1000)) : "";
  const count = work.length || visible.length;
  const label = [stopped ? "Stopped" + (time ? " after " + time : "") : time ? "Worked for " + time :
    count + (count === 1 ? " step" : " steps"), denied && denied + " denied",
    !stopped && stoppedCount && stoppedCount + " stopped", !stopped && (rejected ? rejected + " failed" : failed && "failed")].filter(Boolean).join(" · ");
  const Icon = stopped || stoppedCount ? CircleStop : failed || rejected ? TriangleAlert : denied ? ShieldX : CircleCheck;
  return <div className="actStream" data-done>
    {!!visible.length && <div className="actHeadline"><button className="actSummary" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon className={Icon === CircleCheck ? "actDone" : undefined} aria-hidden/>
      <span>{label}</span>
      <ChevronRight className="actChevron" aria-hidden/>
    </button>
      {!!sources.length && <button type="button" className="actSourceCount" aria-expanded={sourcesOpen}
        onClick={() => setSourcesOpen(!sourcesOpen)}><Globe aria-hidden/>{sources.length} {sources.length === 1 ? "source" : "sources"}</button>}
    </div>}
    {sourcesOpen && <Sources list={sources} all/>}
    {open && <div className="actBody"><Steps items={visible} all={visible} now={now} live={false}/></div>}
    {unsaved.map(item => <div key={item.id} className="actText"><RichText text={item.text!} streaming={false}/></div>)}
  </div>;
}
