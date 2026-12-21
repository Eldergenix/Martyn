import { useEffect, useRef, useState } from "react";
import {
  Camera, Check, CheckCircle2, ChevronDown, Circle, CircleAlert, Ellipsis, GitPullRequest, Globe,
  Hand, ListFilter, LoaderCircle, MessageCircleMore, Pin, Search, Square, SquareCheck, X,
} from "lucide-react";
import type { Chats } from "../chat/useChats";
import { searchHistory, type Thread } from "../chat/history";
import { useReplyPreview } from "../chat/replyPreview";
import { useReplyActivity } from "../chat/replyActivity";
import { activityLabel } from "../chat/ActivityStream";
import { Elapsed, ReplyTime, workLabel } from "../chat/TurnProgress";
import { ConfirmRemoval } from "./ProjectBrowser";
import { MenuAction, MenuChoice, ProjectMenu, Submenu, projectContextMenu } from "./ProjectMenu";

const states = ["In progress", "Needs attention", "Ready", "Resolved"] as const;
function status(thread: Thread) {
  const last = thread.turns.at(-1);
  if (last?.status === "pending") return states[0];
  if (thread.resolved) return states[3];
  if (last?.status === "review" || last?.status === "failed" || last?.status === "stopped") return states[1];
  return states[2];
}
function selectable(thread: Thread) {
  return thread.turns.at(-1)?.status !== "pending" && !thread.resolved && !thread.archived;
}

const groups = ["None", "Status", "Date"] as const;
const sorts = ["Last activity", "Name", "Date created"] as const;
const filters = ["All", "Unread", "Archived threads"] as const;
export type ThreadView = {
  group: typeof groups[number];
  sort: typeof sorts[number];
  show: typeof filters[number];
};
export function threadView(saved?: ThreadView): ThreadView {
  const group = saved && groups.includes(saved.group) ? saved.group : "Status";
  return {
    group,
    sort: saved && sorts.includes(saved.sort) ? saved.sort : group === "Date" ? "Last activity" : "Date created",
    show: saved && filters.includes(saved.show) ? saved.show : "All",
  };
}

type Actions = {
  chats: Chats;
  open(id: string, order: string[], inTab: boolean): void;
  create(): void;
  disabled: boolean;
};

type ThreadActionsProps = Pick<Actions, "chats"> & {
  rename(): void;
  thread: Thread; leave?(): void; openTab?(): void; toggleResolved?(): void;
};
export function ThreadActions({ thread, chats, rename, leave, openTab, toggleResolved }: ThreadActionsProps) {
  const [deleting, setDeleting] = useState(false);
  const turn = thread.turns.at(-1);
  const running = turn?.status === "pending";
  const { id, archived, pinned, resolved, unread } = thread;
  return <>
    <ProjectMenu label={"More options for " + thread.title} icon={<Ellipsis/>}>
      {openTab && <MenuAction onClick={openTab}>Open in new tab</MenuAction>}
      <MenuAction shortcut="u" onClick={() => {
        chats.update(id, { unread: unread ? false : "manual" });
        if (!unread) leave?.();
      }}>{unread ? "Mark as read" : "Mark as unread"}</MenuAction>
      <MenuAction shortcut="r" onClick={rename}>Rename</MenuAction>
      <MenuAction shortcut="p" onClick={() => chats.update(id, { pinned: !pinned })}>{pinned ? "Unpin" : "Pin"}</MenuAction>
      {running ? <MenuAction onClick={() => chats.stop(turn)}>Stop</MenuAction> :
        <MenuAction shortcut="a" onClick={toggleResolved ?? (() => chats.update(id, { resolved: !resolved }))}>{resolved ? "Reopen" : "Resolve"}</MenuAction>}
      <hr/>
      <MenuAction disabled={running} onClick={() => { chats.update(id, { archived: !archived }); leave?.(); }}>
        {archived ? "Unarchive" : "Archive"}
      </MenuAction>
      <MenuAction danger disabled={running} shortcut="backspace" onClick={() => setDeleting(true)}>Delete</MenuAction>
    </ProjectMenu>
    {deleting && <ConfirmRemoval action="Delete" subject="thread" close={() => setDeleting(false)}
      apply={async () => { await chats.remove(id); leave?.(); }}>
      Delete “{thread.title}” and its local draft, history and schedules? This can’t be undone.
    </ConfirmRemoval>}
  </>;
}

