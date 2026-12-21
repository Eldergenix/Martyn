import { modelForThreads, effortForThreads } from "./projectRuntime";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Bell, Brain, ChartLine, ChevronDown, ChevronRight, Cloud, FileText, FolderGit2, Pencil, Puzzle, Wrench,
  Search, Settings, Trash2, Unlink, X,
} from "lucide-react";
import type { LibraryItem } from "../../../../source/shared/agentLibrary";
import { chatProviders, names, type ChatFolder, type Model, type NullwrightBridge } from "../../../../source/shared/nullwright";
import { sessionCost } from "../../../../source/shared/sessionCost";
import type { Project, Thread } from "../chat/history";
import { message } from "../reports";
import { visibleModels } from "../models/selection";
import { ConfirmRemoval, ContextMenu, Dialog, ImportContextDialog, pickContext, ProjectAppearance, readProjectFiles, type ContextSource } from "./ProjectBrowser";
import { MenuChoice, ProjectMenu, Submenu } from "./ProjectMenu";
import "./settings.css";

const sections = { General: Settings, Notifications: Bell, Memory: Brain, Environment: Cloud, Usage: ChartLine, Advanced: Wrench };
const environment = { Environment: "Folder", Resources: "Resources", Skills: "Skills" };
export type ProjectSection = keyof typeof sections | keyof typeof environment;
const notificationLabels = { attention: "When they need you", always: "Always", never: "Never" };
type Props = {
  project: Project;
  bridge: NullwrightBridge;
  models: Model[];
  threads: Thread[];
  save: (patch: Partial<Project>, existingThreads?: boolean) => Promise<void>;
  close: () => void;
  settings: (section?: ProjectSection) => void;
  initial?: ProjectSection;
  refresh?: boolean;
  remove?: (id: string) => Promise<void>;
};

