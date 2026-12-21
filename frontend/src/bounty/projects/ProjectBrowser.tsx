import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  ArrowDownUp, ChevronDown, Cloud, Ellipsis, FileText, Folder, FolderGit2, GitBranch, Pin,
  Plus, Search, Upload, X,
} from "lucide-react";
import { MenuAction, MenuChoice, ProjectMenu, Submenu, projectContextMenu } from "./ProjectMenu";
import { message } from "../reports";
import type { Project } from "../chat/history";
import { ProjectAppearance, ProjectIcon } from "./ProjectAppearance";
import { DriveContext, RepositoryContext } from "./RepositoryContext";

export { ProjectAppearance, ProjectIcon };

type Props = {
  projects: Project[];
  open: (id: string) => void;
  create: (project: Partial<Project> & { name: string }, fromFolder: boolean) => void | Promise<void | boolean>;
  update: (id: string, patch: Partial<Project>) => void;
  settings: (id: string) => void;
  remove: (id: string) => Promise<void>;
  creating?: boolean;
  cancelCreate?: () => void;
};
const sorts = { updated: "Last updated", created: "Created", az: "A to Z" };
type Sort = keyof typeof sorts;
const sortKey = "martyn:projects-sort";
const relative = new Intl.RelativeTimeFormat("en");
function updated(p: Project) { return p.updatedAt || p.createdAt || 0; }

function ProjectDate({ time, now }: { time: number; now: number }) {
  const minutes = Math.floor((now - time) / 60_000);
  const date = new Date(time);
  const label = minutes < 1 ? "just now" : minutes < 60 ? relative.format(-minutes, "minute")
    : minutes < 1440 ? relative.format(-Math.floor(minutes / 60), "hour")
    : minutes < 10080 ? relative.format(-Math.floor(minutes / 1440), "day")
    : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: date.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric" });
  return <time title={date.toLocaleString()} dateTime={date.toISOString()}>{label}</time>;
}

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>(".pj-project-name, .pj-repo-url")?.focus();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-label={title} className="pj-browser-dialog"
    onKeyDown={e => e.stopPropagation()}
    onCancel={e => { e.stopPropagation(); e.preventDefault(); close(); }}>
    <header><h2>{title}</h2><button type="button" className="pj-browse-button" aria-label="Close" onClick={close}><X/></button></header>
    {children}
  </dialog>;
}

export const fileLimit = 6000;
type ProjectFiles = NonNullable<Project["files"]>;
export type ContextSource = "repository" | "drive";

export function ImportContextDialog({ source, current, cancel, add }: {
  source: ContextSource; current: ProjectFiles; cancel(): void; add(files: ProjectFiles, name?: string): void;
}) {
  const bridge = window.nullwright;
  if (!bridge) return null;
  const props = { bridge, current, cancel, add, limit: fileLimit };
  return <Dialog title={source === "drive" ? "Add from Google Drive" : "Add repository"} close={cancel}>
    {source === "drive" ? <DriveContext {...props}/> : <RepositoryContext {...props}/>}
  </Dialog>;
}

export function ContextMenu({ disabled, open, pick, folder, link }: {
  disabled: boolean; open(source: ContextSource): void; pick(folder?: boolean): void; folder?: boolean; link?(): void;
}) {
  return <ProjectMenu className="pj-browse-button" label="Add context" icon={<Plus/>}>
    {window.nullwright?.importVault && <button type="button" role="menuitem" disabled={disabled}
      onClick={() => open("repository")}><GitBranch/>Add repository</button>}
    <button type="button" role="menuitem" disabled={disabled} onClick={() => pick()}><Upload/>Upload files</button>
    <button type="button" role="menuitem" disabled={disabled} onClick={() => pick(true)}><Folder/>Upload folder</button>
    {window.nullwright?.readResource && <button type="button" role="menuitem" disabled={disabled}
      onClick={() => open("drive")}><Cloud/>Add from Google Drive</button>}
    {link && <button type="button" role="menuitem" disabled={folder || disabled} onClick={link}><FolderGit2/>Link local folder</button>}
  </ProjectMenu>;
}

