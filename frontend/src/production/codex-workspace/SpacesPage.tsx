import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { WORKSPACE_CONTENT_LIMITS, WORKSPACE_PAGE_CAPABILITIES_VERSION, type WorkspacePage, type WorkspacePageDraft } from "../../../../source/shared/workspace-content";
import type { ProductionCoordinatorClient } from "../coordinator-client";
import type { CommandPaletteFile, CommandPaletteFileProvider, CommandPaletteFileSnapshot } from "../command-palette-search-provider";
import type { WorkspaceDataAgent } from "./DataPages";
import type { LocalWorkspaceRuntime } from "./workspace-runtime";
import { mergeSpacesMediaFiles, type SpacesMediaAdapter } from "./spaces-media";
import type { WorkspaceArtifact } from "./workspace-files";
import { downloadSpacesImage, isLocalSpacesImage, type SpacesImageAsset, type SpacesImageService, type SpacesImageSnapshot } from "./spaces-image-service";
import type { SpacesSiteService } from "./spaces-site-service";
import { isSpacesSitePage } from "./spaces-site-service";
import { SpacesSiteView } from "./SpacesSiteView";
import { SpacesImageCreator } from "./SpacesImageCreator";
import { SpacesImagePreview } from "./SpacesImagePreview";
import { studioPublicUrl } from "./StudioMedia";
import { createSpacesCollaborationTransport } from "./spaces-collaboration-client";
import { createWorkspacePageCollaborationController } from "./workspace-collaboration";
import { createStrictModeDisposalGuard } from "../strict-mode-disposal";
import { SpacesSharedLibrary } from "./SpacesSharedLibrary";
import { useSpacesFiles } from "./use-spaces-files";
import { SpacesPageEditor } from "./SpacesPageEditor";
import { GoogleDriveSpaceView } from "./GoogleDriveSpaceView";
import { SpacesIcon, type SpacesIconName } from "./SpacesIcon";
import { ConnectorLogo } from "./ConnectorLogo";
import { SandMenuContent, SandMenuItem, SandMenuRoot, SandMenuTrigger } from "../../recovered/ui/sand-floating-primitives";
import { DEFAULT_SPACES_PREFERENCES, SPACE_TEMPLATES, isSpacePageTrashed, readSpacesPreferences, spaceActivity, spaceFileKey, type SpacesPreferences, type SpacesSection, type SpacesTab } from "./spaces-model";
import "./spaces.css";

const EMPTY_FILES: CommandPaletteFileSnapshot = { status: "unavailable", value: [] };
const emptySubscribe = () => () => {};
const emptySnapshot = () => EMPTY_FILES;
const EMPTY_ARTIFACTS: readonly WorkspaceArtifact[] = [];
const EMPTY_IMAGES: SpacesImageSnapshot = { loading: false, busy: false, error: null, assets: [], jobs: [], models: [], providers: [], pending: [] };
const emptyImagesSnapshot = () => EMPTY_IMAGES;
const SECTIONS: { id: SpacesSection; label: string; icon: SpacesIconName }[] = [
  { id: "all", label: "All", icon: "books" }, { id: "pages", label: "Pages", icon: "page" },
  { id: "sites", label: "Sites", icon: "grid" }, { id: "images", label: "Images", icon: "image" },
  { id: "drive", label: "Google Drive", icon: "folder" },
];
type LibraryItem = { id: string; title: string; timestamp: number; kind: string; size?: number; page?: WorkspacePage; file?: CommandPaletteFile; asset?: SpacesImageAsset };
type DialogState = { type: "folder" | "site" | "create-site" | "rename" | "move" | "delete"; page?: WorkspacePage } | { type: "activity" } | null;

export interface SpacePageProps {
  sidebarContainer?: HTMLElement | null;
  provider: CommandPaletteFileProvider | null;
  agents: readonly WorkspaceDataAgent[];
  runtime: LocalWorkspaceRuntime;
  accountKey: string | null;
  accountScope: string | null;
  client: ProductionCoordinatorClient | null;
  agentId?: string | null;
  media?: SpacesMediaAdapter | null;
  artifacts?: readonly WorkspaceArtifact[];
  images?: SpacesImageService | null;
  sites?: SpacesSiteService | null;
  assertCurrent(): void;
  onOpenFile(file: CommandPaletteFile): void;
  onOpenExternal(url: string): void | Promise<void>;
  onAsk(page: WorkspacePage, prompt: string): Promise<void>;
  onOpenCreationSettings(): void;
  onOpenImageProviderSettings?(): void;
  onOpenChat(agentId: string): void | Promise<void>;
  onConnectDrive(): void;
  onSetupDrive(agentId: string): void;
}

function formatFileSize(size?: number): string {
  if (size == null || !Number.isFinite(size)) return "—";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function SpaceMenu({ label, children, trigger, primary = false }: { label: string; children: ReactNode; trigger?: ReactNode; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  return <SandMenuRoot open={open} onOpenChange={setOpen} focusItemOnOpen placement="bottom-end">
    <SandMenuTrigger><button type="button" className={primary ? "sp-primary" : "sp-icon-button"} aria-label={label} title={label}>{trigger ?? <SpacesIcon name="more" />}</button></SandMenuTrigger>
    <SandMenuContent className="sp-menu" ariaLabel={label}>{children}</SandMenuContent>
  </SandMenuRoot>;
}

function SpaceModal({ title, children, onClose }: { title: string; children: ReactNode; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const node = dialog.current; const before = document.activeElement; node?.showModal(); return () => { node?.close(); if (before instanceof HTMLElement && before.isConnected) before.focus(); }; }, []);
  return createPortal(<dialog ref={dialog} className="sp-dialog" aria-label={title} onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) { const box = event.currentTarget.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose(); } }}><header><h2>{title}</h2><button className="sp-icon-button" type="button" aria-label="Close dialog" onClick={onClose}><SpacesIcon name="close" /></button></header>{children}</dialog>, document.querySelector(".cw-shell") ?? document.body);
}

