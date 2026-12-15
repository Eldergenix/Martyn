import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import { WORKSPACE_CONTENT_LIMITS, type WorkspacePage, type WorkspacePageDraft } from "../../../../source/shared/workspace-content";
import { SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "../../recovered/ui/sand-floating-primitives";
import { SpacesPageDialog as EditorDialog } from "./SpacesPageDialog";
import { SpacesPageComments } from "./SpacesPageComments";
import { SpacesPageSharing } from "./SpacesPageSharing";
import type { WorkspacePageCollaborationController, WorkspacePageCollaborationSnapshot } from "./workspace-collaboration";
import "./spaces-editor.css";

export interface SpacesPageEditorProps {
  readonly page: WorkspacePage;
  readonly pages: readonly WorkspacePage[];
  readonly saving?: boolean;
  readonly saveError?: string | null;
  readonly collaboration?: WorkspacePageCollaborationController;
  /** The owner applies drafts immediately and persists them in the current account. */
  readonly onChange: (next: Partial<WorkspacePageDraft>) => Promise<boolean> | boolean | void;
  readonly onBack: () => void;
  readonly onCreateChild: () => void;
  readonly onOpenPage: (id: string) => void;
  readonly onAsk: (prompt: string) => Promise<void> | void;
  readonly onOpenExternal: (url: string) => void | Promise<void>;
  readonly onNotice?: (message: string) => void;
}

type EditorIconName = "page" | "cap" | "star" | "image" | "plus" | "history" | "comment" | "down" | "close" | "arrow" | "back" | "trash" | "copy" | "download" | "link" | "code" | "check" | "lock";
function EditorIcon({ name, size = 18 }: { name: EditorIconName; size?: number }) {
  const paths: Record<EditorIconName, ReactNode> = {
    page: <><rect x="5" y="3" width="14" height="18" rx="3" /><path d="M9 8h6M9 12h4" /></>,
    cap: <><path d="m2 9 10-5 10 5-10 5-10-5Zm4 2v6c3 4 9 4 12 0v-6M22 9v7" /></>,
    star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z" />,
    image: <><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.4" /><path d="m3 16 5-5 5 5 3-3 5 5" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    history: <><circle cx="12" cy="12" r="9" /><path d="M12 6v6l-3 3" /></>,
    comment: <path d="M7 19H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5l-4 3v-3H7Zm0-11h10M7 12h6" />,
    down: <path d="m8 10 4 4 4-4" />,
    close: <path d="m6 6 12 12M6 18 18 6" />,
    arrow: <path d="M12 20V4m-6 6 6-6 6 6" />,
    back: <path d="M20 12H4m6-6-6 6 6 6" />,
    trash: <><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7" /></>,
    copy: <><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" /></>,
    link: <><path d="m10 14 4-4M8 16l-1 1a3.5 3.5 0 0 1-5-5l4-4a3.5 3.5 0 0 1 5 0m2 8a3.5 3.5 0 0 0 5 0l4-4a3.5 3.5 0 0 0-5-5l-1 1" /></>,
    code: <path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18" />,
    check: <path d="m5 12 4 4L19 6" />,
    lock: <><rect x="5" y="10" width="14" height="11" rx="3" /><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" /></>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

// markdown-it supports maxNesting at runtime; its installed Options declaration omits it.
const markdownOptions = { html: false, linkify: true, typographer: false, maxNesting: 32 };
const markdown = new MarkdownIt(markdownOptions);
interface MarkdownBlock { from: number; to: number; type: string }
interface MarkdownNode { token: Token; children: MarkdownNode[] }
function lineOffsets(source: string) { const offsets = [0]; for (let index = 0; index < source.length; index++) if (source[index] === "\n") offsets.push(index + 1); return offsets; }
/** Token maps retain exact source offsets; editing one block never rewrites its neighbours. */
function sourceBlocks(source: string, environment: Record<string, unknown> = {}): MarkdownBlock[] {
  const offsets = lineOffsets(source);
  const blocks: MarkdownBlock[] = [];
  for (const token of markdown.parse(source, environment)) {
    if (token.level !== 0 || token.nesting === -1 || !token.map) continue;
    const from = offsets[token.map[0]] ?? source.length;
    const to = offsets[token.map[1]] ?? source.length;
    if (blocks.length && from < blocks[blocks.length - 1]!.to) continue;
    blocks.push({ from, to, type: token.type });
  }
  return blocks;
}
function tokenTree(tokens: readonly Token[]): MarkdownNode[] {
  const root: MarkdownNode[] = [];
  const stack = [root];
  for (const token of tokens) {
    if (token.nesting === -1) { if (stack.length > 1) stack.pop(); continue; }
    const node = { token, children: token.type === "inline" ? tokenTree(token.children ?? []) : [] };
    stack[stack.length - 1]!.push(node);
    if (token.nesting === 1) stack.push(node.children);
  }
  return root;
}
function safeWebUrl(value: string) { try { return /^https?:\/\//i.test(value) && ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; } }
function pageLinkId(value: string) { const match = /^#page=([^\s]+)$/.exec(value); if (!match) return null; try { return decodeURIComponent(match[1]!); } catch { return null; } }

/** Explicit React elements, not HTML supplied by a document. */
function PageMarkdown({ source, references, onToggleTask, onOpenExternal, onOpenPage }: { source: string; references?: unknown; onToggleTask?: (offset: number, checked: boolean) => void; onOpenExternal: (url: string) => void; onOpenPage: (id: string) => void }) {
  const nodes = useMemo(() => tokenTree(markdown.parse(source, references ? { references } : {})), [source, references]);
  const offsets = useMemo(() => lineOffsets(source), [source]);
  const render = (values: readonly MarkdownNode[], stripTask = false, prefix = "md"): ReactNode[] => values.map(({ token, children }, index) => {
    const key = `${prefix}-${index}`;
    const contents = () => render(children, stripTask && index === 0, key);
    if (token.type === "inline") return <span key={key}>{contents()}</span>;
    if (token.type === "text") return <span key={key}>{stripTask && index === 0 ? token.content.replace(/^\[[ xX]\]\s*/, "") : token.content}</span>;
    if (token.type === "softbreak") return "\n";
    if (token.type === "hardbreak") return <br key={key} />;
    if (token.type === "code_inline") return <code key={key}>{token.content}</code>;
    if (token.type === "fence" || token.type === "code_block") return <pre key={key}><code>{token.content}</code></pre>;
    if (token.type === "hr") return <hr key={key} />;
    if (token.type === "image") { const src = token.attrGet("src") ?? ""; return safeWebUrl(src) ? <img key={key} src={src} alt={token.content} loading="lazy" referrerPolicy="no-referrer" /> : <span key={key}>{token.content || "Image"}</span>; }
    if (token.type === "link_open") {
      const href = token.attrGet("href") ?? "";
      const pageId = pageLinkId(href);
      if (pageId) return <a key={key} href={href} onClick={event => { event.preventDefault(); event.stopPropagation(); onOpenPage(pageId); }}>{contents()}</a>;
      return safeWebUrl(href) ? <a key={key} href={href} onClick={event => { event.preventDefault(); event.stopPropagation(); onOpenExternal(href); }}>{contents()}</a> : <span key={key}>{contents()}</span>;
    }
    if (token.type === "list_item_open") {
      const line = token.map ? offsets[token.map[0]] ?? 0 : 0;
      const task = /^(\s*(?:[-+*]|\d+[.)])\s+\[)([ xX])\]\s/.exec(source.slice(line));
      if (task) return <li key={key} data-task="true"><input aria-label={children[0]?.children[0]?.token.content.replace(/^\[[ xX]\]\s*/, "").slice(0, 100) || "Task completed"} type="checkbox" checked={task[2]!.toLowerCase() === "x"} disabled={!onToggleTask} onClick={event => event.stopPropagation()} onChange={event => onToggleTask?.(line + task[1]!.length, event.currentTarget.checked)} /><div>{render(children, true, key)}</div></li>;
      return <li key={key}>{contents()}</li>;
    }
    if (token.type === "paragraph_open") return <p key={key}>{contents()}</p>;
    if (token.type === "heading_open") { const Heading = /^h[1-6]$/.test(token.tag) ? token.tag as "h1" | "h2" | "h3" | "h4" | "h5" | "h6" : "h2"; return <Heading key={key}>{contents()}</Heading>; }
    if (token.type === "bullet_list_open") return <ul key={key}>{contents()}</ul>;
    if (token.type === "ordered_list_open") return <ol key={key} start={Number(token.attrGet("start") ?? 1)}>{contents()}</ol>;
    if (token.type === "blockquote_open") return <blockquote key={key}>{contents()}</blockquote>;
    if (token.type === "strong_open") return <strong key={key}>{contents()}</strong>;
    if (token.type === "em_open") return <em key={key}>{contents()}</em>;
    if (token.type === "s_open") return <s key={key}>{contents()}</s>;
    if (token.type === "table_open") return <div className="spaces-editor__table-scroll" key={key}><table>{contents()}</table></div>;
    if (token.type === "thead_open") return <thead key={key}>{contents()}</thead>;
    if (token.type === "tbody_open") return <tbody key={key}>{contents()}</tbody>;
    if (token.type === "tr_open") return <tr key={key}>{contents()}</tr>;
    if (token.type === "th_open") return <th key={key}>{contents()}</th>;
    if (token.type === "td_open") return <td key={key}>{contents()}</td>;
    return <span key={key}>{token.content || contents()}</span>;
  });
  return <div className="spaces-editor__prose">{render(nodes)}</div>;
}

const INSERTS = [
  { id: "text", label: "Text", hint: "Start writing", glyph: "Aa", value: "" },
  { id: "heading", label: "Heading", hint: "A large section heading", glyph: "H1", value: "## Heading" },
  { id: "subheading", label: "Subheading", hint: "A smaller section heading", glyph: "H2", value: "### Subheading" },
  { id: "todo", label: "To-do list", hint: "Keep track of a task", glyph: "☑", value: "- [ ] To-do" },
  { id: "bullet", label: "Bulleted list", hint: "A simple list", glyph: "•", value: "- List item" },
  { id: "number", label: "Numbered list", hint: "A list in order", glyph: "1.", value: "1. List item" },
  { id: "callout", label: "Callout", hint: "Make something stand out", glyph: "💡", value: "> 💡 Add a note…" },
  { id: "table", label: "Table", hint: "Organize information", glyph: "▦", value: "| Name | Status | Notes |\n| --- | --- | --- |\n| Item | In progress | |\n| | | |" },
  { id: "code", label: "Code", hint: "A code block", glyph: "</>", value: "```\nYour code here\n```" },
  { id: "divider", label: "Divider", hint: "Separate sections", glyph: "—", value: "---" },
  { id: "image", label: "Image", hint: "Insert an image URL", glyph: "▧", value: "" },
  { id: "page", label: "Page", hint: "Create a page inside this one", glyph: "▤", value: "" },
] as const;
type InsertId = (typeof INSERTS)[number]["id"];
const EMPTY_COLLABORATION: WorkspacePageCollaborationSnapshot = { accounts: [], document: null, sharing: null, comments: [], status: "idle", busy: false };

export function SpacesPageEditor(props: SpacesPageEditorProps) {
  // A keyed inner view also clears selection, prompts, and dialogs on navigation.
  return <SpacesPageEditorContent key={props.page.id} {...props} />;
}

function SpacesPageEditorContent({ page, pages, saving = false, saveError, collaboration, onChange, onBack, onCreateChild, onOpenPage, onAsk, onOpenExternal, onNotice }: SpacesPageEditorProps) {
  const collaborationStore = useMemo(() => ({
    subscribe: (listener: () => void) => collaboration ? collaboration.subscribe(listener) : () => {},
    getSnapshot: () => collaboration?.getSnapshot() ?? EMPTY_COLLABORATION,
  }), [collaboration]);
  const collaborationState = useSyncExternalStore(collaborationStore.subscribe, collaborationStore.getSnapshot, collaborationStore.getSnapshot);
  const sharedPage = Boolean(page.collaboration || collaborationState.document);
  const sharedDocumentUrl = collaborationState.document?.documentUrl || page.collaboration?.documentUrl;
  const canEdit = !sharedPage || collaborationState.document?.canEdit === true;
  const canRename = !sharedPage;
  const [sourceMode, setSourceMode] = useState(false);
  const [active, setActive] = useState<MarkdownBlock | null>(null);
  const [menu, setMenu] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [iconOpen, setIconOpen] = useState(false);
  const [panel, setPanel] = useState<"history" | "comments" | null>(null);
  const [revisionId, setRevisionId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"share" | "export" | "image" | "link" | "conflict" | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [labelInput, setLabelInput] = useState("");
  const [prompt, setPrompt] = useState("");
  const [asking, setAsking] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [comment, setComment] = useState("");
  const [commentSaving, setCommentSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [slashQuery, setSlashQuery] = useState<string | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [wide, setWide] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLInputElement>(null);
  const selectionRef = useRef({ start: 0, end: 0 });
  const askingRef = useRef(false);
  const resolvingRef = useRef(false);
  const mountedRef = useRef(true);
  const latest = useRef(page);
  latest.current = page;
  const documentModel = useMemo(() => { const environment: Record<string, unknown> = {}; return { blocks: sourceBlocks(page.markdown, environment), environment }; }, [page.markdown]);
  const blocks = documentModel.blocks;
  const children = pages.filter(candidate => candidate.parentId === page.id && !candidate.trashedAt);
  const revisions = page.revisions ?? [];
  const revision = revisions.find(value => value.id === revisionId);
  const comments = page.comments ?? [];
  const commentCount = sharedPage ? collaborationState.comments.length : comments.length;
  const slashItems = INSERTS.filter(item => slashQuery === null || `${item.label} ${item.id}`.toLowerCase().includes(slashQuery.toLowerCase()));
  const activeText = sourceMode ? page.markdown : active ? page.markdown.slice(active.from, active.to) : "";
  const editing = sourceMode || active !== null;
  useEffect(() => {
    mountedRef.current = true;
    let current = true;
    void collaboration?.open().catch(cause => { if (current) setError(cause instanceof Error ? cause.message : "The shared page could not be opened."); });
    return () => { current = false; mountedRef.current = false; };
  }, [collaboration]);
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(null), 3000); return () => window.clearTimeout(timer); }, [notice]);
  useLayoutEffect(() => { const input = inputRef.current; if (input) { input.style.height = "auto"; input.style.height = `${Math.max(44, input.scrollHeight)}px`; } }, [activeText, editing]);
  useEffect(() => { if (revisionId && !revision) setRevisionId(null); }, [revisionId, revision]);
  useEffect(() => { if (!canEdit) { setActive(null); setSlashQuery(null); setInsertOpen(false); } }, [canEdit]);

  const inform = (message: string) => { setNotice(message); setError(null); onNotice?.(message); };
  const fail = (cause: unknown) => { const message = cause instanceof Error ? cause.message : "This action could not be completed."; setError(message); onNotice?.(message); };
  const change = async (next: Partial<WorkspacePageDraft>): Promise<boolean> => {
    setError(null);
    try {
      if (!canEdit && (next.title !== undefined || next.markdown !== undefined)) throw new Error("Edit access is required to change this shared page.");
      if (!canRename && next.title !== undefined && next.title !== page.title) throw new Error("Rename this shared page in Google Docs, then refresh.");
      if (collaboration) { await collaboration.updatePage(next); return true; }
      return await onChange(next) !== false;
    }
    catch (cause) { fail(cause); return false; }
  };
  const restoreRevision = async () => {
    if (!revision || restoring || !canEdit) return;
    const selected = revision;
    setRestoring(true);
    try {
      if (!await change({ ...(canRename ? { title: selected.title } : {}), markdown: selected.markdown })) return;
      setRevisionId(current => current === selected.id ? null : current);
      setActive(null);
      inform(canRename ? "Version restored" : "Page content restored");
    } finally { setRestoring(false); }
  };
  const submitComment = async () => {
    const submittedText = comment;
    if (!submittedText.trim() || commentSaving) return;
    if (comments.length >= WORKSPACE_CONTENT_LIMITS.comments) { fail(new Error("This page has reached its comment limit.")); return; }
    setCommentSaving(true);
    try {
      if (!await change({ comments: [...comments, { id: crypto.randomUUID(), text: submittedText.trim(), createdAt: Date.now() }] })) return;
      setComment(current => current === submittedText ? "" : current);
    } finally { setCommentSaving(false); }
  };
  const submitPrompt = async () => {
    const submitted = prompt;
    if (!submitted.trim() || askingRef.current) return;
    askingRef.current = true; setAsking(true); setError(null);
    try { await onAsk(submitted.trim()); if (mountedRef.current) setPrompt(current => current === submitted ? "" : current); }
    catch (cause) { if (mountedRef.current) fail(cause); }
    finally { askingRef.current = false; if (mountedRef.current) setAsking(false); }
  };
  const acceptSharedVersion = async () => {
    if (!collaboration || resolvingRef.current) return;
    resolvingRef.current = true; setResolving(true); setError(null);
    try {
      await collaboration.acceptRemote();
      if (mountedRef.current) { setDialog(null); setActive(null); setSourceMode(false); setRevisionId(null); inform("Shared version loaded"); }
    } catch (cause) { if (mountedRef.current) fail(cause); }
    finally { resolvingRef.current = false; if (mountedRef.current) setResolving(false); }
  };
  const refreshSharedPage = async () => { try { await collaboration?.refresh(); } catch (cause) { if (mountedRef.current) fail(cause); } };
  const writeMarkdown = (next: string) => {
    if (!canEdit || revision) return false;
    if (next.length > WORKSPACE_CONTENT_LIMITS.markdownCharacters) { fail(new Error("This page has reached its content limit.")); return false; }
    change({ markdown: next }); return true;
  };
  const focusEditor = (start: number, end = start) => { selectionRef.current = { start, end }; requestAnimationFrame(() => { const input = inputRef.current; if (!input) return; input.focus({ preventScroll: true }); input.setSelectionRange(start, end); }); };
  const editBlock = (block: MarkdownBlock) => { if (revision || !canEdit) return; setActive(block); setSlashQuery(null); focusEditor(page.markdown.slice(block.from, block.to).trimEnd().length); };
  const replaceRange = (from: number, to: number, value: string) => {
    const current = latest.current.markdown;
    if (!writeMarkdown(current.slice(0, from) + value + current.slice(to))) return false;
    if (!sourceMode) setActive({ from, to: from + value.length, type: active?.type ?? "paragraph_open" });
    return true;
  };
  const updateText = (value: string, caret: number) => {
    selectionRef.current = { start: caret, end: caret };
    const from = sourceMode ? 0 : active?.from ?? 0;
    const to = sourceMode ? latest.current.markdown.length : active?.to ?? 0;
    if (!replaceRange(from, to, value)) return;
    const line = value.slice(0, caret).split("\n").at(-1) ?? "";
    const slash = /^\/([\w -]*)$/.exec(line);
    setSlashQuery(slash?.[1] ?? null); setSlashIndex(0);
  };
  const insertText = (value: string, replaceSlash = false) => {
    if (!canEdit || revision) return;
    if (editing) {
      const text = sourceMode ? latest.current.markdown : latest.current.markdown.slice(active!.from, active!.to);
      let { start, end } = selectionRef.current;
      if (replaceSlash) start = text.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const next = text.slice(0, start) + value + text.slice(end);
      if (replaceRange(sourceMode ? 0 : active!.from, sourceMode ? latest.current.markdown.length : active!.to, next)) focusEditor(start + value.length);
    } else {
      const current = latest.current.markdown;
      const separator = current.length ? current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n" : "";
      const from = current.length + separator.length;
      if (writeMarkdown(current + separator + value)) { setActive({ from, to: from + value.length, type: "paragraph_open" }); focusEditor(value.length); }
    }
    setSlashQuery(null);
  };
  const insertBlock = (id: InsertId, replaceSlash = false) => {
    if (!canEdit || revision) return;
    setInsertOpen(false);
    if (id === "page") { setSlashQuery(null); if (replaceSlash) insertText("", true); onCreateChild(); return; }
    if (id === "image") { setSlashQuery(null); if (replaceSlash) insertText("", true); setUrlInput(""); setLabelInput(""); setDialog("image"); return; }
    const item = INSERTS.find(value => value.id === id)!;
    if (editing && !replaceSlash) {
      const before = activeText.slice(0, selectionRef.current.start);
      const after = activeText.slice(selectionRef.current.end);
      const leading = before.trim() ? before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n" : "";
      const trailing = after.trim() ? after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n" : "";
      insertText(leading + item.value + trailing);
    } else insertText(item.value, replaceSlash);
  };
  const wrapSelection = (before: string, after = before, fallback = "text") => {
    if (!editing) { insertText(before + fallback + after); return; }
    const { start, end } = selectionRef.current;
    const selected = activeText.slice(start, end) || fallback;
    const value = activeText.slice(0, start) + before + selected + after + activeText.slice(end);
    if (replaceRange(sourceMode ? 0 : active!.from, sourceMode ? page.markdown.length : active!.to, value)) focusEditor(start + before.length, start + before.length + selected.length);
  };
  const toggleTask = (offset: number, checked: boolean) => { writeMarkdown(page.markdown.slice(0, offset) + (checked ? "x" : " ") + page.markdown.slice(offset + 1)); };
  const openExternal = (url: string) => { if (safeWebUrl(url)) void (async () => { try { await onOpenExternal(url); } catch (cause) { fail(cause); } })(); };
  const copyMarkdown = async () => {
    if (copying) return;
    setCopying(true);
    try { if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable."); await navigator.clipboard.writeText(`# ${page.title || "Untitled"}\n\n${page.markdown}`); inform("Markdown copied"); } catch (cause) { fail(cause); } finally { setCopying(false); }
  };
  const download = () => {
    try {
      const url = URL.createObjectURL(new Blob([`# ${page.title || "Untitled"}\n\n${page.markdown}`], { type: "text/markdown;charset=utf-8" }));
      const link = document.createElement("a"); link.href = url; link.download = `${page.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").replace(/\.md$/i, "") || "Untitled"}.md`; link.hidden = true; document.body.append(link);
      try { link.click(); inform("Download started"); } finally { link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
    } catch (cause) { fail(cause); }
  };
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || !canEdit) return;
    selectionRef.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd };
    if (slashQuery !== null) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setSlashIndex(value => (value + (event.key === "ArrowDown" ? 1 : -1) + Math.max(1, slashItems.length)) % Math.max(1, slashItems.length)); return; }
      if (event.key === "Enter" && slashItems[slashIndex]) { event.preventDefault(); insertBlock(slashItems[slashIndex]!.id, true); return; }
      if (event.key === "Escape") { event.preventDefault(); setSlashQuery(null); return; }
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && ["b", "i", "k"].includes(event.key.toLowerCase())) { event.preventDefault(); if (event.key.toLowerCase() === "k") { setUrlInput(""); setLabelInput(activeText.slice(selectionRef.current.start, selectionRef.current.end)); setDialog("link"); } else wrapSelection(event.key.toLowerCase() === "b" ? "**" : "_"); return; }
    if (event.key === "Escape") { event.preventDefault(); setActive(null); setSourceMode(false); titleRef.current?.focus(); }
    if (event.key === "Tab" && !event.shiftKey && !event.metaKey && !event.ctrlKey) { event.preventDefault(); insertText("  "); }
  };

  const renderedBlocks: MarkdownBlock[] = active && !sourceMode ? [
    ...sourceBlocks(page.markdown.slice(0, active.from)),
    active,
    ...sourceBlocks(page.markdown.slice(active.to)).map(block => ({ ...block, from: block.from + active.to, to: block.to + active.to })),
  ] : blocks;
  const pageIcon = page.icon && page.icon !== "page" && page.icon !== "guide" ? page.icon : null;
  const switchMode = () => { setSourceMode(value => !value); setActive(null); setSlashQuery(null); };
  const markdownView = (source: string, from?: number) => <PageMarkdown source={source} references={from === undefined ? undefined : documentModel.environment.references} onToggleTask={from === undefined || revision || !canEdit ? undefined : (offset, checked) => toggleTask(from + offset, checked)} onOpenExternal={openExternal} onOpenPage={onOpenPage} />;
  const slashMenu = slashQuery !== null && !revision && canEdit ? <div className="spaces-editor__slash" role="listbox" aria-label="Insert block"><div className="spaces-editor__slash-label">Insert a block</div>{slashItems.length ? slashItems.map((item, index) => <button type="button" role="option" aria-selected={index === slashIndex} key={item.id} onMouseDown={event => event.preventDefault()} onMouseEnter={() => setSlashIndex(index)} onClick={() => insertBlock(item.id, true)}><span className="spaces-editor__insert-glyph">{item.glyph}</span><span>{item.label}<small>{item.hint}</small></span></button>) : <p>No matching blocks</p>}</div> : null;

  const syncError = saveError || collaborationState.error;
  const hasSharedChanges = sharedPage && (page.markdown !== collaborationState.document?.markdown || page.title !== collaborationState.document?.title);
  const saveStatus = collaborationState.conflict ? "Changes need review" : saveError ? "Couldn't save" : sharedPage && collaborationState.error ? "Shared page needs attention" : saving || collaborationState.busy ? sharedPage ? "Syncing…" : "Saving…" : sharedPage ? collaborationState.document ? canEdit ? hasSharedChanges ? "Saved locally" : "Saved to Google Docs" : "Read only" : collaborationState.status === "loading" ? "Connecting…" : "Shared page unavailable" : "Saved locally";
  return <section className="spaces-editor" data-wide={wide || undefined} data-readonly={!canEdit || undefined} aria-label={page.title || "Untitled page"}>
    <header className="spaces-editor__header">
      <div className="spaces-editor__header-start">
        <SandMenuRoot open={menu} onOpenChange={setMenu} focusItemOnOpen>
          <SandMenuTrigger><button className="spaces-editor__title-menu" type="button"><EditorIcon name="page" size={16} /><span>{page.title || "Untitled"}</span><EditorIcon name="down" size={16} /></button></SandMenuTrigger>
          <SandMenuContent ariaLabel="Page actions" className="spaces-editor-menu">
            <SandMenuItem index={0} onSelect={onBack}><EditorIcon name="back" />Back to Space</SandMenuItem>
            <SandMenuItem index={1} disabled={sharedPage && (!canEdit || !sharedDocumentUrl)} onSelect={() => { if (sharedPage && sharedDocumentUrl) openExternal(sharedDocumentUrl); else requestAnimationFrame(() => titleRef.current?.focus()); }}>{sharedPage ? "Rename in Google Docs…" : "Rename"}</SandMenuItem>
            <SandMenuItem index={2} onSelect={switchMode}><EditorIcon name="code" />{sourceMode ? "Document view" : canEdit ? "Edit Markdown" : "View Markdown"}</SandMenuItem>
            <SandMenuItem index={3} role="menuitemcheckbox" selected={wide} onSelect={() => setWide(value => !value)}>Full width</SandMenuItem>
            <SandMenuItem index={4} onSelect={() => void copyMarkdown()}><EditorIcon name="copy" />Copy Markdown</SandMenuItem>
            <SandMenuItem index={5} onSelect={() => setDialog("export")}><EditorIcon name="download" />Export…</SandMenuItem>
            <SandMenuItem index={6} className="spaces-editor__danger" onSelect={() => { void change({ trashedAt: Date.now() }).then(saved => { if (saved) onBack(); }); }}><EditorIcon name="trash" />Move to Trash</SandMenuItem>
            {sharedDocumentUrl ? <SandMenuItem index={7} onSelect={() => openExternal(sharedDocumentUrl)}><EditorIcon name="link" />Open in Google Docs</SandMenuItem> : null}
          </SandMenuContent>
        </SandMenuRoot>
        <div className="spaces-editor__tool-pill">
          <button type="button" aria-label={page.favorite ? "Remove from favorites" : "Add to favorites"} aria-pressed={Boolean(page.favorite)} title="Favorite" onClick={() => change({ favorite: !page.favorite })}><EditorIcon name="star" /></button>
          <button type="button" aria-label="Insert image" title="Insert image" disabled={!canEdit || Boolean(revision)} onClick={() => insertBlock("image")}><EditorIcon name="image" /></button>
          <SandMenuRoot open={insertOpen} onOpenChange={setInsertOpen} focusItemOnOpen>
            <SandMenuTrigger><button type="button" aria-label="Insert block" title="Insert block" disabled={!canEdit || Boolean(revision)}><EditorIcon name="plus" /></button></SandMenuTrigger>
            <SandMenuContent ariaLabel="Insert block" className="spaces-editor-menu spaces-editor-menu--insert">{INSERTS.map((item, index) => <SandMenuItem key={item.id} index={index} onSelect={() => insertBlock(item.id)}><span className="spaces-editor__insert-glyph">{item.glyph}</span><span>{item.label}<small>{item.hint}</small></span></SandMenuItem>)}</SandMenuContent>
          </SandMenuRoot>
        </div>
      </div>
      <div className="spaces-editor__header-end">
        {sharedPage && collaboration ? <button type="button" className="spaces-editor__save-status" aria-label={`Check for shared changes: ${saveStatus}`} disabled={collaborationState.busy} title={syncError || "Check for shared changes"} onClick={() => void refreshSharedPage()}>{saveStatus}</button> : <span className="spaces-editor__save-status" role="status" title={saveError || undefined}>{saveError ? "Couldn't save" : saveStatus}</span>}
        <button className="spaces-editor__round" type="button" aria-label="Page history" aria-pressed={panel === "history"} title="History" onClick={() => { setPanel(value => value === "history" ? null : "history"); setRevisionId(null); }}><EditorIcon name="history" /></button>
        <button className="spaces-editor__round" type="button" aria-label={`Comments${commentCount ? `, ${commentCount}` : ""}`} aria-pressed={panel === "comments"} title="Comments" onClick={() => { setPanel(value => value === "comments" ? null : "comments"); setRevisionId(null); }}><EditorIcon name="comment" />{commentCount ? <span className="spaces-editor__comment-dot" /> : null}</button>
        <button className="spaces-editor__share" type="button" onClick={() => setDialog("share")}><span className="spaces-editor__avatar">You</span>Share</button>
      </div>
    </header>
    {error || notice ? <div className={`spaces-editor__notice${error ? " is-error" : ""}`} role={error ? "alert" : "status"}><span>{error || notice}</span><button type="button" aria-label="Dismiss notice" onClick={() => { setError(null); setNotice(null); }}><EditorIcon name="close" size={14} /></button></div> : null}
    {collaborationState.conflict ? <div className="spaces-editor__revision-banner spaces-editor__conflict-banner" role="status"><span>This page changed elsewhere. Your draft is kept.</span><button type="button" onClick={() => setDialog("conflict")}>Review changes</button></div> : sharedPage && !canEdit ? <div className="spaces-editor__access-note" role="status">{collaborationState.document ? "You can view this shared page. Ask its owner for edit access to make changes." : collaborationState.status === "loading" ? "Checking access to this shared page…" : "Connect to the shared document to check your access."}</div> : null}
    {revision ? <div className="spaces-editor__revision-banner"><span>Viewing version from {new Date(revision.savedAt).toLocaleString()}</span><button type="button" disabled={restoring || !canEdit} onClick={() => void restoreRevision()}>{restoring ? "Restoring…" : "Restore this version"}</button><button type="button" onClick={() => setRevisionId(null)}>Back to current</button></div> : null}
    <div className="spaces-editor__body">
      <div className="spaces-editor__scroll">
        <article className="spaces-editor__document">
          {page.parentId ? <button className="spaces-editor__breadcrumb" type="button" onClick={() => onOpenPage(page.parentId!)}><EditorIcon name="page" size={14} />{pages.find(candidate => candidate.id === page.parentId)?.title || "Parent page"}<span>/</span></button> : null}
          <SandMenuRoot open={iconOpen} onOpenChange={setIconOpen} focusItemOnOpen>
            <SandMenuTrigger><button type="button" className="spaces-editor__page-icon" aria-label="Change page icon" title="Change icon">{pageIcon || <EditorIcon name={page.icon === "guide" ? "cap" : "page"} size={34} />}</button></SandMenuTrigger>
            <SandMenuContent ariaLabel="Page icon" className="spaces-editor-menu">{["page", "guide", "📝", "💡", "📋", "🎯", "🚀", "📚", "🎨", "🌱"].map((icon, index) => <SandMenuItem key={icon} index={index} onSelect={() => change({ icon })}>{icon === "page" ? <><EditorIcon name="page" />Page</> : icon === "guide" ? <><EditorIcon name="cap" />Guide</> : icon}</SandMenuItem>)}</SandMenuContent>
          </SandMenuRoot>
          {revision ? <h1 className="spaces-editor__revision-title">{revision.title || "Untitled"}</h1> : <input ref={titleRef} className="spaces-editor__page-title" aria-label="Page title" readOnly={!canRename} title={sharedPage ? "Rename this shared page in Google Docs, then refresh." : undefined} value={page.title} maxLength={WORKSPACE_CONTENT_LIMITS.titleCharacters} placeholder="Untitled" onChange={event => change({ title: event.currentTarget.value })} onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); if (blocks[0]) editBlock(blocks[0]); else insertText(""); } }} />}
          {page.kind === "site" && page.url && safeWebUrl(page.url) ? <button type="button" className="spaces-editor__site-link" onClick={() => openExternal(page.url!)}><EditorIcon name="link" size={16} />Open site</button> : null}
          {editing && !revision && canEdit ? <div className="spaces-editor__formatting" role="toolbar" aria-label="Text formatting" onMouseDown={event => event.preventDefault()}>
            <button type="button" title="Bold (⌘B)" aria-label="Bold" onClick={() => wrapSelection("**")}><strong>B</strong></button><button type="button" title="Italic (⌘I)" aria-label="Italic" onClick={() => wrapSelection("_")}><em>I</em></button><button type="button" title="Strikethrough" aria-label="Strikethrough" onClick={() => wrapSelection("~~")}><s>S</s></button><button type="button" title="Inline code" aria-label="Inline code" onClick={() => wrapSelection("`")}><EditorIcon name="code" size={15} /></button><button type="button" title="Link (⌘K)" aria-label="Insert link" onClick={() => { setLabelInput(activeText.slice(selectionRef.current.start, selectionRef.current.end)); setUrlInput(""); setDialog("link"); }}><EditorIcon name="link" size={15} /></button><span /><button type="button" onClick={() => insertBlock("heading")}>H</button><button type="button" aria-label="Insert checklist" onClick={() => insertBlock("todo")}>☑</button><button type="button" aria-label="Insert table" onClick={() => insertBlock("table")}>▦</button><button className="spaces-editor__format-done" type="button" onClick={() => { setSourceMode(false); setActive(null); setSlashQuery(null); }}>Done</button>
          </div> : null}
          {revision ? markdownView(revision.markdown) : sourceMode ? <div className="spaces-editor__block-editor"><textarea ref={inputRef} className="spaces-editor__textarea is-source" aria-label="Page Markdown" readOnly={!canEdit} spellCheck={false} value={page.markdown} onChange={event => updateText(event.currentTarget.value, event.currentTarget.selectionStart)} onSelect={event => { selectionRef.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd }; }} onKeyDown={keyDown} />{slashMenu}</div> : <div className="spaces-editor__blocks">{renderedBlocks.map(block => active?.from === block.from ? <div className="spaces-editor__block-editor" key={`block-${block.from}`}><textarea ref={inputRef} className="spaces-editor__textarea" aria-label="Edit page block" readOnly={!canEdit} value={page.markdown.slice(block.from, block.to)} placeholder="Write something, or type / for commands…" onChange={event => updateText(event.currentTarget.value, event.currentTarget.selectionStart)} onSelect={event => { selectionRef.current = { start: event.currentTarget.selectionStart, end: event.currentTarget.selectionEnd }; }} onKeyDown={keyDown} />{slashMenu}</div> : <div key={`block-${block.from}`} className="spaces-editor__block" data-block-type={block.type} tabIndex={canEdit ? 0 : undefined} aria-label={canEdit ? `Edit ${block.type === "heading_open" ? "heading" : "block"}` : undefined} onClick={event => { if (event.target instanceof Element && event.target.closest("a, button, input")) return; editBlock(block); }} onKeyDown={event => { if (event.target !== event.currentTarget || !["Enter", " "].includes(event.key)) return; event.preventDefault(); editBlock(block); }}>{markdownView(page.markdown.slice(block.from, block.to), block.from)}{canEdit ? <button className="spaces-editor__block-handle" type="button" aria-label="Edit block" onClick={event => { event.stopPropagation(); editBlock(block); }}>⠿</button> : null}</div>)}</div>}
          {!revision && !sourceMode && canEdit ? <button type="button" className="spaces-editor__write-more" onClick={() => { setActive(null); const current = page.markdown; const separator = current ? current.endsWith("\n\n") ? "" : "\n\n" : ""; const from = current.length + separator.length; if (writeMarkdown(current + separator)) { setActive({ from, to: from, type: "paragraph_open" }); focusEditor(0); } }}>{page.markdown.trim() ? "Click to add a block, or type / for commands" : "Start writing, or type / for commands…"}</button> : null}
          {!revision && children.length ? <div className="spaces-editor__children">{children.map(child => <button key={child.id} type="button" onClick={() => onOpenPage(child.id)}><EditorIcon name="page" /><span>{child.title || "Untitled"}</span><EditorIcon name="down" size={15} /></button>)}</div> : null}
        </article>
      </div>
      {panel ? <aside className="spaces-editor__panel" aria-label={panel === "history" ? "Version history" : "Comments"}><header><h2>{panel === "history" ? "Version history" : "Comments"}</h2><button type="button" aria-label={`Close ${panel}`} onClick={() => { setPanel(null); setRevisionId(null); }}><EditorIcon name="close" size={16} /></button></header>{panel === "history" ? <><p className="spaces-editor__panel-help">Saved versions on this device.</p><button className="spaces-editor__version" type="button" aria-current={!revisionId ? "true" : undefined} onClick={() => setRevisionId(null)}><strong>Current version</strong><small>{new Date(page.updatedAt).toLocaleString()}</small></button>{[...revisions].sort((a, b) => b.savedAt - a.savedAt).map(item => <button key={item.id} className="spaces-editor__version" type="button" aria-current={revisionId === item.id ? "true" : undefined} onClick={() => { setRevisionId(item.id); setActive(null); }}><strong>{item.title || "Untitled"}</strong><small>{new Date(item.savedAt).toLocaleString()}</small></button>)}{!revisions.length ? <p className="spaces-editor__panel-empty">Earlier versions will appear as you edit this page.</p> : null}</> : sharedPage ? collaboration ? <SpacesPageComments controller={collaboration} snapshot={collaborationState} /> : <p className="spaces-editor__panel-help">Connect to the document service to view shared comments.</p> : <><p className="spaces-editor__panel-help">Notes on this page, saved locally.</p><div className="spaces-editor__comments">{comments.length ? comments.map(item => <article key={item.id} className="spaces-editor__comment"><div><strong>You</strong><small>{new Date(item.createdAt).toLocaleString()}</small><button type="button" aria-label="Delete comment" onClick={() => change({ comments: comments.filter(value => value.id !== item.id) })}><EditorIcon name="trash" size={13} /></button></div><p>{item.text}</p></article>) : <p className="spaces-editor__panel-empty">No comments yet. Add a note to keep the conversation with this page.</p>}</div><form className="spaces-editor__comment-form" onSubmit={event => { event.preventDefault(); void submitComment(); }}><textarea aria-label="Add a comment" placeholder="Add a comment…" value={comment} maxLength={WORKSPACE_CONTENT_LIMITS.commentCharacters} onChange={event => setComment(event.currentTarget.value)} /><button type="submit" disabled={commentSaving || !comment.trim() || comments.length >= WORKSPACE_CONTENT_LIMITS.comments}>{commentSaving ? "Saving…" : "Comment"}</button></form></>}</aside> : null}
    </div>
    <form className="spaces-editor__ask" aria-busy={asking} onSubmit={event => { event.preventDefault(); void submitPrompt(); }}><button type="button" className="spaces-editor__ask-add" aria-label="Add page context to prompt" title="Ask about this page" onClick={() => { if (!prompt) setPrompt("Summarize this page and suggest next steps."); promptRef.current?.focus(); }}><EditorIcon name="plus" size={20} /></button><input ref={promptRef} aria-label="Work with this page" placeholder="Work with this page…" value={prompt} onChange={event => setPrompt(event.currentTarget.value)} /><button type="submit" className="spaces-editor__send" aria-label={asking ? "Sending page request" : "Send page request"} disabled={asking || !prompt.trim()}><EditorIcon name="arrow" size={20} /></button></form>
    {dialog === "share" ? <SpacesPageSharing title={page.title} shared={sharedPage} controller={collaboration} snapshot={collaborationState} onClose={() => setDialog(null)} /> : null}
    {dialog === "conflict" && collaborationState.conflict ? <EditorDialog title="Review shared changes" className="spaces-conflict-dialog" onClose={() => { if (!resolving) setDialog(null); }}><p className="spaces-conflict__help">The shared document has a newer version. Your changes are saved on this device. Download your draft before replacing it if you want to keep both.</p><div className="spaces-conflict__versions"><section><h3>Your draft</h3><strong>{page.title || "Untitled"}</strong><textarea aria-label="Your local draft" readOnly value={page.markdown} /></section><section><h3>Shared version</h3><strong>{collaborationState.conflict.remote.title || "Untitled"}</strong><textarea aria-label="Current shared version" readOnly value={collaborationState.conflict.remote.markdown} /></section></div><footer><button type="button" onClick={download}><EditorIcon name="download" size={16} />Download my draft</button><button type="button" disabled={resolving} onClick={() => void acceptSharedVersion()}>{resolving ? "Loading shared version…" : "Use shared version"}</button></footer>{error ? <p className="spaces-share__error" role="alert">{error}</p> : null}</EditorDialog> : null}
    {dialog === "export" ? <EditorDialog title={`Export ${page.title || "Untitled"}`} onClose={() => setDialog(null)}><div className="spaces-editor-dialog__privacy"><span className="spaces-editor-dialog__lock"><EditorIcon name="lock" size={22} /></span><div><strong>Markdown document</strong><p>Save a portable copy of this page, including its formatting and links.</p></div></div><div className="spaces-editor-dialog__actions"><button type="button" disabled={copying} onClick={() => void copyMarkdown()}><EditorIcon name="copy" />{copying ? "Copying…" : "Copy Markdown"}</button><button type="button" onClick={download}><EditorIcon name="download" />Download .md</button></div>{error || notice ? <p role={error ? "alert" : "status"} className="spaces-editor-dialog__feedback">{error || notice}</p> : null}</EditorDialog> : null}
    {dialog === "image" || dialog === "link" ? <EditorDialog title={dialog === "image" ? "Insert image" : "Insert link"} onClose={() => setDialog(null)}><form className="spaces-editor-dialog__form" onSubmit={event => { event.preventDefault(); const url = urlInput.trim(); if (!safeWebUrl(url)) { fail(new Error("Enter a valid http or https URL.")); return; } const label = (labelInput.trim() || (dialog === "image" ? "Image" : url)).replace(/[\\[\]]/g, "\\$&"); insertText(`${dialog === "image" ? "!" : ""}[${label}](<${url.replace(/</g, "%3C").replace(/>/g, "%3E")}>)`); setDialog(null); }}><label>URL<input type="url" required autoFocus placeholder="https://…" value={urlInput} onChange={event => setUrlInput(event.currentTarget.value)} /></label><label>{dialog === "image" ? "Description" : "Link text"}<input value={labelInput} onChange={event => setLabelInput(event.currentTarget.value)} placeholder={dialog === "image" ? "Describe this image" : "Display text"} /></label>{error ? <p role="alert">{error}</p> : null}<footer><button type="button" onClick={() => setDialog(null)}>Cancel</button><button type="submit" disabled={!urlInput.trim()}>Insert</button></footer></form></EditorDialog> : null}
  </section>;
}
