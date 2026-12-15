import type { DesktopBridge, AttachmentTextResult, AttachmentBytesResult, AttachmentMedia } from "../../recovered/contracts/desktop-bridge";
import type { ComposerContextEntry, ComposerContextSource } from "../../recovered/features/conversation/workspace/composer-context-provider";
import { WORKSPACE_PAGE_CAPABILITIES_VERSION, type WorkspacePage, type WorkspacePageDraft, type WorkspacePageMetadata, type WorkspaceBrowserContext, type WorkspaceContentSnapshot } from "../../../../source/shared/workspace-content";
import type { WorkspaceRoot } from "../../../../source/electron-main/workspace-files/workspace-files";
import type { WorkspaceDirectory, WorkspaceFileEntry, WorkspaceFilesProvider } from "./workspace-files";

export interface LocalWorkspaceSnapshot extends WorkspaceContentSnapshot {
  root: WorkspaceRoot | null;
  status: "loading" | "ready" | "error";
  error?: string;
  savingPageIds?: readonly string[];
}

type PageDraftKey = keyof WorkspacePageDraft;
interface PageWriteState {
  saved: WorkspacePage;
  savedVersion: number;
  optimistic: { -readonly [Field in PageDraftKey]?: WorkspacePageDraft[Field] };
  fieldVersions: Map<PageDraftKey, number>;
  errors: Map<PageDraftKey, string>;
}

const pageMetadataKeys = ["kind", "parentId", "favorite", "trashedAt", "icon", "url", "comments"] as const;
const pageDraftKeys: readonly PageDraftKey[] = ["title", "markdown", ...pageMetadataKeys, "collaboration"];
const spacesUpgradeMessage = "Restart Praxa with the updated local native app to use Spaces organization, comments, and history.";
const collaborationUpgradeMessage = "Restart Praxa with the updated local native app to use shared Google Docs pages.";
const pageDraft = (value: Partial<WorkspacePageDraft>): Partial<WorkspacePageDraft> => Object.fromEntries(
  pageDraftKeys.filter((key) => value[key] !== undefined).map((key) => [key, value[key]]),
);
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

/** One instance per authenticated account. Guest page text is reference data,
 * never executable code or a source of filesystem permissions. */
