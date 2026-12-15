import { commandPaletteFilesFromCoordinator } from "../../../../production/command-palette-search-provider";
import type { EditorMcpReferenceProvider } from "./editor-mcp-reference-provider";
import { filterEditorSuggestionEntries, type EditorSuggestionController, type EditorSuggestionEntry } from "./editor-suggestion-provider";
import type { ContextReferenceChipMetadata, ContextReferenceProviderKind } from "./context-reference-model";

// Codex LDc: only these are top-level filters. Files, apps, skills and browser
// capabilities are sections under All, rather than additional invented tabs.
export type ComposerContextCategory = "all" | "people" | "pages" | "chats";
export type ComposerContextSectionCategory = "files" | "apps" | "skills" | "chats" | "pages" | "browser" | "screens" | "artifacts" | "sites";
export type ComposerContextReferenceKind = ContextReferenceProviderKind;
export interface ComposerContextReference {
  readonly providerId: string;
  readonly kind: ComposerContextReferenceKind;
  readonly id: string;
  readonly label: string;
}
export type ComposerContextInsert = EditorSuggestionEntry["insert"]
  | { readonly type: "file"; readonly agentId: string; readonly entryId: string; readonly label: string }
  | { readonly type: "app"; readonly id: string; readonly serverId: string; readonly label: string }
  | ({ readonly type: "context" } & ComposerContextReference);

export interface ComposerContextEntry {
  readonly key: string;
  readonly category: ComposerContextSectionCategory;
  readonly label: string;
  readonly detail?: string;
  readonly icon: "file" | "extensions" | "book-open" | "chat-bubble" | "calendar" | "page" | "browser" | "screen" | "folder" | "site";
  readonly iconUrl?: string;
  readonly provenance?: string;
  readonly searchTerms?: readonly string[];
  readonly completionQuery?: string;
  readonly submenu?: ComposerContextSource;
  readonly insert: ComposerContextInsert;
}

export interface ComposerContextSection {
  readonly id?: string;
  readonly category: ComposerContextSectionCategory;
  readonly title: string;
  readonly entries: readonly ComposerContextEntry[];
  readonly emptyState?: string | null;
  readonly isLoading?: boolean;
  readonly showTitle?: boolean;
  readonly queryMatchMode?: "local" | "source-ranked";
}

/** Supplies actual account/workspace state. Rich text stores opaque provider
 * identities only; source content is resolved by the coordinator at send time. */
export interface ComposerContextSource {
  readonly id: string;
  readonly category: ComposerContextSectionCategory;
  readonly title: string;
  readonly isAvailable?: () => boolean;
  readonly getEntries?: (query: string) => readonly ComposerContextEntry[];
  readonly search?: (query: string, signal: AbortSignal) => Promise<readonly ComposerContextEntry[]>;
  readonly subscribe?: (listener: () => void) => () => void;
  readonly emptyQueryLabel?: string;
  readonly queryMatchMode?: "local" | "source-ranked";
}

export interface ComposerContextProvider {
  getSections(query: string): readonly ComposerContextSection[];
  getCategories(): readonly ComposerContextCategory[];
  subscribe(listener: () => void): () => void;
  getSearchSections?(): readonly ComposerContextSection[];
  searchSections?(query: string, signal: AbortSignal): Promise<readonly ComposerContextSection[]>;
  searchFiles(query: string, signal: AbortSignal): Promise<readonly ComposerContextEntry[]>;
  recordRecent(entry: ComposerContextEntry): void;
}

export type ComposerContextNode =
  | { readonly type: "mention"; readonly attrs: { readonly id: string; readonly label: string } }
  | { readonly type: "workflowReference"; readonly attrs: { readonly id: string; readonly label: string; readonly iconId: string | null; readonly iconUrl: string | null } }
  | { readonly type: "contextReference"; readonly attrs: ContextReferenceChipMetadata };

/** Shared insertion projection. The provider's saved reference supplies identity
 * and label; the picker row supplies presentation only. */
