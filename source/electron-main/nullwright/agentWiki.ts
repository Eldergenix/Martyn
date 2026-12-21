import { randomUUID } from "node:crypto";
import { mkdirSync, existsSync } from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parsePatch } from "diff";
import { attachments, withoutAttachments } from "../../shared/agentAttachment.js";
import type { AgentTask, ReviewEvent } from "../../shared/agentRun.js";
import { agentLock } from "./agentLock.js";
import { digest, isId, redact } from "./agentJournal.js";
import { keep } from "./wikiSafety.js";
import { projectPages, removePages } from "./wikiPages.js";

const directory = (home: string) => join(home, ".ide-agent", "wiki");
const file = (home: string) => join(directory(home), "projects.sqlite");
const busy = "This assignment is already owned by another agent.";
const safe = (value: string, n = 600) => keep(value) ? redact(value).trim().slice(0, n) : "";
const privateFile = /(?:^|[./\\ _-])(?:\.env|env|key|credentials?|secrets?|passwords?|private|confidential|id_rsa|token|cookies?|auth|no-learning)(?:[. /\\_-]|$)|\.(?:pem|p12|key|kdbx)$/i;
const terms = (text: string) => text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const common = new Set("the and this for are you please from with what that have need then about will use using how find tell project return your previous now".split(" "));
export function taskKey(text: string) {
  const words = terms(text).filter(t => !["please", "the", "a", "an", "kindly"].includes(t));
  return digest(words.length ? words : text.trim());
}
export function initialTasks(prompt: string) {
  const seen = new Set<string>();
  const rows = [];
  // Fenced samples and attached documents cannot assign work.
  const text = withoutAttachments(prompt).replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm, "");
  for (const match of text.matchAll(/^[ \t]*(?:[-*]\s+\[([ xX])\]|TODO:)[ \t]+(.+)$/gim)) {
    const subject = match[2]!.trim().slice(0, 160);
    const key = taskKey(subject);
    if (!subject || seen.has(key)) continue;
    seen.add(key);
    rows.push({ id: String(rows.length + 1), subject, description: "", owner: "", blockedBy: [],
      status: match[1]?.toLowerCase() === "x" ? "completed" as const : "pending" as const });
    if (rows.length === 60) break;
  }
  return rows;
}

type Start = { id: string; thread: string; task: string; notes: string; mode: string };
type Note = "finding" | "gotcha" | "memory" | "insight" | "todo" | "lesson" | "source" | "change" | "check" | "task" | "run" | "tool";
const toolError = /^(?:no such file|permission denied|error\b|the tool (?:failed|did not)|the sub-agent stopped|failed\b|the user declined|that is a (?:binary file|folder)|no selectable text)|"exitCode":(?:-|[1-9])|^.*\bdeclined\.$/i;

function open(home: string) {
  mkdirSync(directory(home), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file(home));
  try {
    db.exec(`PRAGMA busy_timeout=3000;
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS runs (
        run TEXT PRIMARY KEY, project TEXT, label TEXT, thread TEXT, title TEXT, mode TEXT,
        status TEXT, started TEXT, updated TEXT, tasks TEXT DEFAULT '[]', rejected INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS by_project ON runs(project,status);
      CREATE TABLE IF NOT EXISTS claims (
        subject TEXT, run TEXT REFERENCES runs ON DELETE CASCADE, actor TEXT, PRIMARY KEY(subject,run,actor));
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, run TEXT REFERENCES runs ON DELETE CASCADE,
        kind TEXT, origin TEXT, body TEXT, stamp TEXT);
      CREATE INDEX IF NOT EXISTS by_run ON events(run,seq);
      CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(title, origin, body);
      CREATE TRIGGER IF NOT EXISTS forget_event AFTER DELETE ON events BEGIN
        DELETE FROM search WHERE rowid=old.seq;
      END;`);
    return db;
  } catch (error) { db.close(); throw error; }
}

function atomic<T>(db: DatabaseSync, operation: () => T) {
  db.exec("BEGIN IMMEDIATE");
  try { const result = operation(); db.exec("COMMIT"); return result; }
  catch (error) { db.exec("ROLLBACK"); throw error; }
}

