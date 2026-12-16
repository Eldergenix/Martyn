import { useEffect, useMemo, useRef, useState } from "react";
import MarkdownIt from "markdown-it";
import { ArrowLeft, BookOpen, Check, ChevronRight, FileText, FolderOpen, GitBranch, Import, List, MessageSquarePlus, Network, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import type { NullwrightBridge } from "../../../../source/shared/nullwright";
import { Graph } from "./Graph";
import { linkIndex } from "./links";
import { loadNotes, mergeDocuments, noteExcerpt, provenance, putNote, removeNote, type Note } from "./store";
import { message } from "../reports";
import "./vault.css";

type Props = { bridge: NullwrightBridge; attach: (text: string) => void };
type Dialog = "import" | "remove" | Note;
const filters = ["All", "Source", "Wiki", "Output"] as const;
const label = { All: "All notes", Source: "Sources", Wiki: "Wiki", Output: "Outputs" };
function newNote(title = ""): Note {
  return { id: crypto.randomUUID(), title, text: "", updated: Date.now(), kind: "Wiki" };
}

// Keep imported Markdown inert. Only local wikilinks can trigger navigation.
const renderer = new MarkdownIt({ html: false, linkify: false, breaks: true }).disable(["image", "link", "autolink"]);
renderer.inline.ruler.before("emphasis", "vaultlink", (state, silent) => {
  if (!state.src.startsWith("[[", state.pos)) return false;
  const match = /^\[\[([^\]\n]+)\]\]/.exec(state.src.slice(state.pos, state.pos + 512));
  if (!match) return false;
  if (!silent) state.push("vaultlink", "", 0).content = match[1];
  state.pos += match[0].length;
  return true;
});
renderer.renderer.rules.vaultlink = (tokens, index) => {
  const [path, alias] = tokens[index].content.split("|");
  const escape = renderer.utils.escapeHtml;
  const name = path.split("#")[0].trim();
  return name ? '<button data-wiki="' + escape(name) + '">' + escape(alias || path) + '</button>' : escape(alias || path);
};

function Page({ note, links, open, edit, attach, remove, back }: {
  note: Note; links: ReturnType<typeof linkIndex>; open: (n: Note) => void; edit: (n: Note) => void;
  attach: Props["attach"]; remove: () => void; back: () => void;
}) {
  const current = links.get(note.id)!;
  const rendered = useMemo(() => renderer.render(note.text), [note.text]);
  const snippet = noteExcerpt(note);
  function follow(name: string) {
    try { name = decodeURIComponent(name); } catch { /* Keep literal percent signs. */ }
    const destination = current.destinations.get(name);
    if (destination) open(destination);
    else if (current.missing.includes(name)) edit(newNote(name));
  }
  return <div className="v-page scroll" key={note.id}>
    <div className="actions v-bar">
      <button className="subtle" onClick={back}><ArrowLeft/>Vault</button><span className="spacer"/>
      {!note.indexOf && <><button className="icon" title="Edit note" onClick={() => edit(note)}><Pencil/></button>
      <button className="icon" title="Remove note" onClick={remove}><Trash2/></button></>}
      <button className="secondary" onClick={() => attach(snippet)} title="Insert text into a chat for review">
        <MessageSquarePlus/>{note.text.length > 8000 ? "Use excerpt" : "Use in chat"}</button>
    </div>
    <article>
      <small data-kind={note.kind}><i/>{note.kind}</small>
      <h1>{note.title}</h1>
      {note.file && <p className="v-path">{note.file.url || provenance(note)}{note.edited && " · Local edits"}</p>}
      <div className="v-body" onClick={e => {
        const name = (e.target as HTMLElement).dataset.wiki;
        if (name) follow(name);
      }} dangerouslySetInnerHTML={{ __html: rendered }}/>
      {([["Links", current.outgoing], ["Backlinks", current.incoming]] as const).map(([name, rows]) =>
        <section className="v-refs" key={name}><h2>{name} · {rows.length}</h2>
          {rows.map(item => <button className="secondary" key={item.id} title={provenance(item)} onClick={() => open(item)}>{item.title}</button>)}
        </section>)}
      {!!current.missing.length && <section className="v-refs"><h2>Missing pages · {current.missing.length}</h2>
        {current.missing.map(name => <button className="subtle" key={name} onClick={() => follow(name)}><Plus/>{name}</button>)}
      </section>}
    </article>
  </div>;
}

