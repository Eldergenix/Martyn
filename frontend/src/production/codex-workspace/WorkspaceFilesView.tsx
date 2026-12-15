import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { AttachmentMedia } from "../../recovered/contracts/desktop-bridge";
import { formatAttachmentBytes } from "../../recovered/features/conversation/workspace/model";
import { AssistantMessageContent } from "../../recovered/features/conversation/workspace/transcript";
import { useMessageCopyAction } from "../../recovered/features/conversation/cards/transcript-card/message-copy-action";
import { PDF_PREVIEW_BYTE_CAP } from "../../recovered/features/conversation/workspace/pdf-viewer";
import { loadShippedSpreadsheetRuntime } from "../../recovered/features/conversation/workspace/spreadsheet-viewer";
import { parseDelimitedSpreadsheet, parseSpreadsheetBytes, SPREADSHEET_RENDER_ROWS, type SpreadsheetSheet } from "../../recovered/features/conversation/workspace/spreadsheet-viewer-model";
import { CursorIcon, type CursorIconName } from "./CursorIcon";
import { CodexIcon } from "./CodexIcon";
import { workspaceFileError, workspaceFileKind, type WorkspaceArtifact, type WorkspaceDirectory, type WorkspaceFileEntry, type WorkspaceFilesProvider } from "./workspace-files";
import { downloadWorkspaceFile } from "./workspace-file-download";
import { WorkspaceArtifactRow } from "./WorkspaceArtifactRow";
import { WorkspaceSourcePreview } from "./WorkspaceSourcePreview";
import { WorkspacePdfPreview } from "./WorkspacePdfPreview";
import { WorkspaceImagePreview } from "./WorkspaceImagePreview";
import { workspaceSourceLanguage } from "./workspace-source-preview-model";
import { useWorkspaceSourceWrapPreference } from "./workspace-source-preferences";
import { useWorkspacePreviewAction, type WorkspacePreviewOwner } from "./workspace-preview-actions";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import "./workspace-files.css";

export interface WorkspaceFilesViewProps {
  readonly provider: WorkspaceFilesProvider | null;
  readonly artifacts?: readonly WorkspaceArtifact[];
  readonly initialMode?: "files" | "artifacts";
  readonly selectedPath?: string | null;
  readonly selectedArtifactId?: string | null;
  onOpenFile(file: WorkspaceFileEntry): void;
  onOpenArtifact?(artifact: WorkspaceArtifact): void;
  onResolveArtifactMedia?(artifact: WorkspaceArtifact): Promise<AttachmentMedia | null>;
  onDownloadArtifact?(artifact: WorkspaceArtifact): Promise<void>;
  onChooseFolder?(): void | Promise<void>;
}

function fileIcon(file: WorkspaceFileEntry): CursorIconName {
  if (file.kind === "directory") return "folder";
  const kind = workspaceFileKind(file);
  return kind === "image" ? "image" : kind === "video" ? "play" : kind === "audio" ? "mic" : kind === "archive" ? "archive" : ["markdown", "pdf", "document", "text"].includes(kind) ? "file-text" : "file";
}

const FILE_KIND_LABELS = { image: "Image", video: "Video", audio: "Audio", pdf: "PDF", markdown: "Markdown", table: "Spreadsheet", json: "JSON", document: "Document", archive: "Archive", text: "Text", file: "File" } as const;

/** Only genuine text documents use the prose reader; recognized source keeps its code view. */
function isPlaintextDocument(file: WorkspaceFileEntry): boolean {
  const name = file.name.toLowerCase().split(/[\\/]/u).at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 && dot < name.length - 1 ? name.slice(dot + 1) : null;
  const mime = file.mimeType?.split(";", 1)[0]?.trim().toLowerCase();
  return extension === "txt" || extension == null && mime === "text/plain";
}

function FileState({ children, error = false, loading = false, icon, compact = false, retry }: { children: ReactNode; error?: boolean; loading?: boolean; icon?: CursorIconName; compact?: boolean; retry?: () => void }) {
  return <div className="cw-files-state" role={error ? "alert" : "status"} aria-busy={loading || undefined} data-error={error || undefined} data-compact={compact || undefined}>
    {!loading && !icon ? null : <span className="cw-files-state__icon" data-loading={loading || undefined}><CursorIcon name={loading ? "refresh" : icon!} size={compact ? 14 : 22} /></span>}
    <span className="cw-files-state__message">{children}</span>{retry == null ? null : <button onClick={retry} type="button">Try again</button>}
  </div>;
}

function FileViewTabs<Value extends string>({ label, tabs, value, contentId, onChange }: { label: string; tabs: readonly { id: Value; label: ReactNode }[]; value: Value; contentId: string; onChange: (value: Value) => void }) {
  return <ThemeTabs className="cw-files-mode" density="compact" keyboardNavigation={false} role="tablist" aria-label={label} onKeyDown={(event) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "ArrowDown") {
      const content = document.getElementById(contentId);
      const target = content?.querySelector<HTMLElement>("[role=treeitem][tabindex='0'], .cw-artifact[tabindex='0'], .cw-file-markdown, .cw-file-code");
      if (content) { event.preventDefault(); (target ?? content).focus(); }
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const current = tabs.findIndex(tab => tab.id === value);
    const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (current + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    onChange(tabs[next]!.id);
    event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
  }}>{tabs.map(tab => <ThemeTab key={tab.id} role="tab" id={`${contentId}-${tab.id}`} aria-controls={contentId} aria-selected={value === tab.id} tabIndex={value === tab.id ? 0 : -1} onClick={() => onChange(tab.id)} type="button">{tab.label}</ThemeTab>)}</ThemeTabs>;
}