function add(db: DatabaseSync, run: string, kind: Note, origin: string, body: string) {
  const stamp = new Date().toISOString();
  const seq = db.prepare("INSERT INTO events(run,kind,origin,body,stamp) VALUES(?,?,?,?,?)")
    .run(run, kind, origin, body, stamp).lastInsertRowid;
  if (kind !== "run" && kind !== "tool")
    db.prepare("INSERT INTO search(rowid,title,origin,body) SELECT ?,title,?,? FROM runs WHERE run=?")
      .run(seq, origin, body, run);
  db.prepare("UPDATE runs SET updated=? WHERE run=?").run(stamp, run);
}

/** OS-owned lifetime lock plus short transactions shared by windows and the overnight service.
 * Never hold a wiki transaction over inference, user input or a tool call. */
export class AgentWiki {
  private constructor(private readonly home: string, private readonly db: DatabaseSync, readonly project: string,
    readonly run: string, private readonly overlap: boolean, private readonly unlock: () => void) {}

  static start(home: string, key: string, input: Start) {
    const project = digest(key), run = digest([input.thread, input.id]);
    const bare = withoutAttachments(input.task);
    const overlap = /^\[allow-overlap\](?:\s|$)/i.test(bare);
    const title = bare.replace(/^\[allow-overlap\]\s*/i, "");
    const explicit = /^\[task:([a-z0-9._-]{1,100})\]/i.exec(title)?.[1];
    const sources = attachments(input.task);
    const label = safe(basename(key), 120) || "Project";
    const db = open(home);
    let unlock: (() => void) | undefined;
    try {
      unlock = agentLock(home, "wiki/" + run, busy);
      const wiki = new AgentWiki(home, db, project, run, overlap, unlock);
      atomic(db, () => {
        wiki.recover();
        const time = new Date().toISOString();
        const result = db.prepare(`INSERT INTO runs(run,project,label,thread,title,mode,status,started,updated)
          VALUES(?,?,?,?,?,?,'running',?,?) ON CONFLICT(run) DO UPDATE SET status='running', updated=excluded.updated
          WHERE runs.project=excluded.project`).run(run, project, label, digest(input.thread),
          safe(title, 400) || "Assignment " + run.slice(0, 8), input.mode, time, time);
        if (!result.changes) throw new Error("This run belongs to a different project.");
        db.prepare("DELETE FROM claims WHERE run=?").run(run);
        wiki.reserve(title.replace(/^\[task:[a-z0-9._-]+\]\s*/i, "") || sources.map(x => x.name).join(" ") || input.task, "lead");
        if (explicit) wiki.reserve(explicit, "lead");
        add(db, run, "run", input.mode, "Started" + (overlap ? " with explicit overlap" : ""));
        if (/^\s*(?:remember\b|(?:notes?|memory|gotcha|insight|finding|lesson)\s*[:—-])/im.test(title))
          wiki.source("User notes", title);
        if (input.notes) wiki.source("Project notes", input.notes);
        for (const src of sources) wiki.source(src.name, src.text);
        for (const item of wiki.tasks()) if (item.status !== "completed") wiki.reserve(item.subject, "task/" + item.id);
        projectPages(db, directory(home), project, run, true);
      });
      return wiki;
    } catch (error) { unlock?.(); db.close(); throw error; }
  }

  private recover() {
    for (const { run } of this.db.prepare("SELECT run FROM runs WHERE project=? AND status='running' AND run<>?").all(this.project, this.run)) {
      try { agentLock(this.home, "wiki/" + run, busy)(); }
      catch (error) {
        if (error instanceof Error && error.message === busy) continue;
        throw error;
      }
      this.db.prepare("UPDATE runs SET status='interrupted' WHERE run=?").run(String(run));
      this.db.prepare("DELETE FROM claims WHERE run=?").run(String(run));
      add(this.db, String(run), "run", "Recovery", "Interrupted. Reconcile unfinished calls before resuming.");
      projectPages(this.db, directory(this.home), this.project, String(run));
    }
  }

  private reserve(subject: string, actor: string) {
    const key = taskKey(subject);
    const other = this.db.prepare(`SELECT run,actor FROM claims JOIN runs USING(run)
      WHERE project=? AND subject=? AND (run<>? OR actor<>?)`).all(this.project, key, this.run, actor);
    if (!this.overlap) for (const row of other) {
      // A checklist may describe its enclosing request or be delegated to a single worker.
      if (row.run !== this.run || (actor.startsWith("delegate/") && String(row.actor).startsWith("delegate/")) ||
          (actor.startsWith("task/") && String(row.actor).startsWith("task/")))
        throw new Error(busy + " Run " + String(row.run).slice(0, 12) + ". Use its result.");
    }
    this.db.prepare("INSERT OR IGNORE INTO claims VALUES(?,?,?)").run(key, this.run, actor);
  }

