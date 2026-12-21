// A reply's work, step by step: what the model thought and said between tool calls, each call with its target
// and result, its goal and its sub-agents. Streamed to the chat while the reply runs and kept with the turn after.

export type ActivityKind = "read" | "edit" | "write" | "run" | "search" | "web" | "fetch" | "desktop" | "tool" | "skill" | "mcp" | "task" | "question" | "approval";
export type ActivityStatus = "running" | "done" | "failed";
export type ActivitySource = { title: string; url: string };
export type ActivityDiff = { path: string; added: number; removed: number; lines: string[] };

export type ActivityItem = {
  id: string;
  type: "thinking" | "text" | "tool" | "agent" | "goal" | "tasks" | "decision";
  tasks?: import("./agentRun.js").AgentTask[];
  /** A one-shot live control. The history retains its disposition only. */
  request?: import("./interaction.js").Interaction | undefined;
  outcome?: "approved" | "denied" | "answered" | "skipped" | "stopped";
  /** The sub-agent this step belongs to. */
  parent?: string;
  status?: ActivityStatus;
  kind?: ActivityKind;
  /** A verb such as Read, Edited or Ran, and what it acted on: a path, a command or a query. */
  title?: string;
  target?: string;
  /** Thinking or text, a goal's objective or a sub-agent's task. */
  text?: string;
  input?: string;
  output?: string;
  diff?: ActivityDiff;
  sources?: ActivitySource[];
  /** Text that turned out to be the reply's answer, which the chat shows on its own once the reply ends. */
  final?: boolean;
  startedAt: number;
  endedAt?: number;
};

export type ActivityEvent =
  | { op: "add"; item: ActivityItem }
  | { op: "update"; id: string; patch: Partial<Omit<ActivityItem, "id" | "type">> }
  | { op: "append"; id: string; text: string };
export type ActivitySink = (event: ActivityEvent) => void;

/** Caps that keep a turn's saved activity small. */
export const activityLimits = { items: 400, text: 20000, preview: 2000, diffLines: 300, diffLine: 400, diffChars: 20000, sources: 12 };

export const clip = (text: string, limit: number) => text.length > limit ? text.slice(0, limit) + "\n[…]" : text;

/** A diff preview within the caps: so many lines, each cut short, and so many characters in all. Counts stay whole. */
export function clipDiffLines(lines: readonly string[]) {
  const kept: string[] = [];
  let size = 0;
  for (const line of lines.slice(0, activityLimits.diffLines)) {
    const short = line.length > activityLimits.diffLine ? line.slice(0, activityLimits.diffLine) + " […]" : line;
    if (size + short.length > activityLimits.diffChars) break;
    kept.push(short);
    size += short.length;
  }
  return kept;
}

export const unmetGoal = "The reply ended before this goal was met.";

/** Applies one event, returning a new list. Events for unknown items are ignored. */
export function applyActivity(items: readonly ActivityItem[], event: ActivityEvent): ActivityItem[] {
  if (event.op === "add") {
    // Even a very long run must still be able to ask before it acts.
    if (items.length >= activityLimits.items && !event.item.request) return [...items];
    return [...items, event.item];
  }
  const at = items.findIndex(item => item.id === event.id);
  if (at < 0) return [...items];
  if (at >= activityLimits.items && event.op === "update" && !event.patch.request) return items.slice(0, at);
  const next = [...items];
  const item = next[at]!;
  next[at] = event.op === "append"
    ? { ...item, text: clip((item.text ?? "") + event.text, activityLimits.text) }
    : { ...item, ...event.patch };
  return next;
}

/**
 * What a finished turn keeps: no running states, and nothing larger than the caps. A goal still open when the reply
 * ends was not met, whatever became of the reply.
 */
export function settleActivity(items: readonly ActivityItem[], failed = false, now = Date.now()): ActivityItem[] {
  return items.slice(0, activityLimits.items).map(item => ({
    ...item,
    ...(item.status === "running" && { status: failed || item.type === "goal" ? "failed" : "done", endedAt: item.endedAt ?? now }),
    ...(item.request && { request: undefined, status: "failed" as const, outcome: "stopped" as const }),
    ...(item.status === "running" && item.type === "goal" && !item.output && { output: unmetGoal }),
    ...(item.diff && { diff: { ...item.diff, lines: clipDiffLines(item.diff.lines) } }),
    ...(item.text && { text: clip(item.text, activityLimits.text) }),
    ...(item.output && { output: clip(item.output, activityLimits.preview) }),
    ...(item.input && { input: clip(item.input, activityLimits.preview) }),
  }));
}
