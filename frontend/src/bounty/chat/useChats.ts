import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { forgetThreadPanels } from "../usePanelTabs";
import { learningModel } from "../../../../source/shared/learning";
import { completedTask, importHistory } from "./completedTask";
import { recordActivity } from "./replyActivity";
import { forgetTab } from "../TabState";
import { previewReply } from "./replyPreview";
import { compactionPrompt, modelForThreads, effortForThreads, threadDefaults, projectChannel, projectContext, projectTranscript } from "../projects/projectRuntime";
import { chatProviders, projectContextLimit, summaryLimit, type Model, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { runSwarm } from "./swarm";
import { readerKey, resumableJournal, reviewPapers } from "./literatureReview";
import { runCouncil } from "./council";
import { modelEffort } from "../models/selection";
import { type RequestOptions, requestText } from "./requests";
import { message } from "../reports";
import { checkSavedDocument, deleteProject, deleteThread, forkThread, persist, readHistory, readSavedTurn, received, resumableTools, transcript, type Project, type Thread, type Turn } from "./history";

const lastChat = "nullwright:last-conversation";
const draftIdKey = (project: string) => "nullwright:unsent:" + project;
const draftTextKey = (id: string) => "nullwright:draft:" + id;

// Project excerpts and timeline tools work with raw turns, outside transcript's
// localOnly guard. Never expose a Glimmer recall through these alternate paths.
function shareableHistory(thread: Thread): Thread {
  return { ...thread, turns: thread.turns.filter(turn => !turn.learning?.length) };
}

export type Chats = ReturnType<typeof useChats>;

export function useChats(bridge: NullwrightBridge, visible: boolean, models: Model[]) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [ready, setReady] = useState(false);
  const [issue, setIssue] = useState("");
  const [currentId, setCurrentId] = useState("");
  const [newPermission, setNewPermission] = useState<import("./history").Permission>("Manual");
  const [projectId, setProjectId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const records = useRef(new Map<string, Thread>());
  const projectRecords = useRef(new Map<string, Project>());
  const savingProject = useRef(new Set<string>());
  const swarms = useRef(new Map<string, AbortController>());
  const deleting = useRef(new Set<string>());
  const revisions = useRef(new Map<string, number>());
  const stopping = useRef(new Set<string>());
  const thread = threads.find(t => t.id === currentId);
  const project = projects.find(p => p.id === projectId);
  const draft = drafts[currentId] ?? "";
  const viewing = useRef("");
  const selected = useRef("");

  useLayoutEffect(() => {
    viewing.current = visible ? currentId : "";
    function readReply() {
      const current = records.current.get(viewing.current);
      if (document.hasFocus() && current?.unread === "reply") update(current.id, { unread: false });
    }
    readReply();
    window.addEventListener("focus", readReply);
    return () => window.removeEventListener("focus", readReply);
  }, [currentId, visible]);

  useEffect(() => {
    let alive = true;
    readHistory().then(rows => {
      if (!alive) return;
      records.current = new Map(rows.threads.map(t => [t.id, t]));
      projectRecords.current = new Map(rows.projects.map(p => [p.id, p]));
      const last = localStorage.getItem(lastChat) || "";
      const group = last.startsWith("new:") ? last.slice(4) : "";
      open(records.current.get(last), rows.projects.some(p => p.id === group) ? group : "", false, true);
      setThreads(rows.threads); setProjects(rows.projects); setReady(true);
      void importHistory(bridge, records.current).catch(() => {
        if (alive) setIssue("Couldn’t finish importing older Glimmer lessons. Your chats are saved.");
      });
    }).catch(() => setIssue("Cannot open local chat history. Check storage before sending."));
    return () => { alive = false; };
  }, []);

  // Persist on input, including paste and dictation. A quick quit must not
  // depend on a debounce timer or an asynchronous unload callback.
  function changeDraft(value: string, id = currentId) {
    if (!id || deleting.current.has(id)) return;
    revisions.current.set(id, (revisions.current.get(id) ?? 0) + 1);
    setDrafts(old => ({ ...old, [id]: value }));
    try {
      if (value) localStorage.setItem(draftTextKey(id), value);
      else localStorage.removeItem(draftTextKey(id));
    } catch { setIssue("Couldn’t save this draft on this device. Copy it before closing."); }
  }
  function open(target?: Thread, group = "", keepPermission = false, restoring = false) {
    // Reserve the future thread ID for an unsent chat. Its tabs keep the
    // same keys when the first message is saved, without a placeholder thread.
    const key = draftIdKey(group);
    const reserved = localStorage.getItem(key);
    const id = target?.id ?? (reserved && !records.current.has(reserved) ? reserved : crypto.randomUUID());
    try {
      const saved = localStorage.getItem(draftTextKey(id));
      if (saved !== null) setDrafts(old => Object.hasOwn(old, id) ? old : { ...old, [id]: saved });
      if (!target) localStorage.setItem(key, id);
      localStorage.setItem(lastChat, target?.id ?? "new:" + group);
    } catch { setIssue("Couldn't remember the active chat on this device."); }
    selected.current = id;
    setCurrentId(id);
    if (!restoring && target?.unread) update(id, { unread: false });
    if (!target && !keepPermission) setNewPermission("Manual");
    setProjectId(target?.projectId ?? group);
  }

  function publish(record: Thread) {
    records.current.set(record.id, record);
    setThreads(Array.from(records.current.values()));
  }
  function save(record: Thread) {
    if (deleting.current.has(record.id)) return Promise.reject(new Error("Deleting chat"));
    publish(record);
    return persist(record);
  }
  function update(id: string, patch: Partial<Omit<Thread, "turns" | "id" | "updated">>) {
    const current = records.current.get(id);
    if (!current || deleting.current.has(id)) return;
    if (patch.projectId !== undefined && (current.coordinator || current.turns.at(-1)?.status === "pending")) {
      setIssue(current.coordinator ? "The coordinator belongs to its project." : "Wait for this reply before moving the thread.");
      return;
    }
    if (id === currentId && patch.projectId !== undefined) setProjectId(patch.projectId);
    void save({ ...current, ...patch }).catch(() => setIssue("Chat changes could not be saved on this device."));
  }
  async function fork(id: string, through?: string) {
    const source = records.current.get(id);
    if (!source) return;
    const index = through ? source.turns.findIndex(t => t.id === through && t.agent && t.response) : source.turns.length - 1;
    if (through && index < 0) throw new Error("This run is unavailable in the active conversation.");
    const child = forkThread(through ? { ...source, turns: source.turns.slice(0, index + 1) } : source);
    const parent = source.turns.slice(0, index + 1).findLast(t => t.agent && !t.inherited);
    if (parent) child.agentParent = { thread: id, run: parent.id };
    await persist(child);
    publish(child);
    return child;
  }
  async function remove(id: string) {
    const source = records.current.get(id);
    if (!source || deleting.current.has(id) || source.turns.some(turn => turn.status === "pending")) return;
    deleting.current.add(id);
    try {
      // A project folder may remain granted after this chat disappears. Remove its
      // schedule first and refuse deletion while the daemon still owns a run.
      await bridge.agentForget(id, "schedule");
      await deleteThread(id);
    }
    finally { deleting.current.delete(id); }
    void bridge.forgetLearningThread(id).catch(() => setIssue("Couldn’t remove this chat’s Glimmer lessons."));
    revisions.current.delete(id);
    records.current.delete(id);
    setThreads(Array.from(records.current.values()));
    setDrafts(old => { const next = { ...old }; delete next[id]; return next; });
    try {
      localStorage.removeItem(draftTextKey(id));
      const reservation = draftIdKey(source.projectId);
      if (localStorage.getItem(reservation) === id) localStorage.removeItem(reservation);
      if (selected.current === id) open(undefined, source.projectId);
      localStorage.removeItem("nullwright:branch:" + id);
      await Promise.all([forgetThreadPanels(id), bridge.chatFolder("thread-" + id, "forget"),
        bridge.agentForget(id)]);
    }
    catch { setIssue("Chat deleted. Some saved panel data could not be removed."); }
  }
  async function refreshPR(target: Thread) {
    const prior = target.pr;
    if (!prior) return;
    const fresh = await bridge.pullRequest(prior.url);
    // Ignore a late refresh if the link changed while GitHub was responding.
    if (records.current.get(target.id)?.pr === prior) update(target.id, { pr: fresh });
  }
  async function removeProject(id: string) {
    if (!projectRecords.current.has(id) || savingProject.current.has(id)) throw new Error("The project is unavailable or still saving.");
    const rows = Array.from(records.current.values()).filter(t => t.projectId === id);
    if (rows.some(t => deleting.current.has(t.id) || t.turns.some(turn => turn.status === "pending")))
      throw new Error("Wait for project threads to finish or stop them before deleting.");
    const members = rows.map(t => t.id);
    savingProject.current.add(id);
    members.forEach(key => deleting.current.add(key));
    try {
      if (members.length) await bridge.agentForget(members, "schedule");
      await deleteProject(id, members).catch(() => {
        throw new Error("Couldn’t delete the project. Its background schedules have been removed.");
      });
      projectRecords.current.delete(id);
      for (const key of members) { records.current.delete(key); revisions.current.delete(key); }
      setProjects(old => old.filter(p => p.id !== id));
      setThreads(Array.from(records.current.values()));
      setDrafts(old => { const next = { ...old }; for (const key of members) delete next[key]; return next; });
      if (projectId === id) open();
      try {
        for (const key of members) {
          localStorage.removeItem(draftTextKey(key));
          localStorage.removeItem("nullwright:branch:" + key);
        }
        localStorage.removeItem(draftIdKey(id));
        localStorage.removeItem("nullwright:tasks:" + id);
        localStorage.removeItem("martyn:project-layout:" + id);
        await Promise.all([bridge.chatFolder("project-" + id, "forget"),
          ...["tasks", "activity", "changes", "artifact", "pdf", "browser"].map(k => forgetTab("project-" + id + "-" + k)),
          ...members.flatMap(key => [forgetThreadPanels(key), bridge.chatFolder("thread-" + key, "forget"),
            bridge.agentForget(key), bridge.forgetLearningThread(key)])]);
      } catch { setIssue("Project deleted. Some local panel, folder, agent or learning data could not be removed."); }
    } finally {
      members.forEach(key => deleting.current.delete(key));
      savingProject.current.delete(id);
    }
  }
  async function saveProject(value: Project, existingThreads = false) {
    if (savingProject.current.has(value.id)) throw new Error("Project changes are still saving. Try again in a moment.");
    if (projectContext(value).length > projectContextLimit) throw new Error("Shorten the project context or remove some attachments before saving.");
    const prior = projectRecords.current.get(value.id);
    if ((value.paused && !prior?.paused || value.archived && !prior?.archived) &&
        Array.from(records.current.values()).some(t => t.projectId === value.id && t.turns.at(-1)?.status === "pending"))
      throw new Error("Wait for the running threads or stop them first.");
    const changes: Thread[] = [];
    for (const row of records.current.values()) {
      if (row.projectId !== value.id || (!row.coordinator && row.archived) || deleting.current.has(row.id)) continue;
      const apply = row.coordinator || existingThreads;
      const modelId = row.coordinator ? value.modelId || "" : modelForThreads(value);
      const effort = row.coordinator ? value.effort || "" : effortForThreads(value);
      const modelChanged = !prior || modelId !== (row.coordinator ? prior.modelId || "" : modelForThreads(prior));
      const effortChanged = !prior || effort !== (row.coordinator ? prior.effort || "" : effortForThreads(prior));
      const patch = {
        ...(row.coordinator && value.name !== prior?.name && { title: value.name }),
        ...(row.coordinator && value.permission !== prior?.permission && { permission: value.permission ?? "Manual" as const }),
        ...(apply && modelChanged && { modelId }),
        ...(apply && (modelChanged || effortChanged && (!modelId || row.modelId === modelId)) && { effort }),
      };
      if (!Object.keys(patch).length) continue;
      if (row.turns.at(-1)?.status === "pending" && ("modelId" in patch || "effort" in patch))
        throw new Error("Wait for the affected replies to finish before changing their model or effort.");
      changes.push({ ...row, ...patch });
    }
    // A project and its selected threads must survive a restart together.
    savingProject.current.add(value.id);
    try { await persist(value, changes); }
    finally { savingProject.current.delete(value.id); }
    projectRecords.current.set(value.id, value);
    for (const changed of changes) {
      const row = records.current.get(changed.id);
      if (row) records.current.set(row.id, { ...changed, turns: row.turns });
    }
    if (changes.length) setThreads(Array.from(records.current.values()));
    setProjects(Array.from(projectRecords.current.values()).sort((a, b) => a.name.localeCompare(b.name)));
  }
  function projectThread(owner: Project, modelId: string, coordinator = false) {
    const id = coordinator ? owner.id : crypto.randomUUID();
    const existing = records.current.get(id);
    if (existing) return existing;
    const defaults = coordinator ? owner : threadDefaults(owner, records.current.get(owner.id));
    const row: Thread = {
      id, projectId: owner.id, coordinator, modelId: defaults.modelId || modelId,
      effort: defaults.effort, permission: owner.permission ?? "Manual",
      ...(!coordinator && { parentId: owner.id }),
      title: coordinator ? owner.name : "Untitled thread", turns: [], archived: false, pinned: false,
      createdAt: coordinator ? owner.createdAt ?? Date.now() : Date.now(), updated: Date.now(),
    };
    // Project panes can hold several unsent drafts. Save their IDs so each
    // draft can be reached again after a restart, before its first send.
    void save(row).catch(() => setIssue("Couldn’t save the new thread. Copy any draft before closing."));
    return row;
  }
  function draftFor(id: string) {
    if (Object.hasOwn(drafts, id)) return drafts[id];
    try { return localStorage.getItem(draftTextKey(id)) ?? ""; } catch { return ""; }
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
    if (result.projectSteps) result.projectSteps = result.projectSteps.map(step =>
      step.phase === "start" ? { ...step, phase: result.status === "answered" ? "done" : "failed" } : step);
    if (result.status === "answered") {
      result = stopping.current.has(turnId)
        ? { ...result, status: "stopped", detail: "A reply arrived after you requested a stop. Its outcome is unverified." }
        : received(result);
    }
    const turns = current.turns.map(t => t.id === turnId ? result : t);
    try {
      const unseen = viewing.current !== id || !document.hasFocus();
      await save({ ...current, turns, updated: Date.now(),
        unread: unseen && !!result.response && result.status !== "stopped" ? "reply" : false });
      const project = current.projectId && projectRecords.current.get(current.projectId);
      if (project && project.notifications !== false && !document.hasFocus() && result.status !== "stopped") {
        const attention = result.status !== "answered" || !!result.response?.trimEnd().endsWith("?");
        if (current.coordinator ? project.coordinatorNotifications !== false :
            project.threadNotifications === "always" || (attention && project.threadNotifications !== "never"))
          void bridge.projectNotification(!!current.coordinator, attention).catch(() => {});
      }
      if (result.status !== "answered") return;
      if (result.kind === "Artifact") result = checkSavedDocument(result, await readSavedTurn(id, turnId));
      const task = completedTask(current, result);
      if (task) void bridge.learn(task).catch(() => setIssue("Couldn’t save a local Glimmer lesson. The chat is saved."));
      if (result.kind !== "Artifact") return;
    } catch {
      setIssue("Couldn’t confirm that the latest message was saved. Copy it before closing.");
      if (!result.response || result.status === "stopped") return;
      result = { ...result, status: "review", detail: "Storage could not be verified. Copy this reply before closing." };
    }
    const latest = records.current.get(id);
    if (latest) publish({ ...latest, turns: latest.turns.map(t => t.id === turnId ? result : t) });
  }
  /** Sends the draft of the open chat, or with `wake`, a monitor's prompt to another chat without touching any draft. */
  async function send(model: Model, options: RequestOptions, wake?: { threadId: string; prompt: string }, paneId?: string) {
    const chatId = wake?.threadId ?? paneId ?? currentId;
    const input = paneId ? draftFor(paneId) : draft;
    const effort = modelEffort(model, records.current.get(chatId)?.effort);
    const review = options.kind === "Research" ? options.reviewPapers : undefined;
    const resume = options.resumeId ? records.current.get(chatId)?.turns.at(-1) : undefined;
    if (review && review.journal.readerKey !== readerKey(model, effort))
      throw new Error("Model settings changed. Review the call count again.");
    if (options.resumeId && review && (!resume || resume.id !== options.resumeId || options.permission === "Plan" ||
        !resumableJournal(resume, review.journal.readerKey) || options.skill ||
        JSON.stringify(resume.sources) !== JSON.stringify(options.sources)))
      throw new Error("This review changed. Reopen the conversation before continuing.");
    // A chat reply resumes from its saved tool rounds. The main process replays them without running them again.
    if (options.resumeId && !review && (!resume || resume.id !== options.resumeId || options.kind !== "Chat" ||
        options.permission === "Plan" || options.skill || !resumableTools(resume)))
      throw new Error("This reply changed. Send the message again.");
    const prompt = resume?.prompt ?? (wake ? wake.prompt : input.trim());
    if (!prompt || !ready || deleting.current.has(chatId)) return;
    const sentRevision = revisions.current.get(chatId);
    const proofreading = !chatProviders.includes(model.provider);
    if (proofreading && (prompt.length > summaryLimit || options.kind !== "Chat" || options.skill))
      throw new Error("This model can only proofread a short summary.");
    const content = proofreading ? prompt : requestText(review ? "" : prompt, options);
    const current: Thread = records.current.get(chatId) ?? {
      id: chatId, projectId, turns: [], updated: Date.now(), pinned: false,
      archived: false, title: prompt.replace(/\s+/g, " ").slice(0, 70), modelId: model.id,
    };
    if (current.archived || current.turns.at(-1)?.status === "pending") return;
    const chatProject = projectRecords.current.get(current.projectId);
    if (paneId && (!chatProject || current.modelId && current.modelId !== model.id || !models.some(m => m.id === model.id)))
      throw new Error("Select a connected model for this thread before sending.");
    if (current.projectId && savingProject.current.has(current.projectId)) throw new Error("Wait for the project changes to finish saving.");
    if (chatProject?.archived) throw new Error("Unarchive the project before sending.");
    if (chatProject?.paused) throw new Error("Resume the project before sending.");
    const compact = !!chatProject && !wake && !resume && options.kind === "Chat" && /^\/compact(?:\s|$)/i.test(prompt);
    if (compact && (proofreading || options.agent || options.skill))
      throw new Error("Use /compact with a chat model and no agent or skill selected.");
    if (compact && !shareableHistory(current).turns.some(t => t.response))
      throw new Error("There are no replies to compact. Replies with local recall stay out of project summaries.");
    const previous = current.turns.findLast(t => t.agent && !t.inherited);
    const parent = previous ? { thread: chatId, run: previous.id } : current.agentParent;
    const agent = resume ? resume.agent : !compact && options.agent ? { ...options.agent,
      skills: options.agent.skills ?? chatProject?.skills, parent } : undefined;
    if (agent && (proofreading || options.kind !== "Chat" || options.skill || options.permission === "Plan" || model.id.startsWith("sponsored:")))
      throw new Error("Agents require a connected chat model outside Plan mode.");
    const costs: NonNullable<Turn["costs"]> = [...resume?.costs ?? []];
    const recordCost = (entry: typeof costs[number]) => { costs.push(entry); };
    const slate = options.cleanSlate ?? current.cleanSlate ?? false;
    const turn: Turn = {
      learnable: !slate && !compact && !proofreading && !review?.journal.sourcesOnly && (!resume || !!resume.learnable),
      id: resume?.id ?? crypto.randomUUID(), prompt, status: "pending", model: model.label, provider: model.provider, startedAt: Date.now(),
      ...(compact && { compact: true, progress: "Compacting…" }),
      ...(review && { journal: review.journal, readings: review.readings, costs: [...costs] }),
      ...(model.endpointState === "scaledToZero" && { progress: "Waking the Hugging Face endpoint. This can take several minutes" }),
      kind: options.kind, ...(agent && { agent }), sources: options.sources, ...(options.skill && { skill: options.skill.name }),
      // A resumed reply keeps the steps its earlier run showed until the new run records them again.
      ...(resume?.activity && { activity: resume.activity }),
      ...(options.kind === "Artifact" && { requiredSections: options.requiredSections ?? [] }),
    };
    const next = { ...current, unread: false as const, permission: options.permission, modelId: model.id, updated: Date.now(), cleanSlate: slate,
      ...(!current.turns.length && current.title === "Untitled thread" && { title: prompt.replace(/\s+/g, " ").slice(0, 70) }),
      ...(current.resolved && { resolved: false }),
      turns: [...(resume ? current.turns.slice(0, -1) : current.turns), turn] };
    const pending = save(next);
    if (!resume && !wake) {
      setDrafts(old => ({ ...old, [chatId]: "" }));
      if (!paneId) open(next);
    }
    try {
      await pending;
    } catch {
      if (!resume && !wake && sentRevision === revisions.current.get(chatId)) setDrafts(old => ({ ...old, [chatId]: input }));
      await finish(next.id, turn.id, { status: "failed", detail: "Couldn't save the message. It wasn't sent." });
      stopping.current.delete(turn.id);
      return;
    }
    // The pending message is durable. Do not erase a newer follow-up.
    try {
      if (!resume && !wake && sentRevision === revisions.current.get(chatId) && localStorage.getItem(draftTextKey(chatId)) === input)
        localStorage.removeItem(draftTextKey(chatId));
    } catch { setIssue("Couldn’t clear the saved draft. It may reappear when you reopen the chat."); }
    // The reply's steps, shown while it runs and kept with the turn.
    let steps: ReturnType<typeof recordActivity> | undefined;
    let tracking = false;
    const report = async (actor: string, reply: string) => {
      if (tracking) await bridge.agentReview(turn.id, { type: "report", actor, text: reply.slice(0, 6000) });
      return reply;
    };
    try {
      if (stopping.current.has(turn.id)) throw new Error("Stopped before delivery.");
      if (proofreading) {
        // Keep summary-only providers on the existing copyediting route, without memory or history.
        const response = await bridge.proofread(model.id, prompt);
        if (stopping.current.has(turn.id)) throw new Error("Stopped. The provider already received the draft.");
        await finish(next.id, turn.id, { status: "answered", response });
        return;
      }
      const scope = next.projectId ? "project-" + next.projectId : "thread-" + next.id;
      // Text-only reviews share one assignment. Preserve blind opinions and source-only inputs.
      if (!next.cleanSlate && !wake && options.permission !== "Plan" && !model.id.startsWith("sponsored:") &&
          (options.kind === "Swarm" || options.kind === "Council" || options.kind === "Research")) {
        tracking = await bridge.agentReview(turn.id, { type: "start", scope, thread: next.id, task: prompt, mode: options.kind });
      }
      let prepared = content;
      if (review) {
        prepared = await reviewPapers(options.sources, prompt, async record => {
          if (stopping.current.has(turn.id)) throw new Error("Stopped before the next reading.");
          return report("Reader", await bridge.chat(turn.id, model.id, [{ role: "user", content: record }], "", effort, undefined, recordCost, "journal"));
        }, async (readings, current) => {
          const latest = records.current.get(next.id);
          if (!latest || latest.turns.at(-1)?.id !== turn.id || latest.turns.at(-1)?.status !== "pending")
            throw new Error("The review is no longer active.");
          const progress = current ? "Reading journal record [" + current + "]" : "Writing the research brief";
          const checkpoint = { ...latest, turns: latest.turns.map(t => t.id === turn.id ? { ...t, progress, readings, costs: [...costs] } : t) };
          // The initial pending turn already committed these readings.
          if (readings.length === review.readings.length) return publish(checkpoint);
          await save(checkpoint)
            .catch(() => { throw new Error("Couldn’t save the reading checkpoint. Remaining calls were paused."); });
        }, { instructions: content, readings: review.readings, citationHint: review.journal.citationHint });
        if (stopping.current.has(turn.id)) throw new Error("Stopped before synthesis.");
      }
      const sourcesOnly = review?.journal.sourcesOnly;
      // Agent workflows can fan out to other models. Local recall stays on direct Glimmer calls.
      const recall = (!chatProject || chatProject.autoMemory) && turn.learnable && !agent && !wake && learningModel(model.id) && !resume && !options.skill &&
        (options.kind === "Chat" || options.kind === "Plan" || options.kind === "Artifact");
      const history = chatProject && !sourcesOnly ? shareableHistory(current) : undefined;
      if (compact && history) prepared = compactionPrompt(history, prompt.slice(8));
      const directRecall = recall && history && history.turns.length !== current.turns.length;
      const context = history && !directRecall ? projectTranscript(history, prepared, model.context, next.cleanSlate ? undefined : chatProject) : undefined;
      const lines = sourcesOnly ? [{ role: "user" as const, content: prepared }] : context?.messages ?? transcript(current, prepared, !!recall);
      // Clean Slate sends no project memory: councils, swarms and replies see only this chat.
      const notes = sourcesOnly || next.cleanSlate ? "" : chatProject?.notes ?? "";
      if (options.kind === "Swarm") {
        if (!options.swarm) throw new Error("Choose a sub-agent model and count.");
        const stop = new AbortController();
        swarms.current.set(turn.id, stop);
        const result = await runSwarm(model, options.swarm, lines, async (member, messages, signal) => {
          const request = crypto.randomUUID();
          const cancel = () => { void bridge.cancelChat(request).catch(() => setIssue("Couldn’t confirm a worker stopped.")); };
          signal.addEventListener("abort", cancel, { once: true });
          try { return await report(member.id, await bridge.chat(request, member.id, messages, notes, modelEffort(member), undefined, recordCost)); }
          finally { signal.removeEventListener("abort", cancel); }
        }, stop.signal, (progress, swarm) => {
          const current = records.current.get(next.id);
          if (!current) return;
          records.current.set(next.id, { ...current, turns: current.turns.map(t => t.id === turn.id ? { ...t, progress, swarm } : t) });
          setThreads(Array.from(records.current.values()));
        });
        await finish(next.id, turn.id, { status: "answered", ...result, costs });
      } else if (options.kind === "Council") {
        const result = await runCouncil(options.council, lines, notes, async (id, messages, memory) => {
          if (stopping.current.has(turn.id)) throw new Error("Council stopped. Earlier requests may have completed.");
          const member = options.council.find(m => m.id === id)!;
          return report(id, await bridge.chat(turn.id, id, messages, memory, modelEffort(member), undefined, recordCost));
        }, progress => {
          const latest = records.current.get(next.id);
          if (!latest) return;
          records.current.set(next.id, { ...latest, turns: latest.turns.map(t => t.id === turn.id ? { ...t, progress } : t) });
          setThreads(Array.from(records.current.values()));
        });
        await finish(next.id, turn.id, { status: "answered", ...result, costs });
      } else {
        steps = recordActivity(turn.id, resume?.activity);
        const live = steps;
        const pendingTurn = () => {
          const latest = records.current.get(chatId)?.turns.at(-1);
          return latest?.id === turn.id && !stopping.current.has(turn.id) ? latest : undefined;
        };
        function patch(patch: Partial<Turn>) {
          const row = records.current.get(chatId), active = pendingTurn();
          if (!row || active?.status !== "pending") return;
          const changed = { ...row, turns: [...row.turns.slice(0, -1), { ...active, ...patch }] };
          // Keep thread links and task assignments after an interruption.
          // Token previews and transient tool phases stay in memory.
          if (patch.delegates || patch.checklist) {
            void save(changed).catch(() => setIssue("Couldn’t save the current project task."));
          } else publish(changed);
        }
        if (context?.compacted) patch({ compacted: context.compacted });
        const channel = chatProject && !next.cleanSlate && !wake && options.kind !== "Research" ? projectChannel({
          project: chatProject, thread: shareableHistory(next),
          threads: () => Array.from(records.current.values()).filter(t => t.projectId === chatProject.id && !t.cleanSlate).map(shareableHistory),
          current: pendingTurn, patch, resolve: (target, resolved) => {
            const source = records.current.get(target.id);
            if (!source) throw new Error("Thread unavailable.");
            return save({ ...source, resolved });
          },
          remember: async fact => {
            const latest = projectRecords.current.get(chatProject.id);
            if (!latest?.autoMemory || latest.paused || latest.archived || pendingTurn()?.status !== "pending")
              throw new Error("Auto memory unavailable.");
            if (latest.learned?.split("\n").includes(fact)) return;
            const learned = [latest.learned, fact].filter(Boolean).join("\n");
            if (learned.length > 2000) throw new Error("Auto memory is full.");
            await saveProject({ ...latest, learned, updatedAt: Date.now() });
          },
          delegate: async (worker, task) => {
            if (deleting.current.has(worker.id) || pendingTurn()?.status !== "pending") throw new Error("Request cancelled.");
            // Save against the full record. The coordinator receives a filtered view.
            const original = records.current.get(worker.id) ?? worker;
            const route = original.modelId || model.id;
            const workerModel = models.find(m => m.id === route && chatProviders.includes(m.provider));
            if (!workerModel) throw new Error("The thread’s model is unavailable. Select a connected model in that thread.");
            const history = projectTranscript(worker, task, workerModel.context, chatProject);
            const job: Turn = {
              id: crypto.randomUUID(), status: "pending", kind: "Chat", startedAt: Date.now(), learnable: false,
              prompt: task, model: workerModel.label, provider: workerModel.provider, fromCoordinator: turn.id,
              ...(history.compacted && { compacted: history.compacted }),
            };
            const costs: NonNullable<Turn["costs"]> = [];
            const work = recordActivity(job.id);
            try {
              await save({ ...original, modelId: route, updated: Date.now(), resolved: false, turns: [...original.turns, job] });
              if (pendingTurn()?.status !== "pending" || stopping.current.has(job.id)) throw new Error("Stopped.");
              const answer = await previewReply(job.id, async write => {
                // A delegated prompt is model output, never authority to execute tools.
                const reply = await bridge.chat(job.id, route, history.messages, notes, modelEffort(workerModel, original.effort),
                  write, entry => costs.push(entry), "journal", scope, "Plan", worker.id, work.receive, undefined,
                  undefined, false, { coordinator: false, context: projectContext(chatProject),
                    hasFiles: !!chatProject.files?.length || !!(chatProject.autoMemory && chatProject.learned) });
                await finish(worker.id, job.id, { response: reply, costs, status: "answered", activity: work.take() });
                return reply;
              });
              if (stopping.current.has(job.id) || !answer.trim()) throw new Error("No completed thread response.");
              return answer;
            } catch (error) {
              await finish(worker.id, job.id, { status: stopping.current.has(job.id) ? "stopped" : "failed",
                costs, activity: work.take(true), detail: message(error) });
              throw error;
            } finally { stopping.current.delete(job.id); }
          },
        }) : undefined;
        await previewReply(turn.id, async write => {
          // The chat's folder, chosen in the composer's project menu, is where the agent works.
          let learning: string[] | undefined;
          const response = await bridge.chat(turn.id, model.id, lines, notes, effort, write, recordCost,
            options.kind === "Research" || compact ? "journal" : undefined, scope, options.permission, next.id, live.receive,
            recall ? sources => { learning = sources; } : undefined, agent, !!next.cleanSlate || !!wake, channel);
          const activity = live.take();
          if (tracking) await report("Synthesis", response);
          await finish(next.id, turn.id, { status: "answered", response, costs, ...(learning && { learning }), ...(activity && { activity }) });
          return response;
        });
      }
      if (tracking) await bridge.agentReview(turn.id, { type: "finish", status: "completed", detail: "" });
    } catch (err) {
      if (tracking) await bridge.agentReview(turn.id, { type: "finish",
        status: stopping.current.has(turn.id) ? "stopped" : "failed", detail: message(err).slice(0, 600) })
        .catch(() => setIssue("Couldn’t save the review outcome in project memory."));
      const activity = steps?.take(true);
      await finish(next.id, turn.id, { status: stopping.current.has(turn.id) ? "stopped" : "failed", detail: message(err),
        costs: [...costs, { kind: "unknown" }], ...(activity && { activity }) });
    } finally { swarms.current.delete(turn.id); stopping.current.delete(turn.id); }
  }
  function stop(turn: Turn) {
    if (turn.status !== "pending") return;
    stopping.current.add(turn.id);
    for (const id of turn.delegates ?? []) {
      const job = records.current.get(id)?.turns.at(-1);
      if (job?.fromCoordinator === turn.id && job.status === "pending") stop(job);
    }
    if (!chatProviders.includes(turn.provider)) return;
    const swarm = swarms.current.get(turn.id);
    if (swarm) { swarm.abort(); return; }
    void bridge.cancelChat(turn.id).catch(() => setIssue("Couldn't confirm the stop request."));
  }
  /** The chat that contains a reply, such as the one that created a monitor. */
  function threadOfTurn(turnId: string) {
    for (const record of records.current.values()) if (record.turns.some(t => t.id === turnId)) return record;
  }
  function threadById(id: string) { return records.current.get(id); }
  const permission = thread ? thread.permission ?? "Manual" : newPermission;
  function setPermission(value: typeof permission) {
    if (thread) update(thread.id, { permission: value });
    else setNewPermission(value);
  }
  return { currentId, permission, setPermission, ready, issue, threads, thread, projects, project, projectId, open, update, fork, remove, refreshPR, saveProject, removeProject, chooseProject, draft, changeDraft, send, stop, threadOfTurn, threadById, projectThread, draftFor };
}