export function composerContextNode(entry: ComposerContextEntry): ComposerContextNode {
  const reference = entry.insert;
  if (reference.type === "mention") return { type: "mention", attrs: { id: reference.id, label: reference.label } };
  if (reference.type === "workflow") return { type: "workflowReference", attrs: { id: reference.id, label: reference.label, iconId: reference.iconId ?? null, iconUrl: reference.iconUrl ?? null } };
  return { type: "contextReference", attrs: {
    label: reference.label, iconUrl: entry.iconUrl ?? null, provenance: entry.provenance ?? null,
    ...(reference.type === "file" ? { kind: "file", id: `${reference.agentId}:${reference.entryId}`, sourceAgentId: reference.agentId, entryId: reference.entryId }
      : reference.type === "app" ? { kind: "app", id: reference.id, providerIdentifier: reference.id,
          ...("providerId" in reference ? { providerId: reference.providerId, accountId: reference.accountId,
            accountToolkit: reference.accountToolkit, accountRevision: reference.accountRevision, conversationId: reference.conversationId }
            : { serverId: reference.serverId }) }
        : { kind: reference.kind, id: reference.id, providerId: reference.providerId }),
  } };
}

/** Capability-driven Codex picker over authenticated Grok/Composio data and
 * registered local providers. A People tab needs an actual people service. */