function focusSelectedViewTab(contentId: string): boolean {
  const tabId = document.getElementById(contentId)?.getAttribute("aria-labelledby");
  const tab = tabId ? document.getElementById(tabId) : null;
  if (tab == null) return false;
  tab.focus(); return true;
}

type DirectoryState = { status: "loading" } | { status: "ready"; directory: WorkspaceDirectory } | { status: "error"; message: string };
const NO_ARTIFACTS: readonly WorkspaceArtifact[] = [];

/** The keyed owner discards directory caches immediately when account/computer scope changes. */
export function WorkspaceFilesView(props: WorkspaceFilesViewProps) {
  return <WorkspaceFilesBrowser key={props.provider?.scopeKey ?? "unavailable"} {...props} />;
}

function WorkspaceFilesBrowser({ provider, artifacts = NO_ARTIFACTS, initialMode = "files", selectedPath, selectedArtifactId, onOpenFile, onOpenArtifact, onResolveArtifactMedia, onDownloadArtifact, onChooseFolder }: WorkspaceFilesViewProps) {
  const [mode, setMode] = useState(initialMode);
  const [query, setQuery] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [root, setRoot] = useState<WorkspaceDirectory | null>(null);
  const [directories, setDirectories] = useState<ReadonlyMap<string, DirectoryState>>(() => new Map());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [rootError, setRootError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [chooseError, setChooseError] = useState<string | null>(null);
  const [savedArtifacts, setSavedArtifacts] = useState<readonly WorkspaceArtifact[]>([]);
  const [artifactCursor, setArtifactCursor] = useState<string | undefined>();
  const [artifactError, setArtifactError] = useState<string | null>(null);
  const failedArtifactCursor = useRef<string | undefined>(undefined);
  const [artifactsLoading, setArtifactsLoading] = useState(false);
  const [localSelectedPath, setLocalSelectedPath] = useState<string | null>(null);
  const [localSelectedArtifactId, setLocalSelectedArtifactId] = useState<string | null>(null);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const [focusedArtifactId, setFocusedArtifactId] = useState<string | null>(null);
  const contentId = useId();
  const epoch = useRef(0);
  const artifactEpoch = useRef(0);
  const artifactsRequested = useRef(false);
  const treeRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const typeahead = useRef({ value: "", timestamp: 0 });
  useEffect(() => { setMode(initialMode); }, [initialMode]);
  const loadDirectory = useCallback(async (path?: string) => {
    if (provider == null) return;
    const current = epoch.current;
    if (path != null) setDirectories((cache) => new Map(cache).set(path, { status: "loading" }));
    else setRootError(null);
    try {
      const directory = await provider.listDirectory(path);
      if (current !== epoch.current) return;
      setDirectories((cache) => new Map(cache).set(directory.path, { status: "ready", directory }));
      if (path == null) { setRoot(directory); setExpanded(new Set([directory.path])); }
    } catch (cause) {
      if (current !== epoch.current) return;
      if (path == null) setRootError(workspaceFileError(cause));
      else setDirectories((cache) => new Map(cache).set(path, { status: "error", message: workspaceFileError(cause) }));
    }
  }, [provider]);
  useEffect(() => {
    epoch.current += 1;
    setRoot(null); setDirectories(new Map()); setExpanded(new Set());
    void loadDirectory();
    return () => { epoch.current += 1; };
  }, [loadDirectory]);
  const loadArtifacts = useCallback(async (cursor?: string) => {
    if (!provider?.listArtifacts) return;
    artifactsRequested.current = true;
    const current = ++artifactEpoch.current;
    failedArtifactCursor.current = cursor;
    setArtifactsLoading(true); setArtifactError(null);
    try {
      const page = await provider.listArtifacts(cursor);
      if (current !== artifactEpoch.current) return;
      setSavedArtifacts(previous => [...new Map([...(cursor ? previous : []), ...page.items].map(artifact => [artifact.id, artifact])).values()]);
      setArtifactCursor(page.nextCursor);
    } catch (cause) { if (current === artifactEpoch.current) setArtifactError(workspaceFileError(cause)); }
    finally { if (current === artifactEpoch.current) setArtifactsLoading(false); }
  }, [provider]);
  useEffect(() => {
    artifactEpoch.current += 1;
    setSavedArtifacts([]); setArtifactCursor(undefined); setArtifactError(null); setArtifactsLoading(false);
    artifactsRequested.current = false;
    return () => { artifactEpoch.current += 1; };
  }, [loadArtifacts]);
  useEffect(() => { if (mode === "artifacts" && !artifactsRequested.current) void loadArtifacts(); }, [loadArtifacts, mode]);
  const refresh = () => { epoch.current += 1; setRoot(null); setDirectories(new Map()); setExpanded(new Set()); void loadDirectory(); };
  const clearSearch = () => { setQuery(""); searchRef.current?.focus(); };
  const needle = query.trim().toLocaleLowerCase();
  const toggle = (file: WorkspaceFileEntry, open?: boolean) => {
    const next = open ?? !expanded.has(file.path);
    setExpanded((current) => { const changed = new Set(current); next ? changed.add(file.path) : changed.delete(file.path); return changed; });
    if (next && (!directories.has(file.path) || directories.get(file.path)?.status === "error")) void loadDirectory(file.path);
  };
  const matches = (file: WorkspaceFileEntry): boolean => {
    if (!showHidden && file.name.startsWith(".")) return false;
    if (!needle || file.name.toLocaleLowerCase().includes(needle)) return true;
    const cached = directories.get(file.path);
    return file.kind === "directory" && cached?.status === "ready" && cached.directory.entries.some(matches);
  };
  const chooseFolder = () => {
    if (onChooseFolder == null || choosing) return;
    setChoosing(true); setChooseError(null);
    void Promise.resolve().then(onChooseFolder).catch((error) => setChooseError(workspaceFileError(error))).finally(() => setChoosing(false));
  };
  const effectiveSelectedPath = selectedPath === undefined ? localSelectedPath : selectedPath;
  const matchingEntries = (directory: WorkspaceDirectory) => directory.entries.filter(matches).sort((left, right) => Number(right.kind === "directory") - Number(left.kind === "directory") || left.name.localeCompare(right.name, undefined, { numeric: true }));
  const isExpanded = (file: WorkspaceFileEntry) => {
    const cached = directories.get(file.path);
    return expanded.has(file.path) || Boolean(needle && cached?.status === "ready" && cached.directory.entries.some(matches));
  };
  const collectVisibleFiles = (directory: WorkspaceDirectory): WorkspaceFileEntry[] => matchingEntries(directory).flatMap(file => {
    const cached = directories.get(file.path);
    return file.kind === "directory" && isExpanded(file) && cached?.status === "ready" ? [file, ...collectVisibleFiles(cached.directory)] : [file];
  });
  const visibleFiles = root == null ? [] : collectVisibleFiles(root);
  const activeTreePath = visibleFiles.find(file => file.path === focusedPath)?.path ?? visibleFiles.find(file => file.path === effectiveSelectedPath)?.path ?? visibleFiles[0]?.path;
  const openFile = (file: WorkspaceFileEntry, artifact?: WorkspaceArtifact) => {
    setLocalSelectedPath(file.path);
    setLocalSelectedArtifactId(artifact?.id ?? null);
    if (artifact && onOpenArtifact) onOpenArtifact(artifact);
    else onOpenFile(file);
  };
  const onTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!(event.target instanceof HTMLElement) || event.target.getAttribute("role") !== "treeitem") return;
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=treeitem]")];
    const current = items.indexOf(event.target as HTMLButtonElement);
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : Math.max(0, Math.min(items.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
      event.preventDefault(); items[next]?.focus();
    } else if (event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const now = Date.now();
      const previous = now - typeahead.current.timestamp < 700 ? typeahead.current.value : "";
      const text = `${previous}${event.key.toLocaleLowerCase()}`;
      typeahead.current = { value: text, timestamp: now };
      const prefix = [...text].every(character => character === text[0]) ? text[0]! : text;
      const candidates = [...visibleFiles.slice(current + 1), ...visibleFiles.slice(0, current + 1)];
      const match = candidates.find(file => file.name.toLocaleLowerCase().startsWith(prefix));
      if (match) { event.preventDefault(); items.find(item => item.dataset.path === match.path)?.focus(); }
    }
  };
  const renderDirectory = (directory: WorkspaceDirectory, level: number): ReactNode => {
    const items = matchingEntries(directory);
    return <>{items.map((file, position) => {
      const cached = directories.get(file.path);
      const isOpen = isExpanded(file);
      const isDirectory = file.kind === "directory";
      return <div className="cw-file-tree__branch" role="none" key={file.path}>
        <button role="treeitem" aria-level={level} aria-posinset={position + 1} aria-setsize={items.length} aria-expanded={isDirectory ? isOpen : undefined} aria-busy={isDirectory && isOpen && cached?.status === "loading" || undefined} aria-selected={!isDirectory && effectiveSelectedPath === file.path} tabIndex={activeTreePath === file.path ? 0 : -1} className="cw-file-tree__row" data-path={file.path} style={{ "--file-depth": level - 1 } as CSSProperties} title={file.path} onFocus={() => setFocusedPath(file.path)} onClick={() => isDirectory ? toggle(file) : openFile(file)} onKeyDown={(event) => {
          if (event.key === "ArrowRight" && isDirectory) { event.preventDefault(); event.stopPropagation(); if (!isOpen) toggle(file, true); else (event.currentTarget.parentElement?.querySelector("[role=group] [role=treeitem]") as HTMLElement | null)?.focus(); }
          else if (event.key === "ArrowLeft") { event.preventDefault(); event.stopPropagation(); if (isDirectory && isOpen) toggle(file, false); else (event.currentTarget.closest("[role=group]")?.parentElement?.querySelector("[role=treeitem]") as HTMLElement | null)?.focus(); }
        }} type="button"><span className="cw-file-tree__disclosure">{isDirectory ? <CursorIcon name={isOpen ? "chevron-down" : "chevron-right"} size={12} /> : null}</span><CursorIcon name={fileIcon(file)} /><span className="cw-file-tree__name">{file.name}</span>{!isDirectory && file.size != null ? <small>{formatAttachmentBytes(file.size)}</small> : null}</button>
        {!isDirectory || !isOpen ? null : <div role="group" style={{ "--file-depth": level } as CSSProperties}>{cached?.status === "ready" ? renderDirectory(cached.directory, level + 1) : cached?.status === "error" ? <FileState error compact retry={() => void loadDirectory(file.path)}>{cached.message}</FileState> : <FileState loading compact>Loading folder…</FileState>}</div>}
      </div>;
    })}{items.length === 0 ? <div className="cw-file-tree__empty" style={{ "--file-depth": level - 1 } as CSSProperties}>{needle ? "No matching files" : "Empty folder"}</div> : null}{directory.truncated ? <p className="cw-files-note">This folder’s listing is limited. Open a subfolder to see its files.</p> : null}</>;
  };
  const allArtifacts = [...new Map([...artifacts, ...savedArtifacts].map(artifact => [artifact.id, artifact])).values()].sort((left, right) => right.timestampMs - left.timestampMs);
  const visibleArtifacts = allArtifacts.filter((artifact) => !needle || `${artifact.name} ${workspaceFileKind(artifact)} ${FILE_KIND_LABELS[workspaceFileKind(artifact)]}`.toLocaleLowerCase().includes(needle));
  const effectiveSelectedArtifactId = selectedArtifactId === undefined ? localSelectedArtifactId : selectedArtifactId;
  const activeArtifactId = visibleArtifacts.find(artifact => artifact.id === focusedArtifactId)?.id ?? visibleArtifacts.find(artifact => artifact.id === effectiveSelectedArtifactId)?.id ?? visibleArtifacts[0]?.id;
  return <section className="cw-files" aria-label="Workspace files">
    <header className="cw-files-toolbar"><FileViewTabs<"files" | "artifacts"> label="File collections" tabs={[{ id: "files", label: "Files" }, { id: "artifacts", label: <>Artifacts{allArtifacts.length ? <span className="cw-files-count">{allArtifacts.length}</span> : null}</> }]} value={mode} contentId={contentId} onChange={next => { setMode(next); setQuery(""); }} />{mode !== "files" ? !provider?.listArtifacts ? null : <div className="cw-files-toolbar__actions"><button aria-label="Refresh artifacts" title="Refresh artifacts" disabled={artifactsLoading} onClick={() => void loadArtifacts()} type="button"><CursorIcon name="refresh" /></button></div> : <div className="cw-files-toolbar__actions">{onChooseFolder == null ? null : <button aria-label="Choose workspace folder" title="Choose workspace folder" disabled={choosing} onClick={chooseFolder} type="button"><CursorIcon name="folder-open" /></button>}<button aria-label={showHidden ? "Hide hidden files" : "Show hidden files"} aria-pressed={showHidden} title={showHidden ? "Hide hidden files" : "Show hidden files"} onClick={() => setShowHidden(!showHidden)} type="button">.*</button><button aria-label="Refresh files" title="Refresh files" disabled={provider == null || root == null && !rootError} onClick={refresh} type="button"><CursorIcon name="refresh" /></button></div>}</header>
    <label className="cw-files-search"><CursorIcon name="search" size={14} /><input ref={searchRef} aria-controls={contentId} aria-label={mode === "files" ? "Filter loaded file names" : "Search loaded artifacts"} placeholder={mode === "files" ? "Filter file names" : "Search artifacts"} value={query} onChange={(event) => setQuery(event.currentTarget.value)} onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") { if (query) { event.preventDefault(); event.stopPropagation(); clearSearch(); } else if (focusSelectedViewTab(contentId)) { event.preventDefault(); event.stopPropagation(); } }
      if (event.key === "ArrowDown") { const item = document.getElementById(contentId)?.querySelector<HTMLButtonElement>("[role=treeitem][tabindex='0'], .cw-artifact[tabindex='0']"); if (item) { event.preventDefault(); item.focus(); } }
    }} />{!query ? null : <button aria-label="Clear search" onClick={clearSearch} type="button"><CursorIcon name="close" size={12} /></button>}</label>
    <div className="cw-files-scroll" id={contentId} role="tabpanel" aria-labelledby={`${contentId}-${mode}`} tabIndex={mode === "files" ? visibleFiles.length === 0 ? 0 : -1 : visibleArtifacts.length === 0 ? 0 : -1} aria-busy={mode === "artifacts" ? artifactsLoading : provider != null && root == null && rootError == null} onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey) { event.preventDefault(); event.stopPropagation(); searchRef.current?.focus(); } }}>
      {chooseError == null ? null : <FileState error compact>{chooseError}</FileState>}
      {mode === "files" ? provider == null ? <FileState icon="folder">{onChooseFolder == null ? "Select a connected computer to browse its workspace." : <><span>Choose a folder to browse its files.</span><button aria-label="Choose workspace folder" disabled={choosing} onClick={chooseFolder} type="button">{choosing ? "Choosing…" : "Choose folder"}</button></>}</FileState> : rootError != null ? <FileState error icon="folder" retry={refresh}>{rootError}</FileState> : root == null ? <FileState loading>Loading workspace files…</FileState> : <>
        <div className="cw-files-root" title={root.rootPath}><CursorIcon name="folder" size={14} /><span>{provider.label}</span></div>
        <div className="cw-file-tree" role="tree" aria-label={`Files in ${provider.label}`} ref={treeRef} onKeyDown={onTreeKeyDown}>{renderDirectory(root, 1)}</div>
        {needle ? <p className="cw-files-note">Filters files in folders you’ve opened.</p> : null}
      </> : <>
        {artifactError ? <FileState error compact={visibleArtifacts.length > 0} icon="file" retry={() => void loadArtifacts(failedArtifactCursor.current)}>{artifactError}</FileState> : null}
        {visibleArtifacts.length === 0 ? artifactError ? null : <FileState loading={artifactsLoading} icon={needle ? "search" : "file"}>{artifactsLoading ? "Loading artifacts…" : needle ? "No matching artifacts" : "Files shared or created in this chat appear here."}</FileState> : <div className="cw-artifact-list" role="list" aria-label="Chat artifacts" onKeyDown={event => {
          if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
          if (!(event.target instanceof HTMLButtonElement) || !event.target.matches(".cw-artifact") || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
          const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(".cw-artifact")];
          const current = items.indexOf(event.target);
          const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : Math.max(0, Math.min(items.length - 1, current + (event.key === "ArrowDown" ? 1 : -1)));
          event.preventDefault(); items[next]?.focus();
        }}>{visibleArtifacts.map(artifact => <WorkspaceArtifactRow key={artifact.id} scopeKey={provider?.scopeKey ?? "unavailable"} artifact={artifact} fallbackIcon={<CursorIcon name={fileIcon(artifact)} size={18} />} typeLabel={FILE_KIND_LABELS[workspaceFileKind(artifact)]} current={effectiveSelectedArtifactId === artifact.id} tabIndex={activeArtifactId === artifact.id ? 0 : -1} onFocus={() => setFocusedArtifactId(artifact.id)} onOpen={() => openFile(artifact, artifact)} onResolveMedia={onResolveArtifactMedia} onDownload={onDownloadArtifact} />)}</div>}
        {artifactCursor ? <div className="cw-files-pagination"><button disabled={artifactsLoading} onClick={() => void loadArtifacts(artifactCursor)} type="button">{artifactsLoading ? "Loading artifacts…" : "Load more artifacts"}</button></div> : artifactsLoading && visibleArtifacts.length > 0 ? <FileState loading compact>Refreshing artifacts…</FileState> : null}
        {needle && artifactCursor ? <p className="cw-files-note">Search applies to loaded artifacts. Load more to include older files.</p> : null}
      </>}
    </div>
  </section>;
}