function FileThumbnail({ file, media, large = false }: { file: CommandPaletteFile; media?: SpacesMediaAdapter | null; large?: boolean }) {
  const host = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    setSrc(null);
    if (file.kind !== "image" || !media || !host.current) return;
    let current = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void media.resolveMedia(file).then(result => { if (current && result?.kind === "image") setSrc(result.dataUrl); }).catch(() => {});
    }, { rootMargin: "120px" });
    observer.observe(host.current);
    return () => { current = false; observer.disconnect(); };
  }, [file.agentId, file.entryId, file.fileName, file.kind, media]);
  const glyph: SpacesIconName = file.kind === "image" ? "image" : file.kind === "table" ? "grid" : file.kind === "video" ? "play" : file.kind === "audio" ? "mic" : "file-text";
  return <span ref={host} className={`sp-file-icon${large ? " sp-file-icon--large" : ""}`} data-kind={file.kind}>{src ? <img src={src} alt="" loading="lazy" decoding="async" onError={() => setSrc(null)} /> : <><SpacesIcon name={glyph} size={large ? 26 : 18}/>{large ? <span>{file.ext.replace(/^\./, "").toUpperCase() || file.kind}</span> : null}</>}</span>;
}

export function SpacePage({ sidebarContainer, provider, agents, runtime, accountKey, accountScope: connectorAccountScope, client, agentId, media, artifacts = EMPTY_ARTIFACTS, images, sites, assertCurrent, onOpenFile, onOpenExternal, onAsk, onOpenCreationSettings, onOpenImageProviderSettings, onOpenChat, onConnectDrive, onSetupDrive }: SpacePageProps) {
  const snapshot = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot, runtime.getSnapshot);
  const imageSnapshot = useSyncExternalStore(images?.subscribe ?? emptySubscribe, images?.getSnapshot ?? emptyImagesSnapshot, emptyImagesSnapshot);
  const fileSnapshot = useSyncExternalStore(provider?.subscribe ?? emptySubscribe, provider?.getSnapshot ?? emptySnapshot, emptySnapshot);
  const fileAgents = useMemo(() => agents.filter(agent => !agent.isGroup).map(agent => agent.id), [agents]);
  const savedFiles = useSpacesFiles(media ?? null, fileAgents);
  const libraryArtifacts = useMemo(() => [...artifacts, ...savedFiles.artifacts], [artifacts, savedFiles.artifacts]);
  const mediaFiles = useMemo(() => mergeSpacesMediaFiles(fileSnapshot.value, libraryArtifacts), [fileSnapshot.value, libraryArtifacts]);
  const fileSizes = useMemo(() => new Map(libraryArtifacts.map(file => [`${file.agentId}:${file.entryId}:${file.name}`, file.size])), [libraryArtifacts]);
  const preferencesKey = `praxa/spaces/${encodeURIComponent(accountKey ?? "signed-out")}/v1`;
  const [preferences, setPreferences] = useState<SpacesPreferences>(() => accountKey ? readSpacesPreferences(preferencesKey) : DEFAULT_SPACES_PREFERENCES);
  const [section, setSection] = useState<SpacesSection>("all");
  const [tab, setTab] = useState<SpacesTab>("suggested");
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState("all");
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [showRecents, setShowRecents] = useState(true);
  const [moreRecents, setMoreRecents] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [moveTarget, setMoveTarget] = useState("");
  const [sitePrompt, setSitePrompt] = useState("");
  const [imageCreatorOpen, setImageCreatorOpen] = useState(false);
  const [imageReference, setImageReference] = useState<SpacesImageAsset | undefined>();
  const [previewAsset, setPreviewAsset] = useState<SpacesImageAsset | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const active = useRef(true);
  const searchRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [origins, setOrigins] = useState<Record<string, string>>({});
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { if (images) void images.load().catch(() => {}); }, [images]);
  const collaborationTransport = useMemo(() => client && connectorAccountScope && agentId
    ? createSpacesCollaborationTransport(client, connectorAccountScope, agentId, assertCurrent) : null, [client, connectorAccountScope, agentId, assertCurrent]);
  const collaboration = useMemo(() => selectedPageId && collaborationTransport
    ? createWorkspacePageCollaborationController({ runtime, pageId: selectedPageId, transport: collaborationTransport, assertCurrent }) : null,
  [selectedPageId, collaborationTransport, runtime, assertCurrent]);
  const collaborationDisposal = useRef(createStrictModeDisposalGuard());
  useEffect(() => collaborationDisposal.current.attach(collaboration), [collaboration]);
  useEffect(() => { if (accountKey) { try { localStorage.setItem(preferencesKey, JSON.stringify(preferences)); } catch { setNotice("View preferences could not be saved on this computer."); } } }, [accountKey, preferencesKey, preferences]);
  useEffect(() => { const timer = window.setTimeout(() => { if (provider) void provider.setQuery(query); }, 180); return () => clearTimeout(timer); }, [provider, query]);
  useEffect(() => {
    if (section !== "images" || !media) return;
    let current = true;
    void Promise.all(mediaFiles.filter(file => file.kind === "image").map(async file => {
      try { const item = await media.resolve(file); return [spaceFileKey(file), item?.origin ?? "unknown"] as const; } catch { return [spaceFileKey(file), "unknown"] as const; }
    })).then(values => { if (current) setOrigins(Object.fromEntries(values)); });
    return () => { current = false; };
  }, [section, media, mediaFiles]);

  const run = async (operation: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setNotice("");
    try { await operation(); } catch (error) { if (active.current) setNotice(error instanceof Error ? error.message : String(error)); }
    finally { busyRef.current = false; if (active.current) setBusy(false); }
  };
  const livePages = snapshot.pages.filter(page => !isSpacePageTrashed(page, snapshot.pages));
  const selectedPage = livePages.find(page => page.id === selectedPageId);
  const folder = livePages.find(page => page.id === folderId);
  const names = new Map(agents.map(agent => [agent.id, agent.name]));
  const patchPreferences = (patch: Partial<SpacesPreferences>) => setPreferences(current => ({ ...current, ...patch }));
  const navigate = (next: SpacesSection) => {
    setSection(next); setSelectedPageId(null); setFolderId(null); setQuery(""); setKindFilter("all");
    setTab(next === "all" || next === "pages" ? "suggested" : next === "images" ? "creations" : "yours");
    setNotice("");
  };
  const createPage = (draft: Partial<WorkspacePageDraft> = {}) => run(async () => {
    const page = await runtime.createPage({ title: "Untitled page", markdown: "", ...(folderId ? { parentId: folderId } : {}), ...draft });
    if (active.current) { setSelectedPageId(page.id); setDialog(null); }
  });
  const changePage = async (id: string, draft: Partial<WorkspacePageDraft>): Promise<boolean> => {
    try { await runtime.updatePage(id, draft); return true; }
    catch (error) { if (active.current) setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const openItem = (item: LibraryItem) => {
    if (item.asset) { setPreviewAsset(item.asset); return; }
    if (item.file) { onOpenFile(item.file); return; }
    if (!item.page) return;
    if (item.page.kind === "folder") { setFolderId(item.page.id); setSelectedPageId(null); setTab("yours"); setQuery(""); return; }
    if (item.page.kind === "site" && item.page.url) { void Promise.resolve(onOpenExternal(item.page.url)).catch(error => setNotice(String(error))); return; }
    setSelectedPageId(item.page.id);
  };
  const allItems: LibraryItem[] = [
    ...snapshot.pages.map(page => ({ id: `page:${page.id}`, title: page.title, timestamp: page.updatedAt, kind: page.kind ?? "page", page })),
    ...mediaFiles.map(file => ({ id: `file:${spaceFileKey(file)}`, title: file.fileName, timestamp: file.timestampMs, kind: file.kind, size: fileSizes.get(spaceFileKey(file)) ?? undefined, file })),
    ...imageSnapshot.assets.map(asset => ({ id: `${isLocalSpacesImage(asset) ? "local-image" : "studio"}:${asset.id}`, title: asset.name, timestamp: asset.createdAt, kind: "image", asset })),
  ];
  const isTrashed = (item: LibraryItem) => item.page ? isSpacePageTrashed(item.page, snapshot.pages) : preferences.trash.includes(item.id);
  const isFavorite = (item: LibraryItem) => item.page ? !!item.page.favorite : preferences.favorites.includes(item.id);
  const favorite = (item: LibraryItem) => item.page ? changePage(item.page.id, { favorite: !item.page.favorite }) : setPreferences(current => ({ ...current, favorites: current.favorites.includes(item.id) ? current.favorites.filter(id => id !== item.id) : [...current.favorites, item.id] }));
  const trash = (item: LibraryItem) => item.page ? changePage(item.page.id, { trashedAt: Date.now() }) : setPreferences(current => ({ ...current, trash: [...new Set([...current.trash, item.id])] }));
  const restore = (item: LibraryItem) => item.page ? changePage(item.page.id, { trashedAt: null, ...(item.page.parentId && snapshot.pages.some(page => page.id === item.page!.parentId && isSpacePageTrashed(page, snapshot.pages)) ? { parentId: null } : {}) }) : patchPreferences({ trash: preferences.trash.filter(id => id !== item.id) });
  const recentItems = allItems.filter(item => !isTrashed(item) && item.kind !== "folder").sort((a, b) => b.timestamp - a.timestamp);
  const items = allItems.filter(item => {
    if ((section === "trash") !== isTrashed(item)) return false;
    if (section === "pages" && item.kind !== "page") return false;
    if (section === "sites" && item.kind !== "site") return false;
    if (section === "images" && item.kind !== "image") return false;
    if (section !== "trash" && folderId && item.page?.parentId !== folderId) return false;
    if (section === "all" && tab === "yours" && !folderId && item.page?.parentId) return false;
    if (section === "all" && tab === "suggested" && item.kind === "folder") return false;
    if (tab === "shared") return false;
    if (tab === "favorites" && !isFavorite(item)) return false;
    if (section === "images" && item.file) {
      const origin = origins[spaceFileKey(item.file)];
      if (tab === "uploads" && origin !== "upload") return false;
      if (tab === "creations" && origin === "upload") return false;
    }
    if (section === "images" && item.asset && (tab === "uploads" ? item.asset.jobId != null : item.asset.jobId == null)) return false;
    if (kindFilter !== "all" && item.kind !== kindFilter) return false;
    return !query || item.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()) || item.page?.markdown.toLocaleLowerCase().includes(query.toLocaleLowerCase());
  }).sort((a, b) => {
    if (tab === "yours" && a.kind !== b.kind && (a.kind === "folder" || b.kind === "folder")) return a.kind === "folder" ? -1 : 1;
    return preferences.sort === "name" ? a.title.localeCompare(b.title) : preferences.sort === "oldest" ? a.timestamp - b.timestamp : b.timestamp - a.timestamp;
  });
  const folders = livePages.filter(page => page.kind === "folder");
  const title = folder?.title ?? SECTIONS.find(item => item.id === section)?.label ?? "Trash";
  const tabs: { id: SpacesTab; label: string }[] = section === "all" && !folder ? [{ id: "suggested", label: "Suggested" }, { id: "favorites", label: "Favorites" }, { id: "yours", label: "Your items" }, { id: "shared", label: "Shared with you" }]
    : section === "pages" ? [{ id: "suggested", label: "All" }, { id: "yours", label: "Your items" }, { id: "shared", label: "Shared with you" }]
    : section === "images" ? [{ id: "creations", label: "Your creations" }, { id: "uploads", label: "Uploads" }] : [];
  const openDialog = (next: Exclude<DialogState, null>) => {
    if (next.type === "rename" && next.page?.collaboration) {
      void Promise.resolve(onOpenExternal(next.page.collaboration.documentUrl)).catch(error => setNotice(String(error)));
      return;
    }
    setDialog(next); setName("page" in next ? next.page?.title ?? "" : ""); setUrl("page" in next ? next.page?.url ?? "" : ""); setMoveTarget("page" in next ? next.page?.parentId ?? "" : "");
  };
  const onCreateImage = () => { if (images) { setImageReference(undefined); setImageCreatorOpen(true); } else setNotice("Connect your account to create images."); };
  const onCreateSite = () => { setSitePrompt(""); openDialog({ type: "create-site" }); };
  const onUploadImages = async (files: File[]) => { if (!images) throw new Error("Connect your account to upload images."); for (const file of files) await images.upload(file); };
  const openSharedDocument = async (accountId: string, documentId: string) => {
    if (!collaborationTransport) throw new Error("Connect your account to open shared pages.");
    const existing = runtime.getSnapshot().pages.find(page => page.collaboration?.accountId === accountId && page.collaboration.documentId === documentId);
    if (existing && !isSpacePageTrashed(existing, runtime.getSnapshot().pages)) { setSelectedPageId(existing.id); return; }
    const { document } = await collaborationTransport.request("read", { accountId, documentId });
    assertCurrent();
    const page = await runtime.createPage({ title: document.title, markdown: document.markdown, collaboration: { provider: "google-drive", accountId, documentId, documentUrl: document.documentUrl, revisionId: document.revisionId, role: document.role, syncedAt: Date.now(), syncedTitle: document.title, syncedMarkdown: document.markdown } });
    if (active.current) setSelectedPageId(page.id);
  };
  const itemMenu = (item: LibraryItem) => <SpaceMenu label={`Actions for ${item.title}`}>
    {section === "trash" ? <><SandMenuItem index={0} onSelect={() => restore(item)}><SpacesIcon name="refresh"/>Restore</SandMenuItem>{item.page ? <SandMenuItem index={1} onSelect={() => openDialog({ type: "delete", page: item.page })}><SpacesIcon name="trash"/>Delete permanently</SandMenuItem> : null}</> : <>
      <SandMenuItem index={0} onSelect={() => openItem(item)}><SpacesIcon name="file"/>Open</SandMenuItem>
      <SandMenuItem index={1} onSelect={() => favorite(item)}><SpacesIcon name="star"/>{isFavorite(item) ? "Remove from favorites" : "Add to favorites"}</SandMenuItem>
      {item.page ? <><SandMenuItem index={2} onSelect={() => openDialog({ type: item.page?.kind === "site" && item.page.url ? "site" : "rename", page: item.page })}><SpacesIcon name="pencil"/>{item.page.collaboration ? "Rename in Google Docs" : item.page.kind === "site" && item.page.url ? "Rename or edit link" : "Rename"}</SandMenuItem><SandMenuItem index={3} onSelect={() => openDialog({ type: "move", page: item.page })}><SpacesIcon name="folder"/>Move to…</SandMenuItem><SandMenuItem index={4} onSelect={() => void createPage({ title: `${item.page!.title} copy`.slice(0, WORKSPACE_CONTENT_LIMITS.titleCharacters), markdown: item.page!.markdown, kind: item.page!.kind, parentId: item.page!.parentId, icon: item.page!.icon, url: item.page!.url })}><SpacesIcon name="file"/>Duplicate</SandMenuItem></> : null}
      <SandMenuItem index={5} onSelect={() => trash(item)}><SpacesIcon name="trash"/>Move to Trash</SandMenuItem>
    </>}
  </SpaceMenu>;
  const itemIcon = (item: LibraryItem, large = false) => item.asset ? <span className={`sp-file-icon${large ? " sp-file-icon--large" : ""}`} data-kind="image">{images ? <SpacesImagePreview service={images} asset={item.asset}/> : <SpacesIcon name="image"/>}</span> : item.file ? <FileThumbnail file={item.file} media={media} large={large}/> : <span className={`sp-file-icon${large ? " sp-file-icon--large" : ""}`} data-kind={item.kind}><SpacesIcon name={item.kind === "folder" ? "folder" : item.kind === "site" ? "globe" : "page"} size={large ? 30 : 18}/></span>;
  const sidebar = <aside className="cw-spaces-sidebar" aria-label="Space sidebar">
    <header className="sp-sidebar-heading"><strong>Space</strong><button className="sp-icon-button" type="button" title="Recent activity" aria-label="Recent activity" onClick={() => openDialog({ type: "activity" })}><SpacesIcon name="bell"/></button><button className="sp-icon-button" type="button" title="Search Space" aria-label="Search Space" onClick={() => { setSelectedPageId(null); if (section === "drive") navigate("all"); requestAnimationFrame(() => searchRef.current?.focus()); }}><SpacesIcon name="search"/></button></header>
    <button className="sp-sidebar-row sp-sidebar-new" type="button" disabled={busy || !accountKey} onClick={() => void createPage()}><SpacesIcon name="new-page"/><span>New page</span></button>
    <div className="sp-sidebar-scroll"><nav aria-label="Space sections">{SECTIONS.map(item => <button className="sp-sidebar-row" aria-current={!selectedPage && !folderId && section === item.id ? "page" : undefined} type="button" key={item.id} onClick={() => navigate(item.id)}>{item.id === "drive" ? <ConnectorLogo toolkit="googledrive" name="Google Drive"/> : <SpacesIcon name={item.icon}/>}<span>{item.label}</span></button>)}</nav>
    <section className="sp-sidebar-section"><button className="sp-sidebar-section-heading" type="button" aria-expanded={showRecents} onClick={() => setShowRecents(value => !value)}>Recents<SpacesIcon name={showRecents ? "chevron-down" : "chevron-right"} size={12}/></button>{showRecents ? <>{recentItems.slice(0, moreRecents ? 20 : 5).map(item => <button className="sp-sidebar-row" key={item.id} type="button" title={item.title} aria-current={item.page?.id === selectedPageId ? "page" : undefined} onClick={() => openItem(item)}><SpacesIcon name={item.kind === "site" ? "globe" : item.kind === "image" ? "image" : "page"}/><span>{item.title}</span></button>)}{recentItems.length > 5 ? <button type="button" className="sp-sidebar-more" onClick={() => setMoreRecents(value => !value)}>{moreRecents ? "Show less" : "Show more"}</button> : null}</> : null}</section>
    <section className="sp-sidebar-section"><div className="sp-sidebar-section-heading">Spaces<button className="sp-icon-button" aria-label="New space" title="New space" type="button" onClick={() => openDialog({ type: "folder" })}><SpacesIcon name="plus" size={14}/></button></div>{folders.filter(page => !page.parentId).map(page => <button className="sp-sidebar-row" key={page.id} type="button" title={page.title} aria-current={folderId === page.id ? "page" : undefined} onClick={() => { navigate("all"); setFolderId(page.id); setTab("yours"); }}><SpacesIcon name="folder"/><span>{page.title}</span></button>)}</section></div>
    <button className="sp-sidebar-row sp-sidebar-trash" aria-current={section === "trash" && !selectedPage ? "page" : undefined} type="button" onClick={() => navigate("trash")}><SpacesIcon name="trash"/><span>Trash</span></button>
  </aside>;

  return <main className="cw-spaces" aria-label="Space">
    {sidebarContainer ? createPortal(sidebar, sidebarContainer) : null}
    {notice ? <div className="sp-notice" role="alert"><span>{notice}</span><button type="button" className="sp-icon-button" aria-label="Dismiss message" onClick={() => setNotice("")}><SpacesIcon name="close"/></button></div> : null}
    {selectedPage && sites && isSpacesSitePage(selectedPage) ? <SpacesSiteView key={selectedPage.id} page={selectedPage} service={sites} onClose={() => setSelectedPageId(null)} onOpenChat={onOpenChat}/>
      : selectedPage ? <SpacesPageEditor key={selectedPage.id} page={selectedPage} pages={livePages} collaboration={collaboration ?? undefined} saving={snapshot.savingPageIds?.includes(selectedPage.id)} saveError={snapshot.error} onChange={draft => changePage(selectedPage.id, draft)} onBack={() => setSelectedPageId(null)} onCreateChild={() => void createPage({ parentId: selectedPage.id })} onOpenPage={setSelectedPageId} onAsk={prompt => onAsk(selectedPage, prompt)} onOpenExternal={onOpenExternal} onNotice={setNotice}/>
      : section === "drive" ? <GoogleDriveSpaceView client={client} accountScope={connectorAccountScope} agentId={agentId} onConnect={onConnectDrive} onSetup={agentId ? () => onSetupDrive(agentId) : undefined} onOpenExternal={onOpenExternal}/>
      : <div className="sp-library">
        <header className="sp-library-header"><div className="sp-title">{folder ? <button className="sp-icon-button" type="button" aria-label="Back to all items" onClick={() => { setFolderId(folder.parentId ?? null); }}><SpacesIcon name="back"/></button> : null}<h1>{title}</h1></div><div className="sp-header-actions"><label className="sp-search"><SpacesIcon name="search"/><input ref={searchRef} type="search" aria-label={`Search ${title}`} placeholder={section === "sites" ? "Search sites" : "Search"} value={query} onChange={event => setQuery(event.currentTarget.value)} onKeyDown={event => { if (event.key === "Escape") setQuery(""); }}/></label>
          {section === "trash" ? null : section === "pages" ? <button className="sp-primary" type="button" disabled={busy || !accountKey} onClick={() => void createPage()}>New page</button> : section === "images" ? <button className="sp-primary" type="button" onClick={onCreateImage}>Create image</button> : section === "sites" ? <button className="sp-primary" type="button" onClick={onCreateSite}>Create Site</button> : <SpaceMenu label="New" primary trigger={<>New<SpacesIcon name="chevron-down" size={12}/></>}><SandMenuItem index={0} onSelect={() => void createPage()}><SpacesIcon name="new-page"/>New page</SandMenuItem><SandMenuItem index={1} onSelect={() => openDialog({ type: "folder" })}><SpacesIcon name="folder"/>New folder</SandMenuItem><SandMenuItem index={2} onSelect={() => importRef.current?.click()}><SpacesIcon name="file"/>Import Markdown</SandMenuItem><SandMenuItem index={3} onSelect={onCreateSite}><SpacesIcon name="grid"/>Create a site</SandMenuItem><SandMenuItem index={4} onSelect={() => openDialog({ type: "site" })}><SpacesIcon name="globe"/>Save a site link</SandMenuItem><SandMenuItem index={5} onSelect={onCreateImage}><SpacesIcon name="image"/>Create an image</SandMenuItem>{images ? <SandMenuItem index={6} onSelect={() => uploadRef.current?.click()}><SpacesIcon name="plus"/>Upload images</SandMenuItem> : null}</SpaceMenu>}
        </div></header>
        <div className="sp-library-toolbar"><div className="sp-tabs" role="tablist" aria-label={`${title} views`}>{tabs.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} onClick={() => setTab(item.id)} onKeyDown={event => { if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return; event.preventDefault(); const index = tabs.findIndex(value => value.id === tab); const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length; setTab(tabs[next]!.id); (event.currentTarget.parentElement?.children[next] as HTMLButtonElement)?.focus(); }}>{item.label}</button>)}</div>
          <div className="sp-view-controls">{section === "images" && images ? <button className="sp-quiet-button" type="button" onClick={() => uploadRef.current?.click()}><SpacesIcon name="plus"/>Upload</button> : null}{section === "sites" ? <button type="button" className="sp-quiet-button" onClick={() => openDialog({ type: "site" })}><SpacesIcon name="plus"/>Add site</button> : null}
          {section !== "images" ? <><SpaceMenu label="Sort and filter" trigger={<SpacesIcon name="filter"/>}><div className="sp-menu-label">Sort by</div>{([['activity', 'Last activity'], ['name', 'Name'], ['oldest', 'Oldest first']] as const).map(([value, label], index) => <SandMenuItem index={index} key={value} role="menuitemradio" selected={preferences.sort === value} onSelect={() => patchPreferences({ sort: value })}>{label}{preferences.sort === value ? <SpacesIcon name="check" size={12}/> : null}</SandMenuItem>)}{section === "all" ? <><div className="sp-menu-label">Type</div>{["all", "page", "image", "pdf", "table", "video"].map((value, index) => <SandMenuItem index={index + 3} key={value} selected={kindFilter === value} role="menuitemradio" onSelect={() => setKindFilter(value)}>{value === "all" ? "All types" : value === "table" ? "Spreadsheets" : value === "pdf" ? "PDFs" : value[0]!.toUpperCase() + value.slice(1) + "s"}{kindFilter === value ? <SpacesIcon name="check" size={12}/> : null}</SandMenuItem>)}</> : null}</SpaceMenu><span className="sp-toolbar-divider"/><button className="sp-icon-button" type="button" aria-label="Grid view" aria-pressed={preferences.view === "grid"} onClick={() => patchPreferences({ view: "grid" })}><SpacesIcon name="grid"/></button><button className="sp-icon-button" type="button" aria-label="List view" aria-pressed={preferences.view === "list"} onClick={() => patchPreferences({ view: "list" })}><SpacesIcon name="list"/></button></> : null}</div>
        </div>
        <div className="sp-library-scroll">
          {tab === "shared" ? <SpacesSharedLibrary transport={collaborationTransport} query={query} onConnect={onConnectDrive} onOpen={openSharedDocument}/> : <>
          {section === "all" && tab === "suggested" && !query && !folder ? <section className="sp-templates"><h2>Create pages in Space</h2><p>Choose a template to start working with Praxa</p><div className="sp-template-strip">{SPACE_TEMPLATES.map(template => <button key={template.id} type="button" className="sp-template" disabled={busy || !accountKey} onClick={() => void createPage({ title: template.title, markdown: template.markdown, ...((snapshot.pageCapabilitiesVersion ?? 0) >= WORKSPACE_PAGE_CAPABILITIES_VERSION ? { icon: template.id === "guide" ? "guide" : "" } : {}) })}><SpacesIcon name={template.icon} size={20} style={{ color: template.color }}/><span>{template.title}</span></button>)}</div></section> : null}
          {snapshot.error ? <div className="sp-inline-message" role="alert">{snapshot.error}<button className="sp-quiet-button" type="button" onClick={() => void runtime.load()}>Retry</button></div> : null}
          {fileSnapshot.status === "failed" && section !== "pages" && section !== "sites" ? <div className="sp-inline-message" role="status">Files couldn’t refresh. Your saved pages are still available.<button className="sp-quiet-button" type="button" onClick={() => void provider?.setQuery(query)}>Retry</button></div> : null}
          {section === "trash" ? <p className="sp-caption">Restore items to return them to Space. Files moved here remain available in their source chats.</p> : null}
          {section === "images" && tab === "creations" && Object.values(origins).some(origin => origin === "unknown") ? <p className="sp-caption">Some older images do not include their creation source.</p> : null}
          {section === "images" && imageSnapshot.error ? <div className="sp-inline-message" role="alert">{imageSnapshot.error}<button className="sp-quiet-button" type="button" disabled={imageSnapshot.loading} onClick={() => void images?.load().catch(error => setNotice(String(error)))}>Refresh images</button></div> : null}
          {section === "images" && (imageSnapshot.pending.length > 0 || imageSnapshot.jobs.some(job => job.status !== "completed")) ? <section className="sp-creation-jobs" aria-label="Image creation requests">
            {imageSnapshot.jobs.filter(job => job.status !== "completed").slice(0, 12).map(job => <div className="sp-creation-job" key={job.id}><SpacesIcon name="image"/><div><strong>{job.prompt.slice(0, 120) || "Image request"}</strong><span>{job.status === "outcome_unknown" ? "Request status unconfirmed" : job.status === "failed" ? "Generation failed" : job.status === "submitting" ? "Submitting…" : job.status === "queued" ? "Queued" : "Creating image…"}</span>{job.error ? <p>{job.error}</p> : null}</div>{job.status !== "failed" ? <button className="sp-secondary" type="button" disabled={imageSnapshot.busy} onClick={() => void run(async () => images?.check(job.id))}>Check status</button> : null}</div>)}
            {imageSnapshot.pending.filter(attempt => !imageSnapshot.jobs.some(job => job.requestKey === attempt.requestKey)).map(attempt => <div className="sp-creation-job" key={attempt.requestKey}><SpacesIcon name="image"/><div><strong>{attempt.name || attempt.input?.prompt || "Image request"}</strong><span>{attempt.state === "submitting" ? "Submitting…" : "Request status unconfirmed"}</span>{attempt.error ? <p>{attempt.error}</p> : null}</div><button className="sp-secondary" type="button" disabled={imageSnapshot.busy} onClick={() => void run(async () => images?.check(attempt.requestKey))}>Check status</button></div>)}
          </section> : null}
          {items.length ? section === "images" ? <div className="sp-image-gallery">{items.map(item => <div className="sp-image-card" key={item.id}><button className="sp-image-open" type="button" aria-label={`Open ${item.title}`} title={item.title} onClick={() => openItem(item)} style={{ aspectRatio: item.file?.width && item.file?.height ? `${item.file.width}/${item.file.height}` : undefined }}>{itemIcon(item, true)}</button><div className="sp-image-caption"><span>{item.title}</span>{itemMenu(item)}</div></div>)}</div>
            : <div className={`sp-items sp-items--${preferences.view}`} data-sites={section === "sites" || undefined}>
              {preferences.view === "list" ? <div className="sp-table-heading"><span>{section === "sites" ? "Site" : "Name"}</span><span>{section === "sites" ? "Shared with" : tab === "yours" || folder ? "Modified" : "Source"}</span><span>{section === "sites" ? "" : tab === "yours" || folder ? "Size" : "Last activity"}</span><span/></div> : null}
              {items.map(item => <div className="sp-item" key={item.id}><button className="sp-item-open" type="button" onClick={() => section === "trash" ? restore(item) : openItem(item)} title={section === "trash" ? `Restore ${item.title}` : item.title}><span className="sp-item-name">{itemIcon(item, preferences.view === "grid")}<span className="sp-item-title">{item.title}{isFavorite(item) ? <SpacesIcon name="star" size={12}/> : null}{section === "sites" ? <small>{spaceActivity(item.timestamp, false)}</small> : null}</span></span><span className="sp-item-source">{section === "sites" ? <><SpacesIcon name="lock" size={13}/>Only you</> : tab === "yours" || folder ? spaceActivity(item.timestamp, false) : item.file ? names.get(item.file.agentId) ?? "Chat" : "—"}</span><span className="sp-item-date">{section === "sites" ? "" : tab === "yours" || folder ? formatFileSize(item.size) : spaceActivity(item.timestamp)}</span></button><div className="sp-item-menu">{itemMenu(item)}</div></div>)}
            </div> : <div className="sp-empty" role="status"><SpacesIcon name={section === "images" ? "image" : section === "sites" ? "globe" : section === "trash" ? "trash" : "page"} size={30}/><h2>{query || kindFilter !== "all" ? "No results found" : tab === "favorites" ? "Your favorites, all together" : section === "trash" ? "Trash is empty" : section === "images" ? tab === "uploads" ? "Your uploads will appear here" : "A place for your creations" : section === "sites" ? "Your sites live here" : snapshot.status === "loading" ? "Loading your pages…" : folder ? "This space is yours to fill" : "Make room for your ideas"}</h2><p>{query || kindFilter !== "all" ? "Try another search or clear the filters." : tab === "favorites" ? "Add a favorite from any item’s menu to find it here." : section === "trash" ? "Items you move to Trash will appear here." : section === "images" ? "Images created or uploaded in your chats appear here." : section === "sites" ? "Create a site with Praxa, or save a link to an existing site." : "Start with a page, or choose a template above."}</p>{query || kindFilter !== "all" ? <button className="sp-secondary" type="button" onClick={() => { setQuery(""); setKindFilter("all"); }}>Clear filters</button> : section === "sites" ? <button className="sp-secondary" type="button" onClick={onCreateSite}>Create Site</button> : section === "images" ? <button className="sp-secondary" type="button" onClick={onCreateImage}>Create image</button> : tab !== "favorites" && section !== "trash" ? <button className="sp-secondary" disabled={busy || !accountKey} type="button" onClick={() => void createPage()}>New page</button> : null}</div>}
          {section === "all" || section === "images" ? <div className="sp-library-more">
            {savedFiles.error ? <span className="sp-caption" role="status">Some chat files couldn’t load.</span> : null}
            {savedFiles.hasMore || savedFiles.error ? <button className="sp-secondary" type="button" disabled={savedFiles.loading} onClick={() => void savedFiles.loadMore()}>{savedFiles.loading ? "Loading files…" : savedFiles.error ? "Retry loading files" : "Show more files"}</button> : savedFiles.loading || fileSnapshot.status === "loading" ? <span className="sp-caption" role="status">Loading files…</span> : null}
          </div> : null}
          </>}
        </div>
      </div>}
    <input hidden ref={importRef} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (!file) return; void run(async () => { if (file.size > WORKSPACE_CONTENT_LIMITS.markdownCharacters * 4) throw new Error("This file is too large for a page."); const markdown = await file.text(); if (markdown.length > WORKSPACE_CONTENT_LIMITS.markdownCharacters) throw new Error("This file is too large for a page."); const page = await runtime.createPage({ title: file.name.replace(/\.(md|markdown|txt)$/i, "").slice(0, 200), markdown, ...(folderId ? { parentId: folderId } : {}) }); if (active.current) setSelectedPageId(page.id); }); }}/>
    <input hidden ref={uploadRef} type="file" accept="image/*" multiple onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; if (files.length) void run(async () => onUploadImages(files)); }}/>
    {imageCreatorOpen && images ? <SpacesImageCreator service={images} initialAsset={imageReference} onClose={() => setImageCreatorOpen(false)} onOpenSettings={onOpenCreationSettings} onOpenProviderSettings={onOpenImageProviderSettings} onPreview={asset => setPreviewAsset(asset)}/> : null}
    {previewAsset ? <SpaceModal title={previewAsset.name} onClose={() => setPreviewAsset(null)}><div className="sp-image-inspect">{images ? <SpacesImagePreview service={images} asset={previewAsset} controls/> : null}<footer><button className="sp-secondary" type="button" onClick={() => { setImageReference(previewAsset); setPreviewAsset(null); setImageCreatorOpen(true); }}>Edit image</button><button className="sp-secondary" type="button" onClick={() => { setPreviewAsset(null); onCreateImage(); }}>Create another</button><button className="sp-primary" type="button" disabled={!images} onClick={() => { if (images) void downloadSpacesImage(images, previewAsset).catch(error => setNotice(String(error))); }}>Download</button>{!isLocalSpacesImage(previewAsset) && studioPublicUrl(previewAsset.url) ? <button className="sp-secondary" type="button" onClick={() => void Promise.resolve(onOpenExternal(studioPublicUrl(previewAsset.url)!)).catch(error => setNotice(String(error)))}>Open original</button> : null}</footer></div></SpaceModal> : null}
    {dialog ? <SpaceModal title={dialog.type === "activity" ? "Recent activity" : dialog.type === "folder" ? "New space" : dialog.type === "create-site" ? "Create a site" : dialog.type === "site" ? dialog.page ? "Edit site" : "Save a site" : dialog.type === "rename" ? "Rename" : dialog.type === "move" ? "Move to" : "Delete permanently?"} onClose={() => { if (!busy) setDialog(null); }}>
      {dialog.type === "activity" ? <div className="sp-activity">{recentItems.slice(0, 15).map(item => <button key={item.id} type="button" onClick={() => { setDialog(null); openItem(item); }}>{itemIcon(item)}<span>{item.title}<small>Updated {spaceActivity(item.timestamp)}</small></span></button>)}{!recentItems.length ? <p>No activity yet. Create a page to get started.</p> : null}</div> : <form onSubmit={event => { event.preventDefault(); void run(async () => {
        if (dialog.type === "create-site") { if (!sites) throw new Error("Connect to Praxa to create a site."); const page = await sites.create(name.trim(), sitePrompt.trim()); if (active.current) setSelectedPageId(page.id); }
        else if (dialog.type === "delete" && dialog.page) await runtime.removePage(dialog.page.id);
        else if (dialog.type === "move" && dialog.page) await runtime.updatePage(dialog.page.id, { parentId: moveTarget || null });
        else if (dialog.type === "rename" && dialog.page) await runtime.updatePage(dialog.page.id, { title: name.trim() });
        else if (dialog.type === "site") { const link = new URL(url); if (!["http:", "https:"].includes(link.protocol) || link.username || link.password) throw new Error("Use an HTTP or HTTPS site address without credentials."); const draft = { title: name.trim(), markdown: "", kind: "site" as const, url: link.href, parentId: folderId }; if (dialog.page) await runtime.updatePage(dialog.page.id, { title: draft.title, url: draft.url }); else await runtime.createPage(draft); }
        else await runtime.createPage({ title: name.trim(), markdown: "", kind: "folder", parentId: folderId });
        if (active.current) setDialog(null);
      }); }}>
        {dialog.type === "delete" ? <p>“{dialog.page?.title}” will be deleted from this computer. This cannot be undone. Nested pages will be kept in All.</p> : dialog.type === "move" ? <label>Destination<select value={moveTarget} onChange={event => setMoveTarget(event.currentTarget.value)}><option value="">Space / All</option>{livePages.filter(page => page.id !== dialog.page?.id && page.kind !== "site").map(page => <option key={page.id} value={page.id}>{page.title}</option>)}</select></label> : <label>Name<input value={name} onChange={event => setName(event.currentTarget.value)} placeholder={dialog.type === "folder" ? "Untitled space" : "Untitled"} maxLength={200} required autoFocus/></label>}
        {dialog.type === "site" ? <label>Site address<input type="url" value={url} onChange={event => setUrl(event.currentTarget.value)} placeholder="https://" required/></label> : null}
        {dialog.type === "create-site" ? <label>What should the site do?<textarea value={sitePrompt} onChange={event => setSitePrompt(event.currentTarget.value)} placeholder="Describe your site, its content, and how it should look…" maxLength={8000} rows={5} required/><span>Praxa will create an editable site with a live local preview.</span></label> : null}
        {notice ? <p className="sp-dialog-error" role="alert">{notice}</p> : null}
        <footer><button className="sp-secondary" type="button" disabled={busy} onClick={() => setDialog(null)}>Cancel</button><button className={dialog.type === "delete" ? "sp-danger" : "sp-primary"} disabled={busy} type="submit">{busy ? dialog.type === "create-site" ? "Starting…" : "Saving…" : dialog.type === "delete" ? "Delete permanently" : dialog.type === "folder" || dialog.type === "create-site" ? "Create" : dialog.type === "move" ? "Move" : "Save"}</button></footer>
      </form>}
    </SpaceModal> : null}
  </main>;
}