export async function readProjectFiles(selection: File[], current: ProjectFiles): Promise<ProjectFiles> {
  const next = [...current];
  let remaining = fileLimit - current.reduce((n, file) => n + file.text.length, 0);
  for (const file of selection) {
    const name = file.webkitRelativePath || file.name;
    if (file.webkitRelativePath && name.split("/").some(part => part.startsWith("."))) continue;
    if (!/\.(txt|md|markdown|csv|json)$/i.test(file.name)) throw new Error("Choose text, Markdown, JSON or CSV files.");
    if (next.some(item => item.name === name)) throw new Error(name + " is already attached.");
    const tooLong = "Project files can contain up to 6,000 characters in total.";
    if (file.size > 4 * remaining + 3) throw new Error(tooLong);
    const text = await file.text();
    if (!text.trim() || text.includes("\0")) throw new Error(file.name + " must contain readable text.");
    remaining -= text.length;
    if (remaining < 0) throw new Error(tooLong);
    next.push({ name, text });
  }
  if (selection.length && next.length === current.length) throw new Error("No visible project files were selected.");
  return next;
}

export function pickContext(input: HTMLInputElement | null, folder = false) {
  if (!input) return;
  input.webkitdirectory = folder;
  input.click();
}

const goalExamples = [
  "Bring p95 latency under 200 ms across the whole API",
  "Redesign onboarding so more new users finish setup",
  "Triage and fix the top production errors every week",
];

function GoalField({ value, change }: { value: string; change(value: string): void }) {
  const [example, setExample] = useState(0);
  const [fading, setFading] = useState(false);
  const empty = value === "";
  useEffect(() => {
    if (!empty) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let index = 0;
    let fade: number | undefined;
    function advance() {
      setExample(++index % goalExamples.length);
      setFading(false);
      if (index === goalExamples.length) window.clearInterval(timer);
    }
    const timer = window.setInterval(() => {
      if (reduce.matches) return advance();
      setFading(true);
      fade = window.setTimeout(advance, 300);
    }, 4000);
    return () => { window.clearInterval(timer); window.clearTimeout(fade); };
  }, [empty]);
  return <label className="pj-project-field">
    <span>What do you want to work on? <small>(optional)</small></span>
    <textarea rows={3} dir="auto" value={value} maxLength={8000} data-fading={fading}
      placeholder={goalExamples[example]} onChange={e => {
        setFading(false);
        setExample(0);
        change(e.target.value);
      }}/>
  </label>;
}