export interface WorkspaceFilePreviewProps {
  readonly provider: WorkspaceFilesProvider | null;
  readonly file: WorkspaceFileEntry;
  readonly imageManualZoomPercent?: number | null;
  onImageManualZoomChange?(percent: number | null): void;
  readonly pdfPageNumber?: number;
  onPdfPageChange?(pageNumber: number): void;
  onOpenSourceChat?(): void | Promise<void>;
  onOpenExternal?(url: string): void | Promise<void>;
}

type PreviewState = { kind: "loading" } | { kind: "error"; message: string } | { kind: "text"; text: string; truncated: boolean; bytes: number } | { kind: "media"; media: AttachmentMedia } | { kind: "pdf"; bytes: Uint8Array } | { kind: "table"; sheets: readonly SpreadsheetSheet[] } | { kind: "binary"; bytes: number };
const LOADING_PREVIEW: PreviewState = { kind: "loading" };

export function WorkspaceFilePreview(props: WorkspaceFilePreviewProps) {
  return <FilePreview key={JSON.stringify([props.provider?.scopeKey ?? null, props.file.path])} {...props} />;
}

function FilePreview({ provider, file, imageManualZoomPercent, onImageManualZoomChange, pdfPageNumber, onPdfPageChange, onOpenSourceChat, onOpenExternal }: WorkspaceFilePreviewProps) {
  const [revision, setRevision] = useState(0);
  const owner = useMemo<WorkspacePreviewOwner>(() => ({ active: false }), [provider, provider?.scopeKey, file.path, file.name, file.kind, file.mimeType, file.size, file.modifiedAt, file.reference, revision]);
  const renderedOwner = useRef(owner);
  renderedOwner.current = owner;
  const [result, setResult] = useState<{ owner: WorkspacePreviewOwner; state: PreviewState } | null>(null);
  const state = result?.owner === owner ? result.state : LOADING_PREVIEW;
  const [source, setSource] = useState(false);
  const [wrapped, setWrapped] = useWorkspaceSourceWrapPreference();
  const previewId = useId();
  const [pdfHeaderSlot, setPdfHeaderSlot] = useState<HTMLSpanElement | null>(null);
  const [imageHeaderSlot, setImageHeaderSlot] = useState<HTMLSpanElement | null>(null);
  const kind = workspaceFileKind(file);
  const originalUrl = /^https?:\/\//i.test(file.path) ? file.path : null;
  const pathLabel = file.path.startsWith("praxa-artifact:") ? "Saved artifact" : file.path.startsWith("data:") ? "Embedded file" : originalUrl ? file.path.split(/[?#]/)[0] : file.path;
  useLayoutEffect(() => { owner.active = true; return () => { owner.active = false; }; }, [owner]);
  const changeImageManualZoom = useCallback((percent: number | null) => {
    if (owner.active && renderedOwner.current === owner) onImageManualZoomChange?.(percent);
  }, [owner, onImageManualZoomChange]);
  const changePdfPage = useCallback((pageNumber: number) => {
    if (owner.active && renderedOwner.current === owner) onPdfPageChange?.(pageNumber);
  }, [owner, onPdfPageChange]);
  const downloadAction = useWorkspacePreviewAction(owner), sourceAction = useWorkspacePreviewAction(owner), externalAction = useWorkspacePreviewAction(owner);
  const pathCopy = useMessageCopyAction({ ownerKey: JSON.stringify([provider?.scopeKey ?? null, file.path, "path"]), sourceIdentity: owner, enabled: true,
    onCopy: () => {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      return navigator.clipboard.writeText(file.path);
    },
  });
  const contentCopy = useMessageCopyAction({ ownerKey: JSON.stringify([provider?.scopeKey ?? null, file.path, "content"]), sourceIdentity: owner, enabled: state.kind === "text",
    onCopy: state.kind !== "text" ? undefined : () => {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      return navigator.clipboard.writeText(state.text);
    },
  });
  const downloading = downloadAction.status === "pending", downloadStarted = downloadAction.status === "succeeded";
  const download = () => provider == null ? undefined : downloadAction.run(assertCurrent => downloadWorkspaceFile(provider, file, assertCurrent));
  const open = (action: "chat" | "external", url?: string) => {
    const control = action === "chat" ? sourceAction : externalAction;
    return control.run(async assertCurrent => {
      assertCurrent();
      if (action === "chat") {
        if (!onOpenSourceChat) throw new Error("The source chat is unavailable.");
        await onOpenSourceChat();
      } else {
        if (!onOpenExternal || !url || !/^https?:\/\//i.test(url)) throw new Error("This link cannot be opened from the preview.");
        await onOpenExternal(url);
      }
      assertCurrent();
    });
  };
  useEffect(() => {
    let active = true;
    const assertCurrent = () => { if (!active || !owner.active || renderedOwner.current !== owner) throw new Error("The file preview changed."); };
    void (async (): Promise<PreviewState> => {
      assertCurrent();
      if (provider == null) throw new Error("Connect this file’s computer to preview it.");
      if (kind === "image" || kind === "video" || kind === "audio") {
        const media = await provider.resolveMedia(file.path);
        assertCurrent();
        if (media == null) throw new Error("This media file is unavailable.");
        return { kind: "media", media };
      }
      if (kind === "pdf" || kind === "table") {
        const result = await provider.readBytes(file.path, PDF_PREVIEW_BYTE_CAP);
        assertCurrent();
        if (result == null) throw new Error("This file is unavailable.");
        if (result.kind === "too-large") throw new Error(`This file is ${formatAttachmentBytes(result.size)}. The preview limit is ${formatAttachmentBytes(PDF_PREVIEW_BYTE_CAP)}.`);
        if (kind === "pdf") return { kind: "pdf", bytes: result.bytes };
        let sheets: readonly SpreadsheetSheet[];
        if (/\.(csv|tsv)$/i.test(file.name)) sheets = parseDelimitedSpreadsheet(new TextDecoder().decode(result.bytes), file.name);
        else {
          const runtime = await loadShippedSpreadsheetRuntime();
          assertCurrent();
          sheets = await parseSpreadsheetBytes(result.bytes, file.name, runtime);
        }
        assertCurrent();
        return { kind: "table", sheets };
      }
      const result = await provider.readText(file.path);
      assertCurrent();
      if (result == null) throw new Error("This file is unavailable.");
      return result;
    })().then((state) => { if (active && owner.active && renderedOwner.current === owner) setResult({ owner, state }); }).catch((cause) => { if (active && owner.active && renderedOwner.current === owner) setResult({ owner, state: { kind: "error", message: workspaceFileError(cause) } }); });
    return () => { active = false; };
  }, [owner]);
  const typeLabel = `${FILE_KIND_LABELS[kind]}${file.size == null ? "" : ` · ${formatAttachmentBytes(file.size)}`}`;
  const copyLabel = state.kind === "text" && state.truncated ? "Copy preview" : "Copy content";
  const pathCopyLabel = file.path.startsWith("praxa-artifact:") ? "Copy artifact reference" : file.path.startsWith("data:") ? "Copy embedded file reference" : originalUrl ? "Copy file URL" : "Copy file path";
  const pathCopyDescription = pathCopy.status === "pending" ? "Copying…" : pathCopy.status === "copied" ? "Copied" : pathCopyLabel;
  const contentCopyDescription = contentCopy.status === "pending" ? "Copying…" : contentCopy.status === "copied" ? "Copied" : copyLabel;
  const sourceLanguage = workspaceSourceLanguage(file);
  const plaintext = kind === "text" && sourceLanguage.id == null && isPlaintextDocument(file);
  const showingSource = state.kind === "text" && !plaintext && (kind !== "markdown" || source);
  return <section className="cw-file-preview" aria-label={`Preview of ${file.name}`} aria-busy={state.kind === "loading"}>
    <header className="cw-file-preview__toolbar">
      <span className="cw-file-preview__identity"><CursorIcon name={fileIcon(file)} size={16} /><strong title={file.name}>{file.name}</strong></span>
      <div className="cw-file-preview__actions" role="group" aria-label={`Actions for ${file.name}`}>
        {state.kind === "pdf" ? <span className="cw-file-pdf__header-slot" ref={setPdfHeaderSlot} /> : null}
        {state.kind === "media" && state.media.kind === "image" ? <span className="cw-file-image__header-slot" ref={setImageHeaderSlot} /> : null}
        <button className="cw-file-preview__download" disabled={!provider || downloading} aria-busy={downloading || undefined} aria-label={downloading ? `Downloading ${file.name}` : `Download ${file.name}`} title={downloading ? "Downloading…" : downloadStarted ? "Download started" : "Download original file"} onClick={() => void download()} type="button"><CodexIcon name={downloading && kind === "pdf" ? "loading" : "download"} size={16} className={downloading && kind === "pdf" ? "cw-files-spinning" : undefined} /></button>
        {onOpenSourceChat == null ? null : <button aria-label={sourceAction.status === "pending" ? "Opening source chat" : "Open source chat"} title="Open source chat" aria-busy={sourceAction.status === "pending" || undefined} disabled={sourceAction.status === "pending"} onClick={() => void open("chat")} type="button"><CursorIcon name="chat" size={16} /></button>}
        {originalUrl == null || onOpenExternal == null ? null : <button aria-label={externalAction.status === "pending" ? "Opening original file" : "Open original file in default browser"} title="Open original file in default browser" aria-busy={externalAction.status === "pending" || undefined} disabled={externalAction.status === "pending"} onClick={() => void open("external", originalUrl)} type="button"><CursorIcon name="link-external" size={16} /></button>}
        <button aria-label="Reload file" title="Reload file" disabled={!provider || state.kind === "loading" || downloading} onClick={() => setRevision((current) => current + 1)} type="button"><CursorIcon name="refresh" size={16} /></button>
      </div>
    </header>
    <div className="cw-file-preview__location"><span title={pathLabel}>{pathLabel}</span><span className="cw-file-preview__type" title={typeLabel}>{typeLabel}</span><button aria-label={pathCopyDescription} title={pathCopyDescription} aria-busy={pathCopy.status === "pending" || undefined} aria-disabled={!pathCopy.canCopy || undefined} disabled={pathCopy.pending} data-copy-status={pathCopy.status} onClick={pathCopy.canCopy ? pathCopy.copy : undefined} type="button"><CodexIcon name={pathCopy.status === "copied" ? "check-compact" : "copy-compact"} size={16} /></button></div>
    {state.kind !== "text" ? null : <div className="cw-file-preview__viewbar">
      {kind === "markdown" ? <FileViewTabs<"preview" | "source"> label="Markdown view" tabs={[{ id: "preview", label: "Preview" }, { id: "source", label: "Source" }]} value={source ? "source" : "preview"} contentId={`${previewId}-content`} onChange={next => setSource(next === "source")} /> : <span className="cw-file-preview__view-label">{sourceLanguage.id == null ? "Text preview" : `${sourceLanguage.label} source`}</span>}
      <div className="cw-file-preview__text-actions" role="group" aria-label="Text preview actions">{showingSource ? <button aria-label={wrapped ? "Show long lines without wrapping" : "Wrap long lines"} aria-pressed={wrapped} title={wrapped ? "Show long lines without wrapping" : "Wrap long lines"} onClick={() => setWrapped(current => !current)} type="button"><CodexIcon name={wrapped ? "text-wrap" : "text-overflow"} size={16} /></button> : null}<button aria-label={contentCopyDescription} title={contentCopyDescription} aria-busy={contentCopy.status === "pending" || undefined} aria-disabled={!contentCopy.canCopy || undefined} disabled={contentCopy.pending} data-copy-status={contentCopy.status} onClick={contentCopy.canCopy ? contentCopy.copy : undefined} type="button"><CodexIcon name={contentCopy.status === "copied" ? "check-compact" : "copy-compact"} size={16} /></button></div>
    </div>}
    {downloadAction.error || pathCopy.status === "failed" || contentCopy.status === "failed" || sourceAction.error || externalAction.error ? <div className="cw-files-note cw-files-note--error cw-file-preview__errors" role="alert">
      {downloadAction.error ? <p>Couldn’t start the download: {downloadAction.error}</p> : null}
      {pathCopy.status === "failed" ? <p>Couldn’t copy the {originalUrl ? "file URL" : "file reference"}. Try again.</p> : null}
      {contentCopy.status === "failed" ? <p>Couldn’t copy the {state.kind === "text" && state.truncated ? "preview" : "content"}. Try again.</p> : null}
      {sourceAction.error ? <p>Couldn’t open the source chat: {sourceAction.error}</p> : null}
      {externalAction.error ? <p>Couldn’t open the link: {externalAction.error}</p> : null}
    </div> : null}
    <span className="cw-files-sr-status" role="status">{[
      pathCopy.status === "pending" ? "Copying file reference…" : pathCopy.status === "copied" ? `${originalUrl ? "File URL" : "File reference"} copied to clipboard` : "",
      contentCopy.status === "pending" ? "Copying content…" : contentCopy.status === "copied" ? state.kind === "text" && state.truncated ? "Preview copied to clipboard" : "Content copied to clipboard" : "",
      downloading ? "Downloading…" : downloadStarted ? "Download started" : "",
      sourceAction.status === "pending" ? "Opening source chat…" : externalAction.status === "pending" ? "Opening link…" : "",
    ].filter(Boolean).join(" · ")}</span>
    <div className="cw-file-preview__content" id={`${previewId}-content`} role={kind === "markdown" && state.kind === "text" ? "tabpanel" : undefined} aria-labelledby={kind === "markdown" && state.kind === "text" ? `${previewId}-content-${source ? "source" : "preview"}` : undefined} tabIndex={state.kind === "loading" || state.kind === "binary" || state.kind === "error" && !provider || state.kind === "text" && state.text.length === 0 ? 0 : -1} onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey && focusSelectedViewTab(`${previewId}-content`)) { event.preventDefault(); event.stopPropagation(); } }}>
      {state.kind === "loading" ? <FileState loading>Loading file…</FileState> : state.kind === "error" ? <FileState error icon="file" retry={provider ? () => setRevision((current) => current + 1) : undefined}>{state.message}</FileState> : state.kind === "pdf" ? <WorkspacePdfPreview bytes={state.bytes} name={file.name} headerSlot={pdfHeaderSlot} initialPage={pdfPageNumber} onPageChange={onPdfPageChange ? changePdfPage : undefined} onOpenExternal={onOpenExternal ? url => open("external", url) : undefined} onRetry={() => setRevision((current) => current + 1)} /> : state.kind === "table" ? <WorkspaceTablePreview sheets={state.sheets} /> : state.kind === "media" ? <WorkspaceMediaPreview key={revision} media={state.media} name={file.name} headerSlot={imageHeaderSlot} manualZoomPercent={imageManualZoomPercent} onManualZoomChange={onImageManualZoomChange ? changeImageManualZoom : undefined} onRetry={() => setRevision((current) => current + 1)} /> : state.kind === "binary" ? <FileState icon={fileIcon(file)}>{formatAttachmentBytes(state.bytes)} · {kind === "document" ? "Download this document to open it in your document editor." : "Download this file to open it in another app."}</FileState> : state.text.length === 0 ? <FileState icon="file">This file is empty.</FileState> : <>
        {state.truncated ? <div className="cw-files-note" role="status">Showing a partial preview. Download the file for its full content.</div> : null}
        {kind === "markdown" && !source ? <article className="cw-file-markdown" tabIndex={0} aria-label={`Preview of ${file.name}`} onClickCapture={(event) => { if (!(event.target instanceof Element)) return; const anchor = event.target.closest("a"); if (anchor == null) return; event.preventDefault(); void open("external", anchor.getAttribute("href") ?? ""); }}><AssistantMessageContent text={state.text} isSourceTrusted={false} /></article> : plaintext ? <div className="cw-file-plaintext" role="region" tabIndex={0} aria-label={`Text preview of ${file.name}`}><div className="cw-file-plaintext__body">{state.text}</div></div> : <WorkspaceSourcePreview text={state.text} file={file} wrapped={wrapped} />}
      </>}
    </div>
  </section>;
}

