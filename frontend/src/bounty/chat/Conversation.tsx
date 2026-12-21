import { ProjectDate, ProjectWelcome, type ProjectView } from "../projects/ProjectMessages";
import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BarSlot } from "../barSlot";
import { SkillChip } from "./SkillChip";
import {
  ArrowDown, BookOpen, Check, ChevronLeft, ChevronRight,
  ClipboardList, FilePlus2, FileText,
  Network, Paperclip, Pencil, Plug, Puzzle, Search, ShieldCheck,
  RotateCcw, Slash, Users, X, Workflow,
} from "lucide-react";
import { chatProviders, names, summaryLimit, turnLimit, type Model, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { prepareSkillSearch, useSkills, type Skill } from "../extensions/skills";
import { useChatSettings } from "./chatSettings";
import { loadNotes, noteExcerpt, provenance, type Note } from "../vault/store";
import { ThreadMenu } from "./ThreadMenu";
import { LatestPull } from "./GitReview";
import { PullMark, ThreadCues } from "./ThreadMarks";
import { ComposerMenu } from "./ComposerMenu";
import { useInteraction } from "./replyActivity";
import { InteractionCard } from "./InteractionCard";
import { Composer } from "./Composer";
import { attachFiles } from "./attachFiles";
import { modelEffort, visibleModels } from "../models/selection";
import { readerKey, resumableJournal } from "./literatureReview";
import { ModelPicker, type ConnectModel } from "../ModelPicker";
import { ModePicker, type ChatMode } from "./ModePicker";
import type { SettingsSection } from "../Settings";
import type { Panel } from "../Workspace";
import { message, type Report } from "../reports";
import type { Chats } from "./useChats";
import type { Editing } from "./Management";
import { resumableTools, type Permission, type Turn } from "./history";
import type { RequestOptions } from "./requests";
import { AgentsView } from "./AgentsView";
import type { LibraryItem } from "../../../../source/shared/agentLibrary";
import type { AgentOptions } from "../../../../source/shared/agentRun";
import { workflowLabels } from "../../../../source/shared/agentWorkflow";
import { Answer } from "./Answer";
import { Review } from "./Review";
import { ChromeMark } from "../brand/ChromeMark";
import { useI18n, type MessageKey } from "../i18n";
import { ComposerFooter } from "./ComposerFooter";
import { FindingSelection } from "./FindingSelection";
import { markText } from "./findings";

export type ConversationProps = {
  projectView?: ProjectView;
  reports: Report[]; openFinding(id: string, title: string): void;
  bridge: NullwrightBridge; connectModel: ConnectModel; chats: Chats; models: Model[]; selection: string; select: (id: string) => void;
  settings: (section:SettingsSection) => void; edit: (e: Editing) => void; report: (summary: string) => void;
  loading: boolean; newChat: () => void; view:(panel:Panel)=>void; vault:()=>void;
  /** Clean Slate for a chat not yet sent. The header holds the switch. */
  draftSlate: boolean;
};
type Menu = "plus"|"commands"|"permission"|"help"|"notes";
type Feature = "Research"|"Council"|"Artifact"|"Swarm";
const modeKey: Record<Permission, "mode.manual"|"mode.acceptEdits"|"mode.plan"> = { Manual: "mode.manual", "Accept edits": "mode.acceptEdits", Plan: "mode.plan" };
const modes: [Permission,typeof Pencil][] = [["Manual",ShieldCheck], ["Accept edits",Pencil], ["Plan",ClipboardList]];
const featureKey = { Research: "feature.research", Council: "feature.council", Artifact: "feature.artifact", Swarm: "feature.swarm" } as const;
const commands = [
  ["research","Review sources from the vault, Crossref or OpenAlex"], ["artifact","Create a document or chart"],
  ["swarm","Coordinate independent text reviews"], ["council","Compare models and review their answers"], ["model","Choose model and effort"],
  ["plan","Switch to plan mode"], ["permissions","Change mode"], ["memory","Edit project memory"],
  ["vault","Open knowledge vault"], ["skills","Manage skills"], ["plugins","Browse plugins"],
  ["mcp","Connect read-only resources"], ["browser","Open browser"], ["pdf","Open a PDF, DOCX or table"], ["tasks","Show tasks and research activity"],
  ["artifacts","Show report artifacts"], ["new","Start a new chat"], ["settings","Open settings"],
  ["find_skill","Find a skill on skills.sh"], ["help","Show shortcuts"],
].map(([name]) => ({ name, description: "", key: ("cmd." + name) as MessageKey }));
const agentCommands = [
  ["agents", "Configure an agent run"], ["tree", "Review or fork agent runs"], ["library", "Browse agent skills and plugins"],
  ["learn", "Review lessons and train locally"], ["advisor", "Select an advisor for this task"],
  ["team", "Coordinate an agent team"], ["orchestrator", "Delegate focused questions"], ["sage", "Verify a patch in isolation"],
  ["neuromas", "Route work across model layers"], ["freehand", "Use a minimal tool set"],
].map(([name, description]) => ({ name, description }));
type AgentTab = "overnight" | "setup" | "runs" | "library" | "learning";
const agentLabel = (mode: AgentOptions["mode"]) => mode === "solo" ? "Solo" : mode === "freehand" ? "Freehand" : workflowLabels[mode];
const features = { Research: Search, Artifact: FilePlus2, Council: Users, Swarm: Workflow };
const actions = Object.keys(features) as Feature[];

export function Conversation({ chats, bridge, connectModel, models, selection, select, settings, edit, report, reports, openFinding, loading, newChat, view, vault, draftSlate, projectView }:ConversationProps) {
  const { thread, project, draft, permission } = chats;
  const { t } = useI18n();
  const selectedId = thread?.modelId || selection;
  const [chatPrefs] = useChatSettings(bridge);
  const privateMode = !!chatPrefs?.privateMode;
  // Private mode offers only models on this computer. The main process refuses any other.
  const options = visibleModels(models, selectedId).filter(m => !privateMode || m.provider === "local");
  // Clean Slate belongs to the chat; a new chat keeps the choice until its first message.
  // A sent chat keeps its own choice (off when it was never set); the draft's applies only before the first message.
  const cleanSlate = thread ? thread.cleanSlate ?? false : draftSlate;
  const runRestriction = !chatPrefs ? "Waiting for chat privacy settings."
    : privateMode ? "Agent runs can use external tools and other models. Turn off Private mode to run an agent."
    : cleanSlate ? "Agent runs use project memory. Turn off Clean Slate to run an agent." : "";
  const model = options.find(m => m.id === selectedId);
  const proofreading = !!model && !chatProviders.includes(model.provider);
  const limit = proofreading ? summaryLimit : turnLimit;
  const input = useRef<HTMLTextAreaElement>(null);
  const attachment = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState("");
  const [menu, setMenu] = useState<Menu>();
  const [feature, setFeature] = useState<Feature>();
  const mode: ChatMode = feature === "Council" || feature === "Swarm" || feature === "Research" ? feature : "Default";
  const [agentTab, showAgents] = useState<AgentTab>();
  const [queued, arm] = useState<{ scope: string; options: AgentOptions }>();
  const [preset, setPreset] = useState<AgentOptions>();
  const agentScope = chats.projectId ? "project-" + chats.projectId : "thread-" + chats.currentId;
  const agentKey = chats.currentId + ":" + agentScope;
  const attachmentScope = useRef(agentKey);
  attachmentScope.current = agentKey;
  const agent = queued?.scope === agentKey ? queued.options : undefined;
  const previousAgent = thread?.turns.findLast(t => t.agent && !t.inherited)?.agent;
  function openAgents(page: AgentTab, initial?: AgentOptions) {
    setMenu(undefined); setReview(undefined); setPreset(initial); showAgents(page);
  }
  useEffect(() => {
    if (!projectView?.manageSchedule) return;
    openAgents("overnight");
    projectView.scheduleOpened?.();
  }, [projectView?.manageSchedule]);
  const [skillName,setSkillName] = useState("");
  const [review,setReview] = useState<RequestOptions>();
  const [notes,setNotes] = useState<Note[]>([]);
  const [index,setIndex] = useState(0);
  const full = thread?.fullActivity ?? localStorage.getItem("detail") === "full";
  useEffect(() => {
    if (!thread?.pr || Date.now() - thread.pr.checkedAt < 5 * 60_000) return;
    void chats.refreshPR(thread).catch(() => setNotice("Couldn’t refresh GitHub. Showing the last saved PR status."));
  }, [thread?.id, thread?.pr?.url]);
  const pending = thread?.turns.at(-1);
  const busy = pending?.status === "pending";
  const request = useInteraction(busy ? pending.id : "");
  const canResume = model && !thread?.archived && permission !== "Plan" &&
    resumableJournal(pending, readerKey(model, modelEffort(model, thread?.effort)));
  // Tool rounds a failed or stopped chat reply saved on this model. The main process keeps them for a day.
  const [savedRounds, setSavedRounds] = useState(0);
  const resumeAgent = !!pending?.agent && !!model && !thread?.archived && permission !== "Plan" && resumableTools(pending);
  const toolCandidate = !pending?.agent && !!model && !thread?.archived && permission !== "Plan" && resumableTools(pending);
  useEffect(() => {
    setSavedRounds(0);
    if (!toolCandidate || !pending || !model) return;
    let active = true;
    // Without an answer there is nothing to resume, so the button stays hidden.
    void bridge.toolProgress(pending.id, model.id).then(count => { if (active) setSavedRounds(count); }, () => undefined);
    return () => { active = false; };
  }, [pending?.id, pending?.status, model?.id, toolCandidate]);
  const skills = useSkills();
  const bar = useContext(BarSlot);
  const skill = skills.find(s => s.name === skillName);
  // Resolve namespaced library shortcuts only on demand. A normal chat never scans a user's plugins.
  const [shortcuts, setShortcuts] = useState<{ scope: string; items: LibraryItem[] }>();
  const needsLibrary = chats.ready && /^\/[\w.-]+:/.test(draft);
  useEffect(() => {
    if (!needsLibrary) return;
    let live = true;
    void bridge.agentLibrary(agentScope).then(catalog => {
      if (live) setShortcuts({ scope: agentScope, items: catalog.items });
    }, err => { if (live) setNotice(message(err)); });
    return () => { live = false; };
  }, [bridge, agentScope, needsLibrary]);
  const available: { name: string; description: string; key?: MessageKey; instruction?: LibraryItem }[] =
    [...commands, ...agentCommands, ...skills.filter(s => !agentCommands.some(c => c.name === s.name))];
  if (projectView) available.unshift({ name: "compact", description: "Summarize this conversation for future replies" });
  if (needsLibrary && shortcuts?.scope === agentScope) {
    const existing = new Set(available.map(item => item.name));
    for (const item of shortcuts.items) {
      const name = (item.plugin ? item.name : "skill:" + item.name).toLowerCase();
      if (!existing.has(name)) available.push({ name, instruction: item, description: item.source + " · " + item.kind });
    }
  }
  const query = draft.match(/^\/([^\s]*)/)?.[1].toLowerCase() || "";
  const matches = available.filter(c => c.name.includes(query)).sort((a, b) => Number(b.name === query) - Number(a.name === query));
  const mention = draft.match(/(?:^|\s)@([^@\n]{0,80})$/)?.[1];
  const choices = menu === "notes" ? notes.filter(n => provenance(n).toLowerCase().includes(mention?.toLowerCase() || "")).slice(0,12) : [];
  useEffect(() => {
    if (menu !== "notes") return;
    let active = true;
    void loadNotes().then(rows => { if (active) setNotes(rows.filter(n => !n.indexOf)); })
      .catch(e => { if (active) setNotice(message(e)); });
    return () => { active = false; };
  }, [menu]);
  const allowed = !project?.archived && !project?.paused && !!model && !busy && !thread?.archived && chats.ready && !!draft.trim() && draft.length <= limit;
  const focus = () => requestAnimationFrame(() => input.current?.focus());
  const show = (kind:Menu) => { setReview(undefined); setMenu(menu === kind ? undefined : kind); setIndex(0); };
  function chooseMode(value:Permission) {
    chats.setPermission(value); setMenu(undefined); setReview(undefined);
    if (value === "Plan") { arm(undefined); setFeature(undefined); setSkillName(""); }
    focus();
  }
  function chooseFeature(value:Feature) {
    if (proofreading) { setNotice(t("chat.chooseModelFeature")); return; }
    if (permission === "Plan") chats.setPermission("Manual");
    arm(undefined); setFeature(value); setMenu(undefined); setReview(undefined); focus();
  }
  function chooseSkill(value:Skill) {
    if (proofreading) { setNotice(t("chat.chooseModelSkill")); return; }
    if (permission === "Plan") chats.setPermission("Manual");
    arm(undefined); setSkillName(value.name); setMenu(undefined); focus();
  }
  function change(text:string) {
    chats.changeDraft(text); setReview(undefined); setNotice(""); setIndex(0);
    setMenu(/^\/[^\s]*$/.test(text) ? "commands" : /(?:^|\s)@[^@\n]{0,80}$/.test(text) ? "notes" : undefined);
  }
  function insertNote(note:Note) {
    const text = draft.slice(0,draft.lastIndexOf("@")) + noteExcerpt(note) + "\n\n";
    if (text.length > turnLimit) { setNotice("This excerpt exceeds the message limit."); return; }
    change(text); setMenu(undefined); focus();
  }
  function reuse(text:string) { change(draft ? draft + "\n\n" + text : text); focus(); }
  function openModels() {
    if (options.length) dock.current?.querySelector<HTMLButtonElement>(".picker > button")?.click();
    else settings("providers");
  }
  function projectSettings() {
    if (projectView) return projectView.settings("Memory");
    if (project) edit({type:"project", project});
    else edit({type:"project"});
  }
  function runCommand(name:string, instruction?: LibraryItem) {
    if (projectView && name === "compact") {
      if (draft.trim().toLowerCase() === "/compact") submit();
      else { change("/compact "); focus(); }
      return;
    }
    if (instruction) {
      if ((agent?.skills?.length ?? 0) >= 4 && !agent?.skills?.includes(instruction.id)) {
        setNotice("Select up to four instructions in Agents."); return;
      }
      const rest = draft.replace(/^\/[^\s]*\s*/, "");
      if (rest !== draft) chats.changeDraft(rest);
      const selected = [...new Set([...agent?.skills ?? [], instruction.id])];
      return openAgents("setup", { mode: "solo", coding: false, ...agent, skills: selected });
    }
    const rest = draft.replace(/^\/[^\s]*\s*/, "");
    if (rest !== draft) chats.changeDraft(rest);
    setMenu(undefined); setReview(undefined); focus();
    if (name === "find_skill") { prepareSkillSearch(rest === draft ? "" : rest); return settings("skills"); }
    if (name === "agents") return openAgents("setup");
    if (name === "tree") return openAgents("runs");
    if (name === "library") return openAgents("library");
    if (name === "learn") return openAgents("learning");
    if (name === "advisor") return openAgents("setup", { mode: "solo", coding: false, askAdvisor: true });
    if (name === "team" || name === "orchestrator" || name === "freehand" || name === "sage" || name === "neuromas")
      return openAgents("setup", { mode: name, coding: name === "sage" });
    const custom = skills.find(s => s.name === name);
    if (custom) return chooseSkill(custom);
    const task = actions.find(k => k.toLowerCase() === name);
    if (task) return chooseFeature(task);
    switch (name) {
      case "model": return openModels();
      case "permissions": return setMenu("permission");
      case "plan": return chooseMode("Plan");
      case "memory": return projectSettings();
      case "vault": return vault();
      case "new": return newChat();
      case "plugins": case "skills": return settings(name);
      case "mcp": return settings("connectors");
      case "browser": case "tasks": case "pdf": return view({kind:name});
      case "artifacts": return view({kind:"reports"});
      case "settings": return settings("providers");
      case "help": return setMenu("help");
    }
  }

  useEffect(() => {
    const pane = scroll.current;
    const transcript = pane?.querySelector(":scope > .transcript");
    if (!pane || !transcript) return;
    // Late chart renders and split-panel resizing change the transcript's height.
    // Keep following the end unless the reader has scrolled back.
    let follow = true;
    const track = () => {
      follow = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 28;
      setAway(!follow);
    };
    const resize = new ResizeObserver(() => { if (follow) pane.scrollTop = pane.scrollHeight; });
    resize.observe(transcript);
    resize.observe(pane);
    pane.addEventListener("scroll", track);
    pane.scrollTop = pane.scrollHeight;
    track();
    return () => { resize.disconnect(); pane.removeEventListener("scroll", track); };
  }, [thread?.id, thread?.turns.length]);
  useEffect(() => {
    const dismiss = (e:PointerEvent) => {
      const target = e.target as Element;
      if (menu === "plus" || menu === "permission") {
        if (!target.closest(".composerMenu,.gptAdd")) setMenu(undefined);
      } else if (!target.closest(".nwPop,.nwTrigger,.chatBox textarea")) setMenu(undefined);
    };
    const key = (e:KeyboardEvent) => {
      if (projectView && !dock.current?.closest(".conversation")?.contains(e.target as Node)) return;
      if (e.defaultPrevented || document.querySelector("dialog[open]") || (e.target as Element)?.closest?.(".mpMenu, .artifactPanel, .interactionCard")) return;
      if (e.key === "Escape") {
        if (menu || review) { setReview(undefined); setMenu(undefined); focus(); }
        else if (busy) chats.stop(pending);
        else return;
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "m") show("permission");
      else if ((e.metaKey || e.ctrlKey) && e.key === "/") show("help");
      else if (thread && e.ctrlKey && e.key === "o") chats.update(thread.id, { fullActivity: !full });
      else return;
      e.preventDefault();
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", dismiss); window.removeEventListener("keydown", key, true); };
  });
  useEffect(() => {
    if (menu === "commands" || menu === "notes") dock.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({block:"nearest"});
  }, [index, menu]);

  useEffect(() => {
    if (busy) { arm(undefined); setSkillName(""); setFeature(undefined); setReview(undefined); }
  }, [busy]);
  async function deliver(request: RequestOptions) {
    if (runRestriction && (request.agent || (request.resumeId && pending?.agent))) return;
    if (!model || !(request.resumeId ? canResume || resumeAgent || savedRounds > 0 : allowed)) return;
    try {
      await chats.send(model, { ...request, cleanSlate });
    } catch(err) { setNotice(message(err)); setReview(undefined); }
  }
  function submit() {
    if (review) return;
    const named = draft.match(/^\/([\w.:-]+)(?:\s|$)/)?.[1]?.toLowerCase();
    if (projectView && named === "compact") {
      if (!allowed || permission === "Plan") { setNotice("Select a chat model outside Plan mode and wait for any pending work."); return; }
      setMenu(undefined);
      return void deliver({ permission, kind: "Chat", sources: [], council: [] });
    }
    if (named) {
      const choices = available.filter(c => c.name === named);
      if (choices.length > 1 && choices.some(c => c.instruction)) {
        setNotice("Several instructions match. Choose the source under Agents → Library."); return;
      }
      if (choices.length) return runCommand(named, choices[0].instruction);
      if (needsLibrary) {
        setNotice(shortcuts?.scope === agentScope ? "Unknown instruction. Check Agents → Library." : "Opening the library…"); return;
      }
    }
    if (!allowed || !model) return;
    if (agent && (proofreading || model.source === "sponsored" || permission === "Plan")) {
      setNotice("Choose a connected chat model outside Plan mode for Agents."); return;
    }
    if (proofreading) {
      setMenu(undefined); setNotice("");
      return void deliver({ permission, kind: "Chat", sources: [], council: [] });
    }
    const kind: Turn["kind"] = permission === "Plan" ? "Plan" : feature || "Chat";
    const request: RequestOptions = {permission, kind, sources:[], council:[], ...(skill && {skill}), ...(agent && {agent})};
    setMenu(undefined); setNotice("");
    if (kind === "Swarm" || kind === "Research" || kind === "Council" || (permission === "Manual" && (skill || kind === "Artifact"))) return setReview(request);
    void deliver(request);
  }
  async function attach(files:File[]) {
    try {
      if (!files.length) return;
      const parts = await attachFiles(files);
      if (!input.current || attachmentScope.current !== agentKey) return;
      const text = [input.current?.value,...parts].filter(Boolean).join("\n\n");
      if (text.length > turnLimit) throw new Error("These files exceed the message limit.");
      change(text); focus();
    } catch(err) { setNotice(message(err)); }
  }
  const shelf = menu === "commands" || menu === "help" || menu === "notes";
  return <section className={"conversation" + (!thread ? " fresh" : "") + (bar ? " headless" : "")}
    onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault(); if (!thread?.archived && !review && !dock.current?.querySelector("[data-voice-busy]")) void attach(Array.from(e.dataTransfer.files));}}>
    {agentTab && chats.ready && <AgentsView key={agentKey} bridge={bridge} scope={agentScope} thread={chats.currentId} runRestriction={runRestriction}
      tab={agentTab} models={options.filter(m => chatProviders.includes(m.provider))} model={proofreading ? undefined : model}
      initial={preset ?? agent ?? previousAgent ?? (project?.skills?.length ? { mode: "solo", coding: false, skills: project.skills } : undefined)} close={() => { showAgents(undefined); focus(); }}
      choose={options => {
        if (permission === "Plan") { setNotice("Leave Plan mode before using Agents."); showAgents(undefined); return; }
        setFeature(undefined); setSkillName(""); arm({ scope: agentKey, options }); showAgents(undefined); focus();
      }}
      fork={id => {
        showAgents(undefined);
        void chats.fork(chats.currentId, id).then(child => { if (child) chats.open(child); }).catch(err => setNotice(message(err)));
      }}/>}
    {thread && <>
      {/* The title, its menu and its cues sit in the window's top strip, beside the panel buttons. */}
      {projectView ? null : bar ? createPortal(<header className="threadHead barHead">
        <ThreadMenu titled thread={thread} chats={chats} edit={edit} open={chats.open} view={view} bridge={bridge}/>
        <ThreadCues thread={thread} parent={chats.threads.find(row => row.id === thread.parentId)}/>
        {thread.pr && <button className="threadLink" aria-label="Open PR" onClick={() => {
          void bridge.openPullRequest(thread.pr!.url).catch(err => setNotice(message(err)));
        }}><PullMark pr={thread.pr}/>#{thread.pr.number}</button>}
      </header>, bar) : <header className="threadHead">
        <button className="threadName" aria-label={thread.title + ", " + t("chat.rename")} onClick={() => edit({ type: "rename", thread })}><span>{thread.title}</span></button>
        <ThreadMenu thread={thread} chats={chats} edit={edit} open={chats.open} view={view} bridge={bridge}/>
        <ThreadCues thread={thread} parent={chats.threads.find(row => row.id === thread.parentId)}/>
        {thread.pr && <button className="threadLink" aria-label="Open PR" onClick={() => {
          void bridge.openPullRequest(thread.pr!.url).catch(err => setNotice(message(err)));
        }}><PullMark pr={thread.pr}/>#{thread.pr.number}</button>}
      </header>}
      <div className="scroll" ref={scroll}>
        {!thread.archived && <FindingSelection add={(turnId, text) => {
          const { id, title, note } = markText(thread, turnId, text, reports);
          if (note) chats.update(thread.id, { findingNotes: [...thread.findingNotes ?? [], note] });
          openFinding(id, title);
        }}/>}
        <div className="transcript" aria-label={projectView ? thread.coordinator ? "Chat messages" : "Thread messages" : undefined}
          onKeyDown={projectView ? event => {
            if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
              !["ArrowUp", "ArrowDown"].includes(event.key) || !(event.target instanceof HTMLElement) ||
              !event.target.matches(".chatAnswer")) return;
            const messages = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(".chatAnswer"));
            const next = messages[messages.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1)];
            if (next) { event.preventDefault(); next.focus(); next.scrollIntoView({ block: "nearest" }); }
          } : undefined}>
          {projectView && <ProjectDate thread={thread}/>}
          {projectView && thread.coordinator && !thread.turns.length && project && <ProjectWelcome name={project.name}
            set={reuse} tools={() => openAgents("setup")}/>}
          {thread.turns.map(t => <Answer providers={() => settings("providers")} projectView={projectView} key={t.id} turn={t} full={full} planOnly={permission==="Plan"} view={view} report={report} reuse={reuse}
            learning={!cleanSlate && t.learnable && !t.inherited && (t.status === "answered" || t.status === "verified") ? bridge : undefined}/>)}
          {pending?.agent && !pending.inherited && <div className="actions">
            <button className="secondary" onClick={() => openAgents("runs")}><Workflow/>{agentLabel(pending.agent.mode)} · {busy ? "View progress" : "Review run"}</button>
            {resumeAgent && <button className="secondary" disabled={!!runRestriction} onClick={() => void deliver({ kind: "Chat", sources: [], council: [], permission, resumeId: pending.id })}>
              <RotateCcw/>Resume agent</button>}
            {resumeAgent && runRestriction && <small role="status">{runRestriction}</small>}
          </div>}
          {pending && canResume && <button className="secondary" onClick={() => {
            setMenu(undefined); setNotice("");
            setReview({ kind: "Research", sources: pending.sources!, council: [], permission, resumeId: pending.id });
          }}><BookOpen/>Resume journal review</button>}
          {pending && !canResume && savedRounds > 0 && <button className="secondary" onClick={() => {
            setMenu(undefined); setNotice("");
            void deliver({ kind: "Chat", sources: pending.sources ?? [], council: [], permission, resumeId: pending.id });
          }}><RotateCcw/>Resume with {savedRounds} saved tool {savedRounds === 1 ? "round" : "rounds"}</button>}
          {thread.pr && <LatestPull key={thread.id + thread.pr.url} pr={thread.pr} bridge={bridge}/>}
        </div>
      </div>
    </>}
    <div className="chatDock" ref={dock}>
      {thread && away && !review && !menu && <button className="toLatest" aria-label="Scroll to bottom"
        onClick={() => { const pane = scroll.current; if (pane) pane.scrollTop = pane.scrollHeight; }}><ArrowDown/></button>}
      {!thread && !review && <div className="chatWelcome"><ChromeMark className="chatMark"/><h1>{t("chat.welcome")}</h1></div>}
      {request && pending && <InteractionCard key={request.id} request={request}
        reply={answer => bridge.answerInteraction(pending.id, request.id, answer)}/>}
      {project?.archived ? <div className="actions archiveHint">This project is archived.
        <button className="secondary" onClick={() => void chats.saveProject({ ...project, archived: false }).catch(e => setNotice(message(e)))}>Unarchive</button>
        {notice && <p role="alert">{notice}</p>}
      </div> : project?.paused ? <div className="actions archiveHint">This project is paused.
        <button className="secondary" onClick={() => void chats.saveProject({ ...project, paused: false }).catch(e => setNotice(message(e)))}>Resume project</button>
        {notice && <p role="alert">{notice}</p>}
      </div> : thread?.archived ? <div className="actions archiveHint">{t("chat.archived")}<span className="spacer"/>
        <button className="secondary" onClick={() => chats.update(thread.id,{archived:false})}>{t("chat.restore")}</button>
        <button className="primary" onClick={newChat}>{t("nav.newChat")}</button></div> :
      <>
        {review && model && <Review threadEffort={thread?.effort} key={review.resumeId ?? chats.currentId} turns={thread?.turns ?? []} options={review} bridge={bridge} manageModels={() => settings("models")} draft={draft} model={model} models={options.filter(m => chatProviders.includes(m.provider))} notes={cleanSlate ? "" : project?.notes ?? ""}
          cancel={() => { setReview(undefined); focus(); }} submit={request=>{ setReview(undefined); void deliver(request); }}/>}
        <div className="chatBox" inert={!!review && !!model}>
          <input ref={attachment} hidden type="file" multiple accept=".txt,.md,.markdown,.pdf" onChange={e=>{void attach(Array.from(e.target.files || [])); e.target.value="";}}/>
          <Composer key={chats.projectId} bridge={bridge} input={input} onChange={change}
            prompt={draft} modelId={model?.id} canSend={allowed && !(agent && runRestriction)} onSend={submit}
            onStop={busy ? () => chats.stop(pending) : undefined}
            menuOpen={menu === "plus" || menu === "permission"} onAdd={() => show("plus")}
            controls={<><button type="button" className="subtle mpTrigger" aria-label="Agents" title="Agents" disabled={!chats.ready} onClick={() => openAgents(busy ? "runs" : "setup")}>
              <Workflow/><span className="mpName">Agents</span></button>
              <ModePicker mode={mode} choose={value => {
              arm(undefined);
              if (value === "Default") { setFeature(undefined); setReview(undefined); focus(); }
              else chooseFeature(value);
            }}/></>}
            selection={(agent || (!proofreading && (feature === "Artifact" || skill))) && <div className="taskLabels">
              {agent && <button type="button" onClick={() => arm(undefined)}>{agentLabel(agent.mode)} · {agent.coding ? "Isolated coding" : "Read only"}<X/></button>}
              {feature === "Artifact" && <button type="button" onClick={()=>setFeature(undefined)}>{t(featureKey[feature])}<X/></button>}
              {skill && <SkillChip name={skill.name} remove={()=>setSkillName("")}/>}
            </div>}>
            <textarea ref={input} autoFocus rows={1} readOnly={!chats.ready} aria-label={t("chat.message")} placeholder={proofreading ? t("chat.placeholderProofread") : thread ? t("chat.placeholderReply") : t("chat.placeholderNew")}
              value={draft} onChange={e=>change(e.target.value)} onKeyDown={e=>{
                if (e.nativeEvent.isComposing || e.shiftKey) return;
                const size = menu === "notes" ? choices.length : menu === "commands" ? matches.length : 0;
                if (size) {
                  if (["ArrowUp","ArrowDown"].includes(e.key)) {
                    e.preventDefault(); setIndex((index+(e.key === "ArrowUp" ? -1 : 1)+size)%size); return;
                  }
                  if (e.key === "Enter" || e.key === "Tab") {
                    e.preventDefault();
                    if (menu === "notes") insertNote(choices[index] ?? choices[0]);
                    else {
                      const match = matches[index] ?? matches[0];
                      runCommand(match.name, match.instruction);
                    }
                    return;
                  }
                }
                if (e.key === "Enter") { e.preventDefault(); e.currentTarget.form?.requestSubmit(); }
              }}/>
          </Composer>
          {(menu === "plus" || menu === "permission") && <ComposerMenu kind={menu}
            close={() => { setMenu(undefined); focus(); }} back={() => show("plus")}>
            {menu === "plus" ? <>
              {projectView && <>
                <button role="menuitem" onClick={() => { setMenu(undefined); newChat(); }}><Users/>New thread</button>
                <button role="menuitem" disabled={!thread?.turns.length || busy} onClick={() => { setMenu(undefined); change("/compact "); focus(); }}><ClipboardList/>Compact conversation</button>
              </>}
              <button role="menuitem" onClick={() => { setMenu(undefined); attachment.current?.click(); }}>
                <Paperclip/>{t("chat.addFiles")}<small>Text, MD, PDF</small>
              </button>
              <button role="menuitem" onClick={() => { setMenu(undefined); view({ kind:"pdf" }); }}><FileText/>{t("chat.openDocument")}<small>PDF, DOCX, CSV</small></button>
              <button role="menuitem" onClick={() => { setMenu(undefined); view({ kind:"tasks" }); }}><ClipboardList/>{t("nav.tasks")}</button>
              <button role="menuitem" onClick={vault}><Network/>{t("nav.vault")}</button>
              <hr/>
              <button role="menuitem" onClick={() => { show("commands"); focus(); }}><Slash/>{t("chat.slashCommands")}<kbd>/</kbd></button>
              <button role="menuitem" onClick={() => openAgents("library")}><Workflow/>Agent library<ChevronRight/></button>
              <button role="menuitem" onClick={() => settings("skills")}><BookOpen/>{t("settings.skills")}<ChevronRight/></button>
              <button role="menuitem" onClick={() => settings("plugins")}><Puzzle/>{t("settings.plugins")}<ChevronRight/></button>
              <button role="menuitem" onClick={() => settings("connectors")}><Plug/>{t("settings.connectors")}<ChevronRight/></button>
              <button role="menuitem" aria-haspopup="menu" onClick={() => show("permission")}>
                <ShieldCheck/>{t("chat.permissions")}<small>{t(modeKey[permission])}</small><ChevronRight/>
              </button>
              <hr/>
              {!proofreading && <button role="menuitem" onClick={() => chooseFeature("Artifact")}>
                <FilePlus2/>{t(featureKey.Artifact)}{feature === "Artifact" && <Check/>}</button>}
            </> : <>
              <button role="menuitem" onClick={() => show("plus")}><ChevronLeft/>{t("chat.permissionMode")}</button>
              <hr/>
              {modes.map(([key,Icon]) =>
                <button role="menuitemradio" aria-checked={permission === key} key={key} onClick={() => chooseMode(key)}>
                  <Icon/><span>{t(modeKey[key])}<small>{t((modeKey[key] + ".detail") as MessageKey)}</small></span>{permission === key && <Check/>}
                </button>)}
              <p>{t("chat.permissionHint")}</p>
            </>}
          </ComposerMenu>}
          {shelf && <div className="nwPop commandPop">
            {menu === "notes" ? <>
              <h3>{t("chat.insertExcerpt")}</h3>
              {!choices.length && <p>{t("chat.noNotes")}</p>}
              {choices.map((note,i) => <button key={note.id} aria-selected={index===i} onClick={()=>insertNote(note)}>
                <BookOpen/><b>{note.title}</b><small>{note.file?.path || note.kind}</small>
              </button>)}
            </> : menu==="help" ? <>
              <h3>{t("chat.shortcuts")}</h3>
              {([["nav.newChat","⌘N"],["shortcut.searchHistory","⌘K"],["shortcut.model","⇧⌘I"],["shortcut.effort","⇧⌘E"],["chat.permissions","⇧⌘M"],["bar.browser","⇧⌘B"],["chat.fullActivity","⌃O"],["shortcut.stop","Esc"]] as const).map(([label,key])=>
                <div key={key}>{t(label)}<kbd>{key}</kbd></div>)}
            </> : <>
              <h3>{t("chat.commandsAndSkills")}</h3>
              {!matches.length && <p>{t("chat.noCommands")}</p>}
              {matches.map((c,i)=><button key={c.instruction?.id ?? c.name} aria-selected={index===i} onClick={()=>runCommand(c.name, c.instruction)}>
                <b>/{c.name}</b><small>{c.key ? t(c.key) : c.description}</small>
              </button>)}
            </>}
          </div>}
        </div>
        <div inert={!!review}>
          <ComposerFooter projectView={projectView} key={chats.currentId + ":" + chats.projectId} chats={chats} bridge={bridge} model={model}
            reports={reports} openFinding={openFinding}
            request={review ?? { permission, kind: permission === "Plan" ? "Plan" : feature || "Chat", sources: [], council: [], ...(skill && { skill }) }}
            attach={attach} addFiles={() => attachment.current?.click()} newProject={() => edit({type:"project", ...(thread && {move:thread})})} editProject={projectSettings}>
            {permission !== "Manual" && <button className="subtle nwTrigger modeButton" title={t("chat.permissionMode")} onClick={()=>show("permission")}>
              {permission === "Plan" ? <ClipboardList/> : <Pencil/>}{t(modeKey[permission])}
            </button>}
            <span className="spacer"/>
            {draft.length > limit ? <small role="alert">{t("chat.limit", { count: limit.toLocaleString() })}</small> :
              proofreading ? <small role="status">{t("chat.proofreadingOnly")}</small> :
              !model ? loading ? <small>{t("chat.loadingModels")}</small> : <button className="subtle" onClick={openModels}>{options.length ? t("chat.selectModel") : t("chat.connectProvider")}</button> :
              model.source === "sponsored" ? <small>{t("chat.sharedVia", { provider: names[model.provider] })}</small> :
              project?.notes && !cleanSlate ? <small>{t("chat.memoryShared", { provider: names[model.provider] })}</small> : null}
            <ModelPicker chat threadEffort={thread?.effort}
              changeEffort={projectView && thread ? effort => chats.update(thread.id, { effort }) : undefined}
              inventory={models} localOnly={privateMode} council={mode === "Council"} connectModel={connectModel} model={model} models={options} settings={settings}
              select={id => {
                if (thread) chats.update(thread.id, { modelId: id, ...(projectView && id !== thread.modelId && { effort: "" }) });
                setNotice(""); select(id); focus();
              }}/>
          </ComposerFooter>
        </div>
        {agent && runRestriction ? <p role="status">{runRestriction}</p> : notice && <p role="alert">{notice}</p>}
        {!thread && !review && !proofreading && localStorage.getItem("suggestions")!=="off" && <div className="chatPrompts">
          {actions.map(name=>{const Icon=features[name];return <button className="subtle" key={name} aria-pressed={feature===name} onClick={()=>chooseFeature(name)}><Icon/>{t(featureKey[name])}</button>;})}
        </div>}
      </>}
    </div>
  </section>;
}
