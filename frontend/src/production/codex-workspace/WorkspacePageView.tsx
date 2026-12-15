import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { WORKSPACE_CONTENT_LIMITS, type WorkspacePage, type WorkspacePageDraft } from "../../../../source/shared/workspace-content";
import { AssistantMessageContent } from "../../recovered/features/conversation/workspace/transcript";
import { CursorIcon } from "./CursorIcon";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import "./workspace-page.css";

export interface WorkspacePageViewProps {
  readonly page: WorkspacePage;
  /** Update the local draft immediately; the caller owns account-scoped autosave. */
  readonly onChange: (next: WorkspacePageDraft) => void;
  readonly onNotice?: (message: string) => void;
  readonly readOnly?: boolean;
  readonly saving?: boolean;
  readonly onOpenExternal?: (url: string) => void | Promise<void>;
}

/** A local Page uses the same Markdown renderer as conversation messages. */
export function WorkspacePageView({ page, onChange, onNotice, onOpenExternal, readOnly = false, saving = false }: WorkspacePageViewProps) {
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [copying, setCopying] = useState(false);
  const [feedback, setFeedback] = useState<"copied" | "download" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const selectedMode = readOnly ? "preview" : mode;
  const instanceId = useId();
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const previewRef = useRef<HTMLButtonElement>(null);
  const previewAreaRef = useRef<HTMLDivElement>(null);
  const editorPosition = useRef({ start: 0, end: 0, scrollTop: 0 });
  const previewScrollTop = useRef(0);
  const actionOrigin = useRef<HTMLElement | null>(null);
  const mounted = useRef(false);
  const wordCount = page.markdown.trim().split(/\s+/).filter(Boolean).length;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (feedback == null) return; const timer = window.setTimeout(() => setFeedback(null), 2500); return () => window.clearTimeout(timer); }, [feedback]);
  useEffect(() => {
    if (selectedMode === "edit" && editorRef.current) {
      const editor = editorRef.current;
      editor.setSelectionRange(Math.min(editorPosition.current.start, editor.value.length), Math.min(editorPosition.current.end, editor.value.length));
      editor.scrollTop = editorPosition.current.scrollTop;
    } else if (previewAreaRef.current) previewAreaRef.current.scrollTop = previewScrollTop.current;
  }, [selectedMode]);
  const showActionError = (cause: unknown) => {
    const message = cause instanceof Error ? cause.message : "This page action could not be completed.";
    setActionError(message); onNotice?.(message);
  };
  const copyMarkdown = async () => {
    if (copying) return;
    setCopying(true); setFeedback(null); setActionError(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(page.markdown);
      if (mounted.current) setFeedback("copied");
    } catch (cause) { if (mounted.current) showActionError(cause); }
    finally { if (mounted.current) setCopying(false); }
  };
  const downloadMarkdown = () => {
    setFeedback(null); setActionError(null);
    try {
      const title = page.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").replace(/\.md$/i, "") || "Untitled";
      const url = URL.createObjectURL(new Blob([page.markdown], { type: "text/markdown;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url; link.download = `${title}.md`; link.hidden = true;
      document.body.append(link);
      try { link.click(); setFeedback("download"); }
      finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
    } catch (cause) { showActionError(cause); }
  };
  const openPageLink = async (url: string) => {
    setActionError(null); setFeedback(null);
    try {
      if (!onOpenExternal || !/^https?:\/\//i.test(url)) throw new Error("This link cannot be opened from the preview.");
      await onOpenExternal(url);
    } catch (cause) { if (mounted.current) showActionError(cause); }
  };

  const chooseMode = (next: "edit" | "preview", focus = false) => {
    const editor = editorRef.current;
    if (editor) editorPosition.current = { start: editor.selectionStart, end: editor.selectionEnd, scrollTop: editor.scrollTop };
    if (previewAreaRef.current) previewScrollTop.current = previewAreaRef.current.scrollTop;
    setMode(next);
    if (focus) (next === "edit" ? editRef : previewRef).current?.focus();
  };
  const focusContent = (next: "edit" | "preview") => {
    requestAnimationFrame(() => {
      if (!mounted.current) return;
      if (next === "edit") {
        const editor = editorRef.current;
        if (!editor) return;
        const position = { ...editorPosition.current };
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(Math.min(position.start, editor.value.length), Math.min(position.end, editor.value.length));
        editor.scrollTop = position.scrollTop;
      } else {
        previewAreaRef.current?.focus({ preventScroll: true });
        if (previewAreaRef.current) previewAreaRef.current.scrollTop = previewScrollTop.current;
      }
    });
  };
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "edit" : event.key === "End" ? "preview" : selectedMode === "edit" ? "preview" : "edit";
    chooseMode(next, true);
  };

  const saveStatus = saving ? "Saving…" : page.updatedAt > 0 ? `Edited ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(page.updatedAt)}` : "";
  const actionStatus = feedback === "copied" ? "Markdown copied" : feedback === "download" ? "Download started" : "";
  return <section className="cw-workspace-page" aria-label={page.title || "Untitled page"} aria-keyshortcuts={readOnly ? undefined : "Control+Enter Meta+Enter"} onKeyDown={event => {
    if (readOnly || event.defaultPrevented || event.nativeEvent.isComposing || event.altKey) return;
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); event.stopPropagation(); const next = selectedMode === "edit" ? "preview" : "edit"; chooseMode(next); focusContent(next); }
  }}>
    <header className="cw-workspace-page__header">
      <div className="cw-workspace-page__title-row"><CursorIcon name="file" size={16} />
        {readOnly ? <h1>{page.title || "Untitled"}</h1> : <input aria-label="Page title" value={page.title} maxLength={WORKSPACE_CONTENT_LIMITS.titleCharacters} placeholder="Untitled" onChange={(event) => onChange({ title: event.currentTarget.value, markdown: page.markdown })} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); focusContent(selectedMode); } }} />}
      </div>
      <div className="cw-workspace-page__tools">{!readOnly ? <ThemeTabs className="cw-workspace-page__modes" density="compact" keyboardNavigation={false} role="tablist" aria-label="Page view" onKeyDown={onTabKeyDown}>
        <ThemeTab ref={editRef} id={`${instanceId}-edit`} aria-controls={`${instanceId}-content`} aria-selected={selectedMode === "edit"} tabIndex={selectedMode === "edit" ? 0 : -1} type="button" role="tab" onClick={() => chooseMode("edit")}><CursorIcon name="edit" size={14} />Edit</ThemeTab>
        <ThemeTab ref={previewRef} id={`${instanceId}-preview`} aria-controls={`${instanceId}-content`} aria-selected={selectedMode === "preview"} tabIndex={selectedMode === "preview" ? 0 : -1} type="button" role="tab" onClick={() => chooseMode("preview")}><CursorIcon name="file-text" size={14} />Preview</ThemeTab>
      </ThemeTabs> : <span className="cw-workspace-page__read-only">Read only</span>}
        <div className="cw-workspace-page__actions"><button aria-label={feedback === "copied" ? "Page Markdown copied" : "Copy as Markdown"} title="Copy as Markdown" disabled={copying} type="button" onClick={event => { actionOrigin.current = event.currentTarget; void copyMarkdown(); }}><CursorIcon name={feedback === "copied" ? "check" : "copy"} size={14} /><span>{feedback === "copied" ? "Copied" : "Copy"}</span></button><button aria-label="Download as Markdown" title="Download as Markdown" type="button" onClick={event => { actionOrigin.current = event.currentTarget; downloadMarkdown(); }}><CursorIcon name="arrow-up" size={14} style={{ transform: "rotate(180deg)" }} /><span>Download</span></button></div>
      </div>
    </header>
    {actionError ? <div className="cw-workspace-page__error" role="alert">{actionError}<button type="button" aria-label="Dismiss page action error" onClick={() => { setActionError(null); if (actionOrigin.current?.isConnected) actionOrigin.current.focus(); else focusContent(selectedMode); }}><CursorIcon name="close" size={12} /></button></div> : null}
    <div className="cw-workspace-page__content" id={`${instanceId}-content`} role={readOnly ? undefined : "tabpanel"} aria-labelledby={readOnly ? undefined : `${instanceId}-${selectedMode}`} onKeyDown={event => { if (!readOnly && selectedMode === "preview" && event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey) { event.preventDefault(); event.stopPropagation(); previewRef.current?.focus(); } }}>
      {selectedMode === "edit" ? <><span className="cw-workspace-page__sr-only" id={`${instanceId}-editor-hint`}>Write in Markdown. Command or Control and Enter switches between editing and preview. Tab inserts two spaces. Escape returns to the toolbar.</span><textarea ref={editorRef} className="cw-workspace-page__editor" aria-label="Page Markdown" aria-describedby={`${instanceId}-editor-hint`} value={page.markdown} spellCheck={false} maxLength={WORKSPACE_CONTENT_LIMITS.markdownCharacters} placeholder="Write your page in Markdown…" onChange={(event) => onChange({ title: page.title, markdown: event.currentTarget.value })} onSelect={event => { editorPosition.current.start = event.currentTarget.selectionStart; editorPosition.current.end = event.currentTarget.selectionEnd; }} onScroll={event => { editorPosition.current.scrollTop = event.currentTarget.scrollTop; }} onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); editRef.current?.focus(); }
        if (event.key === "Tab" && !event.shiftKey) {
          event.preventDefault();
          const target = event.currentTarget;
          const start = target.selectionStart;
          const end = target.selectionEnd;
          if (page.markdown.length - (end - start) + 2 > WORKSPACE_CONTENT_LIMITS.markdownCharacters) { onNotice?.("This page has reached its content limit."); return; }
          onChange({ title: page.title, markdown: `${page.markdown.slice(0, start)}  ${page.markdown.slice(end)}` });
          editorPosition.current.start = start + 2; editorPosition.current.end = start + 2;
          requestAnimationFrame(() => { if (target.isConnected) target.setSelectionRange(start + 2, start + 2); });
        }
      }} /></> : <div ref={previewAreaRef} className="cw-workspace-page__preview" tabIndex={0} aria-label="Page preview" onScroll={event => { previewScrollTop.current = event.currentTarget.scrollTop; }} onClickCapture={event => {
        if (!(event.target instanceof Element)) return;
        const anchor = event.target.closest("a");
        if (anchor == null || onOpenExternal == null) return;
        event.preventDefault();
        const href = anchor.getAttribute("href") ?? "";
        actionOrigin.current = anchor;
        if (/^https?:\/\//i.test(href)) void openPageLink(href);
      }}>
        {page.markdown.trim() ? <AssistantMessageContent text={page.markdown} isSourceTrusted={false} /> : <div className="cw-workspace-page__empty"><CursorIcon name="file" size={28} /><p>This page is empty</p>{readOnly ? null : <button type="button" onClick={() => { chooseMode("edit"); focusContent("edit"); }}>Write</button>}</div>}
      </div>}
    </div>
    <footer className="cw-workspace-page__footer"><span>{wordCount.toLocaleString()} {wordCount === 1 ? "word" : "words"}<span className="cw-workspace-page__format">Markdown</span></span><span role="status" title={page.updatedAt > 0 ? new Date(page.updatedAt).toLocaleString() : undefined}>{[saveStatus, actionStatus].filter(Boolean).join(" · ")}</span></footer>
  </section>;
}