function Resources({ files = [], update, busy, setBusy }: {
  files?: Project["files"];
  update: (patch: Partial<Project>) => void | Promise<void>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<ContextSource>();
  async function change(selection: File[], remove?: string) {
    if (busy || source || (!selection.length && !remove)) return;
    setBusy(true);
    setError("");
    try {
      await update({ files: remove ? files.filter(file => file.name !== remove) : await readProjectFiles(selection, files) });
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <section className="pj-resources" onDragOver={e => e.preventDefault()}
    onDrop={e => { e.preventDefault(); void change(Array.from(e.dataTransfer.files)); }}>
    <div className="pj-setting-row">
      <strong>Project files</strong>
      <ContextMenu disabled={busy} open={setSource} pick={directory => pickContext(picker.current, directory)}/>
    </div>
    {source && <ImportContextDialog source={source} current={files} cancel={() => setSource(undefined)}
      add={async selected => {
        setSource(undefined);
        setBusy(true);
        setError("");
        try { await update({ files: [...files, ...selected] }); }
        catch (err) { setError(message(err)); }
        finally { setBusy(false); }
      }}/>}
    <input type="file" hidden multiple ref={picker} accept=".txt,.md,.markdown,.json,.csv" onChange={e => {
      void change(Array.from(e.target.files ?? []));
      e.target.value = "";
    }}/>
    {files.map(file => <div className="pj-file-item" key={file.name}>
      <details>
        <summary><ChevronRight/><FileText/><span dir="auto">{file.name}</span></summary>
        <pre dir="auto">{file.text}</pre>
      </details>
      <button type="button" className="pj-browse-button" title="Remove from context" aria-label={"Remove " + file.name}
        disabled={busy} onClick={() => void change([], file.name)}><Trash2/></button>
    </div>)}
    {!files.length && <button type="button" disabled={busy} className="pj-drop"
      onClick={() => pickContext(picker.current)}>Drop files here or click to browse</button>}
    <p>Text, Markdown, CSV or JSON · {files.reduce((n, file) => n + file.text.length, 0).toLocaleString()} / 6,000 characters</p>
    <p>File contents are shared with the models used in this project.</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}

function Folder({ project, bridge, refresh = true }: Pick<Props, "project" | "bridge" | "refresh">) {
  const [folder, setFolder] = useState<ChatFolder>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const scope = "project-" + project.id;
  const revision = useRef(0);
  async function change(action?: "choose" | "forget") {
    const id = ++revision.current;
    setError("");
    setBusy(true);
    try {
      const result = await bridge.chatFolder(scope, action);
      if (id === revision.current) setFolder(result);
    } catch (err) { if (id === revision.current) setError(message(err)); }
    finally { if (id === revision.current) setBusy(false); }
  }
  useEffect(() => {
    if (refresh) void change();
    return () => { revision.current++; };
  }, [scope, bridge, refresh]);
  return <section className="pj-folder-setting">
    <div className="pj-setting-row">
      <strong>Default folder</strong>
      <button type="button" disabled={busy} className="pj-setting-button" onClick={() => void change("choose")}>
        {folder ? "Change folder" : "Add folder"}
      </button>
      {folder && <button type="button" disabled={busy} className="pj-browse-button" title="Unlink folder"
        aria-label="Unlink folder" onClick={() => void change("forget")}><Unlink/></button>}
    </div>
    {folder && <div className="pj-folder-path"><FolderGit2/><span dir="auto">{folder.path}</span></div>}
    {folder?.current && <p>Branch · {folder.current}</p>}
    {folder?.issue && <p>{folder.issue}</p>}
    <p>{folder?.agents === false ? "Choose this folder again to give agents access." :
      "Agents can read files and run read-only commands in a linked folder. Edit approvals follow the thread’s permission mode."}</p>
    <p>Folder changes take effect immediately.</p>
    {error && <p role="alert">{error}</p>}
  </section>;
}

function Skills({ bridge, project, update }: Pick<Props, "bridge" | "project"> & { update: (patch: Partial<Project>) => void }) {
  const [items, setItems] = useState<LibraryItem[]>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const selected = project.skills ?? [];
  useEffect(() => {
    let active = true;
    void bridge.agentLibrary("project-" + project.id).then(catalog => {
      if (active) setItems(catalog.items);
    }, err => { if (active) setError(message(err)); });
    return () => { active = false; };
  }, [bridge, project.id]);
  const term = query.trim().toLowerCase();
  const matches = items?.filter(item => (item.name + " " + item.description).toLowerCase().includes(term));
  return <section className="pj-skill-setting">
    <div className="pj-setting-row"><strong>Agent library</strong><span>{selected.length} / 4 selected</span></div>
    <label className="pj-filter"><Search/><input aria-label="Search skills" type="search" placeholder="Search skills"
      value={query} onChange={e => setQuery(e.target.value)}/></label>
    {error ? <p role="alert">{error}</p> : !items ? <p>Loading skills…</p> :
      !items.length ? <p>No installed skills. Import skills from the agent library in chat.</p> :
      !matches?.length && <p>No matching skills.</p>}
    {items && selected.filter(id => !items.some(item => item.id === id)).map(id =>
      <div className="pj-setting-row" key={id}><span>Unavailable · {id}</span>
        <button type="button" className="pj-setting-button"
          onClick={() => update({ skills: selected.filter(key => key !== id) })}>Remove</button>
      </div>)}
    {matches?.map(item => {
      const enabled = selected.includes(item.id);
      return <label key={item.id} className="pj-skill">
        <input type="checkbox" checked={enabled} disabled={!enabled && selected.length >= 4}
          onChange={() => update({ skills: enabled ? selected.filter(id => id !== item.id) : [...selected, item.id] })}/>
        <span><strong>{item.name}</strong><small>{item.kind} · {item.source}</small>{item.description}</span>
      </label>;
    })}
  </section>;
}

function Usage({ threads, project }: Pick<Props, "threads" | "project">) {
  const records = threads.filter(t => t.projectId === project.id && t.turns.some(turn => !turn.inherited))
    .sort((a, b) => Number(!!b.coordinator) - Number(!!a.coordinator) || b.updated - a.updated);
  const [copy, setCopy] = useState("Copy report");
  if (!records.length) return <p>Usage will appear here after the first reply.</p>;
  function row(label: string, turns: Thread["turns"]) {
    const stats = sessionCost(turns);
    const reported = turns.flatMap(turn => turn.inherited ? [] : turn.costs ?? []);
    const cost = stats.priced || stats.estimates || stats.free
      ? (stats.estimates ? "≈ " : "") + stats.total.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 })
      : stats.plans ? "Subscription" : "—";
    const usage = (["input", "output", "cached", "written"] as const).map(key => {
      const values = reported.map(entry => entry.tokens?.[key]).filter(n => n !== undefined);
      return values.length ? values.reduce((total, n) => total + n, 0).toLocaleString() : "—";
    });
    return [label, ...usage, cost];
  }
  const heading = ["Thread", "Input", "Output", "Cache read", "Cache write", "Cost"];
  const rows = records.map(t => row(t.coordinator ? "Coordinator" : t.title, t.turns));
  const total = row("Total", records.flatMap(t => t.turns));
  async function copyReport() {
    try {
      await navigator.clipboard.writeText([heading, ...rows, total].map(cells => cells.join("\t")).join("\n"));
      setCopy("Copied");
    } catch { setCopy("Copy failed"); }
  }
  return <section className="pj-usage">
    <div className="pj-setting-row"><strong>Tokens by thread</strong>
      <button type="button" className="pj-setting-button" onClick={() => void copyReport()}>{copy}</button>
    </div>
    <table><thead><tr>{heading.map(cell => <th key={cell}>{cell}</th>)}</tr></thead>
      <tbody>{rows.map((cells, index) => <tr key={records[index].id}>
        {cells.map((cell, i) => <td key={i}>{cell}</td>)}
      </tr>)}</tbody>
      <tfoot><tr>{total.map((cell, i) => <td key={i}>{cell}</td>)}</tr></tfoot>
    </table>
    <p>Input includes cache reads and writes. Totals use available provider data and exclude inherited messages.
      A dash means the provider did not report that value. Estimated costs are marked ≈.</p>
  </section>;
}

export function ProjectContext({ project, bridge, refresh, settings, save }: Props) {
  const [busy, setBusy] = useState(false);
  return <div className="pj-context">
    <section>
      <div className="pj-setting-row"><strong>Project instructions</strong>
        <button className="pj-browse-button" type="button" aria-label="Edit project instructions" title="Edit project instructions"
          onClick={() => settings("General")}><Pencil/></button>
      </div>
      <p dir="auto">{project.instructions || "Add instructions for the coordinator and new threads."}</p>
    </section>
    <Resources files={project.files} update={save} busy={busy} setBusy={setBusy}/>
    <Folder project={project} bridge={bridge} refresh={refresh}/>
    <section>
      <div className="pj-setting-row"><strong>Memory</strong>
        <button className="pj-browse-button" type="button" title="Edit memory" aria-label="Edit memory"
          onClick={() => settings("Memory")}><Pencil/></button>
      </div>
      {project.description && <><strong>Initial goal</strong><p dir="auto">{project.description}</p></>}
      <p dir="auto">{project.notes || "No saved memory yet."}</p>
      {project.autoMemory && <><strong>Auto memory</strong><p dir="auto">{project.learned || "No facts saved yet."}</p></>}
    </section>
    <button className="pj-context-section" type="button" onClick={() => settings("Skills")}>
      <Puzzle/>Skills<span>{project.skills?.length || ""}</span><ChevronRight/>
    </button>
    <button className="pj-context-section" type="button" onClick={() => settings("Usage")}><ChartLine/>Usage<span/><ChevronRight/></button>
  </div>;
}

function ModelChoice({ value, models, workers, edit }: {
  value: Project; models: Model[]; workers?: boolean; edit: (patch: Partial<Project>) => void;
}) {
  const label = workers ? "Threads" : "Coordinator";
  const id = workers ? value.threadModelId : value.modelId;
  const effectiveId = workers ? modelForThreads(value) : id;
  const available = visibleModels(models.filter(m => chatProviders.includes(m.provider)), effectiveId);
  const selected = available.find(m => m.id === effectiveId);
  const fallback = workers ? "Same as coordinator" : "Use default";
  const display = !id ? fallback : selected ? names[selected.provider] + " · " + selected.label : "Unavailable";
  const effort = workers ? effortForThreads(value) : value.effort ?? "";
  const inherit = workers && !id && value.threadEffort === undefined;
  const effortLabel = (level: string) => !level ? "Default" : level === "xhigh" ? "Extra high" :
    level[0].toUpperCase() + level.slice(1);
  function choose(next: string) {
    if (next === (id ?? "")) return;
    if (workers) edit({ threadModelId: next || undefined, threadEffort: next ? "" : undefined });
    else edit({ modelId: next, effort: "", ...(!value.threadModelId && { threadEffort: undefined }) });
  }
  return <div className="pj-model-setting">
    <div className="pj-setting-row"><strong>{label}</strong>
      <ProjectMenu className="pj-setting-button pj-setting-choice" label={label + " model · " + display}
        icon={<><span>{display}</span><ChevronDown/></>}>
        <MenuChoice label={fallback} checked={!id} onClick={() => choose("")}/>
        {[...new Set(available.map(m => m.provider))].map(provider => {
          const rows = available.filter(m => m.provider === provider);
          return <Submenu key={provider} label={names[provider]} value={id && selected?.provider === provider ? "✓" : String(rows.length)}>
            {rows.map(m => <MenuChoice key={m.id} checked={m.id === id} label={m.label} onClick={() => choose(m.id)}/>)}
          </Submenu>;
        })}
      </ProjectMenu>
    </div>
    {!!selected?.efforts?.length && <div className="pj-setting-row pj-effort"><span>Effort level</span>
      <ProjectMenu className="pj-setting-button pj-setting-choice" label={label + " effort · " + effortLabel(effort)}
        icon={<><span>{inherit ? "Same as coordinator" : effortLabel(effort)}</span><ChevronDown/></>}>
        {workers && !id && <MenuChoice label="Same as coordinator" checked={!!inherit} onClick={() => edit({ threadEffort: undefined })}/>}
        {["", ...selected.efforts].map(level => <MenuChoice key={level} label={effortLabel(level)}
          checked={!inherit && level === effort} onClick={() => edit(workers ? { threadEffort: level } : { effort: level })}/>)}
      </ProjectMenu>
    </div>}
  </div>;
}

export function ProjectSettings({ project, bridge, initial = "General", models, threads, save, close, remove }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<ProjectSection>(initial);
  const [draft, setDraft] = useState<Partial<Project>>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const edit = (patch: Partial<Project>) => setDraft(old => ({ ...old, ...patch }));
  const value = { ...project, ...draft };
  const [deleting, setDeleting] = useState(false);
  const active = section === "Skills" || section === "Resources" ? "Environment" : section;
  const permission = value.permission || "Manual";
  const threadNotifications = value.threadNotifications ?? "attention";
  const modelChanged = modelForThreads(project) !== modelForThreads(value);
  const effortChanged = effortForThreads(project) !== effortForThreads(value);
  const affected = threads.filter(t => !t.coordinator && !t.archived &&
    (modelChanged || effortChanged && (!modelForThreads(value) || t.modelId === modelForThreads(value))));
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function submit(existingThreads?: boolean) {
    if (busy || !value.name.trim()) return;
    if (existingThreads === undefined && affected.length) { setConfirming(true); return; }
    setConfirming(false);
    setBusy(true);
    setError("");
    try {
      if (Object.keys(draft).length) await save(draft.name === undefined ? draft : { ...draft, name: draft.name.trim() }, existingThreads);
      close();
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <dialog className="pj-settings" ref={dialog} aria-label="Project settings"
    onCancel={e => { if (e.target === e.currentTarget) { e.preventDefault(); if (!busy) close(); } }}
    onKeyDown={e => {
      if (!confirming && !deleting && !dialog.current?.querySelector("dialog[open]") &&
          (e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
        e.preventDefault();
        void submit();
      }
    }}>
    {deleting && remove && <ConfirmRemoval action="Delete" subject="project" close={() => setDeleting(false)}
      apply={() => remove(project.id)}>
      Delete {project.name} and all its threads, drafts, tasks, memory and schedules from this device? Linked files stay on disk. This can’t be undone.
    </ConfirmRemoval>}
    {confirming && <Dialog title={modelChanged ? "Update model for existing threads?" : "Update effort level for existing threads?"}
      close={() => setConfirming(false)}>
      <div className="pj-repo">
        <p>Apply this change to {affected.length} existing {affected.length === 1 ? "thread" : "threads"} too?
          New threads will use this setting either way.</p>
        <footer>
          <button type="button" onClick={() => void submit(false)}>New threads only</button>
          <button type="button" className="pj-browse-cta" onClick={() => void submit(true)}>Update existing threads</button>
        </footer>
      </div>
    </Dialog>}
    <header><h2>Project settings</h2>
      <button type="button" className="pj-browse-button" disabled={busy} aria-label="Close" onClick={close}><X/></button>
    </header>
    <div className="pj-setting-body">
      <nav aria-label="Settings sections">
        {(Object.keys(sections) as (keyof typeof sections)[]).map(name => {
          const Icon = sections[name];
          return <button type="button" key={name} data-group={name === "Environment" || name === "Usage"} aria-current={active === name ? "page" : undefined}
            disabled={busy} onClick={() => setSection(name)}><Icon/>{name}</button>;
        })}
      </nav>
      <div className="pj-setting-pane">
        <fieldset key={section} className="pj-setting-main" disabled={busy}>
          <h2>{active}</h2>
          {section === "General" && <>
            <p className="pj-setting-subtitle">You’re the only one in this project.</p>
            <div className="pj-setting-row"><label htmlFor="pj-edit-name">Name and icon</label>
              <div className="pj-project-name-box">
                <ProjectAppearance project={value} size={22} onChange={edit}/>
                <input id="pj-edit-name" className="pj-project-name" maxLength={96} required dir="auto"
                  value={value.name} onChange={e => edit({ name: e.target.value })}/>
              </div>
            </div>
            {!value.name.trim() && <p role="alert">Enter a project name to save.</p>}
            <label className="pj-project-field">Project instructions
              <small>Give the coordinator and threads instructions to follow throughout this project.</small>
              <textarea dir="auto" rows={4} maxLength={32768} value={value.instructions || ""}
                placeholder="What should Martyn always know about this project?" onChange={e => edit({ instructions: e.target.value })}/>
              <small className="pj-setting-counter">{(value.instructions?.length ?? 0).toLocaleString()} / 32,768</small>
            </label>
            <div className="pj-setting-group"><h2>Models</h2>
              <ModelChoice models={models} value={value} edit={edit}/>
              <ModelChoice models={models} value={value} edit={edit} workers/>
            </div>
            <div className="pj-setting-row"><strong>Default permissions</strong>
              <ProjectMenu className="pj-setting-button pj-setting-choice" label={"Default permissions · " + permission}
                icon={<><span>{permission}</span><ChevronDown/></>}>
                {(["Manual", "Accept edits", "Plan"] as const).map(choice =>
                  <MenuChoice key={choice} label={choice} checked={permission === choice} onClick={() => edit({ permission: choice })}/>)}
              </ProjectMenu>
            </div>
            <div className="pj-setting-group">
              <div className="pj-setting-row"><strong>{value.archived ? "This project is archived." : "Archive project"}</strong>
                <button type="button" className="pj-setting-button" onClick={() => edit({ archived: !value.archived, pinned: false })}>
                  {value.archived ? "Unarchive" : "Archive"}
                </button>
              </div>
              {remove && <div className="pj-setting-row"><strong>Delete project</strong>
                <button type="button" className="pj-setting-button danger" onClick={() => setDeleting(true)}>Delete</button>
              </div>}
            </div>
          </>}
          {section === "Notifications" && <>
            <label className="pj-setting-row"><strong>Project notifications</strong>
              <input type="checkbox" role="switch" checked={value.notifications !== false} onChange={e => edit({ notifications: e.target.checked })}/>
            </label>
            <fieldset className="pj-setting-group" disabled={value.notifications === false}>
              <label className="pj-setting-row"><strong>Coordinator</strong>
                <input type="checkbox" role="switch" checked={value.coordinatorNotifications !== false}
                  onChange={e => edit({ coordinatorNotifications: e.target.checked })}/>
              </label>
              <div className="pj-setting-row"><strong>Threads</strong>
                <ProjectMenu className="pj-setting-button pj-setting-choice" label={"Threads · " + notificationLabels[threadNotifications]}
                  icon={<><span>{notificationLabels[threadNotifications]}</span><ChevronDown/></>}>
                  {(Object.keys(notificationLabels) as (keyof typeof notificationLabels)[]).map(choice =>
                    <MenuChoice key={choice} label={notificationLabels[choice]} checked={choice === threadNotifications}
                      onClick={() => edit({ threadNotifications: choice })}/>)}
                </ProjectMenu>
              </div>
            </fieldset>
          </>}
          {section === "Advanced" && <>
            {!value.archived && <div className="pj-setting-row"><strong>{value.paused ? "This project is paused." : "Pause project"}</strong>
              <button type="button" className="pj-setting-button" onClick={() => edit({ paused: !value.paused })}>{value.paused ? "Resume" : "Pause"}</button>
            </div>}
            <p>Pausing or archiving prevents new messages in project chats. Manage separate agent schedules in Agents.</p>
          </>}
          {active === "Environment" && <div className="pj-setting-tabs">
            {(Object.keys(environment) as (keyof typeof environment)[]).map(key =>
              <button type="button" key={key} aria-pressed={key === section} onClick={() => setSection(key)}>{environment[key]}</button>)}
          </div>}
          {section === "Resources" && <Resources files={value.files} update={edit} busy={busy} setBusy={setBusy}/>}
          {section === "Environment" && <Folder project={project} bridge={bridge}/>}
          {section === "Skills" && <Skills bridge={bridge} project={value} update={edit}/>}
          {section === "Usage" && <Usage threads={threads} project={project}/>}
          {section === "Memory" && <>
            <label className="pj-project-field">Initial goal
              <textarea dir="auto" rows={4} maxLength={8000} value={value.description || ""}
                placeholder="What do you want to work on?" onChange={e => edit({ description: e.target.value })}/>
              <small className="pj-setting-counter">{(value.description?.length ?? 0).toLocaleString()} / 8,000</small>
            </label>
            <label className="pj-project-field">Project memory
              <textarea dir="auto" rows={6} maxLength={4000} value={value.notes} onChange={e => edit({ notes: e.target.value })}
                placeholder="Preferences, decisions and other details to remember"/>
              <small>Shared across this project’s conversations and sent to the selected model. {value.notes.length.toLocaleString()} / 4,000</small>
            </label>
            <label className="pj-setting-row"><strong>Auto memory</strong>
              <input type="checkbox" role="switch" checked={!!value.autoMemory} onChange={e => edit({ autoMemory: e.target.checked })}/>
            </label>
            <p>Allow the coordinator to save facts and let project chats recall earlier work automatically. When off, chats still use their own history, instructions, project memory and attached files.</p>
            {(value.autoMemory || value.learned) && <label className="pj-project-field">Saved facts
              <textarea dir="auto" rows={5} maxLength={2000} value={value.learned ?? ""} onChange={e => edit({ learned: e.target.value })}/>
              <small>{value.learned?.length ?? 0} / 2,000</small>
            </label>}
            {value.learned && <button className="pj-setting-button" type="button" onClick={() => edit({ learned: "" })}>Reset memory</button>}
          </>}
        </fieldset>
        <footer>
          {error && <p role="alert">{error}</p>}
          <button className="pj-setting-button" type="button" disabled={busy} onClick={close}>Cancel</button>
          <button className="pj-setting-button pj-save" type="button" disabled={busy || !value.name.trim()} onClick={() => void submit()}>
            Save
          </button>
        </footer>
      </div>
    </div>
  </dialog>;
}
