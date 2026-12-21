import { ThreadMark, ThreadCues } from "./ThreadMarks";
import { useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, Check, Folder, Pencil, Pin, Plus, Search, X } from "lucide-react";
import { searchHistory, type Project, type Thread } from "./history";
import type { Chats } from "./useChats";
import { useI18n } from "../i18n";

export type Editing = { type: "project"; project?: Project; move?: Thread } | { type: "rename"; thread: Thread };
export function EditDialog({ editing, close, chats, created }: { editing: Editing; close: () => void; chats: Chats; created: (id: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const original = editing.type === "project" ? editing.project : undefined;
  const [name, setName] = useState(editing.type === "rename" ? editing.thread.title : original?.name ?? "");
  const [notes, setNotes] = useState(original?.notes ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const { t } = useI18n();
  useEffect(() => { ref.current?.showModal(); ref.current?.querySelector("input")?.select(); }, []);
  async function save() {
    if (saving || !name.trim()) return;
    if (editing.type === "rename") chats.update(editing.thread.id, { title: name.trim() });
    else {
      const id = original?.id ?? crypto.randomUUID();
      setSaving(true);
      try { await chats.saveProject({ ...original, id, name: name.trim(), notes: notes.trim(), updatedAt: Date.now() }); }
      catch { setSaving(false); setError(t("dialog.saveFailed")); return; }
      if (editing.move) chats.update(editing.move.id, { projectId: id });
      else if (!original) created(id);
    }
    close();
  }
  return <dialog ref={ref} onCancel={close} className="chatDialog">
    <form onSubmit={e => { e.preventDefault(); void save(); }}>
      <header><h1>{editing.type === "rename" ? t("chat.rename") : original ? t("history.editProject") : t("nav.newProject")}</h1>
        <button type="button" className="icon" title={t("dialog.cancel")} onClick={close}><X/></button></header>
      <label>{editing.type === "rename" ? t("dialog.chatTitle") : t("dialog.projectName")}
        <input required maxLength={96} value={name} onChange={e => setName(e.target.value)} placeholder={editing.type === "rename" ? t("dialog.chatTitle") : t("dialog.namePlaceholder")}/>
      </label>
      {editing.type === "project" && <label>{t("dialog.projectMemory")}
        <textarea value={notes} rows={5} maxLength={4000} onChange={e => setNotes(e.target.value)} placeholder={t("dialog.memoryPlaceholder")}/>
        <small>{t("dialog.memoryHint")}</small>
      </label>}
      {error && <p role="alert">{error}</p>}
      <div className="actions"><span className="spacer"/><button type="button" className="secondary" onClick={close}>{t("dialog.cancel")}</button>
        <button disabled={!name.trim() || saving} className="primary"><Check/>{editing.type === "project" && !original ? t("dialog.createProject") : t("dialog.save")}</button>
      </div>
    </form>
  </dialog>;
}

type HistoryProps = { chats: Chats; open: (thread: Thread) => void; create: () => void; edit: (e: Editing) => void; project?: Project | undefined };
export function ChatHistory({ chats, open, create, edit, project }: HistoryProps) {
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const { t, plural, locale } = useI18n();
  const rows = searchHistory(chats.threads, query, archived, project?.id).filter(t => !t.coordinator);
  return <div className="scroll"><div className="library history">
    <header><h1>{project?.name ?? t("history.title")}</h1>
      {project && <button className="icon" title={t("history.editProject")} onClick={() => edit({ type: "project", project })}><Pencil/></button>}
      <span className="spacer"/><button className="primary" onClick={create}><Plus/>{t("nav.newChat")}</button>
    </header>
    <label className="search"><Search/><input autoFocus placeholder={t("history.search")} value={query} onChange={e => setQuery(e.target.value)}/></label>
    <div className="segments"><button aria-pressed={!archived} onClick={() => setArchived(false)}>{t("history.chats")}</button>
      <button aria-pressed={archived} onClick={() => setArchived(true)}>{t("history.archived")}</button></div>
    {!rows.length && <p className="noRows">{query ? t("history.noMatches") : archived ? t("history.noArchived") : t("history.empty")}</p>}
    {rows.map(row => <div className="historyRow" key={row.id}>
      <button className="historyOpen" onClick={() => open(row)}>
        <ThreadMark thread={row}/>
        <span><strong>{row.title}</strong>
          <small>{chats.projects.find(p => p.id === row.projectId)?.name ?? t("chat.noProject")} · {new Date(row.updated).toLocaleDateString(locale)} · {plural("history.messages", row.turns.length)}</small>
        </span>
        <ThreadCues thread={row} parent={chats.threads.find(item => item.id === row.parentId)}/>
      </button>
      <label className="control" title={t("history.moveToProject")}><Folder/><select aria-label={t("history.moveToProject")} value={row.projectId}
        onChange={e => chats.update(row.id, { projectId: e.target.value })}>
        <option value="">{t("chat.noProject")}</option>{chats.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <button className="icon" title={t("chat.rename")} onClick={() => edit({ type: "rename", thread: row })}><Pencil/></button>
      {!archived && <button className="icon" title={row.pinned ? t("history.unpin") : t("history.pin")} aria-pressed={row.pinned} onClick={() => chats.update(row.id, { pinned: !row.pinned })}><Pin/></button>}
      <button className="icon" title={archived ? t("history.restore") : t("history.archive")} onClick={() => chats.update(row.id, { archived: !archived })}>
        {archived ? <ArchiveRestore/> : <Archive/>}
      </button>
    </div>)}
  </div></div>;
}