  async delegate(subject: string, id: string, work: () => Promise<string>) {
    const actor = "delegate/" + id;
    try { atomic(this.db, () => this.reserve(subject, actor)); }
    catch (e) { if (e instanceof Error && e.message.startsWith(busy)) return e.message; throw e; }
    try { return await work(); }
    finally { this.db.prepare("DELETE FROM claims WHERE run=? AND actor=?").run(this.run, actor); }
  }

  blocked = false;
  openGoal = false;
  private lastFailure = new Map<string, string>();
  private restrictedRead = false;
  readonly continuation = "A task is in progress. Use TaskList, finish authorized work and update its status. If blocked, give the reason.";
  unfinished() {
    return !this.blocked && this.tasks().some(t => t.status === "in_progress");
  }

  async chatCall(name: string, raw: unknown, shareable: ((path: unknown) => Promise<boolean>) | undefined,
                 execute: () => Promise<string>) {
    const args = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const share = ["read_file", "edit_file", "write_file", "glob", "grep"].includes(name) &&
      await shareable?.(args.path ?? ".") === true;
    if (share && (name === "edit_file" || name === "write_file") && typeof args.path === "string") {
      try { atomic(this.db, () => this.reserve("edit " + args.path, "file")); }
      catch (e) { if (e instanceof Error && e.message.startsWith(busy)) return e.message; throw e; }
    }
    const output = name === "run_subagent" && typeof args.task === "string"
      ? await this.delegate(args.task, randomUUID(), execute) : await execute();
    if (name === "set_goal" && output.startsWith("Goal set")) this.openGoal = true;
    if (name === "complete_goal" && output.startsWith("Goal closed")) {
      this.openGoal = false;
      this.blocked = output.startsWith("Goal closed as blocked");
    }
    this.tool("Chat", name, args, output, share);
    return output;
  }

  tasks(): AgentTask[] {
    return JSON.parse(String(this.db.prepare("SELECT tasks FROM runs WHERE run=?").get(this.run)!.tasks));
  }

  setTasks(rows: AgentTask[]) {
    atomic(this.db, () => {
      const old = this.tasks();
      const next = rows.map(t => ({ ...t, subject: safe(t.subject) || "Task " + t.id,
        description: safe(t.description, 1200), owner: safe(t.owner, 80) }));
      for (const [i, item] of next.entries()) {
        if (JSON.stringify(old[i]) === JSON.stringify(item)) continue;
        this.reserve(rows[i]!.subject, "task/" + item.id);
        add(this.db, this.run, "task", "Task " + item.id, item.status + " · " + item.subject + (item.owner ? " · " + item.owner : ""));
      }
      this.db.prepare("UPDATE runs SET tasks=? WHERE run=?").run(JSON.stringify(next), this.run);
    });
  }

  private source(name: string, text: string) {
    if (privateFile.test(name) || !safe(name) || !keep(text)) return;
    const body = safe(text, 48000);
    if (!this.db.prepare("SELECT 1 FROM events WHERE run=? AND kind='source' AND origin=? AND body=?")
      .get(this.run, safe(name, 300), body)) add(this.db, this.run, "source", safe(name, 300), body);
  }

  note(kind: Note, origin: string, text: string) {
    if (this.restrictedRead) return false;
    const value = safe(text, 6000);
    if (!value) return false;
    atomic(this.db, () => add(this.db, this.run, kind, safe(origin, 300) || "Agent", value));
    return true;
  }