function PreviewPageControls({ page, count, onChange, editable = true, previousLabel = "Previous page", nextLabel = "Next page" }: {
  page: number; count: number; onChange(value: number): void; editable?: boolean; previousLabel?: string; nextLabel?: string;
}) {
  const [draft, setDraft] = useState(String(page));
  useEffect(() => { setDraft(String(page)); }, [page]);
  const parsed = /^\d+$/.test(draft.trim()) ? Number(draft) : NaN;
  const nextPage = editable && Number.isSafeInteger(parsed) ? Math.min(count, Math.max(1, parsed)) : page;
  const commit = () => { setDraft(String(nextPage)); onChange(nextPage); };
  return <div className="cw-file-page-controls" role="group" aria-label={editable ? "PDF pages" : "Preview row pages"}>
    <button aria-label={previousLabel} title={previousLabel} disabled={nextPage <= 1} onClick={() => onChange(Math.max(1, nextPage - 1))} type="button"><CursorIcon name="chevron-left" /></button>
    {editable ? <label>Page <input aria-label="Page number" title={`Enter a page number from 1 to ${count}`} type="number" inputMode="numeric" min={1} max={count} value={draft} onChange={(event) => setDraft(event.currentTarget.value)} onFocus={(event) => event.currentTarget.select()} onBlur={commit} onKeyDown={(event) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); commit(); event.currentTarget.select(); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDraft(String(page)); event.currentTarget.select(); }
    }} /> of {count}</label> : <span className="cw-file-page-controls__count" aria-label={`Preview page ${page} of ${count}`}>{page} / {count}</span>}
    <button aria-label={nextLabel} title={nextLabel} disabled={nextPage >= count} onClick={() => onChange(Math.min(count, nextPage + 1))} type="button"><CursorIcon name="chevron-right" /></button>
  </div>;
}