type Start = "blank" | "folder" | "repository";
function NewProject({ create, start, close }: Pick<Props, "create"> & { start: Start; close: () => void }) {
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [look, setLook] = useState<Pick<Project, "icon" | "color">>({});
  const [folder, setFolder] = useState(start === "folder");
  const [source, setSource] = useState<ContextSource | "start" | undefined>(start === "repository" ? "start" : undefined);
  const [files, setFiles] = useState<ProjectFiles>([]);
  const [reading, setReading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function attach(selection: File[]) {
    if (busy || reading || !selection.length) return;
    setReading(true);
    setError("");
    try { setFiles(await readProjectFiles(selection, files)); }
    catch (err) { setError(message(err)); }
    finally { setReading(false); }
  }
  async function submit() {
    if (busy || reading || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      if (await create({ name: name.trim(), description: goal.trim(), files, ...look }, folder) !== false) close();
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  if (source) return <ImportContextDialog source={source === "start" ? "repository" : source} current={files}
    cancel={() => source === "start" ? close() : setSource(undefined)}
    add={(selection, repo) => {
      if (repo && !name.trim()) setName(repo.slice(0, 96));
      setFiles([...files, ...selection]);
      setError("");
      setSource(undefined);
    }}/>;
  return <Dialog title="New project" close={() => { if (!busy) close(); }}>
    <form onSubmit={e => { e.preventDefault(); void submit(); }} onKeyDown={e => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
    }}>
      <fieldset disabled={busy}>
        <div className="pj-project-field">
          <label htmlFor="pj-project-name">Name</label>
          <div className="pj-project-name-box">
            <ProjectAppearance project={look} size={28} onChange={setLook}/>
            <input className="pj-project-name" id="pj-project-name" required value={name} maxLength={96} dir="auto"
              placeholder="API performance" onChange={e => setName(e.target.value)}/>
          </div>
        </div>
        <GoalField value={goal} change={setGoal}/>
        <div className="pj-create-context" role="group" aria-label="Context" onDragOver={e => e.preventDefault()}
          onDrop={e => { e.preventDefault(); void attach(Array.from(e.dataTransfer.files)); }}>
          <div className="pj-context-line">
            <span>Context <small>(optional)</small></span>
            <ContextMenu disabled={reading} open={setSource} pick={directory => pickContext(picker.current, directory)}
              folder={folder} link={() => setFolder(true)}/>
          </div>
          <input ref={picker} type="file" hidden multiple accept=".txt,.md,.markdown,.csv,.json" onChange={e => {
            const selection = Array.from(e.target.files || []);
            e.target.value = "";
            void attach(selection);
          }}/>
          {folder && <div className="pj-context-line">
            <FolderGit2/><span>Choose a local folder when you create the project</span>
            <button type="button" className="pj-browse-button" aria-label="Remove folder" onClick={() => setFolder(false)}><X/></button>
          </div>}
          {files.map(file => <div key={file.name} className="pj-context-line">
            <FileText/><span title={file.name} dir="auto">{file.name}</span>
            <button type="button" className="pj-browse-button" disabled={reading} aria-label={"Remove " + file.name}
              onClick={() => { setError(""); setFiles(files.filter(item => item !== file)); }}><X/></button>
          </div>)}
          {reading && <small role="status">Reading files…</small>}
          {!!files.length && <small>These files will be shared with the models used in this project.</small>}
        </div>
        {error && <div role="alert">{error}</div>}
        <footer>
          <button type="button" onClick={close}>Cancel</button>
          <button type="submit" className="pj-browse-cta" disabled={reading || !name.trim()}>{busy ? "Creating project…" : "Create project"}</button>
        </footer>
      </fieldset>
    </form>
  </Dialog>;
}

export function ConfirmRemoval({ action, subject, close, apply, children }: {
  action: "Archive" | "Delete"; subject: "project" | "thread";
  close: () => void; apply: () => void | Promise<void>; children: ReactNode;
}) {
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState("");
  async function commit() {
    if (removing) return;
    setRemoving(true);
    try { await apply(); close(); }
    catch (err) { setProblem(message(err)); }
    finally { setRemoving(false); }
  }
  return <Dialog title={action + " " + subject + "?"} close={() => { if (!removing) close(); }}>
    <p>{children}</p>
    {problem && <p role="alert">{problem}</p>}
    <footer>
      <button type="button" disabled={removing} onClick={close}>Cancel</button>
      <button disabled={removing} className={action === "Delete" ? "danger" : "pj-browse-cta"}
        onClick={() => void commit()}>{action}</button>
    </footer>
  </Dialog>;
}

export function ProjectActions({ project, settings, update, remove, header }: {
  project: Project; settings(): void; update(patch: Partial<Project>): void | Promise<void>;
  remove(id: string): Promise<void>;
  header?: { back(): void; rename(): void; usage(): void; create(): void; unread: boolean; markRead(): void };
}) {
  const [confirm, setConfirm] = useState<"Archive" | "Delete">();
  const { id, name, archived, pinned, paused } = project;
  return <>
    <ProjectMenu label={"More options for " + name} icon={<Ellipsis/>} className={header ? "icon" : "pj-browse-button"}
      align={header ? "start" : "end"}>
      {!archived && <MenuAction shortcut="p" onClick={() => update({ pinned: !pinned })}>{pinned ? "Unpin" : "Pin"}</MenuAction>}
      {header && <>
        <MenuAction shortcut="u" onClick={header.markRead}>{header.unread ? "Mark as read" : "Mark as unread"}</MenuAction>
        <MenuAction shortcut="r" onClick={header.rename}>Rename</MenuAction>
        <Submenu label="Notifications" value="">
          <MenuChoice label="Project notifications" checked={project.notifications !== false}
            onClick={() => update({ notifications: project.notifications === false })}/>
          <MenuChoice label="Coordinator" disabled={project.notifications === false} checked={project.coordinatorNotifications !== false}
            onClick={() => update({ coordinatorNotifications: project.coordinatorNotifications === false })}/>
          <hr/><span>Threads</span>
          {(["attention", "always", "never"] as const).map((choice, i) =>
            <MenuChoice key={choice} label={["When they need you", "Always", "Never"][i]}
              disabled={project.notifications === false} checked={(project.threadNotifications ?? "attention") === choice}
              onClick={() => update({ threadNotifications: choice })}/>)}
        </Submenu>
      </>}
      {(!archived || header) && <hr/>}
      <MenuAction shortcut="s" onClick={settings}>Settings</MenuAction>
      {header && <>
        <MenuAction onClick={header.usage}>Project usage</MenuAction>
        <MenuAction disabled={archived || paused} onClick={header.create}>New thread</MenuAction>
        <MenuAction onClick={header.back}>All projects</MenuAction>
      </>}
      <hr/>
      {archived ? <MenuAction shortcut="a" onClick={() => update({ archived: false })}>Unarchive</MenuAction>
        : <MenuAction shortcut="a" onClick={() => setConfirm("Archive")}>Archive</MenuAction>}
      <MenuAction shortcut="backspace" danger onClick={() => setConfirm("Delete")}>Delete</MenuAction>
    </ProjectMenu>
    {confirm && <ConfirmRemoval action={confirm} subject="project" close={() => setConfirm(undefined)}
      apply={() => confirm === "Delete" ? remove(id) : update({ archived: true, pinned: false })}>
      {confirm === "Archive" ? "You can unarchive " + name + " from Projects at any time."
        : "Delete " + name + " and all its threads, drafts, tasks, memory and schedules from this device? Linked files stay on disk. This can’t be undone."}
    </ConfirmRemoval>}
  </>;
}

export function ProjectBrowser({ projects, open, create, update, settings, remove, creating, cancelCreate }: Props) {
  const [newProject, setNewProject] = useState<Start>();
  const [search, setSearch] = useState<string>();
  const [sort, setSort] = useState<Sort>(() => {
    const stored = sessionStorage.getItem(sortKey);
    return stored === "az" || stored === "created" ? stored : "updated";
  });
  const [now, setNow] = useState(Date.now);
  const grid = useRef<HTMLDivElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const filter = useRef<HTMLInputElement>(null);
  // A clicked pin changes immediately, but the tile stays under the pointer until it leaves.
  const [held, setHeld] = useState<{ id: string; pinned: boolean }>();
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  function endSearch() {
    setSearch(undefined);
    requestAnimationFrame(() => searchButton.current?.focus());
  }
  const term = search?.trim().toLowerCase();
  const rows = projects.filter(p => !term || p.name.toLowerCase().includes(term) || p.id.toLowerCase().includes(term));
  rows.sort((a, b) => Number(!!a.archived) - Number(!!b.archived) ||
    (sort === "az" ? a.name.localeCompare(b.name) : sort === "created" ? (b.createdAt || 0) - (a.createdAt || 0) : updated(b) - updated(a)));
  const pinned = (p: Project) => !term && !p.archived && (held?.id === p.id ? held.pinned : !!p.pinned);
  const top = rows.filter(pinned);
  const rest = rows.filter(p => !pinned(p));
  function navigate(e: KeyboardEvent<HTMLDivElement>) {
    const link = e.target as HTMLElement;
    if (!link.matches(".pj-browse-link")) return;
    if (e.key === "Escape") { filter.current?.focus(); return; }
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const links = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(".pj-browse-link"));
    const index = links.indexOf(link);
    const columns = getComputedStyle(e.currentTarget).gridTemplateColumns.split(" ").length;
    const target = e.key === "Home" ? 0 : e.key === "End" ? links.length - 1 :
      index + (e.key === "ArrowDown" ? columns : e.key === "ArrowUp" ? -columns : e.key === "ArrowRight" ? 1 : -1);
    e.preventDefault();
    if (target < 0 && e.key === "ArrowUp") filter.current?.focus();
    else links[target]?.focus();
  }
  function card(project: Project) {
    const { name, id, archived } = project;
    const date = sort === "created" ? project.createdAt || updated(project) : updated(project);
    const toggle = () => update(id, { pinned: !project.pinned });
    return <div key={id} className="pj-browse-card" onContextMenu={projectContextMenu} data-archived={!!archived} onPointerLeave={() => { if (held?.id === id) setHeld(undefined); }}>
      <button className="pj-browse-link" aria-label={name + (archived ? ", Archived" : "")} onClick={() => open(id)}>
        <ProjectIcon project={project}/>
        <span className="pj-browse-name">
          <span dir="auto" title={name}>{name}</span>
          <small>{!!date && <ProjectDate time={date} now={now}/>}{(archived || project.paused) && (date ? " · " : "") + (archived ? "Archived" : "Paused")}</small>
        </span>
      </button>
      <div className="pj-browse-options">
        <ProjectActions project={project} settings={() => settings(id)} update={patch => update(id, patch)} remove={remove}/>
        {!archived && <button type="button" className="pj-browse-button" aria-label={(project.pinned ? "Unpin project, " : "Pin project, ") + name} aria-pressed={!!project.pinned}
          title={project.pinned ? "Unpin project" : "Pin project"} onClick={e => {
            if (e.detail && (e.nativeEvent as PointerEvent).pointerType !== "touch" && !term) setHeld({ id, pinned: pinned(project) });
            toggle();
          }}><Pin fill={project.pinned ? "currentColor" : "none"}/></button>}
      </div>
    </div>;
  }
  const start = <div className="pj-start-group" role="group" aria-label="Start from repository">
    <button className="pj-browse-cta" onClick={() => setNewProject("blank")}><Plus/>New project</button>
    <ProjectMenu className="pj-browse-button" label="Start from repository"
      icon={<>{!projects.length && "Start from repository"}<ChevronDown/></>}>
      {window.nullwright?.importVault && <button type="button" role="menuitem"
        onClick={() => setNewProject("repository")}><GitBranch/>Add repository</button>}
      <button role="menuitem" onClick={() => setNewProject("folder")}><FolderGit2/>Link local folder</button>
    </ProjectMenu>
  </div>;
  return <section className="pj-browser" aria-label="Projects">
    <div className="pj-browser-body">
      <header className="pj-browser-header">
        <h1>Projects</h1>
        {projects.length > 0 && <>
          {search === undefined ? <button ref={searchButton} className="pj-browse-button" title="Search projects" aria-label="Search projects"
            onClick={() => setSearch("")}><Search/></button> :
            <label className="pj-filter"><Search/><input ref={filter} autoFocus placeholder="Search projects..." aria-label="Search projects"
              value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => {
                if (e.key === "Escape") endSearch();
                if (e.key === "ArrowDown") { e.preventDefault(); grid.current?.querySelector<HTMLButtonElement>(".pj-browse-link")?.focus(); }
                if (e.key === "Enter" && rows.length && !e.nativeEvent.isComposing) open((top[0] || rest[0]).id);
              }}/><button type="button" className="pj-browse-button" aria-label="Close search" onClick={endSearch}><X/></button>
            </label>}
          <ProjectMenu className="pj-browse-button" label="Sort projects" icon={<ArrowDownUp/>}>
            <span>Sort by</span>
            {(Object.keys(sorts) as Sort[]).map(key => <MenuChoice key={key} checked={key === sort} label={sorts[key]}
              onClick={() => { setSort(key); sessionStorage.setItem(sortKey, key); }}/>)}
          </ProjectMenu>
          {start}
        </>}
      </header>
      {!projects.length ? <section className="pj-browser-empty">
        <ProjectIcon project={{}} size={36}/>
        <h2>A project is a conversation with Martyn</h2>
        <p>Keep one ongoing chat for a piece of work. Martyn can start separate threads and report back here. Threads share the project's instructions and memory.</p>
        {start}
      </section> : <>
        {term && <p role="status" className="pj-browser-count">{rows.length ? rows.length + (rows.length === 1 ? " project" : " projects") : "No projects match"}</p>}
        <div className="pj-browse-grid" ref={grid} onKeyDown={navigate}>
          {!!top.length && <h2>Pinned</h2>}
          {top.map(card)}
          {!!top.length && !!rest.length && <h2>Other projects</h2>}
          {rest.map(card)}
        </div>
      </>}
    </div>
    {(creating || newProject) && <NewProject create={create} start={newProject ?? "blank"}
      close={() => { setNewProject(undefined); cancelCreate?.(); }}/>}
  </section>;
}