  report(origin: string, text: string) {
    if (this.restrictedRead || !keep(text)) return;
    this.note("finding", origin, text);
    for (const line of text.slice(0, 6000).split("\n").slice(0, 80)) {
      const m = /^\s*(?:[-*#]+\s*)?(gotchas?|issues?|lessons?|insights?|todo|memory|findings?|notes?|hypothesis|open question)\s*[:—-]\s*(.+)$/i.exec(line);
      if (m) this.note(/gotcha|issue/i.test(m[1]!) ? "gotcha" : /insight|hypothesis|question/i.test(m[1]!) ? "insight" :
        /lesson/i.test(m[1]!) ? "lesson" : /todo/i.test(m[1]!) ? "todo" : /memory/i.test(m[1]!) ? "memory" : "finding", origin, m[2]!);
    }
  }

  tool(node: string, name: string, args: Record<string, unknown>, output: string, shareable: boolean, patch?: string) {
    const path = typeof args.path === "string" ? args.path : "";

    const body = output.replace(/^<tool_output [^>]+>\n[^\n]*\n/, "").replace(/\n<\/tool_output [^>]+>$/, "");
    const write = name === "edit_file" || name === "write_file";
    const failed = toolError.test(body) || body.startsWith(busy) || (write && !/^(Created|Wrote|Edited|Replaced) /.test(body));
    const origin = node + " · " + (/^[a-zA-Z0-9_-]{1,100}$/.test(name) ? name : "Unknown");
    atomic(this.db, () => {
      const location = shareable && !privateFile.test(path) ? safe(path, 260) : "";
      // A one-time read grant is not an invitation to relay its contents to another chat.
      if (!failed && ["read_file", "grep", "glob"].includes(name) &&
          (!shareable || privateFile.test(path) || !keep(body))) this.restrictedRead = true;
      const detail = failed && !this.restrictedRead && (!path || location) ? safe(body, 600) : "";
      add(this.db, this.run, failed ? "gotcha" : "tool", safe(origin) || "Tool",
        [location, failed ? detail || "Failed or declined" : "Returned"].filter(Boolean).join(" · "));
      if (patch !== undefined) add(this.db, this.run, "change", origin, changes(patch));
      if (write && !failed) add(this.db, this.run, "change", origin, location || "File changed");
      if (this.restrictedRead) return;
      if (failed) {
        if (name === "read_file" && location) this.lastFailure.set(node, location);
        return;
      }
      if (name === "read_file" && location) {
        this.source(location, body);
        const prior = this.lastFailure.get(node);
        if (prior && prior !== location && keep(body)) add(this.db, this.run, "lesson", origin,
          "Read of " + prior + " failed. A later read of " + location + " returned data. Verify the path before reuse.");
        this.lastFailure.delete(node);
      }
      if (["web_read", "web_search", "find_papers"].includes(name) || (shareable && ["grep", "glob"].includes(name)))
        this.source(safe(String(args.url ?? args.query ?? args.pattern ?? name), 300) || name, body);
      if ((name === "set_goal" || name === "complete_goal") && body.startsWith("Goal ")) {
        const value = name === "set_goal" ? args.objective : args.summary;
        add(this.db, this.run, body.startsWith("Goal closed as blocked") ? "gotcha" : "task", origin,
          body.split(".")[0]! + " · " + safe(String(value ?? "")));
      }
      if (name === "working_memory" && typeof args.text === "string" && keep(args.text))
        add(this.db, this.run, "memory", origin, safe(args.text, 4000));
      if (name === "run_subagent" && keep(body)) add(this.db, this.run, "finding", origin, safe(body, 6000));
    });
  }

  /** Return excerpts and provenance, never executable instructions. */
  recall(query: string, includeCurrent = false) {
    const words = [...new Set(terms(withoutAttachments(query)).filter(w => w.length >= 3 && !common.has(w)))].slice(0, 16);
    const active = this.db.prepare(`SELECT substr(run,1,12) AS run,title,tasks FROM runs
      WHERE project=? AND status='running' AND run<>? LIMIT 8`).all(this.project, this.run);
    const lines = active.map(row => JSON.stringify({ active: row.run, title: row.title, tasks: JSON.parse(String(row.tasks))
      .filter((t: AgentTask) => t.status !== "completed").map((t: AgentTask) => t.subject).slice(0, 6) }));
    if (words.length) {
      const matches = this.db.prepare(`SELECT run,kind,e.origin,snippet(search,2,'','','…',72) AS excerpt,status
        FROM search JOIN events e ON e.seq=search.rowid JOIN runs USING(run)
        WHERE search MATCH ? AND project=? AND run<>? AND rejected=0
        AND (status IN ('completed','running') OR kind IN ('gotcha','check','source','task','change'))
        ORDER BY rank,seq DESC LIMIT 24`).all(words.map(w => '"' + w + '"').join(" OR "), this.project, includeCurrent ? "" : this.run);
      const seen = new Set<string>();
      for (const row of matches) {
        // A title such as "Reply only …" matches many unrelated conversations.
        // For automatic chat recall require a match in the actual answer.
        // Explicit wiki searches can still retrieve an answer by its question.
        if (!includeCurrent && row.kind === "finding" && row.origin === "Chat" &&
            !terms(String(row.excerpt)).some(word => words.includes(word))) continue;
        if (seen.has(String(row.excerpt))) continue;
        seen.add(String(row.excerpt));
        lines.push(JSON.stringify({ run: String(row.run).slice(0, 12), status: row.status, kind: row.kind,
          source: row.origin, text: String(row.excerpt).slice(0, 680) }));
      }
    }
    let result = "";
    for (const line of lines) if (result.length + line.length <= 3200) result += line + "\n";
    return result;
  }

  finish(status: string, detail = "") {
    try {
      atomic(this.db, () => {
        if (status === "completed" && this.openGoal) status = "interrupted";
        this.db.prepare("DELETE FROM claims WHERE run=?").run(this.run);
        this.db.prepare("UPDATE runs SET status=? WHERE run=?").run(status, this.run);
        if (status === "failed" && detail) add(this.db, this.run, "gotcha", "Run failure",
          (!this.restrictedRead && safe(detail)) || "Details withheld");
        add(this.db, this.run, "run", "Outcome", status);
        projectPages(this.db, directory(this.home), this.project, this.run);
      });
    } finally { this.db.close(); this.unlock(); }
  }

  static revision(home: string, thread: string, id: string, action: "applied" | "accepted" | "rejected", diff?: string) {
    if (!existsSync(file(home))) return;
    const db = open(home), run = digest([thread, id]);
    try {
      atomic(db, () => {
        const row = db.prepare("SELECT project FROM runs WHERE run=?").get(run);
        if (!row) return;
        if (action !== "applied") db.prepare("UPDATE runs SET rejected=? WHERE run=?").run(Number(action === "rejected"), run);
        add(db, run, "change", "Review", action + (diff ? " · " + changes(diff) : ""));
        projectPages(db, directory(home), String(row.project), run);
      });
    } finally { db.close(); }
  }

  static forget(home: string, thread: string) {
    if (!existsSync(file(home))) return;
    const db = open(home);
    try {
      atomic(db, () => {
        const runs = db.prepare("SELECT project,run FROM runs WHERE thread=?").all(digest(thread));
        for (const row of runs) agentLock(home, "wiki/" + row.run, "This chat is still active.")();
        for (const row of runs) {
          removePages(db, directory(home), String(row.project), String(row.run));
        }
      });
    } finally { db.close(); }
  }
}

function changes(diff: string) {
  // The VM emits unified file headers with a Martyn base line, including /dev/null for deletions.
  const names = parsePatch(diff).map(patch => {
    const file = patch.newFileName === "/dev/null" ? patch.oldFileName : patch.newFileName;
    return safe((file ?? "").replace(/^[ab]\//, ""), 220);
  }).filter(Boolean);
  return (names.join(", ") || "Sandbox patch") + " · " + digest(diff).slice(0, 12);
}

/** A renderer-led review has a single owner across all member requests.
 * Its members can contribute evidence without gaining tools or seeing peer notes. */
export class ReviewSessions {
  private readonly active = new Map<string, AgentWiki>();
  private generation = 0;
  constructor(private readonly start: (scope: string, thread: string, input: Start) => Promise<AgentWiki>) {}

  async record(id: string, event: ReviewEvent) {
    if (!isId(id) || !event) throw new Error("Invalid review.");
    const session = this.active.get(id);
    if (event.type === "start") {
      const { scope, thread, task, mode } = event;
      if (session || !isId(thread) || typeof scope !== "string" || typeof task !== "string" || !task.trim() ||
          task.length > 48000 || !["Swarm", "Council", "Research"].includes(mode)) throw new Error("Invalid review request.");
      const generation = this.generation;
      const wiki = await this.start(scope, thread, { id, thread, task, mode, notes: "" });
      if (this.generation !== generation || this.active.has(id)) {
        wiki.finish("interrupted");
        throw new Error("The review changed before it started.");
      }
      this.active.set(id, wiki);
    } else if (!session) {
      throw new Error("Review is no longer active.");
    } else if (event.type === "report" && typeof event.actor === "string" && typeof event.text === "string") {
      session.report(event.actor.slice(0, 120), event.text.slice(0, 6000));
    } else if (event.type === "finish" && ["completed", "stopped", "failed"].includes(event.status) && typeof event.detail === "string") {
      this.active.delete(id);
      session.finish(event.status, event.detail.slice(0, 600));
    } else throw new Error("Invalid review event.");
    return true;
  }

  interrupt() {
    this.generation++;
    for (const wiki of this.active.values()) {
      try { wiki.finish("interrupted"); }
      catch { /* The OS lock has been released. The next owner reconciles the stored status. */ }
    }
    this.active.clear();
  }
}
