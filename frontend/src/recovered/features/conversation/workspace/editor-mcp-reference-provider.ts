import type {
  McpCatalogEntry,
  McpDesktopBridge,
  McpServerState,
  McpServerSummary,
  Unsubscribe,
} from "../../../contracts/desktop-bridge";
import {
  filterEditorSuggestionEntries,
  type EditorMcpSuggestion,
} from "./editor-suggestion-provider";
import type { PraxaConnectionSnapshot } from "../../../../../../source/shared/praxa-connections";
import type { ContextReferenceChipMetadata } from "./context-reference-model";

// Immutable e9n MCP-reference branch: getMcpReferences projects tools rows
// from serverIdentifier/name/accountKey/serverId/status/icon and inserts an
// mcp:${serverId} workflow-reference node. The current bridge's list/catalog
// methods produce the legacy local route. Native Praxa chats instead project
// canonical account records; the two independent account IDs are never joined.
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4506017
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4514725
// @evidence src/app/dist/renderer/assets/index-UbX-y3il.js#byteOffset=4515910
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=5653400
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=5664683
// @evidence recovered/frontend/app/assets/index-UbX-y3il.js#byteOffset=5666163

export interface EditorMcpReferenceScope {
  readonly accountKey: string | null;
  readonly agentId: string | null;
}

export type EditorMcpReferenceStatus = "idle" | "loading" | "ready" | "empty" | "failed" | "unavailable" | "cancelled";

export interface EditorMcpReferenceSnapshot {
  readonly status: EditorMcpReferenceStatus;
  readonly rows: readonly EditorMcpSuggestion[];
  readonly error?: unknown;
}

export interface EditorMcpAppCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly iconUrl?: string;
  readonly navigationAttrs?: ContextReferenceChipMetadata;
}

export interface EditorMcpAppCatalogSnapshot extends EditorMcpReferenceScope {
  readonly status: EditorMcpReferenceStatus;
  readonly entries: readonly EditorMcpAppCatalogEntry[];
}

export interface EditorMcpReferenceProvider {
  getSnapshot(): EditorMcpReferenceSnapshot;
  getAppCatalogSnapshot(): EditorMcpAppCatalogSnapshot;
  getRows(query?: string): readonly EditorMcpSuggestion[];
  subscribe(listener: () => void): () => void;
  setScope(scope: EditorMcpReferenceScope): void;
  refresh(): Promise<EditorMcpReferenceSnapshot>;
  noteReconnect(): void;
  reset(): void;
  dispose(): void;
}

export type EditorMcpReferenceSource = Pick<McpDesktopBridge, "list" | "catalog" | "onAuthCompleted"> & {
  /** Native Praxa chats use canonical account IDs, never the legacy MCP list. */
  readonly connections?: (scope: EditorMcpReferenceScope) => Promise<PraxaConnectionSnapshot>;
  readonly connectionIcon?: (toolkit: string) => string | undefined;
};

