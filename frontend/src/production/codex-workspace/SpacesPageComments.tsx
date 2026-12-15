import { useEffect, useRef, useState } from "react";
import type { WorkspacePageCollaborationController } from "./workspace-collaboration";

type Snapshot = ReturnType<WorkspacePageCollaborationController["getSnapshot"]>;

export function SpacesPageComments({ controller, snapshot }: { controller: WorkspacePageCollaborationController; snapshot: Snapshot }) {
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  const pendingRef = useRef(false);
  const canComment = snapshot.document && ["owner", "writer", "commenter"].includes(snapshot.document.role);
  const read = async () => {
    setLoading(true); setError(null);
    try { await controller.loadComments(); }
    catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : "Comments could not be loaded."); }
    finally { if (mounted.current) setLoading(false); }
  };
  useEffect(() => { mounted.current = true; void read(); return () => { mounted.current = false; }; }, [controller]);
  const mutate = async (operation: () => Promise<void>, onSuccess?: () => void) => {
    if (pendingRef.current) return;
    pendingRef.current = true; setPending(true); setError(null);
    try { await operation(); if (mounted.current) onSuccess?.(); }
    catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : "This comment could not be saved."); }
    finally { pendingRef.current = false; if (mounted.current) setPending(false); }
  };
  return <div className="spaces-remote-comments"><div className="spaces-remote-comments__heading"><p className="spaces-editor__panel-help">Comments on the shared document.</p><button type="button" disabled={loading || pending} onClick={() => void read()}>Refresh</button></div>
    {error ? <p className="spaces-remote-comments__error" role="alert">{error}</p> : null}
    {loading ? <p className="spaces-editor__panel-help" role="status">Loading comments…</p> : null}
    <div className="spaces-editor__comments">{snapshot.comments.map(comment => <article key={comment.id} className="spaces-editor__comment"><div><strong>{comment.author || "Collaborator"}{comment.isMine ? " (you)" : ""}</strong><small>{new Date(comment.createdAt).toLocaleString()}</small>{comment.canDelete ? <button type="button" aria-label={`Delete comment by ${comment.author || "collaborator"}`} disabled={pending} onClick={() => void mutate(() => controller.removeComment(comment.id))}><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/></svg></button> : null}</div><p>{comment.text}</p>{comment.resolved ? <small className="spaces-remote-comments__resolved">Resolved</small> : null}</article>)}</div>
    {!loading && !error && !snapshot.comments.length ? <p className="spaces-editor__panel-empty">No comments yet.</p> : null}
    {canComment ? <form className="spaces-editor__comment-form" onSubmit={event => { event.preventDefault(); const submitted = draft; if (!submitted.trim()) return; void mutate(() => controller.addComment(submitted.trim()), () => setDraft(current => current === submitted ? "" : current)); }}><textarea aria-label="Add a shared comment" placeholder="Add a comment…" maxLength={16384} value={draft} onChange={event => setDraft(event.currentTarget.value)} /><button type="submit" disabled={pending || !draft.trim()}>{pending ? "Saving…" : "Comment"}</button></form> : !loading ? <p className="spaces-editor__panel-help">Comment access is required to add a comment.</p> : null}
  </div>;
}