function highlight(text: string, query: string) {
  const at = query ? text.toLowerCase().indexOf(query) : -1;
  if (at < 0) return text;
  const end = at + query.length;
  return <>{text.slice(0, at)}<mark>{text.slice(at, end)}</mark>{text.slice(end)}</>;
}

export function ThreadName({ thread, chats, done }: Pick<ThreadActionsProps, "chats" | "thread"> & { done(): void }) {
  return <input className="pj-name-edit" autoFocus dir="auto" maxLength={200} aria-label="Thread name"
    placeholder="Name this thread" defaultValue={thread.title} onFocus={e => e.currentTarget.select()}
    onBlur={e => {
      const title = e.currentTarget.value.trim();
      if (title && title !== thread.title) chats.update(thread.id, { title });
      done();
    }} onKeyDown={e => {
      if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") e.currentTarget.value = thread.title;
      const container = e.currentTarget.parentElement;
      e.currentTarget.blur();
      requestAnimationFrame(() => container?.querySelector<HTMLButtonElement>(".pj-row-open,.pj-thread-name")?.focus());
    }}/>;
}

function Row({ thread, chats, open, query, selected, selecting, select, leaving, toggleResolved }:
  Omit<ThreadActionsProps, "rename"> & {
    open(inTab: boolean): void; query: string; selected: boolean; selecting: boolean;
    select(range: boolean): void; leaving: boolean;
  }) {
  const [renaming, setRenaming] = useState(false);
  const turn = thread.turns.at(-1);
  const live = useReplyPreview(turn?.id ?? "");
  const steps = useReplyActivity(turn?.id ?? "");
  const running = turn?.status === "pending";
  const state = status(thread);
  const Icon = running ? LoaderCircle : thread.resolved ? CheckCircle2 : state === states[1] ? CircleAlert : Circle;
  const activity = running && activityLabel(steps);
  let preview = running
    ? (activity && activity !== "Writing" ? activity : live.slice(-200) || activity || workLabel(turn))
    : turn?.detail || turn?.response?.slice(0, 200) || turn?.prompt || "New thread";
  if (query && !thread.title.toLowerCase().includes(query)) {
    for (let i = thread.turns.length - 1; i >= 0; i--) {
      const { prompt, response } = thread.turns[i];
      const match = [response, prompt].find(text => text?.toLowerCase().includes(query));
      if (!match) continue;
      const start = Math.max(0, match.toLowerCase().indexOf(query) - 14);
      preview = (start ? "…" : "") + match.slice(start, start + 200);
      break;
    }
  }
  const canSelect = selectable(thread);
  return <div className="pj-thread-row" data-unread={!!thread.unread} onContextMenu={projectContextMenu}
    data-selecting={selecting} data-selected={selected} inert={leaving} draggable={!renaming} onDragStart={e => {
      if (renaming) return;
      e.dataTransfer.setData("application/x-project-thread", thread.id);
      e.dataTransfer.effectAllowed = "copyMove";
    }}>
    <span className="pj-row-status">
      <Icon className={running ? "pj-spin" : ""} aria-label={state}/>
      {canSelect && !renaming && <button role="checkbox" aria-checked={selected} aria-label={"Select " + thread.title}
        onClick={e => select(e.shiftKey)}>{selected ? <SquareCheck/> : <Square/>}</button>}
    </span>
    {renaming ? <ThreadName thread={thread} chats={chats} done={() => setRenaming(false)}/> :
    <button className="pj-row-open" data-thread={thread.id}
      onClick={e => selecting && canSelect && !e.metaKey && !e.ctrlKey ? select(e.shiftKey) : open(e.metaKey || e.ctrlKey)}
      onKeyDown={e => {
        if (e.key.toLowerCase() !== "r" || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        setRenaming(true);
      }}
      onAuxClick={e => { if (e.button === 1) open(true); }}>
      <span><strong>{thread.pinned && <Pin aria-label="Pinned"/>}{highlight(thread.title, query)}</strong>
        <small>{highlight(preview, query)}</small></span>
      {thread.unread && <i aria-label="Unread"/>}
      {running && turn.startedAt ? <Elapsed turn={turn}/> : <ReplyTime date={new Date(thread.updated)}/>}
    </button>}
    <ThreadActions thread={thread} chats={chats} rename={() => setRenaming(true)} openTab={() => open(true)}
      toggleResolved={toggleResolved}/>
  </div>;
}

function created(t: Thread) { return t.createdAt ?? t.turns[0]?.startedAt ?? t.updated; }
function day(t: number) {
  const date = new Date(t);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

type Leaving = Map<string, ReturnType<typeof status>>;
export function threadSections(threads: Thread[], view: ThreadView, term = "", leaving?: Leaving) {
  const { show, group, sort } = view;
  const archived = show === "Archived threads";
  const matches = searchHistory(threads.filter(t => !t.coordinator), term, archived);
  const unread = matches.filter(t => t.unread);
  const rows = show === "Unread" ? unread : matches;
  if (sort !== "Last activity") rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) ||
    (sort === "Name" ? a.title.localeCompare(b.title) : created(b) - created(a)));
  const dates = new Map<string, Thread[]>();
  if (group === "Date") for (const thread of rows) {
    const key = day(sort === "Last activity" ? thread.updated : created(thread));
    const list = dates.get(key);
    if (list) list.push(thread);
    else dates.set(key, [thread]);
  }
  const sections = group === "Date" ? Array.from(dates, ([name, items]) => ({ name, items }))
    .sort((a, b) => sort === "Last activity" ? b.items[0].updated - a.items[0].updated : created(b.items[0]) - created(a.items[0]))
    : group === "Status" ? states.map(name => ({ name, items: rows.filter(r => (leaving?.get(r.id) ?? status(r)) === name) }))
      : [{ name: "", items: rows }];
  return { rows, unread, sections };
}

