import type { WorkspacePage, WorkspacePageDraft } from "../../../../source/shared/workspace-content";
import type {
  WorkspaceCollaborationAccount,
  WorkspaceCollaborationAction,
  WorkspaceCollaborationActionArgs,
  WorkspaceCollaborationActionResults,
  WorkspaceCollaborationComment,
  WorkspaceCollaborationDocument,
  WorkspaceCollaborationLinkAccess,
  WorkspaceCollaborationMemberRole,
  WorkspaceCollaborationSharing,
  WorkspaceCollaborationTransport,
  WorkspacePageCollaborationRef,
} from "../../../../source/shared/workspace-collaboration";
import type { LocalWorkspaceRuntime } from "./workspace-runtime";

export interface WorkspacePageCollaborationSnapshot {
  readonly accounts: readonly WorkspaceCollaborationAccount[];
  readonly document: WorkspaceCollaborationDocument | null;
  readonly sharing: WorkspaceCollaborationSharing | null;
  readonly comments: readonly WorkspaceCollaborationComment[];
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly busy: boolean;
  readonly error?: string;
  readonly conflict?: {
    readonly remote: WorkspaceCollaborationDocument;
    readonly localTitle: string;
    readonly localMarkdown: string;
  };
}

export interface WorkspacePageCollaborationController {
  getSnapshot(): WorkspacePageCollaborationSnapshot;
  subscribe(listener: () => void): () => void;
  open(): Promise<void>;
  loadAccounts(): Promise<void>;
  publish(accountId: string): Promise<void>;
  refresh(): Promise<void>;
  updatePage(next: Partial<WorkspacePageDraft>): Promise<WorkspacePage>;
  loadSharing(): Promise<void>;
  invite(email: string, role: WorkspaceCollaborationMemberRole): Promise<void>;
  setRole(permissionId: string, role: WorkspaceCollaborationMemberRole): Promise<void>;
  removeMember(permissionId: string): Promise<void>;
  setLinkAccess(linkAccess: WorkspaceCollaborationLinkAccess): Promise<void>;
  loadComments(): Promise<void>;
  addComment(text: string): Promise<void>;
  removeComment(commentId: string): Promise<void>;
  acceptRemote(): Promise<void>;
  dispose(): void;
}

export interface WorkspacePageCollaborationOptions {
  readonly runtime: LocalWorkspaceRuntime;
  readonly pageId: string;
  readonly transport: WorkspaceCollaborationTransport;
  readonly assertCurrent?: () => void;
}

const failureMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
const sameText = (page: { title: string; markdown: string }, reference: WorkspacePageCollaborationRef) => page.title === reference.syncedTitle && page.markdown === reference.syncedMarkdown;
const sameDocument = (left: WorkspacePageCollaborationRef, right: WorkspacePageCollaborationRef) => left.accountId === right.accountId && left.documentId === right.documentId;
const mutationActions = new Set<WorkspaceCollaborationAction>(["publish", "save", "invite", "setRole", "removeMember", "setLinkAccess", "addComment", "removeComment"]);

