import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { forgetThreadPanels } from "../usePanelTabs";
import { learningModel } from "../../../../source/shared/learning";
import { completedTask, importHistory } from "./completedTask";
import { recordActivity } from "./replyActivity";
import { previewReply } from "./replyPreview";
import { chatProviders, summaryLimit, type Model, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { runSwarm } from "./swarm";
import { readerKey, resumableJournal, reviewPapers } from "./literatureReview";
import { runCouncil } from "./council";
import { modelEffort } from "../models/selection";
import { type RequestOptions, requestText } from "./requests";
import { message } from "../reports";
import { checkSavedDocument, deleteThread, forkThread, persist, readHistory, readSavedTurn, received, resumableTools, transcript, type Project, type Thread, type Turn } from "./history";

const lastChat = "nullwright:last-conversation";
const draftIdKey = (project: string) => "nullwright:unsent:" + project;
const draftTextKey = (id: string) => "nullwright:draft:" + id;

export type Chats = ReturnType<typeof useChats>;

export function useChats(bridge: NullwrightBridge, visible: boolean) {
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
  function changeDraft(value: string) {
    if (!currentId) return;
    if (deleting.current.has(currentId)) return;
    revisions.current.set(currentId, (revisions.current.get(currentId) ?? 0) + 1);
    setDrafts(old => ({ ...old, [currentId]: value }));
    try {
      if (value) localStorage.setItem(draftTextKey(currentId), value);
      else localStorage.removeItem(draftTextKey(currentId));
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
      const unseen = viewing.current !== id || !document.hasFocus();
      await save({ ...current, turns, updated: Date.now(),
        unread: unseen && !!result.response && result.status !== "stopped" ? "reply" : false });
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
  async function send(model: Model, options: RequestOptions, wake?: { threadId: string; prompt: string }) {
    const chatId = wake?.threadId ?? currentId;
    const effort = modelEffort(model);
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
    const prompt = resume?.prompt ?? (wake ? wake.prompt : draft.trim());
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
    const previous = current.turns.findLast(t => t.agent && !t.inherited);
    const parent = previous ? { thread: chatId, run: previous.id } : current.agentParent;
    const agent = resume ? resume.agent : options.agent && { ...options.agent, parent };
    if (agent && (proofreading || options.kind !== "Chat" || options.skill || options.permission === "Plan" || model.id.startsWith("sponsored:")))
      throw new Error("Agents require a connected chat model outside Plan mode.");
    const costs: NonNullable<Turn["costs"]> = [...resume?.costs ?? []];
    const recordCost = (entry: typeof costs[number]) => { costs.push(entry); };
    const slate = options.cleanSlate ?? current.cleanSlate ?? false;
    const turn: Turn = {
      learnable: !slate && !proofreading && !review?.journal.sourcesOnly && (!resume || !!resume.learnable),
      id: resume?.id ?? crypto.randomUUID(), prompt, status: "pending", model: model.label, provider: model.provider, startedAt: Date.now(),
      ...(review && { journal: review.journal, readings: review.readings, costs: [...costs] }),
      ...(model.endpointState === "scaledToZero" && { progress: "Waking the Hugging Face endpoint. This can take several minutes" }),
      kind: options.kind, ...(agent && { agent }), sources: options.sources, ...(options.skill && { skill: options.skill.name }),
      // A resumed reply keeps the steps its earlier run showed until the new run records them again.
      ...(resume?.activity && { activity: resume.activity }),
      ...(options.kind === "Artifact" && { requiredSections: options.requiredSections ?? [] }),
    };
    const next = { ...current, unread: false as const, permission: options.permission, modelId: model.id, updated: Date.now(), cleanSlate: slate,
      turns: [...(resume ? current.turns.slice(0, -1) : current.turns), turn] };
    const pending = save(next);
    if (!resume && !wake) {
      setDrafts(old => ({ ...old, [chatId]: "" }));
      open(next);
    }
    try {
      await pending;
    } catch {
      if (!resume && !wake && sentRevision === revisions.current.get(chatId)) setDrafts(old => ({ ...old, [chatId]: draft }));
      await finish(next.id, turn.id, { status: "failed", detail: "Couldn't save the message. It wasn't sent." });
      stopping.current.delete(turn.id);
      return;
    }
    // The pending message is durable. Do not erase a newer follow-up.
    try {
      if (!resume && !wake && sentRevision === revisions.current.get(chatId) && localStorage.getItem(draftTextKey(chatId)) === draft)
        localStorage.removeItem(draftTextKey(chatId));
    } catch { setIssue("Couldn’t clear the saved draft. It may reappear when you reopen the chat."); }
    // The reply's steps, shown while it runs and kept with the turn.
    let steps: ReturnType<typeof recordActivity> | undefined;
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
      if (review) {
        prepared = await reviewPapers(options.sources, prompt, async record => {
          if (stopping.current.has(turn.id)) throw new Error("Stopped before the next reading.");
          return bridge.chat(turn.id, model.id, [{ role: "user", content: record }], "", effort, undefined, recordCost, "journal");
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
      const recall = turn.learnable && !agent && !wake && learningModel(model.id) && !resume && !options.skill &&
        (options.kind === "Chat" || options.kind === "Plan" || options.kind === "Artifact");
      const lines = sourcesOnly ? [{ role: "user" as const, content: prepared }] : transcript(current, prepared, !!recall);
      const chatProject = wake ? projects.find(p => p.id === current.projectId) : project;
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
          try { return await bridge.chat(request, member.id, messages, notes, modelEffort(member), undefined, recordCost); }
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
          return bridge.chat(turn.id, id, messages, memory, modelEffort(member), undefined, recordCost);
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
        await previewReply(turn.id, async write => {
          // The chat's folder, chosen in the composer's project menu, is where the agent works.
          const scope = next.projectId ? "project-" + next.projectId : "thread-" + next.id;
          let learning: string[] | undefined;
          const response = await bridge.chat(turn.id, model.id, lines, notes, effort, write, recordCost,
            options.kind === "Research" ? "journal" : undefined, scope, options.permission, next.id, live.receive,
            recall ? sources => { learning = sources; } : undefined, agent);
          const activity = live.take();
          await finish(next.id, turn.id, { status: "answered", response, costs, ...(learning && { learning }), ...(activity && { activity }) });
          return response;
        });
      }
    } catch (err) {
      const activity = steps?.take(true);
      await finish(next.id, turn.id, { status: stopping.current.has(turn.id) ? "stopped" : "failed", detail: message(err),
        costs: [...costs, { kind: "unknown" }], ...(activity && { activity }) });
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
  return { currentId, permission, setPermission, ready, issue, threads, thread, projects, project, projectId, open, update, fork, remove, refreshPR, saveProject, chooseProject, draft, changeDraft, send, stop, threadOfTurn, threadById };
}
