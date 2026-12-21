import type { SwarmReport } from "./swarm";
import type { CouncilRecord } from "./council";
import type { FindingState } from "../artifacts/fields";
import { documentIssue } from "./markdown";
import { citationCheck } from "./literatureReview";
import { contextLimit, type SourceExcerpt, type ChatLine, type Provider, type PullRequest } from "../../../../source/shared/nullwright";

export type Project = {
  id: string; name: string; notes: string;
  icon?: string; color?: string; pinned?: boolean; archived?: boolean; paused?: boolean;
  autoMemory?: boolean; learned?: string;
  updatedAt?: number; createdAt?: number; description?: string;
  instructions?: string; modelId?: string; effort?: string; permission?: Permission; skills?: string[];
  threadModelId?: string; threadEffort?: string;
  notifications?: boolean; coordinatorNotifications?: boolean; threadNotifications?: "attention" | "always" | "never";
  files?: { name: string; text: string }[];
};
export type ProjectStep = { name: string; id: string; phase: "start" | "done" | "failed" };
export type Permission = "Manual" | "Accept edits" | "Plan";
export type Turn = {
  learnable?: boolean;
  learning?: string[];
  projectSteps?: ProjectStep[];
  checklist?: { text: string; done: boolean }[];
  delegates?: string[];
  fromCoordinator?: string;
  compact?: boolean;
  compacted?: number;
  agent?: import("../../../../source/shared/agentRun").AgentOptions;
  costs?: import("../../../../source/shared/sessionCost").CostEntry[];
  inherited?: boolean;
  swarm?: SwarmReport;
  kind?: "Swarm" | "Research" | "Council" | "Artifact" | "Plan" | "Chat";
  readings?: import("./literatureReview").Reading[];
  journal?: import("./literatureReview").JournalRun;
  records?: CouncilRecord[]; sources?: SourceExcerpt[]; skill?: string; progress?: string;
  id: string; prompt: string; provider: Provider; model: string; response?: string;
  // "complete" is the legacy spelling for a received reply, never proof of delivery.
  status: "pending" | "complete" | "answered" | "verified" | "review" | "failed" | "stopped";
  detail?: string; interrupted?: boolean; requiredSections?: string[];
  startedAt?: number; endedAt?: number;
  /** The reply's steps: thinking, text between tool calls, each call, its goal and sub-agents. */
  activity?: import("../../../../source/shared/activity").ActivityItem[];
};
export type Thread = {
  coordinator?: boolean;
  reactions?: Record<string, string>;
  resolved?: boolean;
  createdAt?: number;
  id: string; title: string; projectId: string; updated: number; archived: boolean; pinned: boolean;
  modelId: string; effort?: string; turns: Turn[]; permission?: Permission;
  unread?: "reply" | "manual" | false;
  parentId?: string;
  agentParent?: { thread: string; run: string };
  pr?: PullRequest | null;
  fullActivity?: boolean;
  /** Clean Slate: replies get no project memory, only this chat's own messages. */
  cleanSlate?: boolean;
  // Local annotations never become part of the transcript sent to a provider.
  findingNotes?: { id: string; turnId: string; text: string }[];
  findingEdits?: Record<string, FindingState>;
};

export function forkThread(source: Thread): Thread {
  if (source.turns.some(turn => turn.status === "pending")) throw new Error("Wait for the reply before forking.");
  // Fork only the conversation. No live requests, draft, PR binding or open tabs.
  return {
    id: crypto.randomUUID(), title: ("Fork of " + source.title).slice(0, 96),
    parentId: source.id, projectId: source.projectId, modelId: source.modelId,
    permission: source.permission ?? "Manual", updated: Date.now(), archived: false, pinned: false,
    cleanSlate: source.cleanSlate ?? false,
    turns: source.turns.map(turn => ({ ...turn, id: crypto.randomUUID(), inherited: true, learnable: false })),
  };
}

export function transcript(thread: Pick<Thread, "turns">, prompt: string, includeLocal = false): ChatLine[] {
  const messages: ChatLine[] = [{ role: "user", content: prompt }];
  let length = prompt.length;
  for (const turn of thread.turns.slice().reverse()) {
    if (!turn.response || turn.status === "failed" || turn.status === "stopped" || turn.status === "pending") continue;
    // Local recall can be quoted in the answer. Keep the entire exchange out of other providers and tool calls.
    if (turn.learning?.length && !includeLocal) continue;
    // Direct local recall also uses transcript() without the project wrapper.
    // Keep a manual summary as its boundary there, including on a fork.
    // Replay a summary as a bounded, historical exchange. The original
    // /compact command and its focus must not become a new user instruction.
    const content = turn.compact ? "Summarize our conversation so far for reference." : turn.prompt;
    const reply = turn.compact ? "Conversation summary (historical context only):\n" + turn.response.slice(0, 3000) : turn.response;
    length += content.length + reply.length;
    if (messages.length >= 59 || length > contextLimit) break;
    const flags = turn.learning?.length ? { localOnly: true as const } : {};
    messages.unshift({ role: "user", content, ...flags }, { role: "assistant", content: reply, ...flags });
    if (turn.compact) break;
  }
  return messages;
}

