import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { DesktopTimeZoneState } from "../../recovered/contracts/desktop-bridge";
import type { SidebarSectionsStateStore } from "../../recovered/features/conversation/workspace/sidebar-sections-state";
import { SIDEBAR_SYNTHETIC_SECTION_ID } from "../../recovered/features/conversation/workspace/sidebar-sections-state";
import { AgentAvatar } from "../../recovered/features/conversation/workspace/agent-avatar";
import type { RoutineAutomation, RoutinesController, RoutineTrigger } from "../../recovered/features/automations/routines/controller";
import type { CloudRoutineClient, CloudRoutineFields } from "../../recovered/features/automations/routines/cloud";
import { RoutinesInfoPane } from "../../recovered/features/automations/routines/view";
import { RoutineTriggerDraftEditor } from "../../recovered/features/automations/routines/schedule-editor";
import { routineTriggerToForms } from "../../recovered/features/automations/routines/trigger-schema";
import { parseSchedule, serializeSchedule, type ScheduleSpec } from "../../recovered/features/automations/routines/schedule";
import type { CommandPaletteFile, CommandPaletteFileProvider, CommandPaletteFileSnapshot } from "../command-palette-search-provider";
import type { CommandPaletteRoutine, CommandPaletteRoutineProvider, CommandPaletteRoutineSnapshot } from "../command-palette-provider";
import { CursorIcon, type CursorIconName } from "./CursorIcon";
import { BackgroundMonitoringControl, type BackgroundMonitoringProvider } from "./BackgroundMonitoringControl";
import { CLOUD_SCHEDULER_NOTE, PraxaRoutineFields } from "./PraxaRoutineFields";
import { PageInsights } from "./PageInsights";
import { SandFloatingPortalContext, SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger, SandSelect } from "../../recovered/ui/sand-floating-primitives";
import { ThemeTab, ThemeTabs } from "../../recovered/ui/theme-tabs";
import "./data-pages.css";
import "./page-controls.css";

export interface WorkspaceDataAgent {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: number;
  readonly isGroup?: boolean;
  readonly description?: string | null;
  readonly avatarDataUrl?: string | null;
  readonly avatarColor?: string | null;
  readonly avatarShape?: string | null;
  readonly memberIds?: readonly string[];
  readonly currentActivity?: unknown | null;
  readonly isRunning?: boolean;
  readonly isComposingMessage?: boolean;
  readonly awaitingUserResponse?: unknown | null;
}

function WorkspaceAgentAvatar({ agent }: { agent: WorkspaceDataAgent }) {
  return <AgentAvatar agentId={agent.id} name={agent.name} kind={agent.isGroup ? "group" : "agent"} memberIds={agent.memberIds} dataUrl={agent.avatarDataUrl} color={agent.avatarColor} shape={agent.avatarShape} currentActivity={agent.currentActivity} isRunning={agent.isRunning} isComposingMessage={agent.isComposingMessage} awaitingUserResponse={agent.awaitingUserResponse} size="md" />;
}

// Cursor glyphs in the Codex browse controls. Grok avatar assets stay unchanged.
const DATA_ICONS = {
  file: "file", folder: "folder", calendar: "calendar", search: "search",
  grid: "grid", list: "list", plus: "plus", chevron: "chevron-right",
  play: "play", pause: "pause", close: "close", image: "image", books: "books",
  filter: "filter", filterActive: "filter", more: "more", down: "chevron-down",
} as const satisfies Record<string, CursorIconName>;
type DataIconName = keyof typeof DATA_ICONS;

function DataIcon({ name, className = "" }: { name: DataIconName; className?: string }) {
  return <CursorIcon name={DATA_ICONS[name]} className={`cw-data-icon ${className}`} />;
}

function dateLabel(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "—";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(timestamp);
}

function detailDate(timestamp: number | null | undefined): string {
  if (timestamp == null || !Number.isFinite(timestamp) || timestamp <= 0) return "Not reported";
  if (!Number.isFinite(new Date(timestamp).getTime())) return "Not reported";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(timestamp);
}