export function createLocalWorkspaceRuntime(bridge: DesktopBridge, accountKey: string | null) {
  let snapshot: LocalWorkspaceSnapshot = { pages: [], browsers: [], root: null, status: accountKey ? "loading" : "ready" };
  let disposed = false;
  const listeners = new Set<() => void>();
  const loadedFiles = new Map<string, WorkspaceFileEntry>();
  const browserTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const pendingBrowsers = new Map<string, WorkspaceBrowserContext>();
  const inFlightWrites = new Set<Promise<unknown>>();
  const pageWriteCounts = new Map<string, number>();
  const pageWriteStates = new Map<string, PageWriteState>();
  const pageOperationErrors = new Map<string, string>();
  const removedPageIds = new Set<string>();
  let pageWriteVersion = 0;
  let lastPageError: string | undefined;
  const publish = (next: LocalWorkspaceSnapshot) => {
    if (disposed) return;
    snapshot = next;
    for (const listener of listeners) listener();
  };
  const publishPageSnapshot = (next: LocalWorkspaceSnapshot) => {
    const errors = [...pageOperationErrors.values(), ...[...pageWriteStates.values()].flatMap((state) => [...state.errors.values()])];
    const error = errors.at(-1);
    const ownsPreviousError = snapshot.error === lastPageError;
    lastPageError = error;
    publish({ ...next, ...(error || ownsPreviousError ? { error } : {}) });
  };
  const reparentRemovedPage = (page: WorkspacePage): WorkspacePage => page.parentId && removedPageIds.has(page.parentId) ? { ...page, parentId: null } : page;
  const hasSpacesCapabilities = () => (snapshot.pageCapabilitiesVersion ?? 0) >= WORKSPACE_PAGE_CAPABILITIES_VERSION;
  const requireMetadataCapabilities = (draft: Partial<WorkspacePageDraft>) => {
    if (Object.hasOwn(draft, "collaboration") && !((snapshot.collaborationCapabilitiesVersion ?? 0) >= 1)) throw new Error(collaborationUpgradeMessage);
    if (!hasSpacesCapabilities() && pageMetadataKeys.some((key) => Object.hasOwn(draft, key))) throw new Error(spacesUpgradeMessage);
  };
  const content = async <T,>(action: string, args?: unknown): Promise<T> => {
    if (disposed || !accountKey || !bridge.workspaceContent) throw new Error("Sign in to use workspace pages.");
    const result = await bridge.workspaceContent.dispatch(action, args);
    if (disposed) throw new Error("The workspace account changed.");
    return result as T;
  };
  const files = async <T,>(action: string, args?: unknown): Promise<T> => {
    if (disposed || !accountKey || !bridge.workspaceFiles) throw new Error("Sign in to choose a workspace folder.");
    const result = await bridge.workspaceFiles.dispatch(action, args);
    if (disposed) throw new Error("The workspace account changed.");
    return result as T;
  };
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const listDirectory = async (path?: string): Promise<WorkspaceDirectory> => {
    const root = snapshot.root;
    if (!root) throw new Error("Choose a workspace folder to browse files.");
    const directory = await files<WorkspaceDirectory>("listDirectory", { rootId: root.id, path });
    if (snapshot.root?.id !== root.id) throw new Error("The workspace folder changed.");
    for (const entry of directory.entries) loadedFiles.set(entry.path, entry);
    publish({ ...snapshot });
    return directory;
  };
  const sourceEntry = (kind: "page" | "browser", value: WorkspacePage | WorkspaceBrowserContext): ComposerContextEntry => ({
    key: `local-workspace:${kind}:${value.id}`, category: kind === "page" ? "pages" : "browser",
    label: value.title || (kind === "page" ? "Untitled page" : "Browser"),
    icon: kind, provenance: kind === "page" ? "Local page" : "Browser tab",
    detail: kind === "page" ? "Page" : (value as WorkspaceBrowserContext).url,
    insert: { type: "context", providerId: "local-workspace", kind, id: value.id, label: value.title || "Untitled" },
  });
  const contextPages = () => {
    const byId = new Map(snapshot.pages.map((page) => [page.id, page]));
    return snapshot.pages.filter((page) => {
      if (page.kind && page.kind !== "page") return false;
      const ancestors = new Set<string>();
      let current: WorkspacePage | undefined = page;
      while (current) {
        if (current.trashedAt != null || ancestors.has(current.id)) return false;
        ancestors.add(current.id);
        current = current.parentId ? byId.get(current.parentId) : undefined;
      }
      return true;
    });
  };
  const sources: readonly ComposerContextSource[] = [
    { id: "local-pages", category: "pages", title: "Pages", isAvailable: () => Boolean(accountKey && bridge.workspaceContent && !disposed), getEntries: () => contextPages().map((page) => sourceEntry("page", page)), subscribe },
    { id: "local-browser", category: "browser", title: "Browser tabs", isAvailable: () => Boolean(accountKey && snapshot.browsers.length && !disposed), getEntries: () => snapshot.browsers.map((tab) => sourceEntry("browser", tab)), subscribe },
    { id: "local-files", category: "files", title: "Workspace files", isAvailable: () => Boolean(snapshot.root && !disposed), getEntries: () => [...loadedFiles.values()].filter((file) => file.kind === "file" && file.reference).map((file) => ({
      key: file.reference!, category: "files", label: file.name, detail: snapshot.root?.label, icon: "file", provenance: "Workspace file",
      searchTerms: [file.path], insert: { type: "context", providerId: "local-files", kind: "workspace-file", id: file.reference!, label: file.name },
    })), subscribe },
  ];
  function createPage(draft?: Partial<WorkspacePageDraft>): Promise<WorkspacePage>;
  function createPage(title?: string, markdown?: string, metadata?: WorkspacePageMetadata): Promise<WorkspacePage>;
  async function createPage(titleOrDraft: string | Partial<WorkspacePageDraft> = "Untitled page", markdown = "", metadata: WorkspacePageMetadata = {}) {
    const request = typeof titleOrDraft === "string" ? { ...metadata, title: titleOrDraft, markdown } : titleOrDraft;
    pageOperationErrors.delete("createPage");
    try {
      requireMetadataCapabilities(request);
      const draft = pageDraft(request);
      const page = await content<WorkspacePage>("createPage", draft);
      publishPageSnapshot({ ...snapshot, pages: [page, ...snapshot.pages] });
      return page;
    } catch (error) {
      pageOperationErrors.set("createPage", errorMessage(error));
      publishPageSnapshot({ ...snapshot });
      throw error;
    }
  }
  return {
    subscribe, getSnapshot: () => snapshot, sources, createPage,
    resolveFileReference(reference: string): WorkspaceFileEntry | null {
      if (disposed || !snapshot.root) return null;
      return [...loadedFiles.values()].find(file => file.kind === "file" && file.reference === reference) ?? null;
    },
    async load() {
      if (!accountKey) return;
      try {
        const [documents, root] = await Promise.all([
          bridge.workspaceContent ? content<WorkspaceContentSnapshot>("list") : Promise.resolve({ pages: [], browsers: [] }),
          bridge.workspaceFiles ? files<WorkspaceRoot | null>("getRoot") : Promise.resolve(null),
        ]);
        publish({ ...documents, root, status: "ready" });
        if (root) await listDirectory();
      } catch (error) { publish({ ...snapshot, status: "error", error: error instanceof Error ? error.message : String(error) }); }
    },
    async updatePage(id: string, next: Partial<WorkspacePageDraft>): Promise<WorkspacePage> {
      try { requireMetadataCapabilities(next); }
      catch (error) {
        pageOperationErrors.set(`updatePage:${id}`, errorMessage(error));
        publishPageSnapshot({ ...snapshot });
        throw error;
      }
      const current = snapshot.pages.find((page) => page.id === id);
      if (!current) {
        const error = new Error("This page is no longer available.");
        pageOperationErrors.set(`updatePage:${id}`, error.message);
        publishPageSnapshot({ ...snapshot });
        throw error;
      }
      pageOperationErrors.delete(`updatePage:${id}`);
      const state: PageWriteState = pageWriteStates.get(id) ?? { saved: current, savedVersion: 0, optimistic: {}, fieldVersions: new Map<PageDraftKey, number>(), errors: new Map<PageDraftKey, string>() };
      pageWriteStates.set(id, state);
      // The original native store replaces both text fields on every update.
      // Until the store advertises Spaces support, never send it a partial draft.
      const patch = pageDraft(hasSpacesCapabilities() ? next : { title: current.title, markdown: current.markdown, ...pageDraft(next) });
      const fields = Object.keys(patch) as PageDraftKey[];
      const version = ++pageWriteVersion;
      state.optimistic = { ...state.optimistic, ...patch };
      for (const field of fields) {
        state.fieldVersions.set(field, version);
        state.errors.delete(field);
      }
      // Each field retains its own optimistic edit until that edit is saved.
      // A later metadata save cannot erase text left unsaved by an earlier failure.
      pageWriteCounts.set(id, (pageWriteCounts.get(id) ?? 0) + 1);
      publishPageSnapshot({ ...snapshot, savingPageIds: [...pageWriteCounts.keys()], pages: snapshot.pages.map((page) => page.id === id ? { ...page, ...patch } : page) });
      const write = content<WorkspacePage>("updatePage", { ...patch, id });
      inFlightWrites.add(write);
      try {
        const saved = await write;
        if (version > state.savedVersion) {
          state.saved = reparentRemovedPage(saved);
          state.savedVersion = version;
        }
        for (const field of fields) {
          if (state.fieldVersions.get(field) !== version) continue;
          delete state.optimistic[field];
          state.fieldVersions.delete(field);
          state.errors.delete(field);
        }
        publishPageSnapshot({ ...snapshot, pages: snapshot.pages.map((page) => page.id === id ? { ...state.saved, ...state.optimistic } : page) });
        return saved;
      } catch (error) {
        for (const field of fields) if (state.fieldVersions.get(field) === version) state.errors.set(field, errorMessage(error));
        if (!fields.length) pageOperationErrors.set(`updatePage:${id}`, errorMessage(error));
        publishPageSnapshot({ ...snapshot });
        throw error;
      }
      finally {
        inFlightWrites.delete(write);
        const count = (pageWriteCounts.get(id) ?? 1) - 1;
        if (count === 0) pageWriteCounts.delete(id); else pageWriteCounts.set(id, count);
        if (count === 0 && state.fieldVersions.size === 0) pageWriteStates.delete(id);
        publishPageSnapshot({ ...snapshot, savingPageIds: [...pageWriteCounts.keys()] });
      }
    },
    async removePage(id: string) {
      pageOperationErrors.delete(`removePage:${id}`);
      try {
        const removed = await content<boolean>("removePage", { id });
        removedPageIds.add(id);
        pageWriteStates.delete(id);
        pageOperationErrors.delete(`updatePage:${id}`);
        for (const state of pageWriteStates.values()) {
          state.saved = reparentRemovedPage(state.saved);
          if (state.optimistic.parentId === id) state.optimistic = { ...state.optimistic, parentId: null };
        }
        publishPageSnapshot({ ...snapshot, pages: snapshot.pages.filter((page) => page.id !== id).map(reparentRemovedPage) });
        return removed;
      } catch (error) {
        pageOperationErrors.set(`removePage:${id}`, errorMessage(error));
        publishPageSnapshot({ ...snapshot });
        throw error;
      }
    },
    updateBrowser(id: string, update: { title?: string; url?: string; textContent?: string }) {
      if (disposed || !accountKey) return;
      const previous = snapshot.browsers.find((tab) => tab.id === id);
      const tab: WorkspaceBrowserContext = { id, title: update.title ?? previous?.title ?? "Browser", url: update.url ?? previous?.url ?? "", textContent: update.textContent ?? (update.url && update.url !== previous?.url ? "" : previous?.textContent ?? ""), updatedAt: Date.now() };
      // Blank new tabs have no page context to offer until navigation begins.
      if (!/^https?:\/\//i.test(tab.url)) return;
      publish({ ...snapshot, browsers: [tab, ...snapshot.browsers.filter((value) => value.id !== id)] });
      pendingBrowsers.set(id, tab);
      clearTimeout(browserTimers.get(id));
      browserTimers.set(id, setTimeout(() => {
        browserTimers.delete(id);
        const value = pendingBrowsers.get(id);
        pendingBrowsers.delete(id);
        if (value) {
          const write = content("saveBrowser", value);
          inFlightWrites.add(write);
          void write.catch((error) => publish({ ...snapshot, error: error instanceof Error ? error.message : String(error) })).finally(() => inFlightWrites.delete(write));
        }
      }, 200));
    },
    async flushBrowserContext() {
      await Promise.all([...inFlightWrites]);
      for (const [id, value] of pendingBrowsers) {
        clearTimeout(browserTimers.get(id)); browserTimers.delete(id); pendingBrowsers.delete(id);
        await content("saveBrowser", value);
      }
    },
    async removeBrowser(id: string) {
      clearTimeout(browserTimers.get(id)); browserTimers.delete(id); pendingBrowsers.delete(id);
      await content("removeBrowser", { id });
      publish({ ...snapshot, browsers: snapshot.browsers.filter((tab) => tab.id !== id) });
    },
    async chooseFolder() {
      const root = await files<WorkspaceRoot | null>("pickRoot");
      if (!root) return;
      loadedFiles.clear();
      publish({ ...snapshot, root });
      await listDirectory();
    },
    getFilesProvider(): WorkspaceFilesProvider | null {
      const root = snapshot.root;
      if (!root) return null;
      return { scopeKey: `${root.scopeKey}:${root.id}`, label: root.label, listDirectory,
        readText: (path) => files<AttachmentTextResult | null>("readText", { rootId: root.id, path }),
        readBytes: (path, maxBytes) => files<AttachmentBytesResult | null>("readBytes", { rootId: root.id, path, maxBytes }),
        resolveMedia: (path) => files<AttachmentMedia | null>("resolveMedia", { rootId: root.id, path }),
      };
    },
    dispose() {
      disposed = true;
      for (const timer of browserTimers.values()) clearTimeout(timer);
      browserTimers.clear(); pendingBrowsers.clear(); loadedFiles.clear(); listeners.clear();
      pageWriteStates.clear(); pageWriteCounts.clear(); pageOperationErrors.clear(); removedPageIds.clear();
    },
  };
}

export type LocalWorkspaceRuntime = ReturnType<typeof createLocalWorkspaceRuntime>;