export function Vault({ bridge, attach }: Props) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<typeof filters[number]>("All");
  const [showList, setShowList] = useState(false);
  const [selected, setSelected] = useState("");
  const [dialog, setDialog] = useState<Dialog>();
  const [repo, setRepo] = useState("");
  const [status, setStatus] = useState("Opening vault…");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const active = notes.find(n => n.id === selected);
  const links = useMemo(() => linkIndex(notes), [notes]);
  const visible = useMemo(() => {
    const q = query.toLowerCase().trim();
    return notes.filter(n => (filter === "All" || n.kind === filter) &&
      (!q || n.title.toLowerCase().includes(q) || provenance(n).toLowerCase().includes(q) || n.text.toLowerCase().includes(q)));
  }, [notes, query, filter]);
  const isOpen = !!dialog;
  useEffect(() => {
    if (isOpen) modal.current?.showModal();
  }, [isOpen]);
  useEffect(() => {
    loadNotes().then(rows => { setNotes(rows); setStatus(""); }).catch(() => setStatus("Cannot read local vault storage."));
  }, []);
  const open = (n: Note) => setSelected(n.id);
  const close = () => { setDialog(undefined); setError(""); setRepo(""); };

  async function save(fromDisk = false) {
    if (!dialog || busy) return;
    setBusy(true); setError("");
    try {
      if (dialog === "import") {
        const data = await bridge.importVault(fromDisk ? undefined : repo.trim());
        if (data.canceled) return;
        const { changes, protectedEdits } = await mergeDocuments(data.documents);
        setStatus([
          data.documents.length ? changes + " added or updated · " + data.documents.length + " read" : "No supported documents found",
          protectedEdits ? protectedEdits + " local edits preserved" : "",
          data.skipped ? data.skipped + " skipped" : "",
          data.truncated ? "Limit reached. Import smaller folders for the rest." : "",
        ].filter(Boolean).join(" · "));
        setQuery(""); setFilter("All"); setSelected("");
      } else if (dialog === "remove") {
        await removeNote(selected); setSelected(""); setStatus("");
      } else {
        await putNote(dialog); open(dialog); setStatus("");
      }
      setNotes(await loadNotes());
      close();
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <section className={"vault" + (!active && !showList ? " graphMode" : "")}>
    {active ? <Page key={active.id} note={active} links={links} open={open} edit={setDialog} attach={attach}
      remove={() => setDialog("remove")} back={() => setSelected("")}/> : <>
      <header className="actions v-bar">
        <h1>{showList ? "Vault" : <><Network/>Graph view</>}</h1><span className="spacer"/>
        {!showList && <button className="icon" title="Note list" aria-label="Note list" onClick={() => setShowList(true)}><List/></button>}
        <button className="secondary" onClick={() => setDialog("import")}><Import/>Import</button>
        <button className="primary" onClick={() => setDialog(newNote())}><Plus/>New note</button>
      </header>
      {showList && <><div className="v-controls">
        <label className="search"><Search/><input aria-label="Search vault" placeholder="Search notes, paths and text" value={query} onChange={e => setQuery(e.target.value)}/>
          {query && <button className="icon" title="Clear search" onClick={() => setQuery("")}><X/></button>}
        </label>
        <div className="segments">
          <button title="Graph" aria-pressed={!showList} onClick={() => setShowList(false)}><Network/></button>
          <button title="Note list" aria-pressed={showList} onClick={() => setShowList(true)}><List/></button>
        </div>
      </div>
      <div className="v-kind">
        {filters.map(kind => <button key={kind} aria-pressed={kind === filter} onClick={() => setFilter(kind)} data-kind={kind}>
          {kind !== "All" && <i/>}{label[kind]}<small>{kind === "All" ? notes.length : notes.filter(n => n.kind === kind).length}</small>
        </button>)}
      </div></>}
      {status && <div className="v-status" role="status">{status}<button className="icon" title="Dismiss" onClick={() => setStatus("")}><X/></button></div>}
      {!(showList ? visible : notes).length ? <div className="v-empty"><BookOpen/><h2>{notes.length ? "No matching notes" : "Your vault is empty"}</h2>
        <p>{notes.length ? "Try a different search or filter." : "Import a folder or create your first page."}</p></div> :
        showList ? <div className="v-list scroll">
          {visible.map(n => <button key={n.id} onClick={() => open(n)} data-kind={n.kind}>
            <FileText/><span><strong>{n.title}</strong><small>{n.file ? provenance(n) : n.text.slice(0, 120)}</small></span>
            <small>{new Date(n.updated).toLocaleDateString()}</small><ChevronRight/>
          </button>)}</div> :
        <Graph notes={notes} links={links} open={open} create={name => setDialog(newNote(name))}/>}
    </>}
    {dialog && <dialog className="chatDialog v-dialog" ref={modal} onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
      <form onSubmit={e => { e.preventDefault(); void save(); }}>
        <header>
          <h1>{dialog === "import" ? "Import to vault" : dialog === "remove" ? "Remove this note?" : notes.some(n => n.id === dialog.id) ? "Edit note" : "New note"}</h1>
          <button className="icon" title="Close" type="button" disabled={busy} onClick={close}><X/></button>
        </header>
        {dialog === "import" ? <>
          <p>Import UTF-8 Markdown and text into a local copy. Up to 500 documents, 512 KB each and 12 MB total per import. Local edits are preserved.</p>
          <button type="button" className="secondary" disabled={busy} onClick={() => void save(true)}><FolderOpen/>Choose Obsidian folder or files</button>
          <label><span><GitBranch/> Public GitHub repository</span>
            <input value={repo} onChange={e => setRepo(e.target.value)} type="url" required disabled={busy} placeholder="https://github.com/owner/repo"/>
            <small>Read documentation from the default branch without running code.</small>
          </label>
        </> : dialog === "remove" ? <p>Remove “{active?.title}” from this local vault? Original files stay unchanged.</p> : <>
          <label>Title<input autoFocus required maxLength={160} value={dialog.title} placeholder="Note title"
            onChange={e => setDialog({ ...dialog, title: e.target.value })}/></label>
          <label>Markdown<textarea rows={10} required value={dialog.text} placeholder="Connect a page with [[Note title]]…"
            onChange={e => setDialog({ ...dialog, text: e.target.value })}/></label>
          {dialog.file && <p>These edits stay in Nullwright. Future imports preserve your local copy.</p>}
        </>}
        {error && <p role="alert">{error}</p>}
        <div className="actions"><span className="spacer"/><button type="button" className="secondary" disabled={busy} onClick={close}>Cancel</button>
          <button className="primary" disabled={busy || (dialog === "import" ? !repo.trim() : dialog !== "remove" && (!dialog.title.trim() || !dialog.text.trim()))}>
            {busy ? "Working…" : dialog === "import" ? "Import repository" : dialog === "remove" ? "Remove" : <><Check/>Save note</>}</button>
        </div>
      </form>
    </dialog>}
  </section>;
}