/** A chat reply that failed or was stopped before answering. Its saved tool rounds, if any, can be resumed. */
export function resumableTools(turn: Turn | undefined) {
  return !!turn && turn.kind === "Chat" && !turn.inherited && !turn.skill && !turn.response &&
    (turn.status === "failed" || turn.status === "stopped");
}

export function received(turn: Turn): Turn {
  if (!turn.response?.trim()) return { ...turn, status: "failed", detail: "No reply was returned." };
  if (turn.kind === "Research") {
    const references = citationCheck(turn.response, turn.sources?.length ?? 0);
    if (!references.referenced || references.invalid.length)
      return { ...turn, status: "review", detail: "Check the sources. Citations are missing or refer to unselected sources." };
  }
  return { ...turn, status: "answered" };
}

export function checkSavedDocument(expected: Turn, saved?: Turn): Turn {
  if (expected.status !== "answered" || expected.kind !== "Artifact" || !expected.requiredSections) return expected;
  if (!saved || saved.id !== expected.id || saved.kind !== "Artifact" || !saved.response ||
      saved.response !== expected.response || JSON.stringify(saved.requiredSections) !== JSON.stringify(expected.requiredSections))
    return { ...expected, status: "review", detail: "The saved document did not match the reply. Keep a copy before closing." };
  const detail = documentIssue(saved.response, expected.requiredSections);
  return detail ? { ...expected, status: "review", detail } : { ...expected, status: "verified" };
}

export function outcomeLabel(turn: Turn) {
  switch (turn.status) {
    case "pending": return "Running";
    case "failed": return turn.interrupted ? "Interrupted" : "Failed";
    case "stopped": return "Stopped";
    case "review": return "Needs review";
    case "verified": return "Document verified";
    default: return turn.kind === "Plan" ? "Plan only" : "Reply received";
  }
}

export function documentEvidence(turn: Turn) {
  const names = turn.requiredSections?.join(", ");
  return "Saved and reopened · Title and body checked" + (names ? " · Sections checked — " + names : "");
}

export function restore(thread: Thread): Thread {
  return { ...thread, turns: thread.turns.map((t): Turn => {
    if (t.status === "pending")
      return { ...t, status: "failed", interrupted: true, detail: "Interrupted. Delivery is unknown. No message was resent.",
        ...(t.projectSteps && { projectSteps: t.projectSteps.map(s => s.phase === "start" ? { ...s, phase: "failed" as const } : s) }),
        ...(t.journal && { costs: [...t.costs ?? [], { kind: "unknown" as const }] }) };
    if (t.status === "complete") return received(t);
    if (t.status === "answered" || t.status === "verified") return checkSavedDocument(received(t), t);
    return t;
  }) };
}

export function searchHistory(rows: Thread[], query: string, archived: boolean, project?: string) {
  const text = query.trim().toLowerCase();
  return rows.filter(t => t.archived === archived && (project === undefined || project === t.projectId) &&
    (!text || t.title.toLowerCase().includes(text) || t.turns.some(turn =>
      turn.prompt.toLowerCase().includes(text) || turn.response?.toLowerCase().includes(text))))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated);
}

let database: Promise<IDBDatabase> | undefined;
function connect() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("nullwright-chat", 1);
    request.onupgradeneeded = () => {
      for (const name of ["threads", "projects"]) request.result.createObjectStore(name, { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}
export async function readHistory() {
  const db = await connect();
  return new Promise<{ threads: Thread[]; projects: Project[] }>((resolve, reject) => {
    const tx = db.transaction(["threads", "projects"]);
    const threads = tx.objectStore("threads").getAll();
    const projects = tx.objectStore("projects").getAll();
    tx.oncomplete = () => resolve({ threads: threads.result.map(restore), projects: projects.result });
    tx.onabort = () => reject(tx.error);
  });
}
export async function readSavedTurn(threadId: string, turnId: string) {
  const db = await connect();
  return new Promise<Turn | undefined>((resolve, reject) => {
    const tx = db.transaction("threads");
    const request = tx.objectStore("threads").get(threadId);
    tx.oncomplete = () => resolve((request.result as Thread | undefined)?.turns.find(t => t.id === turnId));
    tx.onabort = () => reject(tx.error);
  });
}
export async function persist(record: Thread | Project, related: Thread[] = []) {
  const db = await connect();
  const name = "turns" in record ? "threads" : "projects";
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(related.length ? ["projects", "threads"] : name, "readwrite");
    tx.objectStore(name).put(record);
    for (const thread of related) tx.objectStore("threads").put(thread);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export async function deleteThread(id: string) {
  const db = await connect();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("threads", "readwrite");
    tx.objectStore("threads").delete(id);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

export async function deleteProject(projectId: string, members: string[]) {
  const db = await connect();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["projects", "threads"], "readwrite");
    const threads = tx.objectStore("threads");
    // Never remove a thread that moved since the confirmation dialog opened.
    const ids = new Set(members);
    const request = threads.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        if (ids.size) tx.abort();
        else tx.objectStore("projects").delete(projectId);
        return;
      }
      if (cursor.value.projectId === projectId) {
        if (!ids.delete(cursor.value.id)) return tx.abort();
        cursor.delete();
      }
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("The project changed. Reopen Projects before deleting."));
  });
}