export function projectEditorPraxaAccountReferences(snapshot: PraxaConnectionSnapshot,
  iconFor?: (toolkit: string) => string | undefined): EditorMcpSuggestion[] {
  const names = new Map(snapshot.catalog.toolkits.map(toolkit => [toolkit.slug, toolkit.name]));
  return snapshot.inventory.accounts.filter(account => account.status === "connected"
    && (snapshot.inventory.availability === "known" || account.toolkit === "agent_inbox")).map(account => {
    const label = names.get(account.toolkit) ?? account.toolkit.replaceAll("_", " ");
    const selected = snapshot.inventory.selectedByToolkit?.[account.toolkit];
    const selectedForChat = selected?.accountId === account.id && selected.revision === account.revision;
    const iconUrl = iconFor?.(account.toolkit);
    return {
      key: `tools:account:${snapshot.conversationId}:${account.id}`, id: account.id, category: "tools", label,
      subtitle: `${account.label}${selectedForChat ? " · Selected for this chat" : ""}`,
      provenance: account.label,
      keywords: [label, account.toolkit, account.label],
      icon: { type: "tool", fallback: "plug", ...(iconUrl ? { iconUrl } : {}) },
      insert: { type: "app", id: account.id, label, providerId: "praxa-connected-account", accountId: account.id,
        accountToolkit: account.toolkit, accountRevision: account.revision, conversationId: snapshot.conversationId },
    };
  });
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function normalized(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function safeAccountLabel(value: string): string {
  return value.replace(/["'`\[\]{}()<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 64);
}

function labelFor(server: McpServerSummary): string {
  const accountLabel = safeAccountLabel(server.accountKey);
  return server.accountKey !== "default" && accountLabel.length > 0 && accountLabel.toLocaleLowerCase() !== server.name.trim().toLocaleLowerCase()
    ? `${server.name} (${accountLabel})` : server.name;
}

function statusLabel(server: McpServerSummary): string {
  switch (server.status) {
    case "connected": return "connected";
    case "needsAuth": return "needs auth";
    case "error": return "error";
    case "initializing": return "connecting";
    case "disconnected": return "disconnected";
    case "disabledByTeamAdminPolicy": return "disabled";
    default: return server.accountKey === "default" ? server.url ?? "" : server.accountKey;
  }
}

function catalogFor(server: McpServerSummary, catalog: readonly McpCatalogEntry[]): McpCatalogEntry | null {
  const candidates = [server.serverIdentifier, server.name, server.id, server.rowServerIdentifier];
  return catalog.find((entry) => [entry.id, entry.name, entry.displayName].some((value) => {
    const candidate = nonEmpty(value);
    return candidate != null && candidates.some((wanted) => normalized(wanted) === normalized(candidate));
  })) ?? null;
}

export function projectEditorMcpReferences(
  state: McpServerState | null,
  catalog: readonly McpCatalogEntry[],
  accountKey: string | null,
): EditorMcpSuggestion[] {
  if (state == null || accountKey == null) return [];
  const rows: EditorMcpSuggestion[] = [];
  const seen = new Set<string>();
  for (const server of state.servers) {
    const serverIdentifier = nonEmpty(server.serverIdentifier);
    const serverId = nonEmpty(server.id);
    // mcp.list is already scoped by the authenticated desktop bridge.
    // server.accountKey identifies a connected app account, not a Supabase user.
    if (serverIdentifier == null || serverId == null || seen.has(`${serverIdentifier}:${server.accountKey}`)) continue;
    seen.add(`${serverIdentifier}:${server.accountKey}`);
    const metadata = catalogFor(server, catalog);
    const label = labelFor(server);
    const subtitle = statusLabel(server);
    rows.push({
      key: `tools:mcp:${serverIdentifier}:${server.accountKey}`,
      id: `mcp:${serverIdentifier}`,
      category: "tools",
      label,
      ...(subtitle.length === 0 ? {} : { subtitle }),
      keywords: [label, serverIdentifier, server.accountKey, subtitle].filter((value) => value.length > 0),
      icon: metadata?.iconUrl == null ? { type: "tool", fallback: "plug" } : { type: "tool", iconUrl: metadata.iconUrl },
      insert: {
        type: "workflow",
        id: `mcp:${serverId}`,
        label,
        ...(metadata?.iconUrl == null ? {} : { iconUrl: metadata.iconUrl }),
      },
    });
  }
  return rows;
}

function cloneScope(scope: EditorMcpReferenceScope): EditorMcpReferenceScope {
  return { accountKey: scope.accountKey, agentId: scope.agentId };
}

function sameScope(left: EditorMcpReferenceScope, right: EditorMcpReferenceScope): boolean {
  return left.accountKey === right.accountKey && left.agentId === right.agentId;
}

function catalogIdentity(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.trim() === value ? value : null;
}

function projectLegacyAppCatalog(state: McpServerState | null,
  catalog: readonly McpCatalogEntry[]): EditorMcpAppCatalogEntry[] {
  const entries: EditorMcpAppCatalogEntry[] = [];
  for (const entry of catalog) {
    const id = catalogIdentity(entry?.id);
    const name = nonEmpty(entry?.displayName) ?? nonEmpty(entry?.name);
    if (id == null || name == null) continue;
    const servers = state?.servers ?? [];
    const exactIds = servers.filter(server => server.id === id);
    const candidates = exactIds.length > 0 ? exactIds : servers.filter(server => server.serverIdentifier === id);
    const server = candidates.length === 1 ? candidates[0] : undefined;
    const navigationAttrs: ContextReferenceChipMetadata | undefined = server != null
      && catalogIdentity(server.id) != null && catalogIdentity(server.serverIdentifier) != null
      ? { nodeType: "contextReference", kind: "app", id: server.serverIdentifier,
        providerIdentifier: server.serverIdentifier, serverId: server.id } : undefined;
    const iconUrl = nonEmpty(entry.iconUrl);
    entries.push({ id, name, ...(iconUrl == null ? {} : { iconUrl }),
      ...(navigationAttrs == null ? {} : { navigationAttrs }) });
  }
  return entries;
}

function projectPraxaAppCatalog(snapshot: PraxaConnectionSnapshot, rows: readonly EditorMcpSuggestion[],
  iconFor?: (toolkit: string) => string | undefined): EditorMcpAppCatalogEntry[] {
  const entries: EditorMcpAppCatalogEntry[] = [];
  for (const toolkit of snapshot.catalog.toolkits) {
    const id = catalogIdentity(toolkit?.slug), name = nonEmpty(toolkit?.name);
    if (id == null || name == null) continue;
    const accounts = rows.flatMap(row => row.insert.type === "app" && row.insert.accountToolkit === id ? [row.insert] : []);
    const selected = snapshot.inventory.selectedByToolkit?.[id];
    // A stale explicit selection cannot silently become a different mailbox.
    const account = selected != null
      ? accounts.find(value => value.accountId === selected.accountId && value.accountRevision === selected.revision)
      : accounts.length === 1 ? accounts[0] : undefined;
    const navigationAttrs: ContextReferenceChipMetadata | undefined = account == null ? undefined
      : { nodeType: "contextReference", kind: "app", id: account.id, providerIdentifier: account.id,
        providerId: account.providerId, accountId: account.accountId, accountToolkit: account.accountToolkit,
        accountRevision: account.accountRevision, conversationId: account.conversationId };
    const iconUrl = nonEmpty(iconFor?.(id));
    entries.push({ id, name, ...(iconUrl == null ? {} : { iconUrl }),
      ...(navigationAttrs == null ? {} : { navigationAttrs }) });
  }
  return entries;
}

function freezeAppCatalogSnapshot(scope: EditorMcpReferenceScope, status: EditorMcpReferenceStatus,
  entries: readonly EditorMcpAppCatalogEntry[]): EditorMcpAppCatalogSnapshot {
  return Object.freeze({ accountKey: scope.accountKey, agentId: scope.agentId, status,
    entries: Object.freeze(entries.map(entry => Object.freeze({ ...entry,
      ...(entry.navigationAttrs == null ? {} : { navigationAttrs: Object.freeze({ ...entry.navigationAttrs }) }) }))) });
}

export function createEditorMcpReferenceProvider(source: EditorMcpReferenceSource): EditorMcpReferenceProvider {
  const listeners = new Set<() => void>();
  let scope: EditorMcpReferenceScope = { accountKey: null, agentId: null };
  let generation = 0;
  let requestGeneration = 0;
  let disposed = false;
  let snapshot: EditorMcpReferenceSnapshot = { status: "unavailable", rows: [] };
  let appCatalogSnapshot = freezeAppCatalogSnapshot(scope, "unavailable", []);
  let authUnsubscribe: Unsubscribe | null = null;

  const emit = () => {
    if (disposed) return;
    for (const listener of [...listeners]) listener();
  };
  const publish = (next: EditorMcpReferenceSnapshot, catalog: Pick<EditorMcpAppCatalogSnapshot, "status" | "entries">) => {
    if (disposed) return;
    snapshot = next;
    appCatalogSnapshot = freezeAppCatalogSnapshot(scope, catalog.status, catalog.entries);
    emit();
  };
  const detachAuth = () => {
    authUnsubscribe?.();
    authUnsubscribe = null;
  };
  const provider: EditorMcpReferenceProvider = {
    getSnapshot: () => ({ ...snapshot, rows: [...snapshot.rows] }),
    getAppCatalogSnapshot: () => appCatalogSnapshot,
    getRows(query = "") {
      return filterEditorSuggestionEntries(snapshot.rows, query).filter((entry): entry is EditorMcpSuggestion => entry.category === "tools");
    },
    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setScope(nextScope) {
      if (disposed || sameScope(scope, nextScope)) return;
      generation += 1;
      requestGeneration += 1;
      scope = cloneScope(nextScope);
      detachAuth();
      if (scope.accountKey != null) {
        authUnsubscribe = source.onAuthCompleted((event) => {
          if (disposed || scope.accountKey == null) return;
          void provider.refresh();
        });
      }
      const status = scope.accountKey == null ? "unavailable" : "idle";
      publish({ status, rows: [] }, { status, entries: [] });
    },
    async refresh() {
      if (disposed || scope.accountKey == null) return { status: "unavailable", rows: [] };
      const expectedGeneration = generation;
      const expectedRequest = ++requestGeneration;
      const previous = snapshot.rows;
      const previousCatalog = appCatalogSnapshot.entries;
      publish({ status: "loading", rows: previous }, { status: "loading", entries: previousCatalog });
      try {
        const nextScope = cloneScope(scope);
        let rows: EditorMcpSuggestion[] = [];
        let entries: EditorMcpAppCatalogEntry[] = [];
        let catalogStatus: EditorMcpReferenceStatus = "unavailable";
        if (source.connections) {
          if (nextScope.agentId != null) {
            const connections = await source.connections(nextScope);
            rows = projectEditorPraxaAccountReferences(connections, source.connectionIcon);
            entries = projectPraxaAppCatalog(connections, rows, source.connectionIcon);
            catalogStatus = connections.catalog.availability === "known" ? entries.length > 0 ? "ready" : "empty" : "unavailable";
          }
        } else {
          const [nextState, nextCatalog] = await Promise.all([source.list(), source.catalog()]);
          rows = projectEditorMcpReferences(nextState, nextCatalog, nextScope.accountKey);
          entries = projectLegacyAppCatalog(nextState, nextCatalog);
          catalogStatus = entries.length > 0 ? "ready" : "empty";
        }
        if (disposed || expectedGeneration !== generation || expectedRequest !== requestGeneration) return { status: "cancelled", rows: previous };
        const next: EditorMcpReferenceSnapshot = rows.length === 0 ? { status: "empty", rows } : { status: "ready", rows };
        publish(next, { status: catalogStatus, entries });
        return next;
      } catch (error) {
        if (disposed || expectedGeneration !== generation || expectedRequest !== requestGeneration) return { status: "cancelled", rows: previous };
        const next: EditorMcpReferenceSnapshot = { status: "failed", rows: source.connections ? [] : previous, error };
        publish(next, { status: "failed", entries: previousCatalog.map(({ navigationAttrs: _navigationAttrs, ...entry }) => entry) });
        return next;
      }
    },
    noteReconnect() {
      if (disposed) return;
      generation += 1;
      requestGeneration += 1;
      const status = scope.accountKey == null ? "unavailable" : "idle";
      publish({ status, rows: [] }, { status, entries: [] });
    },
    reset() {
      if (disposed) return;
      generation += 1;
      requestGeneration += 1;
      publish({ status: "idle", rows: [] }, { status: "idle", entries: [] });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      requestGeneration += 1;
      appCatalogSnapshot = freezeAppCatalogSnapshot({ accountKey: null, agentId: null }, "unavailable", []);
      detachAuth();
      listeners.clear();
    },
  };
  return provider;
}
