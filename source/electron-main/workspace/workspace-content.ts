import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, mkdir, open, rename, unlink } from "node:fs/promises";
import path from "node:path";
import type { WorkspacePageCollaborationRef } from "../../shared/workspace-collaboration.js";
import {
  WORKSPACE_CONTENT_LIMITS,
  WORKSPACE_CONTENT_PROVIDER_ID,
  WORKSPACE_COLLABORATION_CAPABILITIES_VERSION,
  WORKSPACE_PAGE_CAPABILITIES_VERSION,
  type ResolvedWorkspaceContentReference,
  type WorkspaceBrowserContext,
  type WorkspaceContentAction,
  type WorkspaceContentActionArgs,
  type WorkspaceContentActionResults,
  type WorkspaceContentReference,
  type WorkspaceContentSnapshot,
  type WorkspacePage,
  type WorkspacePageDraft,
  type WorkspacePageMetadata,
  type WorkspacePageComment,
  type WorkspacePageRevision,
} from "../../shared/workspace-content.js";

interface PersistedWorkspaceContent {
  version: 1;
  pages: WorkspacePage[];
  browsers: WorkspaceBrowserContext[];
}

export interface WorkspaceContentStoreDependencies {
  readonly dataDir: string;
  /** This must come from the trusted main-process account session, never renderer arguments. */
  readonly getAccountKey: () => string | null;
}

export interface WorkspaceContentStore {
  list(): Promise<WorkspaceContentSnapshot>;
  createPage(args?: Partial<WorkspacePageDraft>): Promise<WorkspacePage>;
  updatePage(args: WorkspaceContentActionArgs["updatePage"]): Promise<WorkspacePage>;
  removePage(args: { id: string }): Promise<boolean>;
  saveBrowser(args: WorkspaceContentActionArgs["saveBrowser"]): Promise<WorkspaceBrowserContext>;
  removeBrowser(args: { id: string }): Promise<boolean>;
  resolveReference(args: WorkspaceContentReference): Promise<ResolvedWorkspaceContentReference | null>;
  dispatch<Action extends WorkspaceContentAction>(action: Action, args: WorkspaceContentActionArgs[Action]): Promise<WorkspaceContentActionResults[Action]>;
  /** Call when the trusted account session changes to fence any pending reads or writes. */
  reset(): void;
}

function object(value: unknown): Record<string, unknown> {
  if (value == null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid workspace request.");
  return value as Record<string, unknown>;
}

function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value)) throw new Error("Invalid workspace item.");
  return value;
}

function title(value: unknown, fallback = "Untitled"): string {
  if (typeof value !== "string") throw new Error("A page title must be text.");
  if (value.length > WORKSPACE_CONTENT_LIMITS.titleCharacters) throw new Error("The title is too long.");
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim() || fallback;
}

function markdown(value: unknown): string {
  if (typeof value !== "string") throw new Error("Page content must be Markdown text.");
  if (value.length > WORKSPACE_CONTENT_LIMITS.markdownCharacters) throw new Error("This page has reached its content limit.");
  return value;
}

function browserUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 8192) throw new Error("Invalid browser address.");
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:" && url.href !== "about:blank") throw new Error("Unsupported browser address.");
    if (url.username || url.password) throw new Error("Browser addresses cannot include credentials.");
    return url.href;
  } catch {
    throw new Error("Use an HTTP or HTTPS browser address.");
  }
}

function timestamp(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 8_640_000_000_000_000) throw new Error("Invalid workspace timestamp.");
  return value;
}

function comments(value: unknown): WorkspacePageComment[] {
  if (!Array.isArray(value) || value.length > WORKSPACE_CONTENT_LIMITS.comments) throw new Error("This page has too many comments.");
  const result = value.map((entry) => {
    const comment = object(entry);
    if (typeof comment.text !== "string" || !comment.text.trim() || comment.text.length > WORKSPACE_CONTENT_LIMITS.commentCharacters) throw new Error("A comment must contain text within the comment limit.");
    return { id: identifier(comment.id), text: comment.text, createdAt: timestamp(comment.createdAt) };
  });
  if (new Set(result.map((comment) => comment.id)).size !== result.length) throw new Error("Duplicate page comments.");
  return result;
}

