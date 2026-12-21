import { ProjectBrowser } from "./projects/ProjectBrowser";
import { ProjectSpace } from "./projects/ProjectSpace";
import type { Project } from "./chat/history";
import { ProjectGlyph } from "./projects/ProjectAppearance";
import { AccountDialog, AccountSettings, SidebarProfile, useMartynAccount } from "./MartynAccount";
import sidebarIcon from "./brand/martyn-light.png";
import { AgentActivityBar } from "./AgentActivityBar";
import { Activity, Cloud, FileDiff } from "lucide-react";
import { SessionActivity } from "./chat/SessionActivity";
import { ThreadList } from "./chat/ThreadList";
import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, FilePlus2, FolderOpen, PanelLeft, Search, X, Plus, Files, SquarePen, SlidersHorizontal, MessageSquare, PanelRight, History, ChevronLeft, ChevronRight } from "lucide-react";
import { BarSlot } from "./barSlot";
import { chatProviders, managedGlimmer, type Connection, type Model, type NullwrightBridge } from "../../../source/shared/nullwright";
import { ArtifactPanel } from "./artifacts/ArtifactPanel";
import { FindingDetail } from "./artifacts/FindingDetail";
import type { FindingState } from "./artifacts/fields";
import type { Finding } from "./chat/findings";
import { useChats } from "./chat/useChats";
import { searchHistory, type Thread } from "./chat/history";
import { turnArtifact } from "./chat/Answer";
import { initializeVoice } from "./chat/VoiceSettings";
import { Conversation } from "./chat/Conversation";
import { ChatHistory, EditDialog, type Editing } from "./chat/Management";
import { Settings, type Theme, type SettingsSection } from "./Settings";
import { Vault } from "./vault/Vault";
import { Artex } from "./artex/Artex";
import { Findings } from "./findings/Findings";
import { useSecurityRuns } from "./findings/useSecurity";
import { TerminalPane } from "./terminal/TerminalPane";
import { Viewer } from "./viewer/Viewer";
import { ModelRankings } from "./models/Rankings";
import { useHubInstall } from "./models/HubInstaller";
import { includeForChat, usePickerModels } from "./models/ModelLibrary";
import { currentModel } from "./models/selection";
import type { ConnectModel } from "./ModelPicker";
import { SidePanel } from "./SidePanel";
import { ThreadTip } from "./chat/ThreadTip";
import { ChatSwitches } from "./chat/ChatSwitches";
import { useChatSettings } from "./chat/chatSettings";
import { HomeBackdrop } from "./chat/HomeBackdrop";
import { ActionMenu, PanelLauncher, PanelPage, PanelChanges, PanelChat, ShareButton } from "./PanelTools";
import { TabState } from "./TabState";
import { usePanelTabs, type Panel } from "./usePanelTabs";
import { Tasks } from "./chat/Tasks";
import { Network, Globe, File, PanelsTopLeft, FolderCog, ListChecks, Layers, Crosshair, ShieldCheck } from "lucide-react";
import { Editor, stageIcon } from "./Editor";
import { draft, hasWork, importReport, markdown, message, stages, type Report, type Stage } from "./reports";
import { useI18n, type MessageKey } from "./i18n";
import { useMonitorWakes } from "./chat/useMonitorWakes";
import { RequestPreviewDialog } from "./chat/RequestPreview";

export type { Panel } from "./usePanelTabs";
type Filter = "All reports" | Stage;
const filters = ["All reports", ...stages] as const;
const stageKey: Record<Stage, MessageKey> = { Draft: "reports.stage.draft", Submitted: "reports.stage.submitted", Resolved: "reports.stage.resolved" };
const storageKey = "nullwright:reports:v1";