export function createComposerContextProvider(input: {
  readonly suggestions: EditorSuggestionController;
  readonly apps: EditorMcpReferenceProvider;
  readonly isAvailable: () => boolean;
  readonly getAccountKey: () => string | null;
  readonly isFileSearchAvailable: () => boolean;
  readonly searchMedia: (query: string, limit: number) => Promise<unknown>;
  readonly sources?: readonly ComposerContextSource[];
  readonly getAppSource?: (app: ComposerContextEntry) => ComposerContextSource | null;
}): ComposerContextProvider {
  const availableSources = () => (input.sources ?? []).filter((source) => source.isAvailable?.() !== false);
  const indexedFiles = async (query: string, signal: AbortSignal): Promise<readonly ComposerContextEntry[]> => {
    if (!input.isAvailable() || !input.isFileSearchAvailable() || signal.aborted || !query.trim()) return [];
    const accountKey = input.getAccountKey();
    const value = await input.searchMedia(query.trim(), 20);
    if (signal.aborted || !input.isAvailable() || accountKey !== input.getAccountKey()) return [];
    return commandPaletteFilesFromCoordinator(value).map((file): ComposerContextEntry => ({
      key: `file:${file.agentId}:${file.entryId}`, category: "files", label: file.fileName,
      detail: file.kind === "file" ? "File" : file.kind, provenance: `Chat ${file.agentId}`,
      icon: "file", insert: { type: "file", agentId: file.agentId, entryId: file.entryId, label: file.fileName },
    }));
  };
  return {
    getSections(query) {
      if (!input.isAvailable()) return [];
      const suggestions = input.suggestions.getSnapshot(), appSnapshot = input.apps.getSnapshot();
      const entries = filterEditorSuggestionEntries(suggestions.entries, query);
      const chats = entries.filter((entry) => entry.category === "assistants").map((entry): ComposerContextEntry => ({
        key: entry.key, category: "chats", label: entry.label, detail: entry.subtitle,
        icon: "chat-bubble", searchTerms: entry.keywords, insert: entry.insert,
      }));
      const skills = entries.filter((entry) => query.trim() && entry.category === "automations" && entry.isEnabled !== false).map((entry): ComposerContextEntry => ({
        key: entry.key, category: "skills", label: entry.label, detail: entry.subtitle,
        icon: entry.category === "automations" && entry.trigger != null ? "calendar" : "book-open",
        iconUrl: entry.icon.iconUrl, searchTerms: entry.keywords, insert: entry.insert,
      }));
      const apps = input.apps.getRows(query).map((entry): ComposerContextEntry => ({
        key: entry.key, category: "apps", label: entry.label, detail: entry.subtitle,
        icon: "extensions", iconUrl: entry.icon.iconUrl, provenance: entry.provenance ?? (entry.subtitle ? `Composio · ${entry.subtitle}` : "Composio"),
        searchTerms: entry.keywords, insert: entry.insert.type === "app" ? entry.insert
          : { type: "app", id: entry.id.slice(4), serverId: entry.insert.id.slice(4), label: entry.label },
      })).map((entry): ComposerContextEntry => {
        const submenu = input.getAppSource?.(entry);
        return submenu ? { ...entry, submenu } : entry;
      });
      return [
        { id: "apps", category: "apps", title: "Apps", entries: apps,
          isLoading: appSnapshot.status === "idle" || appSnapshot.status === "loading", emptyState: appSnapshot.status === "failed" ? "Unable to load apps" : null },
        { id: "skills", category: "skills", title: "Skills", entries: skills,
          isLoading: Boolean(query.trim()) && (suggestions.status === "idle" || suggestions.status === "loading"), emptyState: query.trim() && suggestions.status === "failed" ? "Unable to load skills" : null },
        { id: "threads", category: "chats", title: "Chats", entries: chats,
          isLoading: suggestions.status === "idle" || suggestions.status === "loading", emptyState: suggestions.status === "failed" ? "Unable to load chats" : null },
        ...availableSources().filter((source) => source.getEntries != null || !source.search).map((source): ComposerContextSection => ({
          id: source.id, category: source.category, title: source.title,
          entries: source.getEntries?.(query) ?? [], emptyState: query.trim() ? null : source.emptyQueryLabel,
          queryMatchMode: source.queryMatchMode,
        })),
      ];
    },
    getCategories() {
      return availableSources().some((source) => source.category === "pages") ? ["all", "pages", "chats"] : ["all", "chats"];
    },
    subscribe(listener) {
      const stops = [input.suggestions.subscribe(listener), input.apps.subscribe(listener),
        ...availableSources().flatMap((source) => source.subscribe ? [source.subscribe(listener)] : [])];
      return () => stops.forEach((stop) => stop());
    },
    getSearchSections() {
      if (!input.isAvailable()) return [];
      return [
        ...(input.isFileSearchAvailable() ? [{ id: "files", category: "files" as const, title: "Files", entries: [], emptyState: "Type to search for files" }] : []),
        ...availableSources().filter((source) => source.search).map((source): ComposerContextSection => ({
          id: source.id, category: source.category, title: source.title, entries: [], emptyState: source.emptyQueryLabel,
          queryMatchMode: source.queryMatchMode ?? "source-ranked",
        })),
      ];
    },
    async searchSections(query, signal) {
      if (!input.isAvailable() || signal.aborted) return [];
      const accountKey = input.getAccountKey();
      const sources = availableSources().filter((source) => source.search);
      let fileError = false;
      const [files, searches] = await Promise.all([indexedFiles(query, signal).catch((error) => {
        if (signal.aborted) throw error;
        fileError = true;
        return [];
      }), Promise.all(sources.map(async (source): Promise<ComposerContextSection> => {
        try {
          const values = await source.search!(query, signal);
          return { id: source.id, category: source.category, title: source.title, entries: values,
            emptyState: query.trim() ? null : source.emptyQueryLabel, queryMatchMode: source.queryMatchMode ?? "source-ranked" };
        } catch (error) {
          if (signal.aborted) throw error;
          return { id: source.id, category: source.category, title: source.title, entries: [], emptyState: `Unable to search ${source.title.toLowerCase()}` };
        }
      }))]);
      if (signal.aborted || !input.isAvailable() || accountKey !== input.getAccountKey()) return [];
      return [
        ...(input.isFileSearchAvailable() ? [{ id: "files", category: "files" as const, title: "Files", entries: files,
          emptyState: fileError ? "Unable to search files" : query.trim() ? null : "Type to search for files", queryMatchMode: "source-ranked" as const }] : []),
        ...searches,
      ];
    },
    searchFiles: indexedFiles,
    recordRecent(entry) {
      if (entry.insert.type === "file" || entry.insert.type === "app" || entry.insert.type === "context") return;
      const value = input.suggestions.getSnapshot().entries.find((candidate) => candidate.key === entry.key);
      if (value) input.suggestions.recordMentionRecent(value);
    },
  };
}