function revisions(value: unknown): WorkspacePageRevision[] {
  if (!Array.isArray(value) || value.length > WORKSPACE_CONTENT_LIMITS.revisions) throw new Error("Invalid page history.");
  const result = value.map((entry) => {
    const revision = object(entry);
    return { id: identifier(revision.id), title: title(revision.title), markdown: markdown(revision.markdown), savedAt: timestamp(revision.savedAt) };
  });
  if (new Set(result.map((revision) => revision.id)).size !== result.length || result.reduce((total, revision) => total + revision.title.length + revision.markdown.length, 0) > WORKSPACE_CONTENT_LIMITS.revisionCharacters) throw new Error("Page history is too large.");
  return result;
}

function collaboration(value: unknown): WorkspacePageCollaborationRef | null {
  if (value === null) return null;
  const ref = object(value);
  if (ref.provider !== "google-drive") throw new Error("Unsupported shared page provider.");
  if (typeof ref.accountId !== "string" || ref.accountId.length > 1024) throw new Error("Invalid shared page connection.");
  let accounts: unknown;
  try { accounts = JSON.parse(ref.accountId); } catch { throw new Error("Invalid shared page connection."); }
  if (!Array.isArray(accounts) || accounts.length !== 2 || accounts.some((account) => typeof account !== "string" || account.length > 400 || !/^praxa:[a-zA-Z0-9_-]+:[^\u0000-\u0020\u007f]+$/.test(account))) throw new Error("Invalid shared page connection.");
  if (typeof ref.documentId !== "string" || !/^[a-zA-Z0-9_-]{1,300}$/.test(ref.documentId)) throw new Error("Invalid shared document.");
  const documentUrl = `https://docs.google.com/document/d/${ref.documentId}/edit`;
  if (ref.documentUrl !== documentUrl) throw new Error("Invalid shared document address.");
  if (typeof ref.revisionId !== "string" || ref.revisionId.length > 8192 || /[\u0000-\u001f\u007f]/.test(ref.revisionId)) throw new Error("Invalid shared document revision.");
  if (ref.role !== "owner" && ref.role !== "writer" && ref.role !== "commenter" && ref.role !== "reader") throw new Error("Invalid shared document role.");
  return {
    provider: "google-drive",
    accountId: ref.accountId,
    documentId: ref.documentId,
    documentUrl,
    revisionId: ref.revisionId,
    role: ref.role,
    syncedAt: timestamp(ref.syncedAt),
    syncedTitle: title(ref.syncedTitle),
    syncedMarkdown: markdown(ref.syncedMarkdown),
  };
}

