import { Activity, useEffect, useId, useRef, useState, type CSSProperties, type DragEvent } from "react";
import {
  Activity as ActivityIcon, Clock, Star, ArrowLeft, BookOpen, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronUp, FileDiff, FileText, Globe, ListChecks,
  ListTodo, Maximize2, MessageSquare, Minimize2, PanelLeft, PanelRight, Plus, Settings, X,
} from "lucide-react";
import { Conversation, type ConversationProps } from "../chat/Conversation";
import type { Project, Thread } from "../chat/history";
import type { Chats } from "../chat/useChats";
import { Tasks } from "../chat/Tasks";
import { SessionActivity } from "../chat/SessionActivity";
import { turnArtifact } from "../chat/Answer";
import { PanelChanges } from "../PanelTools";
import { TabState } from "../TabState";
import { Viewer } from "../viewer/Viewer";
import type { Panel } from "../panelLayout";
import { message } from "../reports";
import { ProjectActions, ProjectAppearance } from "./ProjectBrowser";
import { threadDefaults } from "./projectRuntime";
import { ProjectSchedule } from "./ProjectSchedule";
import { ProjectContext, ProjectSettings, type ProjectSection } from "./ProjectSettings";
import { ProjectThreads, ThreadActions, ThreadName, threadSections, threadView, type ThreadView } from "./ProjectThreads";
import { MenuAction, ProjectMenu, projectContextMenu } from "./ProjectMenu";
import "./projects.css";

type Props = ConversationProps & {
  project: Project; coordinator: Thread; back(): void; save(patch: Partial<Project>, existingThreads?: boolean): Promise<void>;
  tasksRequest?: number; showSidebar?: () => void; initialThread?: string; initialSettings?: boolean;
};
const panes = {
  schedule: ["Scheduled tasks", Clock], custom: ["Custom view", Star],
  threads: ["Threads", ListTodo], context: ["Context", BookOpen], tasks: ["Tasks", ListChecks],
  activity: ["Activity", ActivityIcon], changes: ["Changes", FileDiff], artifact: ["Artifacts", FileText],
  pdf: ["Documents", FileText], browser: ["Browser", Globe],
} as const;
type Pane = keyof typeof panes;
const extra = ["schedule", "custom", "tasks", "activity", "changes", "artifact", "pdf", "browser"] as const;
type Tab = Pane | `thread:${string}`;
const tabDrag = "application/x-martyn-project-tab";
const threadDrag = "application/x-project-thread";
function isThreadTab(key: Tab): key is `thread:${string}` { return key.startsWith("thread:"); }
function threadTab(id: string): Tab { return `thread:${id}`; }
type Layout = {
  split: number; hidden: boolean; tabs: Tab[]; active: Tab; thread?: string; view: ThreadView;
  sources: Partial<Record<Tab, string>>;
  custom?: { name: string; view: ThreadView; query: string };
};
function restore(key: string): Layout {
  const initial: Layout = { split: 47, view: threadView(), hidden: false, tabs: ["threads", "context"], active: "threads", sources: {} };
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!value || !Array.isArray(value.tabs)) return initial;
    const tabs = [...initial.tabs];
    for (const key of value.tabs) {
      if (typeof key === "string" && (key.startsWith("thread:") || extra.some(k => key === k)) && !tabs.includes(key as Tab))
        tabs.push(key as Tab);
    }
    const sources: Layout["sources"] = {};
    for (const pane of extra) if (tabs.includes(pane) && typeof value.sources?.[pane] === "string") sources[pane] = value.sources[pane];
    const custom = value.custom && typeof value.custom.name === "string" && typeof value.custom.query === "string"
      ? { name: value.custom.name.slice(0, 60), query: value.custom.query.slice(0, 240), view: threadView(value.custom.view) } : undefined;
    return { tabs, sources, custom, view: threadView(value.view), hidden: !!value.hidden, thread: value.thread,
      active: tabs.includes(value.active) ? value.active : "threads",
      split: Number.isFinite(value.split) ? Math.min(70, Math.max(30, value.split)) : 47 };
  } catch { return initial; }
}