export function ProjectThreads({ threads, view, changeView, query: savedQuery, changeQuery, ...actions }: Actions & {
  threads: Thread[]; view: ThreadView; changeView(next: ThreadView): void;
  query?: string; changeQuery?(query: string): void;
}) {
  const [searchText, changeSearch] = useState("");
  const query = savedQuery ?? searchText;
  const setQuery = changeQuery ?? changeSearch;
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [selected, setSelected] = useState(new Set<string>());
  const [leaving, setLeaving] = useState<Leaving>(new Map());
  const anchor = useRef<string | undefined>(undefined);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const term = query.trim().toLowerCase();
  const { show, group, sort } = view;
  const archived = show === "Archived threads";
  const { rows, unread, sections } = threadSections(threads, view, term, leaving);
  const folded = (name: string) => !term && collapsed.includes(name);
  const visible = sections.flatMap(({ name, items }) => folded(name) ? [] : items.filter(t => !leaving.has(t.id)));
  const order = visible.map(t => t.id);
  const choices = visible.filter(selectable);
  const picked = choices.filter(t => selected.has(t.id));
  if (picked.length !== selected.size) setSelected(new Set(picked.map(t => t.id)));
  function cancelSelection() {
    if (document.activeElement?.closest(".pj-selection")) {
      list.current?.querySelector<HTMLButtonElement>('[aria-checked="true"][role="checkbox"]')?.focus();
    }
    setSelected(new Set());
  }
  function select(id: string, range: boolean) {
    const from = range && selected.size ? choices.findIndex(t => t.id === anchor.current) : -1;
    const to = choices.findIndex(t => t.id === id);
    if (from === -1) anchor.current = id;
    const ids = new Set(selected);
    const start = from === -1 ? to : from;
    for (const t of choices.slice(Math.min(start, to), Math.max(start, to) + 1)) {
      if (selected.has(id)) ids.delete(t.id);
      else ids.add(t.id);
    }
    setSelected(ids);
  }
  // Commit immediately, keeping the old section in place for the exit transition.
  function resolve(items: Thread[]) {
    if (group === "Status" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const held = new Map(leaving);
      for (const item of items) held.set(item.id, status(item));
      setLeaving(held);
    }
    for (const item of items) actions.chats.update(item.id, { resolved: true });
  }
  useEffect(() => {
    if (!leaving.size) return;
    const timer = window.setTimeout(() => setLeaving(new Map()), 300);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  function clear() { setQuery(""); search.current?.focus(); }
  return <>
    <div className="pj-filterbar" role="search">
      <div className="pj-thread-search"><Search/><input ref={search} aria-label="Search threads" placeholder="Search threads" maxLength={changeQuery ? 240 : undefined} value={query}
        onChange={e => setQuery(e.target.value)} onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.repeat || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === "Escape" && (query || selected.size)) { e.preventDefault(); if (selected.size) cancelSelection(); else clear(); }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            list.current?.querySelector<HTMLButtonElement>(".pj-thread-row:not([inert]) .pj-row-open")?.focus();
          }
          if (term && e.key === "Enter" && order.length) { e.preventDefault(); actions.open(order[0], order, false); }
        }}/>
        {query && <button aria-label="Clear search" onClick={clear}><X/></button>}</div>
      <ProjectMenu label="View options" active={show !== "All"} icon={<ListFilter/>}>
        <Submenu label="Group by" value={group}>
          {groups.map(label => <MenuChoice key={label} label={label} checked={group === label} onClick={() =>
            changeView({ ...view, group: label, sort: label === "Date" && sort === "Date created" ? "Last activity" : sort })}/>)}
        </Submenu>
        <Submenu label="Sort by" value={sort}>
          {sorts.map(label => <MenuChoice key={label} label={label} checked={sort === label} onClick={() => changeView({ ...view, sort: label })}/>)}
        </Submenu>
        <Submenu label="Show" value={show}>
          {filters.map(label => <MenuChoice key={label} label={label} checked={show === label}
            hint={label === "Unread" && !archived ? unread.length : undefined} onClick={() => changeView({ ...view, show: label })}/>)}
        </Submenu>
        <hr/>
        <MenuAction disabled={show === "All" && group === "Status" && sort === "Date created"} onClick={() => changeView(threadView())}>
          Reset to defaults
        </MenuAction>
        <MenuAction onClick={actions.create} disabled={actions.disabled}>New thread</MenuAction>
      </ProjectMenu>
    </div>
    {!rows.length ? <div className="pj-thread-empty">
      <div aria-hidden><span><MessageCircleMore/><Check/></span><span><Hand/><Globe/></span><span><GitPullRequest/><Camera/></span></div>
      <p>{term ? "No threads match your search." : archived ? "No archived threads." : show === "Unread" ? "No unread threads."
        : "No threads yet. Ask for some work and it will show up here."}</p>
      {(term || show !== "All") && <button className="secondary" onClick={() => {
        changeView({ ...view, show: "All" }); clear();
      }}>Clear filters</button>}
    </div> : <div className="scroll pj-row-list" ref={list} onKeyDown={e => {
      if (e.defaultPrevented || e.shiftKey || e.altKey || !(e.target instanceof HTMLButtonElement) ||
        e.target.closest("[popover],dialog")) return;
      if (e.metaKey || e.ctrlKey) {
        if (e.key === "a" && choices.length) {
          e.preventDefault();
          setSelected(new Set(choices.map(t => t.id)));
        }
        return;
      }
      if (e.key === "Escape" && selected.size) {
        e.preventDefault();
        e.stopPropagation();
        cancelSelection();
        return;
      }
      if (!e.target.matches(".pj-row-open")) return;
      const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(".pj-thread-row:not([inert]) .pj-row-open"));
      const index = buttons.indexOf(e.target);
      const next = e.key === "ArrowUp" ? index - 1 : e.key === "ArrowDown" ? index + 1 :
        e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : undefined;
      if (next === undefined) return;
      e.preventDefault();
      (next < 0 ? search.current : buttons[next])?.focus();
    }}>
      {sections.map(({ name, items }) => items.length > 0 && <section key={name}>
        {name && <h3><button aria-expanded={!folded(name)} disabled={!!term}
          onClick={() => setCollapsed(old => old.includes(name) ? old.filter(n => n !== name) : [...old, name])}>
          <ChevronDown/>{name} <span>{items.length}</span>
          {folded(name) && items.some(t => t.unread) && <i aria-label="Unread"/>}
        </button></h3>}
        {!folded(name) && items.map(t => <Row key={t.id} thread={t} chats={actions.chats} query={term}
          leaving={leaving.has(t.id)} selected={selected.has(t.id)} selecting={!!picked.length} select={range => select(t.id, range)}
          toggleResolved={t.resolved ? undefined : () => resolve(selected.has(t.id) ? picked : [t])}
          open={tab => actions.open(t.id, order, tab)}/>)}
      </section>)}
      <div className="pj-selection" role="toolbar" aria-label="Thread selection" hidden={!picked.length} inert={!picked.length}>
        <span role="status">{picked.length} selected</span>
        <button onClick={() => resolve(picked)}><CheckCircle2/>Resolve</button>
        <button aria-label="Cancel" onClick={cancelSelection}><X/></button>
      </div>
    </div>}
  </>;
}
