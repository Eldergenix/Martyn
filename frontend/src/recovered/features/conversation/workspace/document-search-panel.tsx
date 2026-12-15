import { useEffect, useId, useRef, useState } from "react";
import type { DocumentSearchBridge, DocumentSearchState, SearchDocumentStatus } from "../../../../../../source/shared/document-search";
import { CursorIcon } from "../../../../production/codex-workspace/CursorIcon";
import "./document-search-panel.css";

const STATUS: Record<SearchDocumentStatus, string> = { uploading: "Uploading", indexing: "Indexing", ready: "Ready to search", failed: "Could not index", "removal-pending": "Removed · cloud deletion pending", removed: "Removed", expired: "Expired" };

export function DocumentSearchPanel({ agentId, bridge, open, fileId, onClose }: {
  agentId: string;
  bridge: DocumentSearchBridge;
  open: boolean;
  fileId?: string;
  onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const generation = useRef(0);
  const current = useRef<DocumentSearchState | null>(null);
  const [state, setState] = useState<DocumentSearchState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | undefined>();

  useEffect(() => {
    const expected = ++generation.current;
    let refreshing = false;
    current.current = null; setState(null); setError(null); setBusy(null); setSelectedId(undefined);
    if (!open) { dialog.current?.close(); return; }
    dialog.current?.showModal();
    const refresh = async (resolveCitation = false) => {
      if (refreshing) return;
      refreshing = true;
      try {
        const next = await bridge.dispatch(resolveCitation && fileId ? "resolveCitation" : "list", { agentId, ...(resolveCitation && fileId ? { fileId } : {}) });
        if (generation.current !== expected) return;
        current.current = next; setState(next);
        if (next.selectedDocumentId) setSelectedId(next.selectedDocumentId);
      } catch (failure) { if (generation.current === expected) setError(failure instanceof Error ? failure.message : "Unable to load searchable documents."); }
      finally { refreshing = false; }
    };
    void refresh(Boolean(fileId));
    const interval = window.setInterval(() => {
      if (current.current?.documents.some(row => ["uploading", "indexing", "removal-pending"].includes(row.status))) void refresh();
    }, 3_000);
    return () => { ++generation.current; window.clearInterval(interval); dialog.current?.close(); };
  }, [agentId, bridge, open, fileId]);

  const run = async (action: "pickAndIndex" | "remove" | "reveal" | "list", documentId?: string) => {
    const expected = generation.current;
    setBusy(documentId ?? action); setError(null);
    try {
      const next = await bridge.dispatch(action, { agentId, ...(documentId ? { documentId } : {}) });
      if (generation.current !== expected) return;
      current.current = next; setState(next);
    } catch (failure) { if (generation.current === expected) setError(failure instanceof Error ? failure.message : "Unable to update searchable documents."); }
    finally { if (generation.current === expected) setBusy(null); }
  };

  return <dialog ref={dialog} className="cw-document-search" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header><h2 id={titleId}>Search documents</h2><button type="button" aria-label="Close searchable documents" onClick={onClose}><CursorIcon name="x" size={16} /></button></header>
    <p>Upload selected documents to OpenAI so the agents in this conversation can search their full contents. Documents are scoped to this chat and your OpenAI credential, and expire after 30 days.</p>
    <div className="cw-document-search__toolbar">
      <button type="button" disabled={busy !== null} onClick={() => void run("pickAndIndex")}><CursorIcon name="plus" size={14} />{busy === "pickAndIndex" ? "Uploading…" : "Add"}</button>
      <button type="button" disabled={busy !== null} onClick={() => void run("list")}><CursorIcon name="refresh" size={14} />Refresh</button>
      <small>PDF, Office, text, and code · up to 20 MB each</small>
    </div>
    {error && <p className="cw-document-search__error" role="alert">{error}</p>}
    {state?.notices.map((notice, index) => <p className="cw-document-search__error" key={index} role="status">{notice}</p>)}
    {!state && !error && <p role="status">Loading documents…</p>}
    {state && state.documents.length === 0 && <div className="cw-document-search__empty">No searchable documents in this conversation. Add a document to begin.</div>}
    <ul aria-label="Searchable documents">
      {state?.documents.map(document => <li key={document.id} data-selected={selectedId === document.id || undefined}>
        <CursorIcon name="file" size={18} />
        <div className="cw-document-search__document"><strong>{document.filename}</strong><span data-status={document.status}>{STATUS[document.status]} · {Math.max(1, Math.ceil(document.bytes / 1024)).toLocaleString()} KB</span><small>Expires {new Date(document.expiresAtMs).toLocaleDateString()}</small>{document.error && <small className="cw-document-search__error">{document.error}</small>}</div>
        {!["expired", "removal-pending", "removed"].includes(document.status) && <button type="button" title="Show original file" aria-label={`Show original ${document.filename}`} disabled={busy !== null} onClick={() => void run("reveal", document.id)}><CursorIcon name="folder" size={14} /></button>}
        <button type="button" title="Remove from search and delete uploaded copy" aria-label={`Remove ${document.filename} from search`} disabled={busy !== null} onClick={() => void run("remove", document.id)}><CursorIcon name="trash" size={14} /></button>
      </li>)}
    </ul>
    <footer>Only ready documents are searched. Removing a document immediately excludes it from future searches and requests deletion of the uploaded copy.</footer>
  </dialog>;
}