export function ProjectSpace({ project, coordinator, save, back, showSidebar, tasksRequest, initialThread, initialSettings, ...props }: Props) {
  const { chats, models, bridge, selection, edit } = props;
  const storage = "martyn:project-layout:" + project.id;
  const [layout, setLayout] = useState<Layout>(() => {
    const saved = restore(storage);
    if (!initialThread) return saved;
    const tab = threadTab(initialThread);
    return saved.tabs.includes(tab) ? { ...saved, active: tab, hidden: false }
      : { ...saved, active: "threads", hidden: false, thread: initialThread };
  });
  const custom = layout.custom ?? { name: "", query: "", view: layout.view };
  const [scheduleRequest, requestSchedule] = useState<string>();
  const [renaming, setRenaming] = useState(false);
  const [editingThread, setEditingThread] = useState<string>();
  const [expanded, expand] = useState(false);
  const [section, setSection] = useState<ProjectSection | undefined>(initialSettings ? "General" : undefined);
  const [error, setError] = useState("");
  const [targets, setTargets] = useState<Partial<Record<Tab, Panel>>>({});
  const [order, setOrder] = useState<string[]>([]);
  const [insertAt, setInsertAt] = useState<number>();
  const [sizing, setSizing] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const paneId = useId();
  const { hidden, split } = layout;
  const inactive = !!(project.archived || project.paused);
  const threads = chats.threads.filter(t => t.projectId === project.id);
  const byId = new Map(threads.map(t => [t.id, t]));
  const find = (id: string) => byId.get(id);
  const tabs = layout.tabs.filter(key => !isThreadTab(key) || (key.slice(7) !== coordinator.id && byId.has(key.slice(7))));
  const active = tabs.includes(layout.active) ? layout.active : "threads";
  const selectedId = isThreadTab(active) ? active.slice(7) : active === "threads" ? layout.thread : undefined;
  const worker = selectedId && selectedId !== coordinator.id ? find(selectedId) : undefined;
  const listVisible = active === "threads" && !worker;
  const target = targets[active];
  const source = find(layout.sources[active] ?? "") ?? coordinator;
  // Keep the order on entry. Reading an unread result must not remove our place in that list.
  const steps = worker && !order.includes(worker.id)
    ? threadSections(threads, { ...layout.view, show: worker.archived ? "Archived threads" : "All" })
      .sections.flatMap(section => section.items.map(t => t.id))
    : order.filter(id => !!find(id));
  const at = worker ? steps.indexOf(worker.id) : -1;
  const previous = at > 0 ? steps[at - 1] : undefined;
  const next = at >= 0 ? steps[at + 1] : undefined;
  const [narrow, setNarrow] = useState(false);
  const [focused, setFocused] = useState(!!initialThread);
  const closed = hidden || (narrow && !focused);
  const full = !closed && (expanded || narrow);

  useEffect(() => {
    try { localStorage.setItem(storage, JSON.stringify(layout)); }
    catch { setError("Couldn’t remember the project layout."); }
  }, [storage, layout]);
  useEffect(() => {
    const resize = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 700));
    resize.observe(box.current!);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    if (!worker?.unread || closed) return;
    const read = () => { if (document.hasFocus()) chats.update(worker.id, { unread: false }); };
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, [worker?.id, worker?.unread, closed]);
  useEffect(() => {
    if (!closed) tabList.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, closed, full, layout.tabs]);
  useEffect(() => {
    if (worker && !closed && document.activeElement === document.body) {
      box.current?.querySelector<HTMLButtonElement>(".pj-worker-head button")?.focus({ preventScroll: true });
    }
  }, [worker?.id, closed]);

  function patch(change: Partial<Layout>) { setLayout(old => ({ ...old, ...change })); }
  function show(pane: Tab, thread?: string) {
    setFocused(true);
    patch({ active: pane, hidden: false, tabs: tabs.includes(pane) ? tabs : [...tabs, pane],
      ...((pane === "threads" || (isThreadTab(pane) && pane.slice(7) === layout.thread)) && { thread }) });
  }
  useEffect(() => { if (tasksRequest) show("tasks"); }, [tasksRequest]);
  function hide() { expand(false); patch({ hidden: true }); }
  function open(id: string) {
    if (id === coordinator.id) { expand(false); patch({ active: "threads", thread: undefined }); setFocused(false); }
    else if (tabs.includes(threadTab(id))) show(threadTab(id));
    else show("threads", id);
  }
  function returnToList() {
    show("threads");
    requestAnimationFrame(() => {
      const rows = box.current?.querySelectorAll<HTMLButtonElement>(".pj-row-open");
      const row = Array.from(rows ?? []).find(item => item.dataset.thread === worker?.id);
      (row ?? box.current?.querySelector<HTMLInputElement>(".pj-thread-search input"))?.focus();
    });
  }
  function closeTab(key: Tab) {
    if (key === "threads" || key === "context") return;
    const remaining = tabs.filter(t => t !== key);
    const destination = active === key ? remaining[Math.min(tabs.indexOf(key), remaining.length - 1)] : active;
    patch({ tabs: remaining, active: destination, sources: { ...layout.sources, [key]: undefined } });
    setTargets(old => ({ ...old, [key]: undefined }));
    requestAnimationFrame(() => tabList.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus());
  }
  function dropPosition(e: DragEvent) {
    const bar = tabList.current;
    if (!bar) return tabs.length;
    const rtl = getComputedStyle(bar).direction === "rtl";
    // Keep Threads and Context fixed at the start of the strip.
    for (let i = 2; i < bar.children.length; i++) {
      const { left, width } = bar.children[i].getBoundingClientRect();
      if ((e.clientX < left + width / 2) !== rtl) return i;
    }
    return tabs.length;
  }
  function drop(e: DragEvent) {
    setInsertAt(undefined);
    const id = e.dataTransfer.getData(threadDrag);
    const key = id && id !== coordinator.id && byId.has(id) ? threadTab(id)
      : tabs.find(t => t === e.dataTransfer.getData(tabDrag));
    if (!key || key === "threads" || key === "context") return;
    e.preventDefault();
    const before = dropPosition(e);
    const original = tabs.indexOf(key);
    const reordered = tabs.filter(t => t !== key);
    reordered.splice(before - Number(original >= 0 && original < before), 0, key);
    if (id) {
      const rows = box.current?.querySelectorAll<HTMLButtonElement>(".pj-thread-row:not([inert]) .pj-row-open");
      setOrder(Array.from(rows ?? [], row => row.dataset.thread!));
    }
    setFocused(true);
    patch({ tabs: reordered, active: key, hidden: false,
      ...(isThreadTab(key) && key.slice(7) === layout.thread && { thread: undefined }) });
  }
  function toggleResolved() {
    if (!worker || worker.turns.at(-1)?.status === "pending") return;
    chats.update(worker.id, { resolved: !worker.resolved });
    if (!worker.resolved && active === "threads") returnToList();
  }
  function showCoordinator(turnId: string) {
    setFocused(false);
    expand(false);
    requestAnimationFrame(() => document.getElementById("message-" + turnId)?.scrollIntoView({ block: "center" }));
  }
  function create() {
    if (inactive) return;
    const defaults = threadDefaults(project, coordinator);
    const blank = threads.find(t => t.modelId === (defaults.modelId || selection) && t.effort === defaults.effort &&
      !t.coordinator && !t.archived && !t.resolved && !t.turns.length && !chats.draftFor(t.id));
    open((blank ?? chats.projectThread(project, coordinator.modelId || selection)).id);
  }
  function settings(section: ProjectSection = "General") { setSection(section); }
  function change(patch: Partial<Project>) { void save(patch).catch(err => setError(message(err))); }
  function view(panel: Panel, owner = coordinator) {
    const kind = panel.kind === "reports" ? "artifact" : panel.kind;
    if (!Object.hasOwn(panes, kind)) return props.view(panel);
    setTargets(old => ({ ...old, [kind]: panel }));
    patch({ sources: { ...layout.sources, [kind]: owner.id } });
    show(kind as Pane);
  }
  function conversation(thread: Thread) {
    // Both columns share the same registry, persistence, streaming subscriptions
    // and approval path. Only the draft, permissions and send destination differ.
    const scoped: Chats = {
      ...chats, projectId: project.id, project, thread, currentId: thread.id, draft: chats.draftFor(thread.id),
      permission: thread.permission ?? project.permission ?? "Manual",
      setPermission: permission => chats.update(thread.id, { permission }),
      changeDraft: value => chats.changeDraft(value, thread.id),
      send: (model, options, wake) => chats.send(model, options, wake, thread.id),
      open: row => row ? open(row.id) : create(),
    };
    return <Conversation key={thread.id} {...props} chats={scoped}
      selection={project.modelId || selection} projectView={{ open, find, settings, showCoordinator,
        manageSchedule: scheduleRequest === thread.id, scheduleOpened: () => requestSchedule(undefined),
        tasks: () => view({ kind: "tasks" }, thread),
        reactions: thread.reactions,
        react: (id, icon) => {
          const reactions = { ...thread.reactions };
          if (reactions[id] === icon) delete reactions[id];
          else reactions[id] = icon;
          chats.update(thread.id, { reactions });
        },
        assignment: turn => threads.find(other => other.id !== thread.id && !other.archived && other.turns.some(t =>
          t.prompt === turn.prompt && (t.startedAt ?? 0) <= (turn.startedAt ?? 0) &&
          (t.endedAt ?? Infinity) >= (turn.startedAt ?? 0) && t.status !== "failed" && t.status !== "stopped")),
      }} newChat={create}
      view={panel => view(panel, thread)} edit={value => value.type === "project" ? settings() : edit(value)}/>;
  }
  const common = { project, models, threads, bridge, settings, close: () => setSection(undefined), save };
  function body() {
    if (active === "schedule") return <ProjectSchedule key={source.id} bridge={bridge} source={source} threads={threads}
      disabled={inactive} choose={id => patch({ sources: { ...layout.sources, schedule: id } })}
      manage={() => { open(source.id); requestSchedule(source.id); }}/>;
    if (active === "custom") return <div className="pj-pane pj-list-pane">
      <input className="pj-custom-title" aria-label="View name" value={custom.name} maxLength={60} placeholder="Custom view"
        onChange={e => patch({ custom: { ...custom, name: e.target.value } })}/>
      <ProjectThreads threads={threads} chats={chats} create={create} disabled={inactive}
        open={(id, ids, inTab) => { setOrder(ids); if (inTab) show(threadTab(id)); else open(id); }}
        view={custom.view} changeView={view => patch({ custom: { ...custom, view } })}
        query={custom.query} changeQuery={query => patch({ custom: { ...custom, query } })}/>
    </div>;
    if (active === "context") return <ProjectContext {...common} refresh={!section}/>;
    if (active === "threads" || isThreadTab(active)) {
      if (!worker) return null;
      return <>
        <div className="pj-worker-head" onContextMenu={projectContextMenu}>
          <button className="icon" aria-label="Back to threads" title="Back to threads" onClick={returnToList}><ChevronLeft/></button>
          {editingThread === worker.id
            ? <ThreadName thread={worker} chats={chats} done={() => setEditingThread(undefined)}/>
            : <button className="pj-thread-name" title={worker.title} aria-label={worker.title + ", rename thread"}
                onClick={() => setEditingThread(worker.id)}>{worker.title}</button>}
          <span className="spacer"/>
          {(previous || next) && <>
            <button className="icon" aria-label="Previous thread" title="Previous thread" disabled={!previous}
              onClick={() => previous && open(previous)}><ChevronUp/></button>
            <button className="icon" aria-label="Next thread" title="Next thread" disabled={!next}
              onClick={() => next && open(next)}><ChevronDown/></button>
          </>}
          <button className="icon" data-resolved={!!worker.resolved} disabled={worker.turns.at(-1)?.status === "pending"}
            aria-label={worker.resolved ? "Reopen" : "Resolve"} title={worker.resolved ? "Reopen" : "Resolve"}
            onClick={toggleResolved}><CheckCircle2/></button>
          <ThreadActions thread={worker} chats={chats} rename={() => setEditingThread(worker.id)}
            openTab={active === "threads" ? () => show(threadTab(worker.id)) : undefined}
            toggleResolved={toggleResolved} leave={() => isThreadTab(active) ? closeTab(active) : returnToList()}/>
        </div>
        {conversation(worker)}
      </>;
    }
    const tabId = "project-" + project.id + "-" + active + (active === "activity" && source !== coordinator ? "-" + source.id : "");
    const artifact = (id: string) => view({ kind: "artifact", turnId: id }, source);
    const entries = active === "artifact" ? threads.flatMap(t => t.turns.filter(m => !!m.response).map(turn => ({
      id: turn.id, label: turn.prompt.slice(0, 70), group: t.title, turn,
    }))).sort((a, b) => (b.turn.endedAt ?? 0) - (a.turn.endedAt ?? 0)) : [];
    const item = entries.find(m => m.id === target?.turnId) ?? entries[0];
    const checklist = source.turns.findLast(t => t.checklist)?.checklist;
    return <TabState key={tabId} id={tabId} visible={!closed}>
      {active === "tasks" ? <>
        {!!checklist?.length && <div className="pj-checklist">{checklist.map((task, i) =>
          <div key={i} data-done={task.done}>{task.done ? <Check/> : <ListTodo/>}{task.text}</div>)}</div>}
        <Tasks project={project.id} threads={threads.filter(t => !t.archived)} currentId={source.id} open={artifact} stop={chats.stop}/>
      </> : active === "activity" ? <SessionActivity thread={source} open={artifact} reveal={target?.turnId}
        onReveal={() => setTargets(old => ({ ...old, activity: undefined }))} jump={id => {
          open(source.id);
          requestAnimationFrame(() => document.getElementById("message-" + id)?.scrollIntoView({ block: "center" }));
        }}/> : active === "changes" ? <PanelChanges bridge={bridge} thread={source} threadId={source.id}
          scope={"project-" + project.id} visible={!closed}/> :
        <Viewer kind={active} tabId={tabId} bridge={bridge} visible={!closed} history={entries}
          selected={item?.id} select={artifact} artifact={item && turnArtifact(item.turn)} url={target?.url} describe={() => {}}/>}
    </TabState>;
  }
  return <div ref={box} className="pj-space" data-full={full} data-closed={closed} data-sizing={sizing}
    style={{ "--pj-split": split + "%" } as CSSProperties}>
    {section && <ProjectSettings {...common} initial={section} remove={id => chats.removeProject(id).then(back)}/>}
    {error && <div className="toast" role="alert">{error}<button onClick={() => setError("")}><X/></button></div>}
    <div className="pj-column pj-chat" inert={full}>
      <header className="pj-head drag" onContextMenu={projectContextMenu}>
        {showSidebar && <button aria-label="Show sidebar" className="icon" onClick={showSidebar}><PanelLeft/></button>}
        <ProjectAppearance project={project} size={28} onChange={change}/>
        {renaming ? <input className="pj-title pj-rename" aria-label="Project name" autoFocus maxLength={96}
          defaultValue={project.name} onFocus={e => e.currentTarget.select()} onBlur={e => {
            const name = e.currentTarget.value.trim();
            if (name && name !== project.name) change({ name });
            setRenaming(false);
          }} onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") e.currentTarget.value = project.name;
            if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
          }}/> : <button className="pj-title" aria-label={project.name + ", rename project"} onClick={() => setRenaming(true)}>{project.name}</button>}
        <ProjectActions project={project} update={change} settings={() => settings()} remove={async id => {
          await chats.removeProject(id);
          back();
        }} header={{
          back, rename: () => setRenaming(true), usage: () => settings("Usage"), create,
          unread: !!coordinator.unread, markRead: () => chats.update(coordinator.id, { unread: coordinator.unread ? false : "manual" }),
        }}/>
        <span className="spacer"/>
        <button aria-label="Project settings" title="Project settings" className="icon" onClick={() => settings()}><Settings/></button>
        {closed && <button className="icon" aria-label="Show side panel" onClick={() => { patch({ hidden: false }); setFocused(true); }}><PanelRight/></button>}
      </header>
      {conversation(coordinator)}
    </div>
    <div className="pj-divider" role="separator" tabIndex={closed || full ? -1 : 0} aria-orientation="vertical"
      aria-label="Resize Chat and Overview" aria-valuenow={split} aria-valuemin={30} aria-valuemax={70}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setSizing(true); }}
      onLostPointerCapture={() => setSizing(false)} onDoubleClick={() => patch({ split: 47 })}
      onPointerMove={e => {
        if (!sizing || !box.current) return;
        const rect = box.current.getBoundingClientRect();
        const width = getComputedStyle(box.current).direction === "rtl" ? rect.right - e.clientX : e.clientX - rect.left;
        patch({ split: Math.min(70, Math.max(30, Math.round(100 * width / rect.width))) });
      }}
      onKeyDown={e => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const direction = getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1;
        patch({ split: Math.max(30, Math.min(70, split + direction * (e.key === "ArrowLeft" ? -2 : 2))) });
      }}/>
    <div className="pj-column pj-overview" aria-label="Overview" inert={closed} onKeyDownCapture={e => {
      if (closed || section || e.defaultPrevented || e.nativeEvent.isComposing || e.repeat || e.shiftKey ||
        !(e.target instanceof HTMLElement) || e.target.closest("dialog,[popover],.interactionCard,[role=menu]")) return;
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (plain && e.key === "Escape") {
        if (e.target.closest("input,[contenteditable]") || (e.target instanceof HTMLTextAreaElement && e.target.value)) return;
        if (listVisible && e.target.closest(".pj-row-list")?.querySelector(".pj-selection:not([hidden])")) return;
        if (expanded) expand(false);
        else if (worker) returnToList();
        else return;
      } else {
        if (!worker || e.getModifierState("AltGraph") || e.target.closest("input,[contenteditable],select,[role=combobox]")) return;
        if (e.target instanceof HTMLTextAreaElement && (plain || e.target.value)) return;
        const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
        const chord = e.altKey && (e.ctrlKey || e.metaKey);
        const vertical = chord || (e.altKey && !e.currentTarget.closest(".darwin"));
        if (plain && e.key.toLowerCase() === "r") setEditingThread(worker.id);
        else if (previous && ((vertical && e.key === "ArrowUp") || (chord && e.key === (rtl ? "ArrowRight" : "ArrowLeft")))) open(previous);
        else if (next && ((vertical && e.key === "ArrowDown") || (chord && e.key === (rtl ? "ArrowLeft" : "ArrowRight")))) open(next);
        else if (chord && e.key === "Enter") toggleResolved();
        else return;
      }
      e.preventDefault();
      e.stopPropagation();
    }}>
      <header className="pj-head drag" data-drop={insertAt !== undefined}
        onDragOver={e => {
          const moving = e.dataTransfer.types.includes(tabDrag);
          if (!moving && !e.dataTransfer.types.includes(threadDrag)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = moving ? "move" : "copy";
          const bar = tabList.current;
          if (bar && bar.scrollWidth > bar.clientWidth) {
            const { left, right } = bar.getBoundingClientRect();
            bar.scrollLeft += e.clientX < left + 24 ? -24 : e.clientX > right - 24 ? 24 : 0;
          }
          setInsertAt(dropPosition(e));
        }}
        onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setInsertAt(undefined); }}
        onDrop={drop}>
        {full && <button className="icon" aria-label="View coordinator" onClick={() => { expand(false); setFocused(false); }}><ArrowLeft/></button>}
        <div role="tablist" aria-label="Pane tabs" className="pj-tabs" ref={tabList} onKeyDown={e => {
          if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !(e.target instanceof HTMLElement) ||
            e.target.getAttribute("role") !== "tab") return;
          if (e.key === "Delete") { e.preventDefault(); closeTab(active); return; }
          const direction = getComputedStyle(e.currentTarget).direction === "rtl" ? -1 : 1;
          const index = tabs.indexOf(active);
          const move = e.key === "ArrowRight" ? direction : e.key === "ArrowLeft" ? -direction : 0;
          const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 :
            move ? (index + move + tabs.length) % tabs.length : undefined;
          if (to === undefined) return;
          e.preventDefault();
          show(tabs[to], layout.thread);
          requestAnimationFrame(() => tabList.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus());
        }}>
          {tabs.map((key, index) => {
            const tabThread = isThreadTab(key) ? find(key.slice(7)) : undefined;
            const [label, Icon] = key === "custom" ? [custom.name.trim() || "Custom view", Star] as const :
              isThreadTab(key) ? [tabThread?.title ?? "Thread", MessageSquare] as const : panes[key];
            const canClose = key !== "context" && key !== "threads";
            return <div key={key} draggable={canClose} onDragStart={e => {
              e.dataTransfer.setData(tabDrag, key);
              e.dataTransfer.effectAllowed = "move";
            }} onDragEnd={() => setInsertAt(undefined)}
              data-insert={insertAt === index ? "before" : index + 1 === tabs.length && insertAt === tabs.length ? "after" : undefined}
              onAuxClick={e => { if (e.button === 1 && canClose) closeTab(key); }}>
              <button role="tab" aria-selected={active === key} tabIndex={active === key ? 0 : -1}
                aria-controls={active === key ? paneId : undefined} title={label}
                onClick={() => key === "threads" && active === key && worker ? returnToList() : show(key, layout.thread)}>
                <Icon/><span>{label}</span>{tabThread?.unread && <i aria-label="Unread"/>}
              </button>
              {canClose && <button className="icon" aria-label={"Close " + label} onClick={() => closeTab(key)}><X/></button>}
            </div>;
          })}
        </div>
        <ProjectMenu label="New tab" icon={<Plus/>} align="start">
          <MenuAction onClick={() => {
            patch({ sources: { ...layout.sources, schedule: worker?.id ?? layout.sources.schedule ?? coordinator.id } });
            show("schedule");
          }}><Clock/>Scheduled tasks</MenuAction>
          <MenuAction onClick={() => {
            if (!layout.custom) patch({ custom });
            show("custom");
          }}><Star/>Custom view</MenuAction>
          <hr/>
          <MenuAction disabled={inactive} onClick={create}><Plus/>New thread</MenuAction>
          <hr/>
          {extra.filter(key => key !== "schedule" && key !== "custom").map(key => {
            const [label, Icon] = panes[key];
            return <button key={key} type="button" role="menuitemcheckbox" aria-checked={tabs.includes(key)}
              onClick={() => view({ kind: key }, worker ?? coordinator)}>
              <Icon/>{label}<span className="pj-menu-hint"/>{tabs.includes(key) && <Check/>}
            </button>;
          })}
        </ProjectMenu>
        <span className="spacer"/>
        {!narrow && <button aria-label={expanded ? "Collapse" : "Expand"} className="icon" onClick={() => expand(!expanded)}>
          {expanded ? <Minimize2/> : <Maximize2/>}</button>}
        <button className="icon" aria-label="Toggle side panel" onClick={hide}><PanelRight/></button>
      </header>
      <div id={paneId} role="tabpanel" className="pj-content" aria-label={worker?.title ?? (isThreadTab(active) ? "Thread" : panes[active][0])}>
        <Activity mode={listVisible ? "visible" : "hidden"}>
          <div className="pj-pane pj-list-pane">
            <ProjectThreads threads={threads} chats={chats} create={create}
              open={(id, ids, inTab) => { setOrder(ids); if (inTab) show(threadTab(id)); else open(id); }}
              view={layout.view} changeView={view => patch({ view })}
              disabled={inactive}/>
          </div>
        </Activity>
        {!listVisible && <div className="pj-pane" data-worker={!!worker} key={worker?.id ?? active}>{body()}</div>}
      </div>
    </div>
  </div>;
}
