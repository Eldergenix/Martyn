import { useEffect, useRef, useState } from "react";
import { chatProviders, summaryLimit, type Model, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { runSwarm } from "./swarm";
import { reviewPapers } from "./literatureReview";
import { runCouncil } from "./council";
import { modelEffort } from "../models/selection";
import { type RequestOptions, requestText } from "./requests";
import { message } from "../reports";
import { checkSavedDocument, persist, readHistory, readSavedTurn, received, transcript, type Project, type Thread, type Turn } from "./history";

const lastChat = "nullwright:last-conversation";
const draftIdKey = (project: string) => "nullwright:unsent:" + project;

export type Chats = ReturnType<typeof useChats>;

export function useChats(bridge: NullwrightBridge) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [ready, setReady] = useState(false);
  const [issue, setIssue] = useState("");
  const [currentId, setCurrentId] = useState("");
  const [newPermission, setNewPermission] = useState<import("./history").Permission>("Manual");
  const [projectId, setProjectId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const records = useRef(new Map<string, Thread>());
  const swarms = useRef(new Map<string, AbortController>());
  const stopping = useRef(new Set<string>());
  const thread = threads.find(t => t.id === currentId);
  const project = projects.find(p => p.id === projectId);
  const draftKey = thread?.id || "new";
  const draft = drafts[draftKey] ?? "";

  useEffect(() => {
    let alive = true;
    readHistory().then(rows => {
      if (!alive) return;
      records.current = new Map(rows.threads.map(t => [t.id, t]));
      const last = localStorage.getItem(lastChat) || "";
      const group = last.startsWith("new:") ? last.slice(4) : "";
      open(records.current.get(last), rows.projects.some(p => p.id === group) ? group : "");
      setThreads(rows.threads); setProjects(rows.projects); setReady(true);
    }).catch(() => setIssue("Cannot open local chat history. Check storage before sending."));
    return () => { alive = false; };
  }, []);

  function changeDraft(value: string) { setDrafts(old => ({ ...old, [draftKey]: value })); }
  function open(target?: Thread, group = "", keepPermission = false) {
    // Reserve the future thread ID for an unsent chat. Its tabs keep the
    // same keys when the first message is saved, without a placeholder thread.
    const key = draftIdKey(group);
    const reserved = localStorage.getItem(key);
    const id = target?.id ?? (reserved && !records.current.has(reserved) ? reserved : crypto.randomUUID());
    try {
      if (!target) localStorage.setItem(key, id);
      localStorage.setItem(lastChat, target?.id ?? "new:" + group);
    } catch { setIssue("Couldn't remember the active chat on this device."); }
    setCurrentId(id);
    if (!target && !keepPermission) setNewPermission("Manual");
    setProjectId(target?.projectId ?? group);
  }

  function publish(record: Thread) {
    records.current.set(record.id, record);
    setThreads(Array.from(records.current.values()));
  }
  function save(record: Thread) {
    publish(record);
    return persist(record);
  }
  function update(id: string, patch: Partial<Pick<Thread, "archived" | "title" | "pinned" | "modelId" | "projectId" | "permission">>) {
    const current = records.current.get(id);
    if (!current) return;
    if (id === currentId && patch.projectId !== undefined) setProjectId(patch.projectId);
    void save({ ...current, ...patch }).catch(() => setIssue("Chat changes could not be saved on this device."));
  }
  async function saveProject(value: Project) {
    await persist(value);
    setProjects(old => [...old.filter(p => p.id !== value.id), value].sort((a, b) => a.name.localeCompare(b.name)));
  }
  function chooseProject(id: string) {
    if (thread) update(thread.id, { projectId: id });
    else open(undefined, id, true);
  }
  async function finish(id: string, turnId: string, patch: Partial<Turn>) {
    const current = records.current.get(id);
    const pending = current?.turns.find(t => t.id === turnId);
    if (!current || pending?.status !== "pending") return;
    let result: Turn = { ...pending, ...patch, endedAt: Date.now() };
    if (result.status === "answered") {
      result = stopping.current.has(turnId)
        ? { ...result, status: "stopped", detail: "A reply arrived after you requested a stop. Its outcome is unverified." }
        : received(result);
    }
    const turns = current.turns.map(t => t.id === turnId ? result : t);
    try {
      await save({ ...current, turns, updated: Date.now() });
      if (result.status !== "answered" || result.kind !== "Artifact") return;
      // The artifact viewer reads the saved turn. Only a separate read after commit can verify it.
      result = checkSavedDocument(result, await readSavedTurn(id, turnId));
    } catch {
      setIssue("Couldn’t confirm that the latest message was saved. Copy it before closing.");
      if (!result.response || result.status === "stopped") return;
      result = { ...result, status: "review", detail: "Storage could not be verified. Copy this reply before closing." };
    }
    const latest = records.current.get(id);
    if (latest) publish({ ...latest, turns: latest.turns.map(t => t.id === turnId ? result : t) });
  }
  async function send(model: Model, options: RequestOptions) {
    const prompt = draft.trim();
    if (!prompt || !ready) return;
    const proofreading = !chatProviders.includes(model.provider);
    if (proofreading && (prompt.length > summaryLimit || options.kind !== "Chat" || options.skill))
      throw new Error("This model can only proofread a short summary.");
    const content = proofreading ? prompt : requestText(prompt, options);
    const current: Thread = records.current.get(currentId) ?? {
      id: currentId, projectId, turns: [], updated: Date.now(), pinned: false,
      archived: false, title: prompt.replace(/\s+/g, " ").slice(0, 70), modelId: model.id,
    };
    if (current.archived || current.turns.at(-1)?.status === "pending") return;
    const turn: Turn = {
      id: crypto.randomUUID(), prompt, status: "pending", model: model.label, provider: model.provider, startedAt: Date.now(),
      ...(model.endpointState === "scaledToZero" && { progress: "Waking the Hugging Face endpoint. This can take several minutes" }),
      kind: options.kind, sources: options.sources, ...(options.skill && { skill: options.skill.name }),
      ...(options.kind === "Artifact" && { requiredSections: options.requiredSections ?? [] }),
    };
    const next = { ...current, permission: options.permission, modelId: model.id, updated: Date.now(), turns: [...current.turns, turn] };
    const pending = save(next);
    changeDraft(""); open(next);
    try {
      await pending;
    } catch {
      await finish(next.id, turn.id, { status: "failed", detail: "Couldn't save the message. It wasn't sent." });
      stopping.current.delete(turn.id);
      return;
    }
    try {
      if (stopping.current.has(turn.id)) throw new Error("Stopped before delivery.");
      if (proofreading) {
        // Keep summary-only providers on the existing copyediting route, without memory or history.
        const response = await bridge.proofread(model.id, prompt);
        if (stopping.current.has(turn.id)) throw new Error("Stopped. The provider already received the draft.");
        await finish(next.id, turn.id, { status: "answered", response });
        return;
      }
      let prepared = content;
      if (options.kind === "Research" && options.reviewPapers) {
        prepared = await reviewPapers(options.sources, content, async prompt => {
          if (stopping.current.has(turn.id)) throw new Error("Stopped before the next reading.");
          return bridge.chat(turn.id, model.id, [{ role: "user", content: prompt }], "", modelEffort(model));
        }, (readings, current) => {
          const latest = records.current.get(next.id);
          if (!latest) return;
          const progress = current ? "Reading journal record [" + current + "]" : "Writing the research brief";
          records.current.set(next.id, { ...latest, turns: latest.turns.map(t => t.id === turn.id ? { ...t, progress, readings } : t) });
          setThreads(Array.from(records.current.values()));
        });
        if (stopping.current.has(turn.id)) throw new Error("Stopped before synthesis.");
      }
      const lines = transcript(current, prepared);
      const notes = project?.notes ?? "";
      if (options.kind === "Swarm") {
        if (!options.swarm) throw new Error("Choose a sub-agent model and count.");
        const stop = new AbortController();
        swarms.current.set(turn.id, stop);
        const result = await runSwarm(model, options.swarm, lines, async (member, messages, signal) => {
          const request = crypto.randomUUID();
          const cancel = () => { void bridge.cancelChat(request).catch(() => setIssue("Couldn’t confirm a worker stopped.")); };
          signal.addEventListener("abort", cancel, { once: true });
          try { return await bridge.chat(request, member.id, messages, notes, modelEffort(member)); }
          finally { signal.removeEventListener("abort", cancel); }
        }, stop.signal, (progress, swarm) => {
          const current = records.current.get(next.id);
          if (!current) return;
          records.current.set(next.id, { ...current, turns: current.turns.map(t => t.id === turn.id ? { ...t, progress, swarm } : t) });
          setThreads(Array.from(records.current.values()));
        });
        await finish(next.id, turn.id, { status: "answered", ...result });
      } else if (options.kind === "Council") {
        const result = await runCouncil(options.council, lines, notes, async (id, messages, memory) => {
          if (stopping.current.has(turn.id)) throw new Error("Council stopped. Earlier requests may have completed.");
          const member = options.council.find(m => m.id === id)!;
          return bridge.chat(turn.id, id, messages, memory, modelEffort(member));
        }, progress => {
          const latest = records.current.get(next.id);
          if (!latest) return;
          records.current.set(next.id, { ...latest, turns: latest.turns.map(t => t.id === turn.id ? { ...t, progress } : t) });
          setThreads(Array.from(records.current.values()));
        });
        await finish(next.id, turn.id, { status: "answered", ...result });
      } else {
        const response = await bridge.chat(turn.id, model.id, lines, notes, modelEffort(model));
        await finish(next.id, turn.id, { status: "answered", response });
      }
    } catch (err) {
      await finish(next.id, turn.id, { status: stopping.current.has(turn.id) ? "stopped" : "failed", detail: message(err) });
    } finally { swarms.current.delete(turn.id); stopping.current.delete(turn.id); }
  }
  function stop(turn: Turn) {
    if (turn.status !== "pending") return;
    stopping.current.add(turn.id);
    if (!chatProviders.includes(turn.provider)) return;
    const swarm = swarms.current.get(turn.id);
    if (swarm) { swarm.abort(); return; }
    void bridge.cancelChat(turn.id).catch(() => setIssue("Couldn't confirm the stop request."));
  }
  const permission = thread ? thread.permission ?? "Manual" : newPermission;
  function setPermission(value: typeof permission) {
    if (thread) update(thread.id, { permission: value });
    else setNewPermission(value);
  }
  return { currentId, permission, setPermission, ready, issue, threads, thread, projects, project, projectId, open, update, saveProject, chooseProject, draft, changeDraft, send, stop };
}
