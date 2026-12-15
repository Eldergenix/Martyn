import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import { ConnectorLogo } from "./ConnectorLogo";
import { CursorIcon, type CursorIconName } from "./CursorIcon";
import { createSpaceDriveBrowser, type SpaceDriveAccount, type SpaceDriveFile, type SpaceDrivePage, type SpaceDriveQuery, type SpaceDriveSort, type SpaceDriveTab } from "./spaces-drive";
import "./spaces-drive.css";

export interface GoogleDriveSpaceViewProps {
  client: ProductionCoordinatorClient | null;
  accountScope?: string | null;
  agentId?: string | null;
  onConnect(): void;
  onSetup?(): void;
  onOpenExternal(url: string): Promise<void> | void;
}
const TABS: ReadonlyArray<[SpaceDriveTab, string]> = [["recent", "Recent"], ["my-drive", "My Drive"], ["shared", "Shared with me"]];
const KINDS: ReadonlyArray<[NonNullable<SpaceDriveQuery["kind"]>, string]> = [["all", "All file types"], ["folders", "Folders"], ["documents", "Documents"], ["images", "Images"], ["pdf", "PDFs"]];
function driveAccountSetupRequired(cause: unknown): boolean {
  return (cause instanceof Error ? cause.message : String(cause)).includes("space_drive_access_required:");
}
function driveErrorMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  if (driveAccountSetupRequired(cause)) return "Google Drive is connected. Enable this account in agent setup to browse its files.";
  const code = cause != null && typeof cause === "object" && "code" in cause ? String(cause.code).replace(/_/g, "-").toLowerCase() : "";
  if (["capability-unavailable", "method-not-found", "-32601"].includes(code) || /capability[-_]unavailable|method[-_ ]not[-_ ]found|not exposed by the shared Praxa API|Unknown Praxa method/i.test(message)) {
    return "Google Drive browsing is unavailable in this connection. You can open Drive or manage your connection.";
  }
  return message;
}
function fileKind(file: SpaceDriveFile): { icon: CursorIconName; type: string; color: string } {
  if (file.folder) return { icon: "folder", type: "Folder", color: "inherit" };
  if (file.mimeType === "application/pdf") return { icon: "file-text", type: "PDF", color: "#f04438" };
  if (file.mimeType.startsWith("image/")) return { icon: "image", type: "Image", color: "#ec4899" };
  if (file.mimeType.includes("spreadsheet") || file.mimeType.includes("excel")) return { icon: "grid", type: "Spreadsheet", color: "#25b85b" };
  if (file.mimeType.includes("presentation") || file.mimeType.includes("powerpoint")) return { icon: "file", type: "Presentation", color: "#edab35" };
  return { icon: "file-text", type: "Document", color: "#2597ff" };
}
function DriveFileIcon({ file }: { file: SpaceDriveFile }) {
  const kind = fileKind(file);
  return <span className="cw-drive-file-icon" style={{ color: kind.color }}><CursorIcon name={kind.icon} size={19} />{kind.type === "PDF" && <small>PDF</small>}<span className="cw-drive-file-icon__brand"><ConnectorLogo toolkit="googledrive" name="Google Drive" /></span></span>;
}
function fileSize(file: SpaceDriveFile): string {
  if (file.folder || file.size == null) return "—";
  if (file.size < 1024) return `${file.size} B`;
  if (file.size < 1024 ** 2) return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(file.size / 1024)} KB`;
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(file.size / 1024 ** 2)} MB`;
}
function fileActivity(file: SpaceDriveFile, recent: boolean): string {
  const date = recent ? file.viewedAt ?? file.modifiedAt : file.modifiedAt;
  if (!date) return "—";
  const value = new Date(date), now = new Date(), sameDay = value.toDateString() === now.toDateString();
  const label = sameDay ? value.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : value.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(value.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
  return recent ? `${file.viewedAt ? "Opened" : "Modified"} ${label}` : label;
}

/** A scope change immediately unmounts files and aborts requests from the previous account/chat. */
export function GoogleDriveSpaceView(props: GoogleDriveSpaceViewProps) {
  return <DriveBrowser key={`${props.accountScope ?? "signed-out"}\0${props.agentId ?? "no-chat"}`} {...props} />;
}
function DriveBrowser({ client, accountScope, agentId, onConnect, onSetup, onOpenExternal }: GoogleDriveSpaceViewProps) {
  const tabsId = useId(), tabButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const [tab, setTab] = useState<SpaceDriveTab>("recent"), [search, setSearch] = useState(""), [query, setQuery] = useState("");
  const [layout, setLayout] = useState<"list" | "grid">("list"), [kind, setKind] = useState<NonNullable<SpaceDriveQuery["kind"]>>("all");
  const [sort, setSort] = useState<SpaceDriveSort>("recent"), [descending, setDescending] = useState(true);
  const [folders, setFolders] = useState<Array<{ id: string; name: string }>>([]);
  const [accounts, setAccounts] = useState<SpaceDriveAccount[] | null>(null), [selectedAccount, setSelectedAccount] = useState("");
  const [page, setPage] = useState<SpaceDrivePage | null>(null), [loading, setLoading] = useState(false), [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null), [openError, setOpenError] = useState<string | null>(null), [refresh, setRefresh] = useState(0);
  const [setupRequired, setSetupRequired] = useState(false);
  const active = useRef(true), readController = useRef<AbortController | null>(null), queryInput = useRef<HTMLInputElement>(null), readRevision = useRef(0);
  const browser = useMemo(() => client && accountScope && agentId ? createSpaceDriveBrowser({ client, accountScope, agentId, assertCurrent: () => { if (!active.current) throw new Error("The Drive view is no longer active."); } }) : null, [client, accountScope, agentId]);
  const account = accounts?.find(item => item.id === selectedAccount) ?? accounts?.[0];
  const request: SpaceDriveQuery = useMemo(() => ({ tab, search: query, folderId: folders.at(-1)?.id, sort, descending, kind }), [tab, query, folders, sort, descending, kind]);
  useEffect(() => { active.current = true; return () => { active.current = false; readController.current?.abort(); }; }, []);
  useEffect(() => { const timer = setTimeout(() => setQuery(search), 300); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    const controller = new AbortController();
    setAccounts(null); setPage(null); setError(null); setSetupRequired(false); setLoading(!!browser); setSelectedAccount(""); setFolders([]);
    if (browser) void browser.accounts(controller.signal).then(value => { if (!controller.signal.aborted) setAccounts(value); }).catch(cause => { if (!controller.signal.aborted) { setError(driveErrorMessage(cause)); setSetupRequired(driveAccountSetupRequired(cause)); } }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [browser, refresh]);
  useEffect(() => {
    const controller = new AbortController();
    readController.current = controller;
    ++readRevision.current;
    setPage(null); setLoadingMore(false);
    if (browser && account) {
      setLoading(true); setError(null);
      void browser.list(account.id, request, controller.signal).then(value => { if (!controller.signal.aborted) setPage(value); }).catch(cause => { if (!controller.signal.aborted) setError(driveErrorMessage(cause)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }
    return () => controller.abort();
  }, [browser, account?.id, request, accounts]);
  useEffect(() => {
    const focus = () => { if (document.visibilityState === "visible" && (accounts?.length === 0 || setupRequired)) setRefresh(value => value + 1); };
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [accounts, setupRequired]);
  const selectTab = (next: SpaceDriveTab) => { setTab(next); setFolders([]); setSearch(""); setQuery(""); setSort(next === "recent" ? "recent" : "name"); setDescending(next === "recent"); setOpenError(null); };
  const moveTab = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : event.key === "ArrowLeft" ? (index + TABS.length - 1) % TABS.length : event.key === "ArrowRight" ? (index + 1) % TABS.length : undefined;
    if (next == null) return;
    event.preventDefault();
    selectTab(TABS[next][0]);
    tabButtons.current[next]?.focus();
  };
  const sortBy = (next: SpaceDriveSort) => { if (sort === next) setDescending(value => !value); else { setSort(next); setDescending(next !== "name"); } };
  const openUrl = async (url: string) => { setOpenError(null); try { await onOpenExternal(url); } catch (cause) { setOpenError(cause instanceof Error ? cause.message : String(cause)); } };
  const openFile = (file: SpaceDriveFile) => {
    if (file.folder) { setFolders(current => [...current, { id: file.id, name: file.name }]); setSearch(""); setQuery(""); setOpenError(null); }
    else void openUrl(file.url);
  };
  const loadMore = async () => {
    if (!browser || !account || !page?.nextPageToken || loadingMore || loading || !readController.current) return;
    const revision = readRevision.current, signal = readController.current.signal;
    setLoadingMore(true); setError(null);
    try {
      const value = await browser.list(account.id, { ...request, pageToken: page.nextPageToken }, signal);
      if (signal.aborted || readRevision.current !== revision) return;
      setPage(current => ({ ...value, files: [...new Map([...(current?.files ?? []), ...value.files].map(file => [file.id, file])).values()], incomplete: value.incomplete || current?.incomplete === true }));
    } catch (cause) { if (!signal.aborted && readRevision.current === revision) setError(driveErrorMessage(cause)); }
    finally { if (!signal.aborted && readRevision.current === revision) setLoadingMore(false); }
  };
  const recent = tab === "recent" && folders.length === 0, files = page?.files ?? [];
  const unavailable = !client ? "Connect to Praxa to browse Google Drive." : !accountScope ? "Sign in to browse your connected Google Drive." : !agentId ? "Choose a chat to browse its connected Drive account." : null;
  return <section className="cw-drive-view" aria-label="Google Drive" onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") { event.preventDefault(); queryInput.current?.focus(); } }}>
    <header className="cw-drive-header"><h1>Google Drive</h1><label className="cw-drive-search"><CursorIcon name="search" size={15} /><input ref={queryInput} aria-label="Search Google Drive" placeholder="Search" value={search} onChange={event => setSearch(event.target.value)} />{search && <button type="button" aria-label="Clear Drive search" onClick={() => { setSearch(""); setQuery(""); }}><CursorIcon name="x" size={12} /></button>}</label></header>
    <div className="cw-drive-toolbar"><div className="cw-drive-tabs" role="tablist" aria-label="Google Drive location">{TABS.map(([value, label], index) => <button ref={element => { tabButtons.current[index] = element; }} type="button" role="tab" id={`${tabsId}-${value}`} aria-controls={`${tabsId}-panel`} aria-selected={tab === value} tabIndex={tab === value ? 0 : -1} key={value} onClick={() => selectTab(value)} onKeyDown={event => moveTab(event, index)}>{label}</button>)}</div><div className="cw-drive-controls">
      {accounts && accounts.length > 1 && <select className="cw-drive-account" aria-label="Google Drive account" value={account?.id ?? ""} onChange={event => { setSelectedAccount(event.target.value); setFolders([]); }}>{accounts.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}</select>}
      <button type="button" className="cw-drive-icon-button" disabled={loading || !browser} title="Refresh Google Drive" aria-label="Refresh Google Drive" onClick={() => setRefresh(value => value + 1)}><CursorIcon name="refresh" size={15} /></button>
      <details className="cw-drive-filter"><summary className="cw-drive-icon-button" aria-label="Filter Drive files" title="Filter Drive files" data-active={kind !== "all"}><CursorIcon name="filter" size={15} /></summary><div role="group" aria-label="File type">{KINDS.map(([value, label]) => <button type="button" key={value} aria-pressed={kind === value} onClick={event => { setKind(value); event.currentTarget.closest("details")?.removeAttribute("open"); }}>{label}{kind === value && <CursorIcon name="check" size={13} />}</button>)}</div></details>
      <span className="cw-drive-control-divider" /><button type="button" className="cw-drive-icon-button" aria-label="Grid view" aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}><CursorIcon name="grid" size={16} /></button><button type="button" className="cw-drive-icon-button" aria-label="List view" aria-pressed={layout === "list"} onClick={() => setLayout("list")}><CursorIcon name="list" size={16} /></button>
    </div></div>
    <div className="cw-drive-tab-panel" id={`${tabsId}-panel`} role="tabpanel" aria-labelledby={`${tabsId}-${tab}`} tabIndex={0}>
    {folders.length > 0 && <nav className="cw-drive-breadcrumbs" aria-label="Drive folder path"><button type="button" onClick={() => { setFolders([]); setSearch(""); setQuery(""); }}>{TABS.find(([value]) => value === tab)?.[1]}</button>{folders.map((folder, index) => <span key={folder.id}><CursorIcon name="chevron-right" size={11} /><button type="button" aria-current={index === folders.length - 1 ? "page" : undefined} onClick={() => { setFolders(value => value.slice(0, index + 1)); setSearch(""); setQuery(""); }}>{folder.name}</button></span>)}</nav>}
    {openError && <div className="cw-drive-error" role="alert">{openError}</div>}
    {unavailable ? <div className="cw-drive-empty"><ConnectorLogo toolkit="googledrive" name="Google Drive" /><h2>Your files, connected</h2><p>{unavailable}</p><div><button className="cw-drive-button" type="button" onClick={onConnect}>Manage connections</button><button className="cw-drive-button" type="button" onClick={() => void openUrl("https://drive.google.com/")}>Open Google Drive</button></div></div>
      : setupRequired ? <div className="cw-drive-empty"><ConnectorLogo toolkit="googledrive" name="Google Drive" /><h2>Enable Google Drive</h2><p>{error}</p><div>{onSetup && <button className="cw-drive-button cw-drive-button--primary" type="button" onClick={onSetup}>Open agent setup</button>}<button className="cw-drive-button" type="button" onClick={() => setRefresh(value => value + 1)}>Refresh access</button></div></div>
      : accounts?.length === 0 ? <div className="cw-drive-empty"><ConnectorLogo toolkit="googledrive" name="Google Drive" /><h2>Connect Google Drive</h2><p>Browse the files and folders available to this chat.</p><div><button className="cw-drive-button cw-drive-button--primary" type="button" onClick={onConnect}>Connect Google Drive</button><button className="cw-drive-button" type="button" onClick={() => setRefresh(value => value + 1)}>Refresh connections</button></div></div>
      : <div className="cw-drive-content" aria-busy={loading || loadingMore}>
        {error && <div className="cw-drive-error" role="alert"><p>{error}</p><div><button type="button" onClick={() => setRefresh(value => value + 1)}>Try again</button><button type="button" onClick={onConnect}>Manage connection</button><button type="button" onClick={() => void openUrl("https://drive.google.com/")}>Open Google Drive</button></div></div>}
        {layout === "list" && <div className={`cw-drive-list-heading ${recent ? "cw-drive-list-heading--recent" : ""}`}><button type="button" onClick={() => sortBy("name")}>Name{sort === "name" && <CursorIcon name="arrow-up" size={12} style={descending ? { transform: "rotate(180deg)" } : undefined} />}</button><button type="button" onClick={() => sortBy(recent ? "recent" : "modified")}>{recent ? "Last activity" : "Modified"}{sort === (recent ? "recent" : "modified") && <CursorIcon name="arrow-up" size={12} style={descending ? { transform: "rotate(180deg)" } : undefined} />}</button>{!recent && <span>Size</span>}</div>}
        {loading && !page ? <div className="cw-drive-loading" role="status">Loading your Drive files…</div> : files.length > 0 ? <div className={`cw-drive-files cw-drive-files--${layout} ${recent ? "cw-drive-files--recent" : ""}`}>{files.map(file => <button type="button" key={file.id} className="cw-drive-file" title={`${file.name}${file.folder ? "" : " · Open in Google Drive"}`} onClick={() => openFile(file)}><span className="cw-drive-file-name"><DriveFileIcon file={file} /><span>{file.name}</span></span><span className="cw-drive-file-date">{fileActivity(file, recent)}</span>{(!recent || layout === "grid") && <span className="cw-drive-file-size">{fileSize(file)}</span>}</button>)}</div>
          : !error && page && <div className="cw-drive-empty cw-drive-empty--files"><CursorIcon name={kind === "folders" ? "folder" : "search"} size={26} /><h2>{query ? "No matching files" : folders.length ? "This folder is empty" : tab === "shared" ? "No shared files" : "No files to show"}</h2><p>{query ? "Try a different search or file type." : "Files from your connected Google Drive will appear here."}</p>{(query || kind !== "all") && <button className="cw-drive-button" type="button" onClick={() => { setSearch(""); setQuery(""); setKind("all"); }}>Clear filters</button>}</div>}
        {page?.incomplete && <p className="cw-drive-note">Google Drive returned a partial result. Narrow your search to find specific files.</p>}
        {page?.nextPageToken && <div className="cw-drive-more"><button type="button" className="cw-drive-button" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Show more"}</button></div>}
      </div>}
    </div>
  </section>;
}
