import { createEmojiCatalogStore, type EmojiCatalogStore } from "../cards/transcript-card/emoji-catalog";
import { createComposerContextProvider, type ComposerContextProvider, type ComposerContextSource } from "./composer-context-provider";
import { createEditorMcpReferenceProvider, type EditorMcpReferenceSource } from "./editor-mcp-reference-provider";
import { createComposerEditorSuggestionAdapter, type EditorSuggestionRecentsState } from "./editor-suggestion-production-adapter";
import type { EditorSuggestionSource } from "./editor-suggestion-provider";
import type { PromptEditorProviders } from "./rich-text-editor";

export interface ScopedComposerProviderScope {
  readonly accountKey: string | null;
  readonly agentId: string | null;
  readonly allowEveryone?: boolean;
}

export interface ScopedComposerProviderOwner {
  readonly providers: PromptEditorProviders;
  setScope(scope: ScopedComposerProviderScope): void;
  setConnected(connected: boolean): void;
  refresh(): Promise<void>;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

export interface ScopedComposerProviderOptions {
  readonly source: EditorSuggestionSource;
  readonly apps: EditorMcpReferenceSource;
  /** A supplied catalog is borrowed; only an internally created store is disposed. */
  readonly catalogStore?: EmojiCatalogStore;
  readonly recents?: EditorSuggestionRecentsState;
  readonly sources?: readonly ComposerContextSource[];
  readonly isFileSearchAvailable?: () => boolean;
  readonly searchMedia?: (query: string, limit: number) => Promise<unknown>;
  readonly includeAllAgentsForMentions?: () => boolean;
}

/** Suggestions, app references and async reads belong to this composer alone. */
export function createScopedComposerProviderOwner(input: ScopedComposerProviderOptions): ScopedComposerProviderOwner {
  let scope: ScopedComposerProviderScope = { accountKey: null, agentId: null };
  let connected = false;
  let disposed = false;
  let updating = false;
  let generation = 0;
  let pendingRefresh: { generation: number; promise: Promise<void> } | null = null;
  const listeners = new Set<() => void>();
  const searches = new Set<AbortController>();
  const catalogStore = input.catalogStore ?? createEmojiCatalogStore();
  const isAvailable = () => !disposed && !updating && connected && scope.accountKey != null;
  const emit = () => {
    if (!disposed && !updating) for (const listener of [...listeners]) listener();
  };
  const recents: EditorSuggestionRecentsState | undefined = input.recents == null ? undefined : {
    get: () => !disposed && connected && scope.accountKey != null ? input.recents!.get() : { mentionRecents: [], emojiRecents: [] },
    recordEmojiRecent: (emoji) => { if (isAvailable()) input.recents?.recordEmojiRecent?.(emoji); }
  };
  // The owner handles transport once, rather than letting a shared controller
  // retain a main-chat scope while a side-chat composer is selected.
  const suggestions = createComposerEditorSuggestionAdapter({
    source: {
      listAgents: (options) => input.source.listAgents(options),
      getAgentWorkflows: (args, options) => input.source.getAgentWorkflows(args, options)
    },
    catalogStore,
    recents,
    includeAllAgentsForMentions: input.includeAllAgentsForMentions
  });
  const apps = createEditorMcpReferenceProvider(input.apps);
  const context = createComposerContextProvider({
    suggestions: suggestions.controller,
    apps,
    isAvailable,
    getAccountKey: () => scope.accountKey,
    isFileSearchAvailable: () => input.searchMedia != null && input.isFileSearchAvailable?.() === true,
    searchMedia: (query, limit) => input.searchMedia?.(query, limit) ?? Promise.resolve([]),
    sources: input.sources
  });

  function abortSearches(): void {
    for (const controller of [...searches]) controller.abort();
    searches.clear();
  }

  async function scopedSearch<T>(signal: AbortSignal, read: (signal: AbortSignal) => Promise<readonly T[]>): Promise<readonly T[]> {
    if (!isAvailable() || signal.aborted) return [];
    const expectedGeneration = generation;
    const controller = new AbortController();
    const abort = () => controller.abort();
    searches.add(controller);
    signal.addEventListener("abort", abort, { once: true });
    const current = () => isAvailable() && generation === expectedGeneration && !controller.signal.aborted;
    try {
      const values = await read(controller.signal);
      return current() ? values : [];
    } catch (error) {
      if (!current()) return [];
      throw error;
    } finally {
      signal.removeEventListener("abort", abort);
      searches.delete(controller);
    }
  }

  const scopedContext: ComposerContextProvider = {
    ...context,
    getCategories: () => isAvailable() ? context.getCategories() : ["all"],
    subscribe: (listener) => owner.subscribe(listener),
    searchFiles: (query, signal) => scopedSearch(signal, (next) => context.searchFiles(query, next)),
    searchSections: (query, signal) => scopedSearch(signal, (next) => context.searchSections?.(query, next) ?? Promise.resolve([])),
    recordRecent: (entry) => { if (isAvailable()) context.recordRecent(entry); }
  };
  const base = suggestions.providers;
  const providers: PromptEditorProviders = {
    ...base,
    mention: base.mention == null ? undefined : {
      ...base.mention,
      getMembers: (query) => isAvailable() ? base.mention!.getMembers(query) : [],
      getWorkflows: (query) => isAvailable() ? base.mention!.getWorkflows?.(query) ?? [] : [],
      getMcpReferences: () => isAvailable() ? apps.getRows() : [],
      getRecents: () => isAvailable() ? base.mention!.getRecents?.() ?? [] : [],
      recordRecent: (value) => { if (isAvailable()) base.mention!.recordRecent?.(value); }
    },
    workflow: base.workflow == null ? undefined : {
      ...base.workflow,
      getWorkflows: (query) => isAvailable() ? base.workflow!.getWorkflows(query) : []
    },
    emoji: base.emoji == null ? undefined : {
      ...base.emoji,
      getRows: (query) => isAvailable() ? base.emoji!.getRows(query) : [],
      getRecents: () => isAvailable() ? base.emoji!.getRecents?.() ?? [] : [],
      recordRecent: (id) => { if (isAvailable()) base.emoji!.recordRecent?.(id); }
    },
    context: scopedContext
  };

  function updateScope(): void {
    updating = true;
    generation += 1;
    pendingRefresh = null;
    abortSearches();
    const active = connected ? scope : { accountKey: null, agentId: null };
    suggestions.setScope(active);
    apps.setScope(active);
    updating = false;
    emit();
  }

  const stops: Array<() => void> = [];
  const owner: ScopedComposerProviderOwner = {
    providers,
    setScope(next) {
      if (disposed || scope.accountKey === next.accountKey && scope.agentId === next.agentId
        && (scope.allowEveryone ?? true) === (next.allowEveryone ?? true)) return;
      scope = { accountKey: next.accountKey, agentId: next.agentId, allowEveryone: next.allowEveryone };
      updateScope();
      if (isAvailable()) void owner.refresh();
    },
    setConnected(next) {
      if (disposed || next === connected) return;
      connected = next;
      updateScope();
      if (isAvailable()) void owner.refresh();
    },
    refresh() {
      if (!isAvailable()) return Promise.resolve();
      if (pendingRefresh?.generation === generation) return pendingRefresh.promise;
      const expectedGeneration = generation;
      const promise = Promise.all([suggestions.refresh(), apps.refresh()]).then(() => {});
      const record = { generation: expectedGeneration, promise };
      pendingRefresh = record;
      void promise.finally(() => { if (pendingRefresh === record) pendingRefresh = null; });
      return promise;
    },
    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      abortSearches();
      for (const stop of stops) stop();
      suggestions.dispose();
      apps.dispose();
      if (input.catalogStore == null) catalogStore.dispose();
      listeners.clear();
      pendingRefresh = null;
    }
  };
  stops.push(suggestions.controller.subscribe(emit), apps.subscribe(emit), catalogStore.subscribe(emit));
  for (const source of input.sources ?? []) if (source.subscribe != null) stops.push(source.subscribe(emit));
  const transport = input.source.subscribeTransportState?.((state) => owner.setConnected(state === "connected"));
  if (transport != null) stops.push(() => transport.dispose());
  return owner;
}