function metadata(input: Record<string, unknown>, previous?: WorkspacePageMetadata): Required<WorkspacePageMetadata> {
  const kind = input.kind === undefined ? previous?.kind ?? "page" : input.kind;
  if (kind !== "page" && kind !== "folder" && kind !== "site") throw new Error("Invalid workspace item kind.");
  const parent = input.parentId === undefined ? previous?.parentId ?? null : input.parentId;
  const favorite = input.favorite === undefined ? previous?.favorite ?? false : input.favorite;
  if (typeof favorite !== "boolean") throw new Error("Invalid favorite setting.");
  const trashed = input.trashedAt === undefined ? previous?.trashedAt ?? null : input.trashedAt;
  const icon = input.icon === undefined ? previous?.icon ?? "" : input.icon;
  if (typeof icon !== "string" || icon.length > WORKSPACE_CONTENT_LIMITS.iconCharacters || /[\u0000-\u001f\u007f]/.test(icon)) throw new Error("Invalid page icon.");
  const url = input.url === undefined ? previous?.url ?? "" : input.url;
  if (typeof url !== "string" || (url !== "" && !/^https?:\/\//i.test(url))) throw new Error("Use an HTTP or HTTPS site address.");
  const sharedDocument = collaboration(input.collaboration === undefined ? previous?.collaboration ?? null : input.collaboration);
  if (sharedDocument && kind !== "page") throw new Error("Only pages can be linked to a shared document.");
  return {
    kind,
    parentId: parent == null ? null : identifier(parent),
    favorite,
    trashedAt: trashed === null ? null : timestamp(trashed),
    icon,
    url: url === "" ? "" : browserUrl(url),
    comments: comments(input.comments === undefined ? previous?.comments ?? [] : input.comments),
    collaboration: sharedDocument,
  };
}

function validateHierarchy(pages: readonly WorkspacePage[]) {
  const byId = new Map(pages.map((page) => [page.id, page]));
  for (const page of pages) {
    const seen = new Set([page.id]);
    let current = page;
    while (current.parentId) {
      const parent = byId.get(current.parentId);
      if (!parent) throw new Error("The parent page is no longer in your workspace.");
      if (parent.kind === "site") throw new Error("Sites cannot contain other workspace items.");
      if (seen.has(parent.id)) throw new Error("A page cannot be moved inside itself or one of its children.");
      seen.add(parent.id);
      if (seen.size > WORKSPACE_CONTENT_LIMITS.pageDepth) throw new Error("This page is nested too deeply.");
      current = parent;
    }
  }
}

function isInTrash(page: WorkspacePage, pages: readonly WorkspacePage[]): boolean {
  const byId = new Map(pages.map((item) => [item.id, item]));
  const seen = new Set<string>();
  let current: WorkspacePage | undefined = page;
  while (current) {
    if (current.trashedAt != null || seen.has(current.id)) return true;
    seen.add(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return false;
}

function validateParent(page: WorkspacePage, pages: readonly WorkspacePage[]) {
  if (!page.parentId) return;
  const parent = pages.find((item) => item.id === page.parentId);
  if (!parent) throw new Error("The parent page is no longer in your workspace.");
  if (isInTrash(parent, pages)) throw new Error("Restore the parent page before adding items to it.");
}

function previousVersions(page: WorkspacePage): WorkspacePageRevision[] {
  const history: WorkspacePageRevision[] = [{ id: randomUUID(), title: page.title, markdown: page.markdown, savedAt: page.updatedAt }, ...(page.revisions ?? [])];
  let characters = 0;
  return history.slice(0, WORKSPACE_CONTENT_LIMITS.revisions).filter((revision) => {
    characters += revision.title.length + revision.markdown.length;
    return characters <= WORKSPACE_CONTENT_LIMITS.revisionCharacters;
  });
}

function readPersisted(value: unknown): PersistedWorkspaceContent {
  const data = object(value);
  if (data.version !== 1 || !Array.isArray(data.pages) || !Array.isArray(data.browsers)) throw new Error("Invalid workspace data.");
  if (data.pages.length > WORKSPACE_CONTENT_LIMITS.pages || data.browsers.length > WORKSPACE_CONTENT_LIMITS.browsers) throw new Error("Workspace data is too large.");
  const pages = data.pages.map((entry) => {
    const page = object(entry);
    return { id: identifier(page.id), title: title(page.title), markdown: markdown(page.markdown), createdAt: timestamp(page.createdAt), updatedAt: timestamp(page.updatedAt), ...metadata(page), revisions: revisions(page.revisions ?? []) };
  });
  const browsers = data.browsers.map((entry) => {
    const browser = object(entry);
    if (typeof browser.textContent !== "string" || browser.textContent.length > WORKSPACE_CONTENT_LIMITS.browserTextCharacters) throw new Error("Invalid browser context.");
    return { id: identifier(browser.id), title: title(browser.title, "Browser"), url: browserUrl(browser.url), textContent: browser.textContent, updatedAt: timestamp(browser.updatedAt) };
  });
  if (new Set(pages.map((page) => page.id)).size !== pages.length || new Set(browsers.map((browser) => browser.id)).size !== browsers.length) throw new Error("Duplicate workspace items.");
  validateHierarchy(pages);
  return { version: 1, pages, browsers };
}

/** Account-owned local Pages and captured browser text, with no renderer-selected filesystem paths. */
export function createWorkspaceContentStore(deps: WorkspaceContentStoreDependencies): WorkspaceContentStore {
  const directory = path.join(deps.dataDir, "workspace-content");
  let pending: Promise<unknown> = Promise.resolve();
  let generation = 0;
  let observedAccount: string | null = null;

  function captureAccount() {
    const key = deps.getAccountKey();
    if (key !== observedAccount) { observedAccount = key; generation += 1; }
    if (typeof key !== "string" || key.trim().length === 0 || key.length > 4096) throw new Error("Sign in to use your local workspace.");
    return { key, generation, filename: path.join(directory, `${createHash("sha256").update(key).digest("hex")}.json`) };
  }

  function assertAccount(account: ReturnType<typeof captureAccount>) {
    if (generation !== account.generation || deps.getAccountKey() !== account.key) throw new Error("Your account changed. Open the workspace again.");
  }

  async function load(account: ReturnType<typeof captureAccount>): Promise<PersistedWorkspaceContent> {
    assertAccount(account);
    let file;
    try { file = await open(account.filename, constants.O_RDONLY | constants.O_NOFOLLOW); }
    catch (error) {
      assertAccount(account);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, pages: [], browsers: [] };
      throw error;
    }
    try {
      const stat = await file.stat();
      assertAccount(account);
      if (!stat.isFile() || stat.size > WORKSPACE_CONTENT_LIMITS.fileBytes) throw new Error("Local workspace content is too large.");
      // Read at most the advertised size plus one byte; a file growing during the
      // read cannot turn a bounded local document request into an unbounded read.
      const buffer = Buffer.allocUnsafe(stat.size + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, null);
        assertAccount(account);
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      if (offset > stat.size) throw new Error("Local workspace content changed while it was read. Try again.");
      const contents = buffer.subarray(0, offset).toString("utf8");
      assertAccount(account);
      if (Buffer.byteLength(contents, "utf8") > WORKSPACE_CONTENT_LIMITS.fileBytes) throw new Error("Local workspace content is too large.");
      return readPersisted(JSON.parse(contents));
    } finally { await file.close(); }
  }

  async function save(account: ReturnType<typeof captureAccount>, data: PersistedWorkspaceContent) {
    assertAccount(account);
    const contents = JSON.stringify(data);
    if (Buffer.byteLength(contents, "utf8") > WORKSPACE_CONTENT_LIMITS.fileBytes) throw new Error("Your local workspace has reached its storage limit. Remove an unused page or browser tab.");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    assertAccount(account);
    await chmod(directory, 0o700);
    assertAccount(account);
    const temporaryPath = path.join(directory, `.${randomUUID()}.tmp`);
    let file;
    try {
      file = await open(temporaryPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      assertAccount(account);
      await file.writeFile(contents, { encoding: "utf8" });
      await file.sync();
      await file.close();
      file = undefined;
      assertAccount(account);
      await rename(temporaryPath, account.filename);
      assertAccount(account);
    } catch (error) {
      await file?.close().catch(() => undefined);
      await unlink(temporaryPath).catch(() => undefined);
      throw error;
    }
  }

  function transact<Result>(operation: (data: PersistedWorkspaceContent, account: ReturnType<typeof captureAccount>) => Promise<Result>): Promise<Result> {
    let account: ReturnType<typeof captureAccount>;
    try { account = captureAccount(); } catch (error) { return Promise.reject(error); }
    const result = pending.then(async () => {
      assertAccount(account);
      const data = await load(account);
      const value = await operation(data, account);
      assertAccount(account);
      return value;
    });
    pending = result.catch(() => undefined);
    return result;
  }

  const store: WorkspaceContentStore = {
    list: () => transact(async (data) => ({ pages: data.pages.sort((a, b) => b.updatedAt - a.updatedAt), browsers: data.browsers.sort((a, b) => b.updatedAt - a.updatedAt), pageCapabilitiesVersion: WORKSPACE_PAGE_CAPABILITIES_VERSION, collaborationCapabilitiesVersion: WORKSPACE_COLLABORATION_CAPABILITIES_VERSION })),
    createPage: (args = {}) => transact(async (data, account) => {
      const input = object(args);
      if (input.revisions !== undefined) throw new Error("Page history is maintained automatically.");
      if (data.pages.length >= WORKSPACE_CONTENT_LIMITS.pages) throw new Error("You have reached the local page limit.");
      const now = Date.now();
      const page: WorkspacePage = { id: randomUUID(), title: title(input.title ?? "Untitled"), markdown: markdown(input.markdown ?? ""), createdAt: now, updatedAt: now, ...metadata(input), revisions: [] };
      validateParent(page, data.pages);
      validateHierarchy([...data.pages, page]);
      data.pages.push(page);
      await save(account, data);
      return page;
    }),
    updatePage: (args) => transact(async (data, account) => {
      const input = object(args);
      if (input.revisions !== undefined) throw new Error("Page history is maintained automatically.");
      const id = identifier(input.id);
      const index = data.pages.findIndex((page) => page.id === id);
      const previous = data.pages[index];
      if (previous == null) throw new Error("This page is no longer in your workspace.");
      const nextTitle = input.title === undefined ? previous.title : title(input.title);
      const nextMarkdown = input.markdown === undefined ? previous.markdown : markdown(input.markdown);
      const page: WorkspacePage = { ...previous, ...metadata(input, previous), title: nextTitle, markdown: nextMarkdown, revisions: nextTitle !== previous.title || nextMarkdown !== previous.markdown ? previousVersions(previous) : previous.revisions ?? [], updatedAt: Date.now() };
      if (input.parentId !== undefined) validateParent(page, data.pages);
      validateHierarchy(data.pages.map((item) => item.id === id ? page : item));
      data.pages[index] = page;
      await save(account, data);
      return page;
    }),
    removePage: (args) => transact(async (data, account) => {
      const id = identifier(object(args).id);
      const index = data.pages.findIndex((page) => page.id === id);
      if (index < 0) return false;
      data.pages.splice(index, 1);
      // Removing a container must not destroy its children's content or leave
      // dangling parent IDs. Each child becomes an independent workspace item.
      data.pages = data.pages.map((page) => page.parentId === id ? { ...page, parentId: null, updatedAt: Date.now() } : page);
      await save(account, data);
      return true;
    }),
    saveBrowser: (args) => transact(async (data, account) => {
      const input = object(args);
      const id = identifier(input.id);
      const index = data.browsers.findIndex((browser) => browser.id === id);
      if (index < 0 && data.browsers.length >= WORKSPACE_CONTENT_LIMITS.browsers) throw new Error("You have reached the local browser-tab limit.");
      if (typeof input.textContent !== "string") throw new Error("Browser context must be text.");
      const capturedTitle = typeof input.title === "string" ? input.title.slice(0, WORKSPACE_CONTENT_LIMITS.titleCharacters) : input.title ?? "Browser";
      const browser: WorkspaceBrowserContext = { id, title: title(capturedTitle, "Browser"), url: browserUrl(input.url), textContent: input.textContent.slice(0, WORKSPACE_CONTENT_LIMITS.browserTextCharacters), updatedAt: Date.now() };
      if (index < 0) data.browsers.push(browser); else data.browsers[index] = browser;
      await save(account, data);
      return browser;
    }),
    removeBrowser: (args) => transact(async (data, account) => {
      const id = identifier(object(args).id);
      const index = data.browsers.findIndex((browser) => browser.id === id);
      if (index < 0) return false;
      data.browsers.splice(index, 1);
      await save(account, data);
      return true;
    }),
    resolveReference: (args) => transact(async (data) => {
      const input = object(args);
      if (input.providerId !== WORKSPACE_CONTENT_PROVIDER_ID || (input.kind !== "page" && input.kind !== "browser")) return null;
      const id = identifier(input.id);
      if (input.kind === "page") {
        const page = data.pages.find((item) => item.id === id);
        return page == null || (page.kind ?? "page") !== "page" || isInTrash(page, data.pages) ? null : { label: page.title, content: page.markdown.slice(0, WORKSPACE_CONTENT_LIMITS.referenceCharacters), mimeType: "text/markdown" };
      }
      const browser = data.browsers.find((item) => item.id === id);
      return browser == null ? null : { label: browser.title, content: browser.textContent.slice(0, WORKSPACE_CONTENT_LIMITS.referenceCharacters), url: browser.url, mimeType: "text/plain" };
    }),
    async dispatch(action, args) {
      switch (action) {
        case "list": return store.list() as Promise<WorkspaceContentActionResults[typeof action]>;
        case "createPage": return store.createPage(args as WorkspaceContentActionArgs["createPage"]) as Promise<WorkspaceContentActionResults[typeof action]>;
        case "updatePage": return store.updatePage(args as WorkspaceContentActionArgs["updatePage"]) as Promise<WorkspaceContentActionResults[typeof action]>;
        case "removePage": return store.removePage(args as WorkspaceContentActionArgs["removePage"]) as Promise<WorkspaceContentActionResults[typeof action]>;
        case "saveBrowser": return store.saveBrowser(args as WorkspaceContentActionArgs["saveBrowser"]) as Promise<WorkspaceContentActionResults[typeof action]>;
        case "removeBrowser": return store.removeBrowser(args as WorkspaceContentActionArgs["removeBrowser"]) as Promise<WorkspaceContentActionResults[typeof action]>;
        case "resolveReference": return store.resolveReference(args as WorkspaceContentActionArgs["resolveReference"]) as Promise<WorkspaceContentActionResults[typeof action]>;
        default: throw new Error("Unsupported workspace action.");
      }
    },
    reset() { generation += 1; observedAccount = deps.getAccountKey(); },
  };
  return store;
}