/** Local drafts remain authoritative until a revision-checked Google write succeeds. */
export function createWorkspacePageCollaborationController(options: WorkspacePageCollaborationOptions): WorkspacePageCollaborationController {
  const { runtime, pageId, transport } = options;
  let snapshot: WorkspacePageCollaborationSnapshot = { accounts: [], document: null, sharing: null, comments: [], status: "idle", busy: false };
  const getSnapshot = (): WorkspacePageCollaborationSnapshot => snapshot;
  let disposed = false;
  let opened = false;
  let refreshTimer: number | undefined;
  let activeOperations = 0;
  let queuedPageOperations = 0;
  let remoteMutations = 0;
  let mutationGeneration = 0;
  let textGeneration = 0;
  let pageQueue: Promise<void> = Promise.resolve();
  let publishing = false;
  let syncBlocked: string | undefined;
  let observedPage = runtime.getSnapshot().pages.find((page) => page.id === pageId);
  let acknowledged = observedPage?.collaboration ?? null;
  const listeners = new Set<() => void>();

  const assertCurrent = () => {
    if (disposed) throw new Error("This shared page is no longer open.");
    options.assertCurrent?.();
  };
  const currentPage = () => {
    assertCurrent();
    const page = runtime.getSnapshot().pages.find((value) => value.id === pageId);
    if (!page) throw new Error("This page is no longer available.");
    return page;
  };
  const isCurrent = () => { try { assertCurrent(); return true; } catch { return false; } };
  const publishSnapshot = (patch: Partial<WorkspacePageCollaborationSnapshot> = {}) => {
    if (!isCurrent()) return;
    snapshot = { ...snapshot, ...patch, busy: activeOperations > 0 || queuedPageOperations > 0 || remoteMutations > 0 };
    for (const listener of listeners) listener();
  };
  const localWritePending = () => runtime.getSnapshot().savingPageIds?.includes(pageId) === true;
  const requireCapabilities = () => {
    if (!((runtime.getSnapshot().collaborationCapabilitiesVersion ?? 0) >= 1)) throw new Error("Restart Praxa with the updated local native app to use shared Google Docs pages.");
  };
  const reference = (): WorkspacePageCollaborationRef => {
    const stored = currentPage().collaboration;
    if (!stored) throw new Error("Create a shared document before using collaboration.");
    if (!acknowledged) acknowledged = stored;
    if (!sameDocument(acknowledged, stored)) throw new Error("This page's shared document changed. Reopen it before continuing.");
    return acknowledged;
  };
  const showConflict = (remote: WorkspaceCollaborationDocument) => {
    const page = currentPage();
    publishSnapshot({ document: remote, conflict: { remote, localTitle: page.title, localMarkdown: page.markdown } });
  };
  const referenceFor = (accountId: string, document: WorkspaceCollaborationDocument): WorkspacePageCollaborationRef => ({
    provider: "google-drive", accountId, documentId: document.id, documentUrl: document.documentUrl,
    revisionId: document.revisionId, role: document.role, syncedAt: Date.now(), syncedTitle: document.title, syncedMarkdown: document.markdown,
  });
  async function request<Action extends WorkspaceCollaborationAction>(action: Action, args: WorkspaceCollaborationActionArgs[Action]): Promise<WorkspaceCollaborationActionResults[Action]> {
    assertCurrent();
    const mutation = mutationActions.has(action);
    if (mutation) { remoteMutations += 1; mutationGeneration += 1; publishSnapshot(); }
    try {
      const result = await transport.request(action, args);
      assertCurrent();
      return result;
    } catch (error) { assertCurrent(); throw error; }
    finally { if (mutation) { remoteMutations -= 1; publishSnapshot(); } }
  }
  async function perform<T>(operation: () => Promise<T>): Promise<T> {
    assertCurrent();
    activeOperations += 1;
    publishSnapshot({ status: "loading", error: syncBlocked });
    try {
      const value = await operation();
      assertCurrent();
      publishSnapshot({ status: syncBlocked ? "error" : "ready", error: syncBlocked });
      return value;
    } catch (error) {
      publishSnapshot({ status: "error", error: failureMessage(error) });
      throw error;
    } finally { activeOperations -= 1; publishSnapshot(); }
  }
  function queuePage<T>(operation: () => Promise<T>): Promise<T> {
    assertCurrent();
    queuedPageOperations += 1;
    mutationGeneration += 1;
    publishSnapshot();
    const job = pageQueue.then(() => { assertCurrent(); return operation(); });
    pageQueue = job.then(() => undefined, () => undefined);
    return job.finally(() => { queuedPageOperations -= 1; publishSnapshot(); });
  }
  async function persistDocument(accountId: string, document: WorkspaceCollaborationDocument, applyText: boolean) {
    assertCurrent();
    requireCapabilities();
    const collaboration = referenceFor(accountId, document);
    await runtime.updatePage(pageId, { ...(applyText ? { title: document.title, markdown: document.markdown } : {}), collaboration });
    assertCurrent();
    acknowledged = collaboration;
    publishSnapshot({ document });
    startRefreshTimer();
  }
  const stopRemoteSaves = (error: unknown) => {
    syncBlocked = failureMessage(error);
    publishSnapshot({ document: snapshot.document ? { ...snapshot.document, canEdit: false, canShare: false } : null, error: syncBlocked });
  };
  const unsubscribeRuntime = runtime.subscribe(() => {
    if (!isCurrent()) return;
    const page = runtime.getSnapshot().pages.find((value) => value.id === pageId);
    if (page?.title !== observedPage?.title || page?.markdown !== observedPage?.markdown) textGeneration += 1;
    observedPage = page;
    if (page && snapshot.conflict) publishSnapshot({ conflict: { ...snapshot.conflict, localTitle: page.title, localMarkdown: page.markdown } });
  });

  async function refresh() {
    return perform(async () => {
      const ref = reference();
      const startTextGeneration = textGeneration;
      const startMutationGeneration = mutationGeneration;
      const startedWhileWriting = localWritePending() || queuedPageOperations > 0 || remoteMutations > 0;
      let document: WorkspaceCollaborationDocument;
      try { ({ document } = await request("read", { accountId: ref.accountId, documentId: ref.documentId })); }
      catch (error) { publishSnapshot({ document: null, sharing: null }); throw error; }
      const latestRef = reference();
      if (!sameDocument(ref, latestRef) || latestRef.revisionId !== ref.revisionId) return;
      const changed = document.revisionId !== ref.revisionId || !sameText(document, ref);
      const clean = !startedWhileWriting && textGeneration === startTextGeneration && mutationGeneration === startMutationGeneration && !localWritePending() && queuedPageOperations === 0 && remoteMutations === 0 && sameText(currentPage(), ref);
      if (!changed) {
        if (startedWhileWriting || textGeneration !== startTextGeneration || mutationGeneration !== startMutationGeneration || localWritePending() || queuedPageOperations > 0 || remoteMutations > 0) return;
        syncBlocked = undefined;
        publishSnapshot({ document, error: undefined });
        return;
      }
      if (!clean) { showConflict(document); return; }
      const applyGeneration = mutationGeneration + 1;
      await queuePage(async () => {
        if (textGeneration !== startTextGeneration || mutationGeneration !== applyGeneration || localWritePending() || remoteMutations > 0 || !sameText(currentPage(), ref)) { showConflict(document); return; }
        await persistDocument(ref.accountId, document, true);
        syncBlocked = undefined;
        publishSnapshot({ conflict: undefined, error: undefined });
      });
    });
  }
  const refreshWhenClean = () => {
    if (!isCurrent() || !opened || snapshot.busy || snapshot.conflict || syncBlocked || localWritePending()) return;
    try { const page = currentPage(); if (!page.collaboration || !sameText(page, reference())) return; }
    catch { return; }
    void refresh().catch(() => undefined);
  };
  const onVisible = () => { if (typeof document !== "undefined" && document.visibilityState === "visible") refreshWhenClean(); };
  function startRefreshTimer() {
    if (refreshTimer !== undefined || !opened || !isCurrent() || typeof window === "undefined" || typeof document === "undefined" || !currentPage().collaboration) return;
    refreshTimer = window.setInterval(() => { if (document.visibilityState === "visible") refreshWhenClean(); }, 12_000);
  }
  const attachFocusRefresh = () => {
    if (opened) return;
    opened = true;
    if (typeof window !== "undefined") window.addEventListener("focus", refreshWhenClean);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
    startRefreshTimer();
  };
  async function loadAccounts() {
    return perform(async () => { const result = await request("accounts", {}); publishSnapshot({ accounts: result.accounts }); });
  }
  async function sharingAction<Action extends "sharing" | "invite" | "setRole" | "removeMember" | "setLinkAccess">(action: Action, args: Omit<WorkspaceCollaborationActionArgs[Action], "accountId" | "documentId">) {
    return perform(async () => {
      const ref = reference();
      try {
        const result = await request(action, { ...args, accountId: ref.accountId, documentId: ref.documentId } as WorkspaceCollaborationActionArgs[Action]);
        publishSnapshot({ sharing: result.sharing });
      } catch (error) { publishSnapshot({ sharing: null, document: snapshot.document ? { ...snapshot.document, canShare: false } : null }); throw error; }
    });
  }
  async function commentsAction<Action extends "comments" | "addComment" | "removeComment">(action: Action, args: Omit<WorkspaceCollaborationActionArgs[Action], "accountId" | "documentId">) {
    let warning: string | undefined;
    await perform(async () => {
      const ref = reference();
      const result = await request(action, { ...args, accountId: ref.accountId, documentId: ref.documentId } as WorkspaceCollaborationActionArgs[Action]);
      if ("warning" in result && typeof result.warning === "string") warning = result.warning;
      publishSnapshot({ comments: result.comments });
    });
    if (warning) publishSnapshot({ error: syncBlocked ?? warning });
  }
  return {
    getSnapshot,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    async open() { assertCurrent(); attachFocusRefresh(); if (currentPage().collaboration) await refresh(); else await loadAccounts(); },
    loadAccounts,
    publish(accountId) {
      return perform(async () => {
        requireCapabilities();
        if (currentPage().collaboration || publishing) throw new Error("This page already has a shared document.");
        if (!accountId.trim()) throw new Error("Choose a connected Google Drive account.");
        publishing = true;
        try {
          await queuePage(async () => {
            const page = currentPage();
            const { document } = await request("publish", { accountId, localPageId: pageId, title: page.title, markdown: page.markdown });
            await persistDocument(accountId, document, false);
            syncBlocked = undefined;
            publishSnapshot({ conflict: undefined, error: undefined });
          });
        } catch (error) { stopRemoteSaves(error); throw error; }
        finally { publishing = false; }
      });
    },
    refresh,
    updatePage(next) {
      return perform(async () => {
        const page = currentPage();
        if (page.collaboration && next.title !== undefined && next.title !== page.collaboration.syncedTitle) throw new Error("Rename shared pages in Google Docs, then refresh this page.");
        if (publishing && next.title !== undefined && next.title !== page.title) throw new Error("Wait for the shared document to finish creating, then rename it in Google Docs.");
        if (page.collaboration && (next.title !== undefined || next.markdown !== undefined) && !snapshot.conflict && (!snapshot.document || snapshot.document.id !== page.collaboration.documentId || !snapshot.document.canEdit)) throw new Error("Open the shared document again to check editing access. Your local changes are saved.");
        const shouldSync = (next.title !== undefined || next.markdown !== undefined) && Boolean(page.collaboration || publishing);
        const localWrite = runtime.updatePage(pageId, next);
        // Attach rejection handling immediately even when another remote write holds the queue.
        void localWrite.catch(() => undefined);
        if (!shouldSync) { const saved = await localWrite; assertCurrent(); return saved; }
        return queuePage(async () => {
          const saved = await localWrite;
          assertCurrent();
          if (snapshot.conflict) { showConflict(snapshot.conflict.remote); return saved; }
          if (syncBlocked) throw new Error(syncBlocked);
          const ref = reference();
          if (!snapshot.document || snapshot.document.id !== ref.documentId || !snapshot.document.canEdit) throw new Error("Open the shared document again to check editing access. Your local changes are saved.");
          if (sameText(saved, ref)) return saved;
          try {
            const result = await request("save", { accountId: ref.accountId, documentId: ref.documentId, revisionId: ref.revisionId, title: saved.title, markdown: saved.markdown });
            if (result.conflict) { showConflict(result.document); return saved; }
            await persistDocument(ref.accountId, result.document, false);
            const conflict = getSnapshot().conflict;
            if (conflict?.remote.revisionId === result.document.revisionId && conflict.remote.title === result.document.title && conflict.remote.markdown === result.document.markdown) publishSnapshot({ conflict: undefined });
            return saved;
          } catch (error) { stopRemoteSaves(error); throw error; }
        });
      });
    },
    loadSharing: () => sharingAction("sharing", {}),
    invite: (email, role) => sharingAction("invite", { email, role }),
    setRole: (permissionId, role) => sharingAction("setRole", { permissionId, role }),
    removeMember: (permissionId) => sharingAction("removeMember", { permissionId }),
    setLinkAccess: (linkAccess) => sharingAction("setLinkAccess", { linkAccess }),
    loadComments: () => commentsAction("comments", {}),
    addComment: (text) => commentsAction("addComment", { text }),
    removeComment: (commentId) => commentsAction("removeComment", { commentId }),
    acceptRemote() {
      return perform(async () => {
        const conflict = snapshot.conflict;
        if (!conflict) return;
        const page = currentPage();
        const generation = textGeneration;
        const ref = reference();
        await queuePage(async () => {
          const current = currentPage();
          if (textGeneration !== generation || current.title !== page.title || current.markdown !== page.markdown || localWritePending()) { showConflict(conflict.remote); return; }
          await persistDocument(ref.accountId, conflict.remote, true);
          syncBlocked = undefined;
          publishSnapshot({ conflict: undefined, error: undefined });
        });
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribeRuntime();
      listeners.clear();
      if (refreshTimer !== undefined && typeof window !== "undefined") window.clearInterval(refreshTimer);
      refreshTimer = undefined;
      if (typeof window !== "undefined") window.removeEventListener("focus", refreshWhenClean);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    },
  };
}
