// A reply's work, step by step: what the model thought and said between tool calls, each call with its target
// and result, its goal and its sub-agents. Streamed to the chat while the reply runs and kept with the turn after.

export type ActivityKind = "read" | "edit" | "write" | "run" | "search" | "web" | "fetch" | "desktop" | "tool";
export type ActivityStatus = "running" | "done" | "failed";
export type ActivitySource = { title: string; url: string };
export type ActivityDiff = { path: string; added: number; removed: number; lines: string[] };

export type ActivityItem = {
  id: string;
  type: "thinking" | "text" | "tool" | "agent" | "goal";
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
export const activityLimits = { items: 400, text: 20000, preview: 2000, diffLines: 300, sources: 12 };

export const clip = (text: string, limit: number) => text.length > limit ? text.slice(0, limit) + "\n[…]" : text;

/** Applies one event, returning a new list. Events for unknown items are ignored. */
export function applyActivity(items: readonly ActivityItem[], event: ActivityEvent): ActivityItem[] {
  if (event.op === "add") return items.length >= activityLimits.items ? [...items] : [...items, event.item];
  const at = items.findIndex(item => item.id === event.id);
  if (at < 0) return [...items];
  const next = [...items];
  const item = next[at]!;
  next[at] = event.op === "append"
    ? { ...item, text: clip((item.text ?? "") + event.text, activityLimits.text) }
    : { ...item, ...event.patch };
  return next;
}

/** What a finished turn keeps: no running states, and nothing larger than the caps. */
export function settleActivity(items: readonly ActivityItem[], failed = false, now = Date.now()): ActivityItem[] {
  return items.slice(0, activityLimits.items).map(item => ({
    ...item,
    ...(item.status === "running" && { status: failed ? "failed" : "done", endedAt: item.endedAt ?? now }),
    ...(item.text && { text: clip(item.text, activityLimits.text) }),
    ...(item.output && { output: clip(item.output, activityLimits.preview) }),
    ...(item.input && { input: clip(item.input, activityLimits.preview) }),
  }));
}
