import { activityLimits, clip, clipDiffLines, type ActivityDiff, type ActivityItem, type ActivitySink, type ActivitySource } from "../../shared/activity.js";

const text = (value: unknown) => typeof value === "string" ? value : "";
const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** A short, readable form of the arguments, shown when a step is expanded. */
function preview(args: Record<string, unknown>) {
  const entries = Object.entries(args).filter(([, value]) => value !== undefined && value !== "");
  if (!entries.length) return "";
  return clip(entries.map(([key, value]) => key + ": " + (typeof value === "string" ? value : JSON.stringify(value))).join("\n"),
    activityLimits.preview);
}

/** A tool's name as words: monitor_list becomes "Monitor list". */
function words(name: string) {
  const spaced = name.replace(/^(desktop|security|sandbox|artex|monitor|lean|recon|vuln|cke)_/, "$1 ").replace(/_/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** The lines an edit changes, with up to three unchanged lines around them. */
export function lineDiff(path: string, before: string, after: string): ActivityDiff {
  // A new file, or one emptied, has no lines on that side.
  const a = before ? before.split("\n") : [], b = after ? after.split("\n") : [];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const removed = a.slice(head, a.length - tail), added = b.slice(head, b.length - tail);
  const lines = [
    ...a.slice(Math.max(0, head - 3), head).map(line => " " + line),
    ...removed.map(line => "-" + line),
    ...added.map(line => "+" + line),
    ...a.slice(a.length - tail, a.length - tail + 3).map(line => " " + line),
  ];
  return { path, added: added.length, removed: removed.length, lines: clipDiffLines(lines) };
}

/** How a call appears in the chat: its kind, verb, target, arguments and, for edits, its diff. */
export function describeCall(name: string, raw: unknown): Pick<ActivityItem, "kind" | "title" | "target" | "input" | "diff"> {
  const args = record(raw);
  const path = text(args.path) || text(args.file_path);
  const base = { input: preview(args) };
  switch (name) {
    case "read_file": return { ...base, kind: "read", title: "Read", target: path };
    case "write_file": return { ...base, kind: "write", title: "Wrote", target: path, input: "",
      diff: lineDiff(path, "", text(args.content)) };
    case "edit_file": return { ...base, kind: "edit", title: "Edited", target: path, input: "",
      diff: lineDiff(path, text(args.old_string), text(args.new_string)) };
    case "glob": return { ...base, kind: "search", title: "Found files", target: text(args.pattern) };
    case "grep": return { ...base, kind: "search", title: "Searched", target: text(args.pattern) };
    case "bash": return { ...base, kind: "run", title: "Ran", target: text(args.command) };
    case "use_skill": case "skill_reference": case "skill_run":
      return { ...base, kind: "skill", title: name === "skill_reference" ? "Read skill" : "Ran skill",
        target: "/" + (text(args.skill) || text(args.source).split("/").filter(Boolean).at(-1) || text(args.name) || text(args.reference) || "skill") };
    case "run_skill_script": return { ...base, kind: "skill", title: "Ran skill script", target: text(args.script) };
    case "run_tool": return { ...base, kind: "run", title: args.install_only ? "Installed" : "Ran",
      target: [text(args.executable) || text(args.source), ...(Array.isArray(args.args) ? args.args.map(text) : [])].join(" ") };
    case "use_mcp": return { ...base, kind: "mcp", title: args.install_only ? "Installed MCP server" :
      args.arguments ? "Called" : args.tool ? "Inspected" : "Connected to", target: [text(args.tool), text(args.source)].filter(Boolean).join(" · ") };
    case "ask_user_question": return { kind: "question", title: "Asked a question", target: "" };
    case "TaskCreate": case "TaskUpdate": case "TaskGet": case "TaskList":
      return { ...base, kind: "task", title: name === "TaskCreate" ? "Created task" :
        name === "TaskUpdate" ? args.status === "completed" ? "Completed task" : args.status === "in_progress" ? "Started task" : "Updated task" :
        name === "TaskList" ? "Listed tasks" : "Read task", target: text(args.subject) || (args.id ? "#" + text(args.id) : "") };
    case "find_papers": case "web_search": return { ...base, kind: "web", title: "Searched the web", target: text(args.query) || text(args.q) };
    case "web_read": return { ...base, kind: "fetch", title: "Read", target: text(args.url) };
  }
  if (name.startsWith("desktop_")) return { ...base, kind: "desktop", title: words(name),
    target: text(args.name) || text(args.text) || text(args.app) || text(args.query) };
  // Anything else: the tool's name, and its first short text argument as the target.
  const first = Object.values(args).find(value => typeof value === "string" && value.length <= 200);
  return { ...base, kind: "tool", title: words(name), target: text(first) };
}

function normal(url: string) {
  try {
    const parsed = new URL(url);
    if (url.length <= 2048 && !parsed.username && !parsed.password && /^https?:$/.test(parsed.protocol)) return parsed.href;
  } catch { /* Ignore malformed links in outside data. */ }
}

/** Web pages named in a search result, at most a dozen, each once. */
export function sourcesIn(output: string): ActivitySource[] {
  const found = new Map<string, ActivitySource>();
  let parsed: unknown;
  try { parsed = JSON.parse(output); } catch { parsed = undefined; }
  const visit = (value: unknown) => {
    if (found.size >= activityLimits.sources) return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    const entry = record(value), raw = text(entry.url) || text(entry.link);
    const url = /^https?:\/\//.test(raw) ? normal(raw) : undefined;
    if (url && !found.has(url)) found.set(url, { url, title: text(entry.title) || text(entry.name) || new URL(url).hostname });
    Object.values(entry).forEach(child => { if (child && typeof child === "object") visit(child); });
  };
  visit(parsed);
  // Exa separates results into titled sections. Ignore links quoted in a page excerpt.
  for (const match of output.matchAll(/^Title: ([^\n]*)\r?\nURL: (https?:\/\/\S+)/gm)) {
    if (found.size >= activityLimits.sources) break;
    const url = normal(match[2]!);
    if (url) found.set(url, { url, title: clip(match[1]!.trim() || new URL(url).hostname, 250) });
  }
  if (found.size) return [...found.values()];
  for (const match of output.matchAll(/https?:\/\/[^\s"'<>)\]]+/g)) {
    if (found.size >= activityLimits.sources) break;
    // A sentence's closing punctuation isn't part of its link.
    const url = normal(match[0].replace(/[.,;:!?]+$/, ""));
    if (url && !found.has(url)) found.set(url, { url, title: new URL(url).hostname });
  }
  return [...found.values()];
}

// Outputs that mean the call did not do its work, whatever the tool.
const failure = /^(The tool did not answer|The arguments were not valid JSON|You already called|This tool is not available|Error\b|Failed\b|Denied\b|The user (declined|denied)|The tool failed|No such file|Permission denied|Stopped\.|Unknown tool|This chat is in Plan mode|This run's tool output budget)/i;
// The chat folder's own tools say exactly what success looks like; anything else from them is a refusal or an error.
const succeeded: Record<string, RegExp> = { write_file: /^(Wrote|Created) /, edit_file: /^Edited / };
// A command's last line is its status: anything but exit code 0 means it did not finish cleanly.
const commandStatus = /\[(exit code (-?\d+)|ended by [^\]]+|the command [^\]]+|could not start the shell[^\]]*)\]$/;

/** Whether a call's output says it did not do its work. */
export function callFailed(name: string, output: string) {
  if (name.startsWith("Task") && /^(Unknown task|This run already has|Invalid subject|A task cannot|Complete the blocking|Expected text)/.test(output)) return true;
  if (failure.test(output) || /^(?:The MCP tool reported an error|Invalid questions|The user dismissed|The call was refused|User declined|MCP call outcome uncertain)/i.test(output)) return true;
  if (name === "run_tool" || name === "run_skill_script") {
    try { const result = record(JSON.parse(output)); return typeof result.exitCode === "number" && result.exitCode !== 0; }
    catch { /* human-readable errors handled above */ }
  }
  const success = succeeded[name];
  if (success) return !success.test(output);
  if (name === "bash") {
    const status = commandStatus.exec(output);
    return !!status && status[2] !== "0";
  }
  return false;
}

/** The change a write or edit made, read from the file before and after it. */
export type FileChange = { path: string; before: string; after: string };

/**
 * A reply's activity, sent to the chat as it happens. Item ids are this reply's own, never the model's call ids,
 * so a model reusing an id cannot overwrite an earlier step. A sub-agent's steps carry its id as their parent.
 */
export class ReplyActivity {
  private count = 0;
  private thinkingId: string | undefined;
  private textId: string | undefined;
  private goalId: string | undefined;
  constructor(private readonly emit: ActivitySink, private readonly parent?: string) {}

  readonly decisions: ActivitySink = event => this.emit(event.op === "add" && this.parent
    ? { op: "add", item: { ...event.item, parent: this.parent } } : event);

  private next() { return (this.parent ? this.parent + "." : "a") + ++this.count; }
  private add(item: Omit<ActivityItem, "id" | "startedAt" | "parent">) {
    const id = this.next();
    this.emit({ op: "add", item: { ...item, id, startedAt: Date.now(), ...(this.parent && { parent: this.parent }) } });
    return id;
  }

  thinking(delta: string) {
    if (!delta) return;
    if (this.textId) this.settle();
    if (this.thinkingId) this.emit({ op: "append", id: this.thinkingId, text: delta });
    else this.thinkingId = this.add({ type: "thinking", status: "running", text: delta });
  }

  text(delta: string) {
    if (!delta) return;
    if (this.thinkingId) this.endThinking();
    if (this.textId) this.emit({ op: "append", id: this.textId, text: delta });
    else this.textId = this.add({ type: "text", status: "running", text: delta });
  }

  thinkingState(active: boolean) {
    if (!active) this.endThinking();
    else if (!this.thinkingId) {
      if (this.textId) this.settle();
      this.thinkingId = this.add({ type: "thinking", status: "running" });
    }
  }

  private endThinking(failed = false) {
    if (!this.thinkingId) return;
    this.emit({ op: "update", id: this.thinkingId, patch: { status: failed ? "failed" : "done", endedAt: Date.now() } });
    this.thinkingId = undefined;
  }

  /** Ends the round's thinking and text, so the next round starts new ones. */
  settle(failed = false) {
    this.endThinking(failed);
    if (this.textId) this.emit({ op: "update", id: this.textId, patch: { status: failed ? "failed" : "done", endedAt: Date.now() } });
    this.textId = undefined;
  }

  /** Marks this step's streamed text as the answer, which the chat shows on its own. */
  answered() {
    if (this.textId) this.emit({ op: "update", id: this.textId, patch: { final: true } });
    this.settle();
  }

  /** A call started. Returns its id, for finish. */
  call(name: string, args: unknown) {
    this.settle();
    return this.add({ type: "tool", status: "running", ...describeCall(name, args) });
  }

  /** A call ended. A write or edit that read its file before and after shows that change rather than its arguments. */
  finish(id: string, name: string, raw: string, change?: FileChange) {
    // Untrusted output arrives fenced for the model. The chat shows it as plain text.
    const output = raw.replace(/<\/?tool_output\b[^>]*>\n?/g, "")
      .replace(/^Outside data from [^\n]+\n/, "").trim();
    const failed = callFailed(name, output);
    const declined = /^(?:Error: )?(?:(?:The )?user (?:declined|denied)|Permission denied|Denied\b)/i.test(output);
    let result = output, target: string | undefined;
    if (!failed && name === "use_skill") {
      try {
        const skill = record(JSON.parse(output.slice(output.indexOf("{"))));
        if (text(skill.name)) target = "/" + text(skill.name);
        result = text(skill.text) || output;
      } catch { /* Keep the bounded original if the page is incomplete. */ }
    } else if (name === "run_tool" || name === "run_skill_script") {
      try {
        const run = record(JSON.parse(output));
        if (typeof run.exitCode === "number") result = [text(run.stdout).trimEnd(), text(run.stderr).trimEnd(),
          "Exit code " + run.exitCode + (run.truncated ? " · Output truncated" : "")].filter(Boolean).join("\n");
      } catch { /* Installation notices are plain text. */ }
    }
    const sources = name === "web_search" || name === "find_papers" || name === "web_read" ||
      (name === "use_mcp" && /"url"\s*:/.test(output)) ? sourcesIn(output) : [];
    this.emit({ op: "update", id, patch: {
      status: failed ? "failed" : "done", endedAt: Date.now(), output: clip(result, activityLimits.preview),
      ...(target && { target }), ...(declined && { outcome: "denied" }),
      ...(name === "ask_user_question" && output.startsWith("The user dismissed") && { outcome: "stopped" }),
      ...(sources.length && { sources }),
      ...(change && !failed && { diff: lineDiff(change.path, change.before, change.after) }),
    } });
  }

  /** set_goal starts a goal, replacing an open one; complete_goal closes it. */
  goal(name: string, args: unknown, output: string) {
    this.settle();
    const input = record(args);
    if (name === "set_goal") {
      // A refused objective leaves the open goal as it was.
      if (!output.startsWith("Goal set")) return;
      if (this.goalId) this.emit({ op: "update", id: this.goalId, patch: { status: "done", endedAt: Date.now() } });
      this.goalId = this.add({ type: "goal", status: "running", text: text(input.objective).trim() });
    } else if (this.goalId && output.startsWith("Goal closed")) {
      this.emit({ op: "update", id: this.goalId, patch: {
        status: input.status === "blocked" ? "failed" : "done", endedAt: Date.now(), output: clip(text(input.summary), activityLimits.preview),
      } });
      this.goalId = undefined;
    }
  }

  /** A sub-agent started: its own activity, whose steps appear under it. */
  agent(task: string) {
    this.settle();
    const id = this.add({ type: "agent", status: "running", title: "Sub-agent", text: clip(task, activityLimits.preview) });
    return { id, steps: new ReplyActivity(this.emit, id) };
  }

  endAgent(id: string, report: string | undefined, failed: boolean) {
    this.emit({ op: "update", id, patch: { status: failed ? "failed" : "done", endedAt: Date.now(),
      ...(report && { output: clip(report, activityLimits.preview) }) } });
  }
}