function WorkspaceMediaPreview({ media, name, headerSlot, manualZoomPercent, onManualZoomChange, onRetry }: { media: AttachmentMedia; name: string; headerSlot: HTMLElement | null; manualZoomPercent?: number | null; onManualZoomChange?(percent: number | null): void; onRetry(): void }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <FileState error retry={onRetry}>Couldn’t display this media file.</FileState>;
  if (media.kind === "image") return <WorkspaceImagePreview source={media.dataUrl} name={name} headerSlot={headerSlot} manualZoomPercent={manualZoomPercent} onManualZoomChange={onManualZoomChange} onError={() => setFailed(true)} />;
  return <div className="cw-file-media"><div className="cw-file-media__canvas">{media.kind === "video" ? <video aria-label={name} src={media.src} controls onError={() => setFailed(true)} preload="metadata" /> : <audio aria-label={name} src={media.src} controls onError={() => setFailed(true)} preload="metadata" />}</div></div>;
}

function WorkspaceTablePreview({ sheets }: { sheets: readonly SpreadsheetSheet[] }) {
  const [index, setIndex] = useState(0);
  const [page, setPage] = useState(0);
  const contentId = useId();
  const sheet = sheets[index];
  if (sheet == null) return <FileState>No sheets in this file.</FileState>;
  const pageCount = Math.max(1, Math.ceil(sheet.rows.length / SPREADSHEET_RENDER_ROWS));
  const rows = sheet.rows.slice(page * SPREADSHEET_RENDER_ROWS, (page + 1) * SPREADSHEET_RENDER_ROWS);
  return <div className="cw-file-table"><div className="cw-file-table__tabs"><FileViewTabs label="Worksheets" tabs={sheets.map((item, position) => ({ id: String(position), label: item.name }))} value={String(index)} contentId={contentId} onChange={next => { setIndex(Number(next)); setPage(0); }} /></div><div className="cw-file-table__scroll" id={contentId} role="tabpanel" aria-labelledby={`${contentId}-${index}`} tabIndex={0} onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey && focusSelectedViewTab(contentId)) { event.preventDefault(); event.stopPropagation(); } }}>{rows.length === 0 ? <FileState icon="grid">This sheet is empty.</FileState> : <table aria-label={sheet.name}><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}><th scope="row">{page * SPREADSHEET_RENDER_ROWS + rowIndex + 1}</th>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>)}</tbody></table>}</div><footer><span>{sheet.totalRows.toLocaleString()} rows{sheet.totalRows > sheet.rows.length ? ` · first ${sheet.rows.length.toLocaleString()} available in preview` : ""}</span><PreviewPageControls page={page + 1} count={pageCount} onChange={(next) => setPage(next - 1)} editable={false} previousLabel="Previous rows" nextLabel="Next rows" /></footer></div>;
}