function fileTypeLabel(file: CommandPaletteFile): string {
  if (file.kind === "pdf") return "PDF";
  if (file.kind === "json") return "JSON";
  if (file.kind === "table") return "Spreadsheet";
  return file.kind.charAt(0).toUpperCase() + file.kind.slice(1);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface BrowseSurfaceProps {
  title: string;
  subtitle?: string;
  search?: { label: string; placeholder: string; value: string; onChange(value: string): void };
  controls?: ReactNode;
  actions?: ReactNode;
  navigation?: ReactNode;
  children: ReactNode;
  library?: boolean;
  expandSearch?: boolean;
}

// pNa/a9, sNa, and lNa/l9 from app-initial-f9b16fbf8fc7.js. Keep the Codex
// toolbar order, with the translucent header outside the content scroll area.
function BrowseSurface({ title, subtitle, search, controls, actions, navigation, children, library = false, expandSearch = false }: BrowseSurfaceProps) {
  const titleId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  return <section aria-labelledby={titleId} className={`cw-data-surface${library ? " cw-data-browse--library" : ""}${expandSearch ? " cw-data-browse--expand" : ""}`}>
      <header className="cw-data-header">
        <div className="cw-data-header__content cw-data-width">
          <div className="cw-data-header__row">
            <div className="cw-data-header__title"><h1 id={titleId}>{title}</h1></div>
            {search == null && controls == null && actions == null ? null : <div className="cw-data-header__actions"><div className="cw-data-toolbar">
              {controls == null ? null : <div className="cw-data-toolbar__controls">{controls}</div>}
              {search == null ? null : <div className="cw-data-search" role="search" aria-label={search.label}><DataIcon name="search" /><input ref={searchInput} aria-label={search.label} autoComplete="off" placeholder={search.placeholder} type="search" value={search.value} onChange={(event) => search.onChange(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Escape" && search.value) { event.preventDefault(); event.stopPropagation(); search.onChange(""); } }} />{!search.value ? null : <button aria-label="Clear search" title="Clear search" onClick={() => { search.onChange(""); searchInput.current?.focus(); }} type="button"><DataIcon name="close" /></button>}</div>}
              {actions == null ? null : <div className="cw-data-toolbar__actions">{actions}</div>}
            </div></div>}
          </div>
        </div>
      </header>
      {subtitle == null ? null : <div className="cw-data-subtitle cw-data-width"><p>{subtitle}</p></div>}
      {navigation == null ? null : <div className="cw-data-navigation cw-data-width">{navigation}</div>}
      <div className="cw-data-browse"><div className="cw-data-stack">
      <div className="cw-data-content cw-data-width">{children}</div>
      </div></div>
  </section>;
}

function DataMenu({ label, icon = "more", active = false, children, keepOpenOnSelect = false, badge }: { label: string; icon?: DataIconName; active?: boolean; children: ReactNode; keepOpenOnSelect?: boolean; badge?: number }) {
  const [open, setOpen] = useState(false);
  return <SandMenuRoot open={open} onOpenChange={setOpen} closeOnSelect={!keepOpenOnSelect} focusItemOnOpen placement="bottom-end">
    <span className="cw-data-menu" data-open={open || undefined}>
      <SandMenuTrigger><button className="cw-data-menu__trigger" aria-label={label} title={label} data-active={active || undefined} type="button"><DataIcon name={icon} />{badge == null || badge === 0 ? null : <span className="cw-data-menu__badge">{badge}</span>}</button></SandMenuTrigger>
    </span>
    <SandMenuContent ariaLabel={label} className="cw-data-menu-panel">{children}</SandMenuContent>
  </SandMenuRoot>;
}

function DataLoading({ label }: { label: string }) {
  return <div className="cw-data-loading" role="status"><span className="cw-data-spinner" aria-hidden="true" /><span>{label}</span></div>;
}

function visibleDialogControls(element: HTMLElement): HTMLElement[] {
  return [...element.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex='0']")].filter((node) => node.getClientRects().length > 0 && !node.closest("[inert]"));
}

function EmptyState({ icon, title, children, action }: { icon: DataIconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="cw-data-empty"><div className="cw-data-empty__content"><span className="cw-data-empty__icon"><DataIcon name={icon} /></span><div className="cw-data-empty__text"><h2>{title}</h2>{children == null ? null : <p>{children}</p>}</div>{action == null ? null : <div className="cw-data-empty__actions">{action}</div>}</div></div>;
}

function DataDialog({ title, children, onClose, busy = false, variant = "default" }: { title: string; children: ReactNode; onClose(): void; busy?: boolean; variant?: "default" | "project-create" | "project-settings" | "schedule" }) {
  const id = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const controls = dialogRef.current == null ? [] : visibleDialogControls(dialogRef.current);
    const field = controls.find((node) => node.matches("input, textarea, select"));
    (field ?? controls[0] ?? dialogRef.current)?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (busy && dialog && (!dialog.contains(document.activeElement) || document.activeElement?.matches(":disabled"))) dialog.focus();
  }, [busy]);
  return createPortal(<div className={`cw-data-dialog-backdrop cw-data-dialog-backdrop--${variant}`} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div aria-labelledby={id} aria-modal="true" className={`cw-data-dialog cw-data-dialog--${variant}`} ref={dialogRef} role="dialog" tabIndex={-1} aria-busy={busy || undefined} onKeyDown={(event) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!busy) onCloseRef.current(); return; }
      if (event.key !== "Tab") return;
      const nodes = visibleDialogControls(event.currentTarget);
      if (nodes.length === 0) { event.preventDefault(); event.currentTarget.focus(); return; }
      const first = nodes[0], last = nodes.at(-1);
      if (document.activeElement === event.currentTarget || !event.currentTarget.contains(document.activeElement)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }}>
      <header className="cw-data-dialog__header"><h2 id={id}>{title}</h2><button aria-label="Close" className="cw-data-icon-button" disabled={busy} onClick={onClose} type="button"><DataIcon name="close" /></button></header>
      <SandFloatingPortalContext.Provider value={dialogRef}>{children}</SandFloatingPortalContext.Provider>
    </div>
  </div>, document.querySelector(".cw-shell") ?? document.body);
}

const EMPTY_FILES: CommandPaletteFileSnapshot = { status: "unavailable", value: [] };
const EMPTY_ROUTINES: CommandPaletteRoutineSnapshot = { status: "unavailable", value: [] };
const emptySubscribe = () => () => {};
const emptyFilesSnapshot = () => EMPTY_FILES;
const emptyRoutinesSnapshot = () => EMPTY_ROUTINES;

export interface SpacePageProps {
  readonly sidebarContainer?: HTMLElement | null;
  readonly provider: CommandPaletteFileProvider | null;
  readonly agents: readonly WorkspaceDataAgent[];
  onOpenFile(file: CommandPaletteFile): void;
  onNewChat?(): void;
}

type FileFilter = "all" | "documents" | "images" | "spreadsheets" | "pdf" | "media";
function matchesFileFilter(file: CommandPaletteFile, filter: FileFilter): boolean {
  if (filter === "all") return true;
  if (filter === "documents") return ["document", "markdown", "text", "json"].includes(file.kind);
  if (filter === "images") return file.kind === "image";
  if (filter === "spreadsheets") return file.kind === "table";
  if (filter === "pdf") return file.kind === "pdf";
  return file.kind === "audio" || file.kind === "video";
}

export function SpacePage({ provider, agents, onOpenFile, onNewChat, sidebarContainer }: SpacePageProps) {
  const snapshot = useSyncExternalStore(provider?.subscribe ?? emptySubscribe, provider?.getSnapshot ?? emptyFilesSnapshot, provider?.getSnapshot ?? emptyFilesSnapshot);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FileFilter>("all");
  const [fileTypes, setFileTypes] = useState<FileFilter[]>([]);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [inspected, setInspected] = useState<{ provider: CommandPaletteFileProvider | null; agentId: string; entryId: string; fileName: string } | null>(null);
  const names = useMemo(() => new Map(agents.map((agent) => [agent.id, agent.name])), [agents]);
  useEffect(() => {
    if (provider == null) return;
    const timer = window.setTimeout(() => { void provider.setQuery(query); }, query ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [provider, query]);
  const files = snapshot.value.filter((file) => matchesFileFilter(file, filter) && (fileTypes.length === 0 || fileTypes.some((type) => matchesFileFilter(file, type))));
  const loading = snapshot.status === "loading";
  const filters: readonly [FileFilter, string][] = [["documents", "Documents"], ["images", "Images"], ["spreadsheets", "Spreadsheets"], ["pdf", "PDFs"], ["media", "Media"]];
  const navigate = (value: FileFilter) => { setFilter(value); setFileTypes([]); setQuery(""); };
  const recentFiles = [...snapshot.value].sort((a, b) => b.timestampMs - a.timestampMs).slice(0, 5);
  const inspectFile = (file: CommandPaletteFile) => setInspected({ provider, agentId: file.agentId, entryId: file.entryId, fileName: file.fileName });
  const focusedFile = inspected != null && inspected.provider === provider ? files.find(file => file.agentId === inspected.agentId && file.entryId === inspected.entryId && file.fileName === inspected.fileName) : undefined;
  const detailFile = focusedFile ?? [...files].sort((a, b) => b.timestampMs - a.timestampMs)[0];
  const relatedFiles = detailFile == null ? [] : files.filter(file => file.agentId === detailFile.agentId && (file.entryId !== detailFile.entryId || file.fileName !== detailFile.fileName)).sort((a, b) => b.timestampMs - a.timestampMs).slice(0, 4);
  const sourceAgent = detailFile == null ? undefined : agents.find(agent => agent.id === detailFile.agentId);
  return <main className="cw-data-page cw-space-page" aria-label="Space">
    <PageInsights pageId="space" title="Files & source chats" subtitle="Details from the files currently loaded in Space." status={loading ? "loading" : snapshot.status === "failed" || snapshot.status === "unavailable" ? "error" : "ready"} error={snapshot.status === "failed" ? snapshot.error : snapshot.status === "unavailable" ? "The file library is unavailable for this connection." : undefined} actions={snapshot.status === "failed" || snapshot.status === "cancelled" ? <button type="button" disabled={provider == null || loading} onClick={() => void provider?.setQuery(query)}>Refresh files</button> : undefined}>
      <section className="cw-page-insights__section">
        <h3 className="cw-page-insights__heading">Current view</h3>
        <div className="cw-page-insights__stats"><div className="cw-page-insights__stat"><span className="cw-page-insights__stat-value">{files.length}</span><span className="cw-page-insights__stat-label">Loaded files</span></div><div className="cw-page-insights__stat"><span className="cw-page-insights__stat-value">{new Set(files.map(file => file.agentId)).size}</span><span className="cw-page-insights__stat-label">Source chats</span></div></div>
        {loading && files.length > 0 || snapshot.status === "failed" && files.length > 0 || snapshot.status === "cancelled" ? <p className="cw-page-insights__notes">{loading ? "Refreshing. These are the previously loaded files." : snapshot.status === "failed" ? "Showing previously loaded files while the refresh is unavailable." : "Search was canceled. These are the last loaded results."}</p> : null}
        {query ? <p className="cw-page-insights__caption">Search: {query}</p> : null}
        {filter !== "all" || fileTypes.length > 0 || query ? <div className="cw-page-insights__actions"><button type="button" onClick={() => navigate("all")}>Show all file types</button></div> : null}
        {files.length === 0 && !loading ? <p className="cw-page-insights__empty">{snapshot.status === "unavailable" ? "Open a file’s source chat when its library connection is unavailable." : snapshot.status === "failed" ? "Retry the file library to see related files and source chats." : query || filter !== "all" || fileTypes.length > 0 ? "No loaded files match this view. Clear the search or file filters to browse again." : "Files shared or created in your chats will appear here."}</p> : null}
      </section>
      {detailFile == null ? null : <section className="cw-page-insights__section">
        <h3 className="cw-page-insights__heading">{focusedFile ? "Selected file" : "Most recent in view"}</h3>
        <div className="cw-page-insights__row"><strong className="cw-page-insights__row-title">{detailFile.fileName}</strong><span className="cw-page-insights__row-detail">{fileTypeLabel(detailFile)} · {detailDate(detailFile.timestampMs)}</span></div>
        <p className="cw-page-insights__caption">Source chat: {names.get(detailFile.agentId) ?? "Chat"}</p>
        {detailFile.mime ? <p className="cw-page-insights__caption">Format: {detailFile.mime}</p> : null}
        {(detailFile.kind === "image" || detailFile.kind === "video") && detailFile.width != null && detailFile.height != null && Number.isFinite(detailFile.width) && Number.isFinite(detailFile.height) && detailFile.width > 0 && detailFile.height > 0 ? <p className="cw-page-insights__caption">{detailFile.width} × {detailFile.height} pixels</p> : null}
        {sourceAgent?.description ? <details className="cw-page-insights__notes"><summary>About the source chat</summary><p>{sourceAgent.description}</p></details> : null}
        <div className="cw-page-insights__actions"><button type="button" onClick={() => onOpenFile(detailFile)}>Open file in source chat</button></div>
      </section>}
      {relatedFiles.length === 0 ? null : <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">From the same chat</h3><div className="cw-page-insights__list">{relatedFiles.map(file => <button type="button" className="cw-page-insights__row" key={JSON.stringify([file.agentId, file.entryId, file.fileName])} onClick={() => onOpenFile(file)}><span className="cw-page-insights__row-title">{file.fileName}</span><span className="cw-page-insights__row-detail">{fileTypeLabel(file)} · {detailDate(file.timestampMs)}</span></button>)}</div></section>}
      {files.length > 0 ? <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Recent files in view</h3><div className="cw-page-insights__list">{[...files].sort((a, b) => b.timestampMs - a.timestampMs).slice(0, 4).map(file => <button type="button" className="cw-page-insights__row" key={JSON.stringify([file.agentId, file.entryId, file.fileName])} onClick={() => onOpenFile(file)}><span className="cw-page-insights__row-title">{file.fileName}</span><span className="cw-page-insights__row-detail">{names.get(file.agentId) ?? "Chat"} · {detailDate(file.timestampMs)}</span></button>)}</div></section> : null}
      {onNewChat == null || files.length > 0 || loading ? null : <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Start with a chat</h3><p className="cw-page-insights__notes">Create or share a file in a chat, then open its saved result here.</p><div className="cw-page-insights__actions"><button type="button" onClick={onNewChat}>New chat</button></div></section>}
    </PageInsights>
    {sidebarContainer == null ? null : createPortal(<div className="cw-data-sidebar"><nav className="cw-data-sidebar__nav" aria-label="Space"><button aria-current={filter === "all" ? "page" : undefined} onClick={() => navigate("all")} type="button"><DataIcon name="books" /><span>All</span></button><button aria-current={filter === "documents" ? "page" : undefined} onClick={() => navigate("documents")} type="button"><DataIcon name="file" /><span>Pages</span></button><button aria-current={filter === "images" ? "page" : undefined} onClick={() => navigate("images")} type="button"><DataIcon name="image" /><span>Images</span></button></nav>{recentFiles.length === 0 ? null : <section className="cw-data-sidebar__section"><h2>Recents</h2>{recentFiles.map((file) => <button key={`${file.agentId}:${file.entryId}`} onClick={() => onOpenFile(file)} title={file.fileName} type="button"><DataIcon name={file.kind === "image" ? "image" : "file"} /><span>{file.fileName}</span></button>)}</section>}</div>, sidebarContainer)}
    <BrowseSurface title={query ? "Search" : filter === "documents" ? "Pages" : filter === "images" ? "Images" : "All"} library expandSearch
    search={{ label: "Search files", placeholder: "Search", value: query, onChange: setQuery }}
    controls={<><div className="cw-data-filter-tags">{filters.filter(([value]) => fileTypes.includes(value)).map(([value, label]) => <button aria-label={`Remove ${label} filter`} className="cw-data-filter-tag" key={value} onClick={() => setFileTypes((current) => current.filter((type) => type !== value))} type="button">{label}<DataIcon name="close" /></button>)}</div><DataMenu label="Filters" icon="filter" active={fileTypes.length > 0} badge={fileTypes.length} keepOpenOnSelect><div className="cw-data-menu-panel__label">File type</div>{filters.map(([value, label], index) => <SandMenuItem index={index} selected={fileTypes.includes(value)} role="menuitemcheckbox" key={value} onSelect={() => setFileTypes((current) => current.includes(value) ? current.filter((type) => type !== value) : [...current, value])}><DataIcon name={value === "images" ? "image" : "file"} /><span>{label}</span><span className="cw-data-menu-check" aria-hidden="true">{fileTypes.includes(value) ? "✓" : ""}</span></SandMenuItem>)}</DataMenu><ThemeTabs className="cw-data-view-toggle" density="compact" role="group" aria-label="View"><ThemeTab aria-label="Grid view" role="button" aria-pressed={view === "grid"} className="cw-data-icon-button" onClick={() => setView("grid")} type="button"><DataIcon name="grid" /></ThemeTab><ThemeTab aria-label="List view" role="button" aria-pressed={view === "list"} className="cw-data-icon-button" onClick={() => setView("list")} type="button"><DataIcon name="list" /></ThemeTab></ThemeTabs></>}
    actions={onNewChat == null ? undefined : <button className="cw-data-button cw-data-button--primary" onClick={onNewChat} type="button"><DataIcon name="plus" />Create</button>}
    >
      {snapshot.status === "failed" && files.length > 0 ? <div className="cw-data-notice" role="status">Couldn’t refresh files. <button onClick={() => void provider?.setQuery(query)} type="button">Retry</button></div> : null}
      {files.length === 0 ? loading ? <DataLoading label="Loading files…" /> : snapshot.status === "failed" ? <EmptyState icon="books" title="Couldn’t load files" action={<button className="cw-data-button" onClick={() => void provider?.setQuery(query)} type="button">Try again</button>}>Your files are still available in their chats. Try loading them again.</EmptyState> : <EmptyState icon={filter === "images" ? "image" : "books"} title={query || fileTypes.length > 0 ? "No results found" : filter === "images" ? "No images yet" : filter === "all" ? "Nothing here yet" : "No files yet"} action={query || fileTypes.length > 0 ? <button className="cw-data-button" onClick={() => { setQuery(""); setFileTypes([]); }} type="button" aria-label="Clear filters">Clear filters</button> : onNewChat == null ? undefined : <button className="cw-data-button" onClick={onNewChat} type="button"><DataIcon name="plus" />New chat</button>}>{snapshot.status === "unavailable" ? "Files in your chats are available from their conversation." : query || fileTypes.length > 0 ? "Try searching for something else" : filter === "images" ? "Create an image in a chat to get started" : "Files shared or created in your chats appear here"}</EmptyState> : <div aria-busy={loading || undefined} className={`cw-space-files cw-space-files--${view}`}>
        {view === "list" ? <div className="cw-space-list-heading"><span>Name</span><span>Chat</span><span>Updated</span></div> : null}
        {files.map((file) => <button className="cw-space-file" key={`${file.agentId}:${file.entryId}`} onFocus={() => inspectFile(file)} onClick={() => onOpenFile(file)} type="button" title={`Open ${file.fileName} in ${names.get(file.agentId) ?? "chat"}`}>
          <span className="cw-space-file__preview" data-kind={file.kind}><DataIcon name={file.kind === "image" ? "image" : "file"} /><span>{file.ext.replace(/^\./, "").toUpperCase() || file.kind.toUpperCase()}</span></span>
          <span className="cw-space-file__name">{file.fileName}</span><span className="cw-space-file__chat">{names.get(file.agentId) ?? "Chat"}</span><span className="cw-space-file__date">{dateLabel(file.timestampMs)}</span>
        </button>)}
      </div>}
  </BrowseSurface></main>;
}

export interface ScheduledPageProps {
  readonly sidebarContainer?: HTMLElement | null;
  readonly provider: CommandPaletteRoutineProvider | null;
  readonly controller: RoutinesController;
  readonly agents: readonly WorkspaceDataAgent[];
  readonly accountKey?: string | null;
  readonly timeZone?: DesktopTimeZoneState;
  readonly reconnectKey?: string | number;
  readonly backgroundMonitoringProvider?: BackgroundMonitoringProvider | null;
  readonly cloudClient?: CloudRoutineClient | null;
  onOpenAgent(agentId: string): void;
}

interface ScheduledRow extends CommandPaletteRoutine { readonly detail?: RoutineAutomation }
function scheduledRowInsight(row: ScheduledRow, controller: RoutinesController) {
  const lastRun = [...(row.detail?.runs ?? [])].sort((a, b) => b.startedAt - a.startedAt)[0];
  const running = controller.runPending(row.agentId, row.automation.id) || row.detail?.runs.some(run => run.status === "running") === true;
  const expiresAt = row.detail?.cloud ? Date.parse(row.detail.cloud.expiresAt) : NaN;
  const expired = Number.isFinite(expiresAt) && expiresAt <= Date.now();
  const mutationError = controller.mutationError(row.agentId, row.automation.id);
  const detailSnapshot = controller.snapshot(row.agentId);
  const listenerUnavailable = row.detail?.isEnabled === true && (row.detail.localTriggerStatus === "partial" || row.detail.localTriggerStatus === "unavailable");
  const issue = mutationError != null ? errorText(mutationError)
    : expired ? "This task’s consent has expired. Review its settings before expecting another run."
      : listenerUnavailable ? row.detail?.localTriggerDetail || "A task listener is unavailable. Review its trigger."
        : lastRun?.status === "error" ? lastRun.detail || "The latest reported run failed. Review its history."
          : detailSnapshot.status === "failed" ? "Task details couldn’t load: " + errorText(detailSnapshot.error)
            : null;
  return { row, lastRun, running, issue, expiresAt, status: running ? "Running" : row.detail?.isEnabled === false ? "Paused" : row.detail?.isEnabled === true ? "Active" : "Details not loaded" };
}
const SCHEDULER_NOTE = "With background monitoring enabled, schedules and email/calendar listeners keep working while the app is closed. The computer must be awake and signed in, with the required runtime and network available. Actions that need approval wait for you to review them in the app. Useful responses appear in the selected chat.";

type SimpleScheduleMode = "daily" | "weekdays" | "weekly" | "monthly" | "hourly";

function ScheduleTriggerFields({ trigger, pending, onChange, onEditingChange }: { trigger: RoutineTrigger; pending: boolean; onChange(trigger: RoutineTrigger): void; onEditingChange(editing: boolean): void }) {
  const [custom, setCustom] = useState(false);
  const cron = trigger.type === "cron" && typeof trigger.schedule === "string" ? trigger.schedule : null;
  const spec = cron == null ? null : parseSchedule(cron);
  const mode = custom || spec == null || spec.mode === "advanced" || spec.mode === "interval" ? "custom" : spec.mode;
  const time = spec != null && "time" in spec && "hour" in spec.time ? spec.time : { hour: 9, minute: 0 };
  const commit = (next: ScheduleSpec) => {
    const prefix = cron?.match(/^(?:CRON_TZ|TZ)=\S+\s+/)?.[0] ?? "";
    onChange({ ...trigger, type: "cron", schedule: prefix + serializeSchedule(next) });
  };
  const changeMode = (next: SimpleScheduleMode) => {
    setCustom(false);
    if (next === "hourly") commit({ mode: next, minute: time.minute });
    else if (next === "weekly") commit({ mode: next, dayOfWeek: spec?.mode === "weekly" ? spec.dayOfWeek : 1, time });
    else if (next === "monthly") commit({ mode: next, dayOfMonth: spec?.mode === "monthly" ? spec.dayOfMonth : 1, time });
    else commit({ mode: next, time });
  };
  const source = custom ? "custom" : cron != null ? "schedule" : trigger.type === "email" || trigger.type === "calendar" ? trigger.type : "custom";
  const sourceField = <label className="cw-schedule-setting"><span>Trigger</span><SandSelect ariaLabel="Task trigger" disabled={pending} value={source} onValueChange={(next) => {
    setCustom(next === "custom");
    if (next === "schedule") onChange({ type: "cron", schedule: cron ?? "0 9 * * 1-5" });
    if (next === "email") onChange({ type: "email", provider: "gmail", account: "*", kind: "new" });
    if (next === "calendar") onChange({ type: "calendar", provider: "praxa", account: "*", calendarId: "*", kind: "upcoming", minutesBefore: 15 });
  }} options={[{ value: "schedule", label: "Schedule" }, { value: "email", label: "Email" }, { value: "calendar", label: "Calendar" }, { value: "custom", label: "Multiple or advanced" }]} /></label>;
  // Compound and connector triggers keep their existing editor and serialized shape.
  if (cron == null) return <div className="cw-schedule-settings">{sourceField}<div className="cw-schedule-custom"><RoutineTriggerDraftEditor trigger={trigger} pending={pending} onEditingChange={onEditingChange} onCommit={(next) => { if (next != null && typeof next === "object" && !Array.isArray(next)) onChange(next as RoutineTrigger); }} /></div></div>;
  return <div className="cw-schedule-settings">
    {sourceField}
    <label className="cw-schedule-setting"><span>Frequency</span><SandSelect ariaLabel="Frequency" disabled={pending} value={mode} onValueChange={(next) => next === "custom" ? setCustom(true) : changeMode(next as SimpleScheduleMode)} options={[{ value: "daily", label: "Daily" }, { value: "weekdays", label: "Weekdays" }, { value: "weekly", label: "Weekly" }, { value: "monthly", label: "Monthly" }, { value: "hourly", label: "Hourly" }, { value: "custom", label: "Custom" }]} /></label>
    {mode === "custom" ? <div className="cw-schedule-custom"><RoutineTriggerDraftEditor trigger={trigger} pending={pending} onEditingChange={onEditingChange} onCommit={(next) => { if (next != null && typeof next === "object" && !Array.isArray(next)) onChange(next as RoutineTrigger); }} /></div> : <>
      {spec?.mode === "weekly" ? <label className="cw-schedule-setting"><span>Day</span><SandSelect ariaLabel="Day" disabled={pending} value={spec.dayOfWeek} onValueChange={(dayOfWeek) => commit({ ...spec, dayOfWeek })} options={["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((day, index) => ({ value: index, label: day }))} /></label> : null}
      {spec?.mode === "monthly" ? <label className="cw-schedule-setting"><span>Day of month</span><SandSelect ariaLabel="Day of month" disabled={pending} value={spec.dayOfMonth} onValueChange={(dayOfMonth) => commit({ ...spec, dayOfMonth })} options={Array.from({ length: 31 }, (_, index) => ({ value: index + 1, label: index + 1 }))} /></label> : null}
      {spec?.mode === "hourly" ? <label className="cw-schedule-setting"><span>Minute</span><input aria-label="Minute of the hour" disabled={pending} min={0} max={59} type="number" value={spec.minute} onChange={(event) => { const minute = event.currentTarget.valueAsNumber; if (Number.isInteger(minute) && minute >= 0 && minute <= 59) commit({ ...spec, minute }); }} /></label> : <label className="cw-schedule-setting"><span>Time</span><input aria-label="Time" disabled={pending} type="time" value={`${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`} onChange={(event) => { const [hour, minute] = event.currentTarget.value.split(":").map(Number); if (spec == null || !Number.isInteger(hour) || !Number.isInteger(minute) || !("time" in spec) || spec.mode === "advanced") return; commit({ ...spec, time: { hour, minute } }); }} /></label>}
    </>}
  </div>;
}

function ScheduledTaskDialog({ controller, agents, ownerId, automation, cloudClient, onClose, onSaved }: { controller: RoutinesController; agents: readonly WorkspaceDataAgent[]; ownerId?: string; automation?: RoutineAutomation; cloudClient?: CloudRoutineClient | null; onClose(): void; onSaved(): void }) {
  const [agentId, setAgentId] = useState(ownerId ?? agents[0]?.id ?? "");
  const [name, setName] = useState(automation?.name ?? "");
  const [prompt, setPrompt] = useState(automation?.prompt ?? "");
  const [trigger, setTrigger] = useState<RoutineTrigger>(automation?.trigger ?? { type: "cron", schedule: "0 9 * * 1-5" });
  const [triggerEditing, setTriggerEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cloud, setCloud] = useState<CloudRoutineFields | undefined>(automation?.cloud);
  const [cloudReady, setCloudReady] = useState(false);
  const [intentId] = useState(() => crypto.randomUUID());
  const owner = agents.find((agent) => agent.id === agentId);
  const valid = !triggerEditing && name.trim().length > 0 && prompt.trim().length > 0 && owner != null && (cloudClient ? cloudReady && cloud != null : routineTriggerToForms(trigger) != null);
  return <DataDialog title={automation == null ? "Schedule a task" : "Edit task"} variant="schedule" busy={pending} onClose={onClose}><form className="cw-data-form cw-schedule-form" onSubmit={(event) => {
    event.preventDefault();
    if (!valid || pending) return;
    setPending(true); setError(null);
    const spec = { name: name.trim(), prompt: prompt.trim(), trigger, isEnabled: automation?.isEnabled ?? true,
      ...(cloudClient && cloud ? { cloud: { ...cloud, intentId } } : {}) };
    void (async () => {
      if (automation == null) {
        if (await controller.create(agentId, spec) == null) throw controller.mutationError(agentId, "create") ?? new Error("The scheduled task wasn’t created. Try again.");
      } else {
        const result = await controller.update(agentId, automation.id, spec);
        const mutationError = controller.mutationError(agentId, automation.id);
        if (mutationError != null) throw mutationError;
        if (!Array.isArray(result)) throw new Error("Couldn’t confirm the scheduled task change. Try again.");
      }
      onSaved();
    })().catch((cause) => setError(errorText(cause))).finally(() => setPending(false));
  }}>
    <input aria-label="Name" maxLength={cloudClient ? 300 : 250} placeholder="Task name" required value={name} onChange={(event) => setName(event.currentTarget.value)} disabled={pending} />
    <textarea aria-label="Instructions" className="cw-schedule-instructions" maxLength={cloudClient ? 8000 : 20000} placeholder="Instructions…" required rows={4} value={prompt} onChange={(event) => setPrompt(event.currentTarget.value)} disabled={pending} />
    {cloudClient ? <PraxaRoutineFields client={cloudClient} agentId={agentId} saved={automation?.cloud} trigger={trigger} cloud={cloud} pending={pending} onTrigger={setTrigger} onCloud={setCloud} onReady={setCloudReady} /> : <ScheduleTriggerFields trigger={trigger} pending={pending} onChange={setTrigger} onEditingChange={setTriggerEditing} />}
    <label className="cw-schedule-setting cw-schedule-owner"><span>Chat</span><span className="cw-schedule-owner__selection">{owner == null ? null : <WorkspaceAgentAvatar agent={owner} />}<SandSelect ariaLabel="Chat" value={agentId} onValueChange={setAgentId} disabled={pending || automation != null} options={agents.map((agent) => ({ value: agent.id, label: agent.name }))} /></span></label>
    <p className="cw-data-help">{cloudClient ? CLOUD_SCHEDULER_NOTE : SCHEDULER_NOTE}</p>
    {error == null ? null : <p className="cw-data-error" role="alert">{error}</p>}
    <footer className="cw-data-dialog__footer">{automation == null ? <button className="cw-data-button" disabled={pending} onClick={onClose} type="button">Cancel</button> : null}<button className="cw-data-button cw-data-button--primary" disabled={!valid || pending} type="submit">{pending ? automation == null ? "Creating…" : "Saving…" : automation == null ? "Create" : "Save"}</button></footer>
  </form></DataDialog>;
}

export function ScheduledPage({ provider, controller, agents, accountKey, timeZone, reconnectKey, backgroundMonitoringProvider, cloudClient, onOpenAgent, sidebarContainer }: ScheduledPageProps) {
  const snapshot = useSyncExternalStore(provider?.subscribe ?? emptySubscribe, provider?.getSnapshot ?? emptyRoutinesSnapshot, provider?.getSnapshot ?? emptyRoutinesSnapshot);
  const [, rerender] = useState(0);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "paused">("active");
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<{ agentId: string; automationId: string } | null>(null);
  const [history, setHistory] = useState<{ agentId: string; automationId: string } | null>(null);
  const [inspected, setInspected] = useState<{ provider: CommandPaletteRoutineProvider | null; controller: RoutinesController; accountKey: string | null | undefined; agentId: string; automationId: string } | null>(null);
  const [deleting, setDeleting] = useState<ScheduledRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rowId = useId();
  const eligibleAgents = agents.filter((agent) => !agent.isGroup);
  const names = useMemo(() => new Map(agents.map((agent) => [agent.id, agent.name])), [agents]);
  const ownerKey = [...new Set(snapshot.value.map((row) => row.agentId))].sort().join("\n");
  useEffect(() => controller.subscribe(() => rerender((value) => value + 1)), [controller]);
  useEffect(() => { void provider?.refresh(); }, [provider, reconnectKey]);
  useEffect(() => {
    for (const agentId of ownerKey.split("\n").filter(Boolean)) void controller.refresh(agentId).catch(() => {});
  }, [controller, ownerKey, reconnectKey]);
  const rows: ScheduledRow[] = snapshot.value.map((row) => {
    const detail = controller.snapshot(row.agentId).value.find((item) => item.id === row.automation.id);
    return { ...row, ...(detail == null ? {} : { detail }) };
  });
  const filtered = rows.filter((row) => {
    if (status === "active" && row.detail?.isEnabled === false || status === "paused" && row.detail?.isEnabled !== false) return false;
    return `${row.detail?.name ?? row.automation.name} ${row.detail?.prompt ?? ""} ${names.get(row.agentId) ?? ""}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  });
  const mutate = async (operation: () => Promise<unknown>, agentId: string, automationId: string, requireAcknowledgement = false): Promise<boolean> => {
    setError(null);
    try {
      const result = await operation();
      const mutationError = controller.mutationError(agentId, automationId);
      if (requireAcknowledgement && mutationError != null) throw mutationError;
      if (requireAcknowledgement && !Array.isArray(result)) throw new Error("Couldn’t confirm the scheduled task change. Try again.");
      await provider?.refresh();
      return true;
    } catch (cause) { setError(errorText(cause)); return false; }
  };
  const detailController = useMemo<RoutinesController>(() => ({
    ...controller,
    async runNow(agentId, automationId) {
      setError(null);
      try { await controller.runNow(agentId, automationId); }
      catch (cause) { setError(errorText(cause)); throw cause; }
    }
  }), [controller]);
  const selectedDetail = selected == null ? undefined : controller.snapshot(selected.agentId).value.find((item) => item.id === selected.automationId);
  const closeDetails = () => { setHistory(null); void provider?.refresh(); };
  const inspectRow = (row: ScheduledRow) => setInspected({ provider, controller, accountKey, agentId: row.agentId, automationId: row.automation.id });
  const focusTarget = selected ?? history ?? (inspected != null && inspected.provider === provider && inspected.controller === controller && inspected.accountKey === accountKey ? inspected : null);
  const selectedContextRow = rows.find(row => row.agentId === focusTarget?.agentId && row.automation.id === focusTarget?.automationId);
  const contextRow = selectedContextRow ?? filtered[0];
  const contextDetail = contextRow == null ? null : scheduledRowInsight(contextRow, controller);
  const rowInsights = filtered.map(row => scheduledRowInsight(row, controller));
  const attentionRows = rowInsights.filter(item => item.issue != null).slice(0, 4);
  const enabledSchedules = rowInsights.filter(item => item.row.detail?.isEnabled === true).slice(0, 4);
  const recentRuns = filtered.flatMap(row => (row.detail?.runs ?? []).map(run => ({ row, run }))).sort((a, b) => b.run.startedAt - a.run.startedAt).slice(0, 5);
  return <main className="cw-data-page cw-scheduled-page" aria-label="Scheduled">
    <PageInsights pageId="scheduled" title="Task details & activity" subtitle="Saved schedules and reported runs for this view." status={snapshot.status === "loading" ? "loading" : error != null || snapshot.status === "failed" || snapshot.status === "unavailable" ? "error" : "ready"} error={error ?? (snapshot.status === "failed" ? snapshot.error : snapshot.status === "unavailable" ? "Scheduled tasks are unavailable for this connection." : undefined)} actions={snapshot.status === "failed" || snapshot.status === "cancelled" ? <button type="button" disabled={provider == null} onClick={() => void provider?.refresh()}>Refresh tasks</button> : undefined}>
      <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Tasks in view</h3><div className="cw-page-insights__stats"><div className="cw-page-insights__stat"><span className="cw-page-insights__stat-value">{filtered.length}</span><span className="cw-page-insights__stat-label">Loaded tasks</span></div><div className="cw-page-insights__stat"><span className="cw-page-insights__stat-value">{rowInsights.filter(item => item.running).length}</span><span className="cw-page-insights__stat-label">Running</span></div><div className="cw-page-insights__stat"><span className="cw-page-insights__stat-value">{rowInsights.filter(item => item.row.detail?.isEnabled === true).length}</span><span className="cw-page-insights__stat-label">Active</span></div><div className="cw-page-insights__stat"><span className="cw-page-insights__stat-value">{rowInsights.filter(item => item.row.detail?.isEnabled === false).length}</span><span className="cw-page-insights__stat-label">Paused</span></div></div>
        {snapshot.status === "loading" && filtered.length > 0 || snapshot.status === "failed" && filtered.length > 0 || snapshot.status === "cancelled" ? <p className="cw-page-insights__notes">{snapshot.status === "loading" ? "Refreshing. These are the previously loaded tasks." : snapshot.status === "failed" ? "Showing previously loaded tasks while the refresh is unavailable." : "Refresh was canceled. These are the last loaded tasks."}</p> : null}
        {rowInsights.some(item => item.row.detail == null) ? <p className="cw-page-insights__caption">Some task details have not loaded; their enabled state and run results are not yet reported.</p> : null}
        {filtered.length === 0 && snapshot.status !== "loading" ? <p className="cw-page-insights__empty">{snapshot.status === "failed" ? "Retry the task provider to load schedules and reported history." : snapshot.status === "unavailable" ? "Reconnect to load this account’s scheduled work." : rows.length > 0 ? "No tasks match this filter." : "Create a task to keep its saved schedule and reported history together."}</p> : null}
        {query || status !== "all" && rows.length > 0 ? <div className="cw-page-insights__actions"><button type="button" onClick={() => { setQuery(""); setStatus("all"); }}>Show all tasks</button></div> : null}
        {rows.length === 0 && eligibleAgents.length > 0 && (snapshot.status === "ready" || snapshot.status === "empty") ? <div className="cw-page-insights__actions"><button type="button" onClick={() => setCreating(true)}>Schedule a task</button></div> : null}
      </section>
      {contextDetail == null ? null : <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">{selectedContextRow ? "Selected task" : "Task details"}</h3><div className="cw-page-insights__row"><strong className="cw-page-insights__row-title">{contextDetail.row.detail?.name ?? contextDetail.row.automation.name}</strong><span className="cw-page-insights__row-detail">{contextDetail.status} · {names.get(contextDetail.row.agentId) ?? "Chat"}</span></div>
        <p className="cw-page-insights__caption">{contextDetail.row.detail?.triggerDescription ?? contextDetail.row.automation.triggerDescription}</p>
        {contextDetail.row.detail?.cloud ? <p className="cw-page-insights__caption">Time zone: {contextDetail.row.detail.cloud.timezone}{Number.isFinite(contextDetail.expiresAt) ? " · Consent expires " + detailDate(contextDetail.expiresAt) + " (local time)" : ""}</p> : null}
        <p className="cw-page-insights__caption">{contextDetail.lastRun ? "Latest reported run: " + (contextDetail.lastRun.status === "ok" ? "Completed" : contextDetail.lastRun.status === "error" ? "Failed" : "Running") + " · " + detailDate(contextDetail.lastRun.startedAt) : contextDetail.row.automation.lastRunAt != null ? "Last reported run: " + detailDate(contextDetail.row.automation.lastRunAt) + ". Its result is not loaded." : contextDetail.row.detail == null ? "No run history is loaded." : "No reported runs yet."}</p>
        {contextDetail.row.detail?.prompt ? <details className="cw-page-insights__notes"><summary>Saved task instructions</summary><p>{contextDetail.row.detail.prompt}</p></details> : null}
        {contextDetail.issue ? <p className="cw-page-insights__error">{contextDetail.issue}</p> : null}
        {contextDetail.row.detail == null ? <div className="cw-page-insights__actions"><button type="button" onClick={() => void controller.refresh(contextDetail.row.agentId).catch(cause => setError(errorText(cause)))}>Load task details</button></div> : null}
        <div className="cw-page-insights__actions"><button type="button" disabled={controller.pending(contextDetail.row.agentId, contextDetail.row.automation.id)} onClick={() => setSelected({ agentId: contextDetail.row.agentId, automationId: contextDetail.row.automation.id })}>Review settings</button><button type="button" onClick={() => setHistory({ agentId: contextDetail.row.agentId, automationId: contextDetail.row.automation.id })}>Run history</button><button type="button" onClick={() => onOpenAgent(contextDetail.row.agentId)}>Open task chat</button></div>
      </section>}
      {attentionRows.length === 0 ? null : <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Needs attention</h3><div className="cw-page-insights__list">{attentionRows.map(item => <button type="button" className="cw-page-insights__row" key={JSON.stringify([item.row.agentId, item.row.automation.id])} onClick={() => setHistory({ agentId: item.row.agentId, automationId: item.row.automation.id })}><span className="cw-page-insights__row-title">{item.row.detail?.name ?? item.row.automation.name}</span><span className="cw-page-insights__row-detail">{item.issue}</span></button>)}</div><p className="cw-page-insights__notes">Review the reported result or trigger before running the task again.</p></section>}
      {enabledSchedules.length === 0 ? null : <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Enabled schedules</h3><div className="cw-page-insights__list">{enabledSchedules.map(item => <button type="button" className="cw-page-insights__row" key={JSON.stringify([item.row.agentId, item.row.automation.id])} onClick={() => setSelected({ agentId: item.row.agentId, automationId: item.row.automation.id })}><span className="cw-page-insights__row-title">{item.row.detail?.name ?? item.row.automation.name}</span><span className="cw-page-insights__row-detail">{item.row.detail?.triggerDescription ?? item.row.automation.triggerDescription}</span></button>)}</div><p className="cw-page-insights__notes">Exact next-run times are not reported by this task provider.</p></section>}
      {recentRuns.length === 0 ? null : <section className="cw-page-insights__section"><h3 className="cw-page-insights__heading">Recent reported runs</h3><div className="cw-page-insights__list">{recentRuns.map(({ row, run }) => <button type="button" className="cw-page-insights__row" key={JSON.stringify([row.agentId, row.automation.id, run.id])} onClick={() => setHistory({ agentId: row.agentId, automationId: row.automation.id })}><span className="cw-page-insights__row-title">{row.detail?.name ?? row.automation.name}</span><span className="cw-page-insights__row-detail">{run.status === "ok" ? "Completed" : run.status === "error" ? "Failed" : "Running"} · {detailDate(run.startedAt)}</span>{run.detail ? <span className="cw-page-insights__row-detail">{run.detail}</span> : null}</button>)}</div></section>}
    </PageInsights>
    {sidebarContainer == null ? null : createPortal(<div className="cw-data-sidebar"><nav className="cw-data-sidebar__nav" aria-label="Scheduled"><button aria-haspopup="dialog" disabled={eligibleAgents.length === 0} onClick={() => setCreating(true)} type="button"><DataIcon name="plus" /><span>Create</span></button></nav><section className="cw-data-sidebar__section"><h2>{status === "paused" ? "Paused" : status === "active" ? "Active" : "All tasks"}</h2>{filtered.length === 0 ? <p>{query ? "No matching tasks" : "No scheduled tasks"}</p> : filtered.map((row) => {
      const title = row.detail?.name ?? row.automation.name;
      return <button aria-current={selected?.agentId === row.agentId && selected.automationId === row.automation.id ? "true" : undefined} aria-haspopup="dialog" aria-label={`Edit ${title}`} title={title} key={`${row.agentId}:${row.automation.id}`} onClick={() => setSelected({ agentId: row.agentId, automationId: row.automation.id })} type="button"><DataIcon name="calendar" /><span>{title}</span></button>;
    })}</section></div>, sidebarContainer)}
    <div className={`cw-scheduled-layout${history == null ? "" : " cw-scheduled-layout--detail"}`}>
      <BrowseSurface title="Scheduled" search={{ label: "Search scheduled tasks", placeholder: "Search by name", value: query, onChange: setQuery }}
        controls={<DataMenu label="Filter scheduled tasks" icon={status === "all" ? "filter" : "filterActive"} active={status !== "all"}>{(["all", "active", "paused"] as const).map((value, index) => <SandMenuItem index={index} selected={status === value} role="menuitemradio" key={value} onSelect={() => setStatus(value)}><span>{value[0].toUpperCase() + value.slice(1)}</span><span className="cw-data-menu-check" aria-hidden="true">{status === value ? "✓" : ""}</span></SandMenuItem>)}</DataMenu>}
        actions={<button className="cw-data-button cw-data-button--primary" aria-haspopup="dialog" disabled={eligibleAgents.length === 0} onClick={() => setCreating(true)} type="button"><DataIcon name="plus" />Create</button>}>
        <BackgroundMonitoringControl provider={backgroundMonitoringProvider} accountKey={accountKey} reconnectKey={reconnectKey} />
        {snapshot.status === "failed" && filtered.length > 0 ? <div className="cw-data-notice" role="status">Couldn’t refresh scheduled tasks. <button onClick={() => void provider?.refresh()} type="button">Retry</button></div> : null}
        {error == null ? null : <div className="cw-data-notice cw-data-error" role="alert">{error}<button onClick={() => setError(null)} type="button">Dismiss</button></div>}
        {filtered.length === 0 ? snapshot.status === "loading" ? <DataLoading label="Loading scheduled tasks…" /> : snapshot.status === "failed" ? <EmptyState icon="calendar" title="Couldn’t load scheduled tasks" action={<button className="cw-data-button" onClick={() => void provider?.refresh()} type="button">Try again</button>}>Try loading your scheduled tasks again.</EmptyState> : <EmptyState icon="calendar" title={query ? "No matching tasks" : status === "paused" ? "No paused tasks" : "No scheduled tasks yet"} action={query || rows.length > 0 ? <button className="cw-data-button" onClick={() => { setQuery(""); setStatus("all"); }} type="button">Clear filters</button> : eligibleAgents.length === 0 ? undefined : <button className="cw-data-button" onClick={() => setCreating(true)} type="button"><DataIcon name="plus" />Schedule a task</button>}>{query ? "Try a different name or clear your filters." : eligibleAgents.length === 0 ? "Create a chat first, then schedule a task to run in it." : status === "paused" ? "Tasks you pause will appear here." : "Set up a recurring task and find its results in your chat."}</EmptyState> : <section className="cw-scheduled-list" aria-label="Scheduled tasks" aria-busy={snapshot.status === "loading" || undefined}>
          {filtered.map((row) => {
            const title = row.detail?.name ?? row.automation.name;
            const enabled = row.detail?.isEnabled;
            const pending = controller.pending(row.agentId, row.automation.id);
            const running = controller.runPending(row.agentId, row.automation.id) || row.detail?.runs.some((run) => run.status === "running") === true;
            const mutationError = controller.mutationError(row.agentId, row.automation.id);
            const listenerStatus = enabled === false ? undefined : row.detail?.localTriggerStatus;
            const listenerText = listenerStatus == null ? null : ({ ready: "Listening", baselined: "Listening for new events", partial: "Some listeners unavailable", unavailable: "Listener unavailable" } as const)[listenerStatus];
            const select = () => setSelected({ agentId: row.agentId, automationId: row.automation.id });
            const detailId = `${rowId}-${encodeURIComponent(row.agentId)}-${encodeURIComponent(row.automation.id)}`;
            return <div className="cw-scheduled-row" onFocusCapture={() => inspectRow(row)} data-selected={selected?.agentId === row.agentId && selected.automationId === row.automation.id || undefined} key={`${row.agentId}:${row.automation.id}`}>
              <button aria-label={`${enabled === false ? "Resume" : "Pause"} ${title}`} title={enabled === false ? "Resume" : "Pause"} className="cw-data-icon-button cw-scheduled-status" disabled={pending || enabled == null} onClick={() => void mutate(() => controller.setEnabled(row.agentId, row.automation.id, !enabled), row.agentId, row.automation.id, true)} type="button"><DataIcon name={enabled === false ? "play" : "pause"} /></button>
              <button className="cw-scheduled-row__main" onClick={select} type="button" aria-haspopup="dialog" aria-label={`Edit ${title}`} aria-describedby={`${detailId}-chat ${detailId}-schedule ${detailId}-status${listenerText == null ? "" : ` ${detailId}-listener`}`}><span className="cw-scheduled-row__title"><span title={title}>{title}</span><small id={`${detailId}-chat`}>{names.get(row.agentId) ?? "Chat"}</small></span><span id={`${detailId}-schedule`} className="cw-scheduled-row__schedule" title={row.automation.triggerDescription}>{row.automation.triggerDescription}</span>{listenerText == null ? null : <span id={`${detailId}-listener`} className="cw-scheduled-row__status" aria-label="Listener status" title={row.detail?.localTriggerDetail}>{row.detail?.localTriggerDetail || listenerText}</span>}<span id={`${detailId}-status`} className="cw-scheduled-row__status">{running ? "Running…" : enabled === false ? "Paused" : row.automation.lastRunAt ? dateLabel(row.automation.lastRunAt) : ""}</span></button>
              <div className="cw-scheduled-row__actions"><DataMenu label={`Actions for ${title}`}><SandMenuItem index={0} disabled={pending || running} onSelect={() => void mutate(() => controller.runNow(row.agentId, row.automation.id), row.agentId, row.automation.id)}>Run</SandMenuItem><SandMenuItem index={1} onSelect={select}>Edit</SandMenuItem><SandMenuItem index={2} onSelect={() => setHistory({ agentId: row.agentId, automationId: row.automation.id })}>History</SandMenuItem><SandMenuItem index={3} disabled={pending || enabled == null} onSelect={() => void mutate(() => controller.setEnabled(row.agentId, row.automation.id, !enabled), row.agentId, row.automation.id, true)}>{enabled === false ? "Resume" : "Pause"}</SandMenuItem><SandMenuItem index={4} onSelect={() => onOpenAgent(row.agentId)}>Open</SandMenuItem><SandMenuItem index={5} className="cw-data-danger" disabled={pending} onSelect={() => { setError(null); setDeleting(row); }}>Delete</SandMenuItem></DataMenu></div>
              {mutationError == null ? null : <small className="cw-scheduled-row__error" role="alert">{errorText(mutationError)}</small>}
            </div>;
          })}
        </section>}
        <p className="cw-scheduled-note">{cloudClient ? CLOUD_SCHEDULER_NOTE : SCHEDULER_NOTE}</p>
      </BrowseSurface>
      {history == null ? null : <aside className="cw-scheduled-details" aria-label="Scheduled task history">{error == null ? null : <div className="cw-data-notice cw-data-error" role="alert">{error}</div>}<RoutinesInfoPane key={`${history.agentId}:${history.automationId}`} agentId={history.agentId} automationId={history.automationId} controller={detailController} accountKey={accountKey} timeZone={timeZone} reconnectKey={reconnectKey} onBack={closeDetails} onClose={closeDetails} disposeOnUnmount={false} /></aside>}
    </div>
    {creating ? <ScheduledTaskDialog cloudClient={cloudClient} agents={eligibleAgents} controller={controller} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); void provider?.refresh(); }} /> : null}
    {selected == null ? null : selectedDetail == null ? <DataDialog title="Edit task" variant="schedule" onClose={() => setSelected(null)}><div className="cw-data-form"><p>{controller.snapshot(selected.agentId).status === "failed" ? "Couldn’t load this scheduled task." : "Loading scheduled task…"}</p><button className="cw-data-button" onClick={() => void controller.refresh(selected.agentId).catch((cause) => setError(errorText(cause)))} type="button">Retry</button></div></DataDialog> : <ScheduledTaskDialog cloudClient={cloudClient} key={`${selected.agentId}:${selected.automationId}`} agents={agents} ownerId={selected.agentId} automation={selectedDetail} controller={controller} onClose={() => setSelected(null)} onSaved={() => { setSelected(null); void provider?.refresh(); }} />}
    {deleting == null ? null : <DataDialog title={`Delete “${deleting.detail?.name ?? deleting.automation.name}”?`} busy={controller.pending(deleting.agentId, deleting.automation.id)} onClose={() => setDeleting(null)}><div className="cw-data-form"><p>This removes the scheduled task. Its chat is kept.</p>{error == null ? null : <p className="cw-data-error" role="alert">{error}</p>}<footer className="cw-data-dialog__footer"><button className="cw-data-button" disabled={controller.pending(deleting.agentId, deleting.automation.id)} onClick={() => setDeleting(null)} type="button">Cancel</button><button className="cw-data-button cw-data-danger" disabled={controller.pending(deleting.agentId, deleting.automation.id)} onClick={() => {
      const row = deleting;
      void mutate(() => controller.remove(row.agentId, row.automation.id), row.agentId, row.automation.id, true).then((removed) => { if (!removed) return; setDeleting(null); if (selected?.agentId === row.agentId && selected.automationId === row.automation.id) setSelected(null); if (history?.agentId === row.agentId && history.automationId === row.automation.id) setHistory(null); });
    }} type="button">Delete</button></footer></div></DataDialog>}
  </main>;
}

export interface ProjectsPageProps {
  readonly store: SidebarSectionsStateStore;
  readonly agents: readonly WorkspaceDataAgent[];
  readonly createRequestKey?: number;
  onOpenAgent(agentId: string): void;
  onNewChat?(sectionId: string): void;
}

export function ProjectsPage({ store, agents, onOpenAgent, onNewChat, createRequestKey }: ProjectsPageProps) {
  const sections = useSyncExternalStore(store.subscribe, store.get, store.get);
  const writeFailure = useSyncExternalStore(store.subscribe, store.getWriteFailure, store.getWriteFailure);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: "name" | "updated"; descending: boolean }>({ key: "updated", descending: true });
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<{ id: string | null; name: string; agentIds: string[] } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (createRequestKey) { setError(null); setEditing({ id: null, name: "", agentIds: [] }); } }, [createRequestKey]);
  const agentMap = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);
  const projects = (sections ?? []).filter((section) => section.id !== SIDEBAR_SYNTHETIC_SECTION_ID);
  const needle = query.trim().toLocaleLowerCase();
  const updated = (section: (typeof projects)[number]) => section.agentIds.reduce((latest, id) => Math.max(latest, agentMap.get(id)?.updatedAt ?? 0), 0);
  const filtered = projects.filter((section) => section.name.toLocaleLowerCase().includes(needle) || section.agentIds.some((id) => agentMap.get(id)?.name.toLocaleLowerCase().includes(needle))).sort((a, b) => {
    const value = sort.key === "updated" ? updated(a) - updated(b) || a.name.localeCompare(b.name) : a.name.localeCompare(b.name);
    return sort.descending ? -value : value;
  });
  const changeSort = (key: "name" | "updated") => setSort((current) => ({ key, descending: current.key === key ? !current.descending : key === "updated" }));
  const createProject = () => { setError(null); setEditing({ id: null, name: "", agentIds: [] }); };
  const saveProject = () => {
    if (editing == null || !editing.name.trim()) return;
    const current = store.get();
    if (current == null) { setError("Projects are still loading. Try again shortly."); return; }
    if (editing.id == null) {
      const id = store.commands.create(editing.agentIds);
      if (id == null) { setError("The computer is unavailable. Reconnect before creating a project."); return; }
      store.commands.rename(id, editing.name.trim());
      setExpanded((value) => new Set([...value, id]));
    } else {
      if (!current.some((section) => section.id === editing.id)) { setError("This project is no longer available."); return; }
      const claimed = new Set(editing.agentIds);
      store.setSections(current.map((section) => section.id === editing.id
        ? { ...section, name: editing.name.trim(), agentIds: [...editing.agentIds] }
        : { ...section, agentIds: section.agentIds.filter((id) => !claimed.has(id)) }));
    }
    setEditing(null); setError(null);
  };
  return <main className="cw-data-page cw-projects-page" aria-label="Projects"><BrowseSurface title="Projects" expandSearch
    subtitle={projects.length === 0 && sections != null ? "Create a project to keep related chats together" : undefined}
    search={projects.length === 0 ? undefined : { label: "Search projects", placeholder: "Search projects", value: query, onChange: setQuery }}
    actions={projects.length === 0 ? undefined : <button className="cw-data-button cw-data-button--primary" onClick={createProject} type="button"><DataIcon name="plus" />Create</button>}>
      {writeFailure == null ? null : <div className="cw-data-notice" role="status">Couldn’t save your project changes. Reconnect to your computer and try again.</div>}
      {error == null || editing != null ? null : <div className="cw-data-notice cw-data-error" role="alert">{error}</div>}
      {projects.length === 0 && sections != null ? <div className="cw-projects-first"><button className="cw-data-button cw-data-button--primary" onClick={createProject} type="button"><DataIcon name="plus" />Create</button></div> : <div className="cw-project-list">
        <div className="cw-project-list__heading"><button onClick={() => changeSort("name")} type="button">Name{sort.key === "name" ? <DataIcon className={sort.descending ? "" : "cw-data-sort-up"} name="down" /> : null}</button><button onClick={() => changeSort("updated")} type="button">Updated{sort.key === "updated" ? <DataIcon className={sort.descending ? "" : "cw-data-sort-up"} name="down" /> : null}</button><span /></div>
        {sections == null ? <DataLoading label="Loading projects…" /> : filtered.length === 0 ? <EmptyState icon="folder" title="No matching projects" action={<button className="cw-data-button" onClick={() => setQuery("")} type="button">Clear search</button>}>Try a different project or chat name.</EmptyState> : filtered.map((section) => {
          const members = section.agentIds.flatMap((id) => { const agent = agentMap.get(id); return agent == null ? [] : [agent]; }).sort((a, b) => b.updatedAt - a.updatedAt);
          const isOpen = expanded.has(section.id) || Boolean(needle);
          const shownMembers = needle && !section.name.toLocaleLowerCase().includes(needle) ? members.filter((agent) => agent.name.toLocaleLowerCase().includes(needle)) : members;
          return <section className="cw-project" key={section.id}>
            <div className="cw-project-row"><button aria-expanded={isOpen} className="cw-project-row__main" onClick={() => setExpanded((value) => { const next = new Set(value); next.has(section.id) ? next.delete(section.id) : next.add(section.id); return next; })} type="button"><span className="cw-data-row-icon"><DataIcon name="folder" /></span><strong>{section.name}</strong><DataIcon className={`cw-project-chevron${isOpen ? " cw-project-chevron--open" : ""}`} name="chevron" /></button><span className="cw-project-row__updated">{dateLabel(updated(section))}</span><div className="cw-project-row__actions">{onNewChat == null ? null : <button className="cw-data-icon-button" aria-label={`New chat in ${section.name}`} title="New chat" onClick={() => onNewChat(section.id)} type="button"><DataIcon name="plus" /></button>}<DataMenu label={`Actions for ${section.name}`}>{onNewChat == null ? null : <SandMenuItem index={0} onSelect={() => onNewChat(section.id)}>Chat</SandMenuItem>}<SandMenuItem index={1} onSelect={() => { setError(null); setEditing({ id: section.id, name: section.name, agentIds: [...section.agentIds] }); }}>Settings</SandMenuItem><SandMenuItem index={2} className="cw-data-danger" onSelect={() => setDeleting({ id: section.id, name: section.name })}>Remove</SandMenuItem></DataMenu></div></div>
            {!isOpen ? null : <div aria-label={`Chats in ${section.name}`} className="cw-project-chats">{shownMembers.length === 0 ? <p>No chats</p> : shownMembers.map((agent) => <button key={agent.id} onClick={() => onOpenAgent(agent.id)} title={agent.description ?? undefined} type="button"><WorkspaceAgentAvatar agent={agent} /><span className="cw-project-chat__content"><strong>{agent.name}</strong>{!agent.description ? null : <small>{agent.description}</small>}</span><time>{dateLabel(agent.updatedAt)}</time></button>)}{onNewChat == null ? null : <button className="cw-project-new-chat" onClick={() => onNewChat(section.id)} type="button"><DataIcon name="plus" />Chat</button>}</div>}
          </section>;
        })}
      </div>}
    </BrowseSurface>
    {editing == null ? null : <DataDialog title={editing.id == null ? "Create project" : "Project settings"} variant={editing.id == null ? "project-create" : "project-settings"} onClose={() => { setEditing(null); setError(null); }}><form className="cw-data-form cw-project-form" onSubmit={(event) => { event.preventDefault(); saveProject(); }}>
      <label className="cw-project-name-field">{editing.id == null ? "Project name" : "Name"}<span className="cw-project-name-input"><span className="cw-project-name-input__icon"><DataIcon name="folder" /></span><input aria-label={editing.id == null ? "Project name" : "Name"} maxLength={editing.id == null ? 50 : Math.max(50, editing.name.length)} placeholder={editing.id == null ? "Copenhagen Trip" : "Name this project"} required value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.currentTarget.value })} /></span></label>
      {editing.id == null ? <aside className="cw-project-create-help"><DataIcon name="books" /><p>Projects keep related chats in one place. Use them for ongoing work, or just to keep things tidy.</p></aside> : null}
      <details className="cw-project-membership" open={editing.id == null ? undefined : true}><summary>{editing.id == null ? "Add chats" : "Chats"}<DataIcon name="down" /></summary><fieldset className="cw-project-chat-picker"><legend className="cw-data-visually-hidden">Chats in this project</legend>{agents.length === 0 ? <p>New chats can be added after you create the project.</p> : agents.map((agent) => <label key={agent.id} title={agent.description ?? undefined}><input checked={editing.agentIds.includes(agent.id)} type="checkbox" onChange={(event) => setEditing({ ...editing, agentIds: event.currentTarget.checked ? [...editing.agentIds, agent.id] : editing.agentIds.filter((id) => id !== agent.id) })} /><WorkspaceAgentAvatar agent={agent} /><span className="cw-project-chat__content"><strong>{agent.name}</strong>{!agent.description ? null : <small>{agent.description}</small>}</span></label>)}</fieldset><p className="cw-data-help">Selected chats move into this project.</p></details>
      {error == null ? null : <p className="cw-data-error" role="alert">{error}</p>}
      <footer className="cw-data-dialog__footer"><button className="cw-data-button cw-data-button--primary" disabled={!editing.name.trim()} type="submit" aria-label={editing.id == null ? "Create project" : "Save project"}>{editing.id == null ? "Create" : "Save"}</button></footer>
    </form></DataDialog>}
    {deleting == null ? null : <DataDialog title={`Remove “${deleting.name}”?`} onClose={() => setDeleting(null)}><div className="cw-data-form"><p>The project will be removed. Its chats stay available in your chat list.</p><footer className="cw-data-dialog__footer"><button className="cw-data-button" onClick={() => setDeleting(null)} type="button">Cancel</button><button className="cw-data-button cw-data-danger" onClick={() => { store.commands.remove(deleting.id); setDeleting(null); }} type="button" aria-label="Remove project">Remove</button></footer></div></DataDialog>}
  </main>;
}
