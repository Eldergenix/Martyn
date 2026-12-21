import { useState } from "react";
import { ProjectMenu } from "./ProjectMenu";
import { Check, ChevronRight, Circle, CircleAlert, History, ListChecks, LoaderCircle, MessagesSquare, Reply, Shapes, SmilePlus } from "lucide-react";
import type { Thread, Turn } from "../chat/history";

export type ProjectView = {
  open: (id: string) => void;
  find: (id: string) => Thread | undefined;
  assignment: (turn: Turn) => Thread | undefined;
  showCoordinator: (turnId: string) => void;
  manageSchedule?: boolean;
  scheduleOpened?: () => void;
  tasks: () => void;
  reactions?: Record<string, string>;
  react(id: string, reaction: string): void;
  settings: (section: "General" | "Memory" | "Usage") => void;
};

export function ProjectDate({ thread }: { thread: Thread }) {
  const date = new Date(thread.turns[0]?.startedAt ?? thread.createdAt ?? thread.updated);
  const day = date.toDateString() === new Date().toDateString() ? "Today" : date.toLocaleDateString(undefined, { dateStyle: "medium" });
  return <div className="pj-date"><time dateTime={date.toISOString()}>
    {day} at {date.toLocaleTimeString(undefined, { timeStyle: "short" })}
  </time></div>;
}

export function ProjectWelcome({ name, set, tools }: { name: string; set(text: string): void; tools(): void }) {
  return <div className="pj-welcome">
    <p>Hi, excited to get started on {name}. Here are a few ways to begin.</p>
    <div>
      <button onClick={() => set("Pick up recent work in this project. Summarize where we left off and what still needs attention.")}><History/>Pick up recent work</button>
      <button onClick={() => set("Make a plan for this project. Break it into tasks and flag any questions before starting.")}><ListChecks/>Make a plan</button>
      <button onClick={tools}><Shapes/>Use my tools</button>
    </div>
  </div>;
}

const labels: Record<string, string> = {
  start_thread_session: "Start thread", message_thread: "Message thread", list_thread_sessions: "List threads",
  fetch_thread: "Read thread", fetch_project_timeline: "Read project timeline", set_thread_resolved: "Update thread",
  update_progress_checklist: "Update tasks", update_memory: "Update memory", thinking: "Thinking",
};
export function ProjectReplyActions({ turn, view, reuse }: { turn: Turn; view: ProjectView; reuse(text: string): void }) {
  const reaction = view.reactions?.[turn.id];
  return <>
    <ProjectMenu label="Add reaction" icon={<SmilePlus/>}>
      {["👍", "👎", "❤️", "😂", "🎉", "👀"].map(icon =>
        <button type="button" key={icon} role="menuitemcheckbox" aria-checked={reaction === icon}
          onClick={() => view.react(turn.id, icon)}>{icon}{reaction === icon && <Check/>}</button>)}
    </ProjectMenu>
    <button type="button" className="icon" aria-label="Reply" title="Reply" onClick={() => {
      const text = window.getSelection();
      const article = document.getElementById("message-" + turn.id);
      const quote = text?.toString().trim() && article?.contains(text.anchorNode) && article.contains(text.focusNode)
        ? text.toString() : turn.response ?? "";
      reuse(quote.slice(0, 2000).replace(/^/gm, "> ") + (quote.length > 2000 ? "…" : "") + "\n\n");
    }}><Reply/></button>
  </>;
}

export function ProjectActivity({ turn, view }: { turn: Turn; view: ProjectView }) {
  const [expanded, setExpanded] = useState(false);
  const children = (turn.delegates ?? []).map(view.find).filter((row): row is Thread => !!row);
  const tasks = turn.checklist ?? [];
  const current = tasks.find(t => !t.done) ?? tasks.at(-1);
  const steps = turn.projectSteps ?? [];
  const last = steps.findLast(s => s.phase === "start") ?? steps.at(-1);
  return <>
    {turn.fromCoordinator && <button className="pj-note" onClick={() => view.showCoordinator(turn.fromCoordinator!)}>
      Received instructions from coordinator <ChevronRight/>
    </button>}
    {!!turn.compacted && <small className="pj-note">Compacted {turn.compacted} earlier exchanges</small>}
    {(steps.some(step => step.name === "update_memory" && step.phase === "done") ||
      turn.activity?.some(item => item.type === "tool" && item.title === "Update memory" && item.status === "done")) &&
      <button className="pj-note" onClick={() => view.settings("Memory")}>Updated memory <ChevronRight/></button>}
    {last && <details className="pj-steps">
      <summary><ChevronRight/>{labels[last.name] ?? last.name.replaceAll("_", " ")}{steps.length > 1 && " · " + steps.length + " steps"}</summary>
      {steps.map(step => <div key={step.id}>
        {step.phase === "start" ? <LoaderCircle className="pj-spin"/> : step.phase === "failed" ? <CircleAlert/> : <Check/>}
        {labels[step.name] ?? step.name.replaceAll("_", " ")}
      </div>)}
    </details>}
    {children.length > 1 ? <ProjectMenu className="pj-note" label={children.length + " threads"}
      icon={<><MessagesSquare/>{children.length} threads<ChevronRight/></>}>
      {children.map(child => <button key={child.id} role="menuitem" onClick={() => view.open(child.id)}>
        {child.turns.at(-1)?.status === "pending" ? <LoaderCircle className="pj-spin"/> : <MessagesSquare/>}
        {child.title}
      </button>)}
    </ProjectMenu> : children.map(child => <button className="pj-thread-link" key={child.id} onClick={() => view.open(child.id)}>
      <MessagesSquare/><span>{child.title}</span>
      {child.turns.at(-1)?.status === "pending" ? <LoaderCircle className="pj-spin"/> : <ChevronRight/>}
    </button>)}
    {current && <div className="pj-checklist">
      <button onClick={view.tasks}><ListChecks/>{tasks.filter(t => t.done).length} of {tasks.length} tasks<ChevronRight/></button>
      {(expanded ? tasks : [current]).map((item, index) =>
        <div key={index} data-done={item.done}>{item.done ? <Check/> : <Circle/>}{item.text}</div>)}
      {tasks.length > 1 && <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? "Show less" : "Show " + (tasks.length - 1) + " more"}
      </button>}
    </div>}
  </>;
}