export function Workspace({ bridge }: { bridge: NullwrightBridge }) {
  const [page, setPage] = useState<"chat" | "projects" | "project" | "history" | "reports" | "vault" | "artex" | "findings">("chat");
  const account = useMartynAccount(bridge);
  const [settings, setSettings] = useState<SettingsSection>();
  const inProjects = page === "projects" || page === "project";
  const [creatingProject, setCreatingProject] = useState(false);
  const [projectEntry, setProjectEntry] = useState<{ settings?: boolean; thread?: string; tasks?: number }>({});
  const [connections, setConnections] = useState<Connection[]>([]);
  const [loading, setLoading] = useState(true);
  const [shared, setShared] = useState<Model[]>([]);
  const sponsored = useMemo(() => loading ? [] :
    shared.filter(m => !connections.some(c => c.provider === m.provider && c.connected)), [shared, connections, loading]);
  const models = usePickerModels(connections, sponsored);
  const [chatSettings] = useChatSettings(bridge);
  const available = useMemo(() => {
    const connected = new Set(connections.filter(c => c.connected).flatMap(c => c.models.map(m => m.id)));
    return models.filter(m => (!chatSettings?.privateMode || m.provider === "local") &&
      (m.source === "sponsored" || connected.has(m.id)));
  }, [models, connections, chatSettings?.privateMode]);
  const chats = useChats(bridge, (page === "chat" || page === "project") && !settings, available);
  useEffect(() => {
    if (chats.ready && chats.thread?.coordinator && chats.project) setPage("project");
  }, [chats.ready]);
  const { t } = useI18n();
  const label = (report: Report) => report.title.trim() || t("reports.untitled");
  const filterName = (value: Filter) => value === "All reports" ? t("nav.allReports") : value === "Draft" ? t("reports.drafts") : t(stageKey[value]);
  useEffect(() => { if (bridge.dictationAvailable) initializeVoice(); }, [bridge]);
  const [historyProject, setHistoryProject] = useState("");
  const [newChatId, setNewChatId] = useState(0);
  // Clean Slate for the chat being written before its first message; a sent chat keeps its own.
  const [draftSlate, setDraftSlate] = useState(false);
  const [editing, setEditing] = useState<Editing>();
  const dock = usePanelTabs(chats.currentId, bridge);
  const { tabs: panels, selected: selectedPanel } = dock;
  const [reveal, setReveal] = useState<{ tab: string; turn: string }>();
  function view(target: Panel) {
    // A jump is transient. Keep the same Activity tab and its saved section state.
    if (target.kind === "activity" && target.turnId) {
      setReveal({ tab: dock.view({ kind: "activity" }), turn: target.turnId });
    } else dock.view(target);
  }
  const panel = inProjects ? undefined : dock.active?.kind;
  function toggle(kind: Panel["kind"]) {
    if (page === "project" && kind === "tasks") {
      setProjectEntry(old => ({ ...old, tasks: (old.tasks ?? 0) + 1 }));
      return;
    }
    if (inProjects) navigate("chat");
    if (panel === kind) dock.patch({ hidden: true });
    else view({ kind });
  }
  const [detailId, setDetailId] = useState(0);
  const [chatSelection, setChatSelection] = useState(() => localStorage.getItem("chatModel") || "");
  const [reports, setReports] = useState<Report[]>(() => JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
  const [tabs, setTabs] = useState<string[]>([]);
  const [current, setCurrent] = useState("");
  const [filter, setFilter] = useState<Filter>("All reports");
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [narrow, setNarrow] = useState(() => window.innerWidth < 1024);
  const [narrowSidebar, setNarrowSidebar] = useState(false);
  const paired = narrow && !!panel;
  const collapsed = paired ? !narrowSidebar : sidebarHidden;
  function setCollapsed(hidden: boolean) {
    if (paired) setNarrowSidebar(!hidden);
    else setSidebarHidden(hidden);
  }
  useEffect(() => {
    const media = matchMedia("(width < 1024px)");
    const resize = () => setNarrow(media.matches);
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  useEffect(() => { if (!paired) setNarrowSidebar(false); }, [paired]);
  function attach(text: string) {
    if (chats.thread?.archived) { setError(t("reports.restoreBeforeAttach")); return; }
    chats.changeDraft([chats.draft, text].filter(Boolean).join("\n\n"));
    navigate("chat");
  }
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  function openCloud() {
    setSettings(undefined);
    void bridge.openCloudWorkspace().catch(err => setError(message(err)));
  }
  const [unsaved, setUnsaved] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem("theme") as Theme) || "system");
  const [dark, setDark] = useState(false);
  const [selection, setSelection] = useState(() => localStorage.getItem("model") || "");
  const picker = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const active = page === "reports" ? reports.find(r => r.id === current) : undefined;
  const scope = page === "reports" ? active?.projectId : page === "history" ? historyProject : chats.projectId;
  const contextProject = chats.projects.find(p => p.id === scope);
  function navigate(next: typeof page) {
    if (dock.expanded && next !== "chat") dock.patch({ expanded: false });
    if (next !== "projects") setCreatingProject(false);
    setPage(next);
    setSettings(undefined);
    if (paired && narrowSidebar) dock.patch({ hidden: true });
  }
  function browseProjects(create = false) { setCreatingProject(create); navigate("projects"); }
  function enterProject(project: Project, entry: typeof projectEntry = {}) {
    const lead = chats.projectThread(project, selectedModel, true);
    chats.open(lead);
    setProjectEntry(entry);
    navigate("project");
  }
  function openProject(id: string, entry?: typeof projectEntry) {
    const project = chats.projects.find(p => p.id === id);
    if (project) enterProject(project, entry);
  }
  async function addProject(data: Partial<Project> & { name: string }, folder: boolean) {
    const project: Project = { notes: "", ...data, id: crypto.randomUUID(), createdAt: Date.now(), updatedAt: Date.now() };
    const key = "project-" + project.id;
    if (folder && !await bridge.chatFolder(key, "choose")) return false;
    try { await chats.saveProject(project); }
    catch (err) {
      if (folder) await bridge.chatFolder(key, "forget");
      throw err;
    }
    enterProject(project);
  }
  async function saveProject(project: Project, patch: Partial<Project>, existingThreads = false) {
    await chats.saveProject({ ...project, ...patch, updatedAt: Date.now() }, existingThreads);
  }
  function chat(thread?: Thread, group = "") {
    if (thread?.coordinator) return openProject(thread.projectId);
    if (thread?.projectId && thread.parentId === thread.projectId && chats.projects.some(p => p.id === thread.projectId))
      return openProject(thread.projectId, { thread: thread.id });
    if (!thread) { setNewChatId(id => id + 1); setDraftSlate(false); }
    chats.open(thread, group); navigate("chat");
  }
  function history(group = "") { setHistoryProject(group); navigate("history"); }
  function artifact(id: string) {
    setDetailId(n => n + 1);
    if (id) open(id); else create({ ...draft(), projectId: scope || "" });
    requestAnimationFrame(() => {
      const fields = document.querySelector<HTMLDetailsElement>(".artifactFields");
      if (fields) { fields.open = true; fields.scrollIntoView({ block: "nearest" }); fields.querySelector("select")?.focus(); }
    });
  }
  function jumpToMessage(id: string) {
    if (dock.expanded) dock.patch({ expanded: false });
    navigate("chat");
    requestAnimationFrame(() => {
      const message = document.getElementById("message-" + id);
      message?.focus({ preventScroll: true });
      message?.scrollIntoView({ block: "center" });
    });
  }
  const saved = useMemo(() => reports.filter(hasWork).sort((a, b) => b.updated - a.updated), [reports]);
  function changeFinding(row: Finding, next: FindingState) {
    if (row.report) {
      const severity = next.level === "Unrated" ? undefined : next.level;
      setReports(old => old.map(report => report.id !== row.report?.id ? report : {
        ...report, updated: Date.now(), artifact: { ...report.artifact, severity, validation: next.validation },
      }));
    } else if (chats.thread) {
      chats.update(chats.thread.id, { findingEdits: { ...chats.thread.findingEdits, [row.id]: next } });
    }
  }
  const artifactTab = panels.find(p => p.kind === "artifact" || p.kind === "new");
  const projectThreads = artifactTab || panels.some(p => p.kind === "tasks")
    ? searchHistory(chats.threads, "", false, scope ?? "") : [];
  // Keep the open archived chat readable without adding it to the Tasks panel.
  const artifactThreads = page === "chat" && chats.thread?.archived && chats.thread.projectId === scope
    ? [chats.thread, ...projectThreads] : projectThreads;
  const artifacts = artifactTab ? [
    ...artifactThreads.flatMap(thread => thread.turns.slice().reverse().filter(turn => turn.response).map(turn => ({
      id: turn.id, label: turn.kind === "Artifact" ? turnArtifact(turn).title : turn.prompt.slice(0, 72), group: thread.id === chats.thread?.id ? t("artifacts.currentChat") : t("artifacts.projectConversations"),
      read: () => ({ ...turnArtifact(turn), provenance: thread.title + " · " + turn.model }),
    }))),
    ...saved.filter(r => (r.projectId || "") === (scope || "")).map(report => ({
      id: "report:" + report.id, label: label(report), group: t("bar.reports"),
      read: () => ({ title: label(report), content: markdown(report), provenance: "Report · " + report.stage }),
    })),
  ] : [];
  const preferred = active ? "report:" + active.id : chats.thread?.turns.findLast(t => t.response)?.id;
  const initialArtifact = (artifacts.find(item => item.id === preferred) ?? artifacts[0])?.id;
  // Pin every reader independently so the next reply cannot take over a tab.
  const unpinned = panels.filter(t => t.kind === "artifact" && !t.turnId);
  useEffect(() => {
    if (initialArtifact) for (const tab of unpinned) dock.edit(tab.id, { turnId: initialArtifact });
  }, [initialArtifact, unpinned.map(t => t.id).join()]);
  const visible = saved.filter(r => (filter === "All reports" || r.stage === filter) &&
    (r.title + " " + r.program).toLowerCase().includes(query.trim().toLowerCase()));
  // Only choose a default for a new chat with no saved choice. A disconnected
  // route must never silently transfer the user's draft to another provider.
  const selectedModel = useMemo(() => {
    if (chatSelection) return available.find(m => m.id === chatSelection)?.id ?? "";
    const choices = available.filter(m => chatProviders.includes(m.provider));
    return choices.find(m => m.source === "cli")?.id || choices.find(m => m.source !== "sponsored")?.id || choices[0]?.id || "";
  }, [available, chatSelection]);
  // A monitor that sees a change starts a reply in the chat that created it.
  useMonitorWakes(bridge, chats, models, selectedModel);
  // Scans and fixes started on the Findings page each run as a reply in a chat of their own.
  useSecurityRuns(bridge, chats, models);
  function openChat(id: string) { const thread = chats.threadById(id); if (thread) chat(thread); }
  const folderScope = chats.projectId ? "project-" + chats.projectId : "thread-" + chats.currentId;
  function showPanel() {
    if (selectedPanel) dock.select(selectedPanel);
    else dock.add({ kind: "new" });
  }

  function updateConnection(next: Connection) {
    setConnections(old => {
      if (next.account && !next.connected) return old.filter(c => c.account !== next.account);
      if (next.account && !old.some(c => c.account === next.account))
        return old.flatMap(c => c.provider === "custom" && !c.account ? [next, c] : [c]);
      return old.map(c => c.provider === next.provider && c.account === next.account ? next : c);
    });
  }
  const hub = useHubInstall(bridge, updateConnection);
  // A local model starts loading as soon as it is picked, so it is ready by the time a message is sent.
  // A failure shows here, and sending a message tries again.
  function startLocal(id: string) {
    if (id.startsWith("local:")) bridge.startLocalModel(id).catch(err => setError(message(err)));
  }
  const connectModel: ConnectModel = async ({ provider, modelId }, key) => {
    if (loading) throw new Error("Wait for the model list to load, then try again.");
    const id = provider + ":" + modelId;
    // The main process checks the exact route before replacing a saved credential.
    const next = await bridge.configure(provider, key, "", undefined, id);
    const model = next.models.find(m => m.provider === provider && m.id === id && currentModel(m, next.connected));
    if (!next.connected || next.provider !== provider || !model)
      throw new Error("This key did not return the requested model.");
    updateConnection(next);
    includeForChat(model);
    return model.id;
  };

  // Re-read prices and availability when the picker is used and while active.
  // Never substitute a key-backed ID for a shared model if the offer disappears.
  const deploymentPage = useRef(false);
  deploymentPage.current = settings === "deployments";
  const latest = useRef(connections);
  latest.current = connections;
  useEffect(() => {
    let disposed = false;
    let checking = false;
    let lastCheck = 0;
    // A CLI login can finish in another window. Only adopt a new connection
    // if this exact disconnected record is still current on return.
    let checkingClaude = false;
    async function detectClaudeLogin() {
      const row = latest.current.find(c => c.provider === "claude" && !c.connected);
      if (!row || checkingClaude || document.hidden) return;
      checkingClaude = true;
      try {
        const next = await bridge.refresh("claude");
        if (!disposed && next.connected) setConnections(old => old.map(item => item === row ? next : item));
      } catch { /* The provider row remains available for manual refresh. */ }
      finally { checkingClaude = false; }
    }
    window.addEventListener("focus", detectClaudeLogin);
    async function refresh() {
      if (checking || document.hidden || Date.now() - lastCheck < 5000) return;
      lastCheck = Date.now();
      checking = true;
      // Local models are looked for even when none were found before, so a newly installed one shows up on its own.
      const automatic = latest.current.filter(c => c.provider === "local" || c.account === managedGlimmer ||
        !(deploymentPage.current && c.provider === "huggingface") && c.connected && !c.gateway?.modelIds?.length &&
        ["vercel", "openrouter", "litellm", "nvidia", "huggingface", "custom"].includes(c.provider));
      await Promise.allSettled([
        bridge.sponsoredModels().catch(() => []).then(rows => { if (!disposed) setShared(rows); }),
        ...automatic.map(async c => {
          const next = await bridge.refresh(c.account ?? c.provider);
          if (!disposed) setConnections(old => old.map(item => item === c ? next : item));
        }),
      ]);
      checking = false;
    }
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    const events = ["focus", "online", "nullwright-picker-open"];
    for (const event of events) window.addEventListener(event, refresh);
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("focus", detectClaudeLogin);
      for (const event of events) window.removeEventListener(event, refresh);
    };
  }, [bridge]);

  useEffect(() => {
    bridge.connections().then(setConnections).catch(err => setError(message(err))).finally(() => setLoading(false));
  }, [bridge]);
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const reduce = matchMedia("(prefers-reduced-transparency: reduce)");
    let alive = true;
    const apply = () => {
      const choice = theme === "system" ? (media.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = choice;
      setDark(choice === "dark");
      void bridge.glass(choice === "dark" && !reduce.matches).then(enabled => {
        if (alive) document.documentElement.dataset.glass = String(enabled);
      }).catch(() => { document.documentElement.dataset.glass = "false"; });
    };
    apply(); localStorage.setItem("theme", theme);
    media.addEventListener("change", apply);
    reduce.addEventListener("change", apply);
    return () => {
      alive = false; media.removeEventListener("change", apply); reduce.removeEventListener("change", apply);
    };
  }, [theme, bridge]);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(reports.filter(hasWork)));
      setUnsaved(false);
    } catch { setUnsaved(true); }
  }, [reports]);
  function open(id: string) {
    navigate("reports");
    if (!tabs.includes(id)) setTabs(old => [...old, id]);
    setCurrent(id);
  }
  function create(report = draft()) {
    const empty = !hasWork(report) && reports.find(r => !hasWork(r) && r.format === report.format && r.projectId === report.projectId);
    if (empty) return open(empty.id);
    setReports(old => [report, ...old]);
    open(report.id);
  }
  function close(id: string) {
    const other = tabs.filter(tab => tab !== id);
    setTabs(other);
    if (current === id) setCurrent(other.at(-1) || "");
    setReports(old => old.filter(r => r.id !== id || hasWork(r)));
  }
  function show(value: Filter) { navigate("reports"); setCurrent(""); setFilter(value); setQuery(""); }
  function find() { show("All reports"); requestAnimationFrame(() => search.current?.focus()); }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (e.key === "Escape" && settings) { setSettings(undefined); return; }
      if (editing || !(e.metaKey || e.ctrlKey)) return;
      switch (e.key.toLowerCase()) {
        case "t": if (settings || !panel) return; dock.add({ kind: "new" }); break;
        case "n": chat(); break;
        case "o": picker.current?.click(); break;
        case "k": if (page === "reports") find(); else history(); break;
        case ",": setSettings("general"); break;
        case "b": if (e.shiftKey && !settings) toggle("browser"); else setCollapsed(!collapsed); break;
        default: return;
      }
      e.preventDefault();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  async function load(file: File) {
    setError("");
    try {
      if (file.size > 1024 * 1024) throw new Error(t("reports.fileTooLarge"));
      create(importReport(await file.text()));
    } catch (err) { setError(message(err)); }
  }
  // Back and forward through the pages and chats visited in this window.
  type Place = { page: typeof page; thread?: string | undefined; report?: string | undefined; filter?: Filter | undefined; group?: string | undefined };
  const here: Place = { page, thread: page === "chat" ? chats.thread?.id : undefined, report: page === "reports" ? current || undefined : undefined,
    filter: page === "reports" && !current ? filter : undefined, group: page === "history" ? historyProject : page === "project" ? chats.projectId : undefined };
  const hereKey = JSON.stringify(here);
  const trail = useRef<{ list: string[]; at: number; moving: string | undefined }>({ list: [], at: -1, moving: undefined });
  const [, retrace] = useState(0);
  useEffect(() => {
    const path = trail.current;
    if (path.moving !== undefined) { path.moving = undefined; if (path.list[path.at] === hereKey) return; }
    if (path.list[path.at] === hereKey) return;
    path.list = [...path.list.slice(0, path.at + 1), hereKey].slice(-50);
    path.at = path.list.length - 1;
    retrace(n => n + 1);
  }, [hereKey]);
  function go(step: -1 | 1) {
    const path = trail.current, target = path.list[path.at + step];
    if (!target) return;
    path.at += step; retrace(n => n + 1);
    if (target === hereKey) return;
    path.moving = target;
    const place = JSON.parse(target) as Place;
    if (place.page === "chat") chat(place.thread ? chats.threadById(place.thread) : undefined);
    else if (place.page === "project") {
      const project = chats.projects.find(p => p.id === place.group);
      if (project) enterProject(project); else browseProjects();
    }
    else if (place.page === "reports") { if (place.report) open(place.report); else show(place.filter ?? "All reports"); }
    else if (place.page === "history") history(place.group);
    else navigate(place.page);
  }
  const canBack = trail.current.at > 0, canForward = trail.current.at < trail.current.list.length - 1;
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null);
  const travel = <>
    <button className="icon travel" title="Back" aria-label="Back" disabled={!canBack} onClick={() => go(-1)}><ChevronLeft/></button>
    <button className="icon travel" title="Forward" aria-label="Forward" disabled={!canForward} onClick={() => go(1)}><ChevronRight/></button>
  </>;

  const projectList = useMemo(() => {
    const latest = new Map<string, number>();
    for (const row of chats.threads) if (row.turns.length) latest.set(row.projectId, Math.max(row.updated, latest.get(row.projectId) ?? 0));
    return chats.projects.map(p => ({ ...p, updatedAt: Math.max(p.updatedAt ?? 0, latest.get(p.id) ?? 0) }));
  }, [chats.projects, chats.threads]);
  return <BarSlot.Provider value={barSlot}><div className={"nw " + bridge.platform + (inProjects ? " pj-workspace" : "")}>
    <AgentActivityBar bridge={bridge}/>
    <ModelRankings bridge={bridge}>
    <input hidden type="file" ref={picker} accept=".md,.markdown" onChange={e => {
      const file = e.target.files?.[0]; e.target.value = ""; if (file) void load(file);
    }}/>
    {editing && <EditDialog editing={editing} close={() => setEditing(undefined)} chats={chats} created={id => {
      if (page === "chat" && !chats.thread) chats.chooseProject(id); else chat(undefined, id);
    }}/>}
    {dock.issue && <div role="alert" className="toast">{dock.issue}</div>}
    {chats.issue && <div role="alert" className="toast">{chats.issue}</div>}
    {error && <div role="alert" className="toast">{error}<button className="icon" onClick={() => setError("")}><X/></button></div>}
    {unsaved && <div role="alert" className="toast">{t("reports.storageFull")}</div>}
    <RequestPreviewDialog bridge={bridge}/>
    {account.page && <AccountDialog account={account}/>}
    {settings && <Settings account={<AccountSettings account={account} cloud={openCloud}/>} hub={hub} section={settings} choose={id => {
      if (chats.thread) chats.update(chats.thread.id, { modelId: id });
      setChatSelection(id); localStorage.setItem("chatModel", id); startLocal(id); navigate(chats.thread?.coordinator ? "project" : "chat");
    }} attach={attach} step={setSettings} bridge={bridge} theme={theme} changeTheme={setTheme} back={() => setSettings(undefined)}
      loading={loading} connections={connections} sponsored={sponsored} update={updateConnection}/>}
    <div className={"layout" + (collapsed ? " collapsed" : "")}>
      <aside inert={collapsed}>
        <div className="tools drag">
          <button className="icon" title={t("nav.hideSidebar")} onClick={() => setCollapsed(true)}><PanelLeft/></button>
          <span className="spacer"/>{travel}
        </div>
        <button className="identity" onClick={() => chat()}><img className="brand" src={sidebarIcon} width={24} height={24} alt="" draggable={false}/>Martyn<span className="spacer"/><SquarePen/></button>
        <nav>
          <button aria-current={page === "chat" && !chats.thread ? "page" : undefined} onClick={() => chat()}><SquarePen/>{t("nav.newChat")}</button>
          <button onClick={openCloud}><Cloud/>{t("nav.cloudWorkspace")}</button>
          <div className="pj-nav-row">
            <button aria-current={page === "projects" ? "page" : undefined} onClick={() => browseProjects()}><ProjectGlyph size={17}/>{t("nav.projects")}<small>Beta</small></button>
            <button className="icon" disabled={!chats.ready} title="Create project" aria-label="Create project" onClick={() => browseProjects(true)}><Plus/></button>
          </div>
          <button aria-current={page === "findings" ? "page" : undefined} onClick={() => navigate("findings")}><ShieldCheck/>{t("nav.findings")}</button>
          <button aria-current={page === "reports" ? "page" : undefined} onClick={() => show("All reports")}><Files/>{t("nav.allReports")}<span className="spacer"/><small>{saved.length || ""}</small></button>
          <button aria-current={page === "vault" ? "page" : undefined} onClick={() => navigate("vault")}><Network/>{t("nav.vault")}</button>
          <button aria-current={page === "artex" ? "page" : undefined} onClick={() => navigate("artex")}><Crosshair/>{t("nav.artex")}</button>
          <button aria-current={page === "history" && !historyProject ? "page" : undefined} onClick={() => history()}><History/>{t("nav.history")}</button>
        </nav>
        <div className="sideScroll">
          <ThreadList openProject={openProject} newProject={() => browseProjects(true)} chats={chats} bridge={bridge} edit={setEditing} open={chat} history={history} active={page === "chat"} historyProject={page === "history" ? historyProject : page === "project" ? chats.projectId : ""}/>
          {saved.length > 0 && <>
            <div className="sideHead"><h3>{t("nav.recentReports")}</h3></div>
            <nav>{saved.slice(0, 6).map(r => <button key={r.id} aria-current={active?.id === r.id ? "page" : undefined} onClick={() => open(r.id)}>
              <FileText/><span>{label(r)}</span>
            </button>)}</nav>
          </>}
        </div>
        <span className="spacer"/>
        <nav>
          <button onClick={() => setSettings("plugins")}><FolderCog/>{t("nav.customize")}</button>
          <button onClick={() => picker.current?.click()}><FolderOpen/>{t("nav.importReport")}</button>
        </nav>
        <SidebarProfile account={account} settings={setSettings} cloud={openCloud}/>
      </aside>
      <div className="workspaceBody">
        <div className="canvas">
        {inProjects ? page === "projects" && <div className="bar tools drag">
          {collapsed && <><button className="icon" title={t("nav.showSidebar")} onClick={() => setCollapsed(false)}><PanelLeft/></button>{travel}</>}
        </div> : <div className="bar tools drag">
          {collapsed && <><button className="icon" title={t("nav.showSidebar")} onClick={() => setCollapsed(false)}><PanelLeft/></button>{travel}</>}
          {!!tabs.length && <button className="icon pinned" aria-pressed={page === "chat"} title={t("bar.conversation")} onClick={() => navigate("chat")}><MessageSquare/></button>}
          {!!tabs.length && <div className="tabs">{tabs.map(id => {
            const report = reports.find(r => r.id === id);
            if (!report) return null;
            return <div className="tab" data-active={active?.id === id} key={id}>
              <button onClick={() => open(id)} title={label(report)}><FileText/><span>{label(report)}</span></button>
              <button title={t("bar.closeTab")} onClick={() => close(id)}><X/></button>
            </div>;
          })}</div>}
          {!!tabs.length && <button title={t("bar.newReportTab")} className="icon" onClick={() => create()}><Plus/></button>}
          <div className="barTitle" ref={setBarSlot}/>
          <ChatSwitches bridge={bridge} hasLocal={models.some(m => m.provider === "local")} fail={setError}
            slate={page === "chat" ? { on: chats.thread ? chats.thread.cleanSlate ?? false : draftSlate,
              toggle: () => chats.thread ? chats.update(chats.thread.id, { cleanSlate: !(chats.thread.cleanSlate ?? false) }) : setDraftSlate(on => !on) } : undefined}/>
          <div className="workspaceActions" role="group" aria-label="Workspace actions">
            <ShareButton bridge={bridge} report={active} thread={page === "chat" ? chats.thread : undefined} draft={page === "chat" ? chats.draft : ""}/>
            <ActionMenu label="Workspace tools" icon={
              <svg viewBox="0 0 16 16" stroke="currentColor" fill="none" strokeLinecap="round" aria-hidden>
                <circle cx="4" cy="4.5" r="2"/><circle cx="4" cy="11.5" r="2"/><path d="M9 4.5h5M9 11.5h5"/>
              </svg>
            }>
              <button role="menuitem" onClick={openCloud}><Cloud/>{t("nav.cloudWorkspace")}</button>
              <button role="menuitem" onClick={() => toggle("tasks")}><ListChecks/>{t("nav.tasks")}</button>
              <button role="menuitem" onClick={() => toggle("activity")}><Activity/>Activity</button>
              <button role="menuitem" onClick={() => toggle("changes")}><FileDiff/>Changes</button>
              <hr/>
              <button role="menuitem" onClick={() => toggle("browser")}><Globe/>{t("bar.browser")}</button>
              <button role="menuitem" onClick={() => toggle("pdf")}><File/>{t("bar.documents")}</button>
              <button role="menuitem" onClick={() => toggle("artifact")}><PanelsTopLeft/>{t("bar.artifacts")}</button>
              <button role="menuitem" onClick={() => toggle("reports")}><Layers/>{panel === "reports" ? t("bar.hideReportArtifacts") : t("bar.showReportArtifacts")}</button>
              <hr/>
              <button role="menuitem" onClick={() => setSettings("providers")}><SlidersHorizontal/>{t("bar.providerSettings")}</button>
            </ActionMenu>
            {!panel && <ThreadTip label={t("bar.showSidePanel")}><button className="icon panelAction"
              aria-label={t("bar.showSidePanel")} onClick={showPanel}><PanelRight/></button></ThreadTip>}
          </div>
        </div>}
        <main key={page + (page === "reports" ? (current || filter) + detailId : page === "history" ? historyProject : "")}>
          {page === "chat" && dark && <HomeBackdrop fresh={chats.ready && !chats.thread}/>}
          {page === "project" && chats.project && chats.thread?.coordinator ?
            <ProjectSpace key={chats.project.id + (projectEntry.thread ?? "")} project={chats.project} coordinator={chats.thread}
              save={(patch, existing) => saveProject(chats.project!, patch, existing)} back={() => browseProjects()}
              initialThread={projectEntry.thread} initialSettings={projectEntry.settings} tasksRequest={projectEntry.tasks}
              showSidebar={collapsed ? () => setCollapsed(false) : undefined}
              bridge={bridge} chats={chats} models={available} selection={selectedModel} connectModel={connectModel} loading={loading} draftSlate={draftSlate}
              reports={saved} select={startLocal} settings={setSettings} edit={setEditing} newChat={() => chat(undefined, chats.projectId)}
              vault={() => navigate("vault")} view={target => { navigate("chat"); view(target); }}
              openFinding={(turnId, title) => { navigate("chat"); dock.view({ kind: "reports", turnId, title }); }}
              report={summary => create({ ...draft(), projectId: chats.projectId, threadId: chats.currentId, title: chats.project!.name, summary })}/> :
          page === "projects" || page === "project" ? <ProjectBrowser projects={projectList} open={openProject} create={addProject} remove={chats.removeProject}
            creating={creatingProject} cancelCreate={() => setCreatingProject(false)}
            settings={id => openProject(id, { settings: true })}
            update={(id, patch) => {
              const item = chats.projects.find(p => p.id === id);
              if (item) void saveProject(item, patch).catch(err => setError(message(err)));
            }}/> :
          page === "chat" ? <Conversation bridge={bridge} connectModel={connectModel} key={chats.thread?.id || "new" + newChatId} chats={chats} models={models} loading={loading} draftSlate={draftSlate}
            reports={saved} openFinding={(turnId, title) => dock.view({ kind: "reports", turnId, title })}
            selection={selectedModel}
            select={id => { setChatSelection(id); localStorage.setItem("chatModel", id); startLocal(id); }}
            settings={setSettings} view={view} vault={() => navigate("vault")} edit={setEditing} newChat={() => chat(undefined, chats.projectId)}
            report={summary => { create({ ...draft(), projectId: chats.projectId, threadId: chats.currentId, title: chats.thread?.title || "", summary }); view({kind:"reports"}); }}/> :
          page === "vault" ? <Vault bridge={bridge} attach={attach}/> :
          page === "artex" ? <Artex bridge={bridge} attach={attach}/> :
          page === "findings" ? <Findings bridge={bridge} models={models} selection={selectedModel} openChat={openChat} attach={attach}/> :
          page === "history" ? <ChatHistory chats={chats} project={contextProject} open={chat} create={() => chat(undefined, historyProject)} edit={setEditing}/> :
          active ? <Editor connectModel={connectModel} projects={chats.projects} report={active} bridge={bridge} selection={selection} select={id => { setSelection(id); localStorage.setItem("model", id); startLocal(id); }}
            models={models} settings={setSettings} update={changes => setReports(old =>
              old.map(r => r.id === current ? { ...r, ...changes, updated: Date.now() } : r))}/> :
          <div className="scroll"><div className="library">
            <header><h1>{filterName(filter)}</h1><span className="spacer"/>
              <button className="secondary" onClick={() => picker.current?.click()}><FolderOpen/>{t("reports.import")}</button>
              <button className="primary" onClick={() => create()}><Plus/>{t("nav.newReport")}</button>
            </header>
            <div className="segments reportFilters">{filters.map(value => <button key={value} aria-pressed={filter === value} onClick={() => show(value)}>
              {filterName(value)}</button>)}</div>
            <label className="search"><Search/><input ref={search} placeholder={t("reports.search")} value={query} onChange={e => setQuery(e.target.value)}/>
              {query ? <button className="icon" title={t("reports.clearSearch")} onClick={() => setQuery("")}><X/></button> : <kbd>{bridge.platform === "darwin" ? "⌘K" : "Ctrl K"}</kbd>}
            </label>
            {!visible.length && <div className="empty">
              <span className="paperIcon"><FilePlus2/></span>
              <h2>{query ? t("reports.noMatches") : filter === "All reports" ? t("reports.startFirst") : t("reports.noneHere")}</h2>
              <p>{query ? t("reports.tryAnother") : t("reports.startHint")}</p>
              {!query && <div className="actions"><button className="secondary" onClick={() => create(draft("immunefi"))}><FileText/>Immunefi</button>
                <button className="secondary" onClick={() => create(draft("cantina"))}><FileText/>Cantina</button></div>}
            </div>}
            {visible.map(r => {
              const Icon = stageIcon[r.stage];
              return <button className="reportRow" key={r.id} onClick={() => open(r.id)}>
                <Icon className={r.stage}/><span className="grow"><strong>{label(r)}</strong><small>{r.program || t("reports.noProgram")} · {r.format}</small></span>
                <small>{t(stageKey[r.stage])}</small><small>{new Date(r.updated).toLocaleDateString()}</small>
              </button>;
            })}
          </div></div>}
        </main>
        </div>
        {!inProjects && !!panels.length && <SidePanel key={chats.currentId} dock={dock} active={settings ? undefined : dock.active?.id}
          tabs={panels.map(tab => {
            const source = tab.kind === "artifact" ? artifacts.find(item => item.id === tab.turnId) : undefined;
            const detached = dock.floating.some(f => f.tab.id === tab.id);
            const visible = detached || (!settings && dock.visible.has(tab.id));
            return {
              id: tab.id, kind: tab.kind, number: tab.number, title: source?.label || tab.title,
              context: tab.kind === "activity" ? chats.thread?.title : tab.kind === "tasks" ? contextProject?.name || t("panel.personal") :
                tab.kind === "reports" ? (tab.turnId?.startsWith("chat:") ? chats.thread?.title : contextProject?.name || t("nav.allReports")) : undefined,
              content: <TabState id={tab.id} visible={visible} key={tab.turnId ?? tab.id} identity={tab.turnId}>
                {tab.kind === "new" ? <PanelLauncher dock={dock} tab={tab} visible={visible} scope={folderScope}
                  threadId={chats.currentId} thread={chats.thread} artifacts={artifacts}/> :
                  tab.kind === "page" || tab.kind === "file" ? <PanelPage readOnly={tab.kind === "file"} bridge={bridge}
                    rename={title => dock.edit(tab.id, { title })} attach={attach}/> :
                  tab.kind === "changes" ? <PanelChanges bridge={bridge} thread={chats.thread} visible={visible}
                    scope={folderScope} threadId={chats.currentId}/> :
                  tab.kind === "sideChat" ? <PanelChat bridge={bridge} models={models} selected={chats.thread?.modelId ?? selectedModel}
                    {...(!(chats.thread ? chats.thread.cleanSlate : draftSlate) && { learningScope: { thread: chats.currentId, project: chats.projectId } })}
                    settings={() => setSettings("providers")} attach={attach}/> :
                  tab.kind === "activity" ? <SessionActivity thread={chats.thread}
                  reveal={reveal?.tab === tab.id ? reveal.turn : undefined} onReveal={() => setReveal(undefined)}
                  open={id => {
                    if (page !== "chat") navigate("chat");
                    view({ kind: "artifact", turnId: id });
                  }}
                  jump={jumpToMessage}/> :
                  tab.kind === "findings" ? <Findings compact bridge={bridge} models={models} selection={selectedModel} openChat={openChat} attach={attach}/> :
                  tab.kind === "terminal" ? <TerminalPane bridge={bridge} tabId={tab.id}/> :
                  tab.kind === "tasks" ? <Tasks currentId={chats.currentId} stop={chats.stop} key={scope || ""} project={scope || ""} threads={projectThreads}
                  open={id => view({ kind: "artifact", turnId: id })}/> :
                  tab.kind === "reports" && tab.turnId ? <FindingDetail id={tab.turnId} thread={chats.thread}
                    reports={saved} edit={artifact} jump={jumpToMessage} change={changeFinding}/> :
                  tab.kind === "reports" ? <ArtifactPanel
                    reports={contextProject ? saved.filter(r => r.projectId === contextProject.id) : saved} onOpen={artifact}/> :
                  <Viewer detached={detached} kind={tab.kind} tabId={tab.id} bridge={bridge} url={tab.url} visible={visible}
                    describe={title => dock.edit(tab.id, { title })} artifact={source?.read()}
                    history={artifacts} selected={tab.turnId}
                    select={turnId => dock.edit(tab.id, { turnId })}/>}
              </TabState>,
            };
          })}/>}
      </div>
    </div>
    </ModelRankings>
  </div></BarSlot.Provider>;
}
