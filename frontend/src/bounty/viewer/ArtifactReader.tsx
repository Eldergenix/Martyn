import { useEffect, useState } from "react";
import { useReadingPosition, useTabField, useTabStore } from "../TabState";
import { Check, ChevronLeft, ChevronRight, Copy, Download, History, MessageSquare, MessageSquarePlus, Pencil, X } from "lucide-react";
import type { ViewerBridge } from "../../../../source/shared/viewer";
import { RichText } from "../chat/RichText";
import "./artifact-reader.css";

export type Artifact = { title: string; content: string; format?: string; provenance?: string };
type Props = { artifact: Artifact; bridge: ViewerBridge; identity: string };
type Comment = { text: string; quote: string };
type Version = Artifact & { time: number; parent?: number; comments: Comment[] };
type HistoryRecord = { revision: number; name: string; versions: Version[] };

// Two tabs may edit the same source. Share committed versions while keeping
// the selected version, unsaved text and comment drafts local to each tab.
const changes = new EventTarget();

// Store edits separately from the original report or conversation. Reading alone never saves a copy.
function snapshot(artifact: Artifact): Version {
  return { ...artifact, time: Date.now(), comments: [] };
}

async function historyRecord(id: string, update?: HistoryRecord) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("nullwright-artifacts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("history");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<HistoryRecord | undefined>((resolve, reject) => {
      const tx = db.transaction("history", update ? "readwrite" : "readonly");
      const store = tx.objectStore("history");
      const current = store.get(id);
      current.onsuccess = () => {
        if (!update) return;
        // A stale panel must not replace a newer local edit.
        if ((current.result?.revision ?? 0) !== update.revision - 1) {
          tx.abort();
          return;
        }
        store.put(update, id);
      };
      tx.oncomplete = () => resolve(update ?? current.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export function ArtifactReader(props: Props) {
  return <Document key={props.identity} {...props}/>;
}

function Document({ artifact, bridge, identity }: Props) {
  const [record, setRecord] = useState<HistoryRecord>(() => ({ revision: 0, name: "", versions: [snapshot(artifact)] }));
  const store = useTabStore();
  const [index, setIndex] = useState(0);
  const [ready, setReady] = useState(false);
  const [locked, setLocked] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [source, setSource] = useTabField("source", false);
  const [review, setReview] = useTabField("review", false);
  const [drawer, setDrawer] = useTabField<"history" | "comments" | undefined>("drawer", undefined);
  const [edit, setEdit] = useTabField<string | undefined>("edit", undefined);
  const [rename, setRename] = useTabField<string | undefined>("rename", undefined);
  const [quote, setQuote] = useTabField("quote", "");
  const [comment, setComment] = useTabField("comment", "");

  const { versions } = record;
  const original = versions.findLast(v => v.parent === undefined)!;
  const changed = original.content !== artifact.content || original.title !== artifact.title;
  const incoming = changed && review;
  const version = versions[index];
  const { content, format = "markdown" } = incoming ? artifact : version;
  const title = record.name || (incoming ? artifact.title : version.title);
  const markdown = /^(md|markdown)$/i.test(format);
  const editing = edit !== undefined;
  const paper = useReadingPosition<HTMLDivElement>([ready, editing, incoming, index, source].join(":"));
  const editor = useReadingPosition<HTMLTextAreaElement>("editor:" + ready + ":" + editing);
  const blocked = locked || editing || rename !== undefined || !!comment.trim();

  useEffect(() => {
    let active = true;
    const sync = (event: Event) => {
      const next = (event as CustomEvent<HistoryRecord>).detail;
      setRecord(previous => previous.revision < next.revision ? next : previous);
    };
    changes.addEventListener(identity, sync);
    void historyRecord(identity).then(saved => {
      if (!active) return;
      if (saved) {
        setRecord(saved);
        const last = saved.versions.length - 1;
        setIndex(Math.min(last, store.get("version", last)));
      }
      setReady(true);
      setLocked(false);
    }).catch(() => {
      if (active) { setReady(true); setError("Local history could not be opened. You can still copy or download the source."); }
    });
    return () => { active = false; changes.removeEventListener(identity, sync); };
  }, [identity, store]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 2400);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => { if (ready && !changed) setReview(false); }, [ready, changed]);
  useEffect(() => { if (ready) store.set("version", index); }, [ready, store, index]);

  async function save(patch: Partial<Pick<HistoryRecord, "name" | "versions">>) {
    if (locked) return false;
    setLocked(true); setError("");
    const next = { ...record, ...patch, revision: record.revision + 1 };
    try {
      await historyRecord(identity, next);
      changes.dispatchEvent(new CustomEvent(identity, { detail: next }));
      return true;
    } catch {
      setError("Could not save this change. Copy your work before reopening the latest version.");
      return false;
    } finally { setLocked(false); }
  }
  function move(to: number) {
    setIndex(to); setReview(false); setQuote(""); setComment(""); setDrawer(undefined);
  }
  async function addVersion() {
    if (!incoming && (!edit?.trim() || edit === version.content)) return;
    const next = incoming ? snapshot(artifact) : { ...snapshot(version), content: edit!, parent: index };
    if (await save({ versions: [...versions, next] })) {
      move(versions.length); setEdit(undefined); setNotice("Saved as v" + (versions.length + 1));
    }
  }
  async function submitComment() {
    if (!comment.trim()) return;
    const comments = [...version.comments, { text: comment.trim(), quote }];
    if (await save({ versions: versions.with(index, { ...version, comments }) })) {
      setComment(""); setQuote("");
    }
  }
  function captureSelection() {
    if (comment.trim()) return;
    const selection = paper.current?.ownerDocument.getSelection();
    const selected = selection && paper.current?.contains(selection.anchorNode) && paper.current.contains(selection.focusNode);
    setQuote(selected ? selection.toString().trim().slice(0, 600) : "");
  }
  async function copy() {
    try { await navigator.clipboard.writeText(content); setNotice("Copied"); }
    catch { setNotice("Select the text to copy it manually."); }
  }
  async function download() {
    setDownloading(true);
    try { if (await bridge.exportArtifact(title, content, markdown ? "markdown" : "text")) setNotice("Downloaded"); }
    catch { setNotice("Could not save the file."); }
    finally { setDownloading(false); }
  }

  if (!ready) return <p role="status" className="vwMessage">Opening artifact…</p>;
  return <div className="arReader" onKeyDown={event => {
    if (event.key === "Escape") {
      if (editing || drawer || rename !== undefined || incoming) event.stopPropagation();
      if (rename !== undefined) setRename(undefined);
      else if (drawer) setDrawer(undefined);
      else if (incoming) setReview(false);
    }
    if (editing && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault(); void addVersion();
    }
  }}>
    <div className="vwTools arTitle">
      {rename !== undefined ?
        <form onSubmit={async e => {
          e.preventDefault();
          if (rename.trim() && await save({ name: rename.trim() })) setRename(undefined);
        }}>
          <input aria-label="Artifact name" autoFocus onFocus={e => e.target.select()} value={rename} maxLength={160}
            readOnly={locked} onChange={e => setRename(e.target.value)}/>
          <button type="button" className="icon" disabled={locked} title="Cancel rename" onClick={() => setRename(undefined)}><X/></button>
          <button className="secondary" disabled={locked || !rename.trim()}>Rename</button>
        </form> :
        <>
          <button className="arName" aria-label="Rename artifact" title={title + " · Rename artifact"} disabled={blocked || incoming}
            onClick={() => setRename(title)}><span>{title}</span><Pencil/></button>
          <div className="spacer"/>
          <div role="group" aria-label="Artifact version" className="arVersions">
            <button className="icon" title="Previous version" disabled={blocked || incoming || !index} onClick={() => move(index - 1)}><ChevronLeft/></button>
            <span aria-live="polite">{incoming ? "Source" : "v" + (index + 1) + (index < versions.length - 1 ? " (old)" : "")}</span>
            <button className="icon" title="Next version" disabled={blocked || incoming || index === versions.length - 1} onClick={() => move(index + 1)}><ChevronRight/></button>
          </div>
          <button className="icon" title="Provenance" aria-pressed={drawer === "history"} disabled={editing || incoming}
            onClick={() => setDrawer(drawer === "history" ? undefined : "history")}><History/></button>
        </>}
    </div>
    {error && <p className="vwMessage" role="alert">{error}</p>}
    {changed && <div className="vwTools arUpdate">
      <small>{incoming ? "Updated source" : "The original has changed."}</small>
      <div className="spacer"/>
      <button className="secondary" disabled={blocked} onClick={() => { setReview(!incoming); setDrawer(undefined); setQuote(""); }}>
        {incoming ? "Back" : "Review source"}
      </button>
      {incoming && <button className="arSave" disabled={blocked} onClick={() => void addVersion()}>Save as v{versions.length + 1}</button>}
    </div>}
    <div className="vwTools arTools">
      {editing ? <>
        <small>Editing v{index + 1}</small><div className="spacer"/>
        <button className="secondary" title="Discard changes" disabled={locked} onClick={() => setEdit(undefined)}>Discard</button>
        <button className="arSave" aria-label="Save as new version" disabled={locked || !edit.trim() || edit === content}
          onClick={() => void addVersion()}>Save as v{versions.length + 1}</button>
      </> : <>
        {markdown ? <div className="segments">
          <button aria-pressed={!source} onClick={() => { setSource(false); setQuote(""); }}>Preview</button>
          <button aria-pressed={source} onClick={() => { setSource(true); setQuote(""); }}>Source</button>
        </div> : <small>{format}</small>}
        <div className="spacer"/>
        {!incoming && <>
          <button className="arEdit" disabled={blocked} title="Edit content" onClick={() => {
            setDrawer(undefined); setEdit(content); setQuote("");
          }}><Pencil/>Edit</button>
          <button className="icon arComments" title={quote ? "Comment on selection" : "Comments"} aria-pressed={drawer === "comments"}
            disabled={locked || rename !== undefined} onClick={() => setDrawer(drawer === "comments" ? undefined : "comments")}>
            {quote ? <MessageSquarePlus/> : <MessageSquare/>}{version.comments.length > 0 && <span>{version.comments.length}</span>}
          </button>
        </>}
        <button className="icon" title="Copy artifact" onClick={() => void copy()}>{notice === "Copied" ? <Check/> : <Copy/>}</button>
        <button className="icon" title="Download artifact" disabled={downloading} onClick={() => void download()}><Download/></button>
      </>}
    </div>
    {notice && <p className="vwMessage" role="status">{notice}</p>}
    {drawer === "history" && <div className="arDrawer">
      <strong>Provenance</strong>
      <p>{version.provenance || version.title}</p>
      {versions.map((item, i) => <button key={i} aria-current={index === i} disabled={blocked} onClick={() => move(i)}>
        <b>v{i+1}</b>{item.parent === undefined ? i ? "Updated source" : "Original" : "Edited from v" + (item.parent + 1)}
        <span className="spacer"/><small>{new Date(item.time).toLocaleString()}</small>
      </button>)}
    </div>}
    {drawer === "comments" && <div className="arDrawer">
      <strong>Comments on v{index + 1}</strong>
      {version.comments.map((item,i) => <article key={i}>
        {item.quote && <blockquote>{item.quote}</blockquote>}<p>{item.text}</p>
      </article>)}
      {quote ? <blockquote>{quote}</blockquote> : <p>Select text in the document to quote it.</p>}
      <textarea aria-label="Comment text" placeholder="Add a comment…" value={comment} rows={2} maxLength={2000}
        readOnly={locked} onChange={e => setComment(e.target.value)}/>
      <div className="actions">
        <button className="secondary" disabled={locked} onClick={() => { setComment(""); setQuote(""); setDrawer(undefined); }}>Cancel</button>
        <button className="arSave" disabled={locked || !comment.trim()} onClick={() => void submitComment()}>Comment</button>
      </div>
    </div>}
    {editing ? <textarea ref={editor} autoFocus className="arEditor" aria-label="Edit content" value={edit} spellCheck={false}
      readOnly={locked} maxLength={2000000} onChange={e => setEdit(e.target.value)}/> :
      <div className="scroll vwPaper" ref={paper} tabIndex={0} key={incoming ? "incoming" : index}
        onMouseUp={captureSelection} onKeyUp={captureSelection}>
        {markdown && !source ? <RichText text={content}/> : <pre>{content}</pre>}
      </div>}
  </div>;
}
